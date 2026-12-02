import { BLOCKING_SEVERITIES, ALL_SEVERITIES, TRIVY_VERSION } from '../scanners/trivy-vulnerability-report.mjs';
import { SECURITY_POLICY, evaluateVulnerabilityPolicy } from '../config/policy.mjs';
import { normalizeTrivyDatabaseMetadata, parseTrivyTimestamp } from './trivy-database-metadata.mjs';
import { parseDockerImageInspect } from './image-identity.mjs';
import { verifyCycloneDxDocument } from './image-evidence-integrity.mjs';
import { hasExpectedTrivyImageResults, inspectImageScanReports, verifyRawBoundImageSbom } from './image-report-contract.mjs';
import { resolveImageScanContract } from './image-scan-contract.mjs';

const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const HASH = /^[a-f0-9]{64}$/;

export function evaluateImagePolicyDecision({
  expected = {}, outcomes = {}, evidence, scanResult, trivyReport, ryukGoScan, localGoModules, mongoshScan,
  vulnerabilityDatabaseMetadata, javaDatabaseMetadata,
  dockerImageInspect, dockerImageInspectAfterScan, rawSbom, boundSbom,
  artifactHashes = {}, initialFailures = [],
}, enforcementMode) {
  const failures = [...initialFailures];
  const integrityFailures = [];
  const fail = (message, integrity = false) => {
    failures.push(message);
    if (integrity) integrityFailures.push(message);
  };
  const requireSuccess = (name) => {
    if (outcomes[name] !== 'success') fail(`${name} outcome is ${String(outcomes[name] ?? 'missing')}.`, true);
  };
  for (const name of ['imageEvidence', 'trivy', 'sbom', 'sbomBinding', 'identityRecheck', 'scanResult']) requireSuccess(name);

  let blockingCounts = Object.fromEntries(BLOCKING_SEVERITIES.map((severity) => [severity, 0]));
  let severityCounts = Object.fromEntries(ALL_SEVERITIES.map((severity) => [severity, 0]));
  let scanContract = null;
  try {
    scanContract = resolveImageScanContract(expected);
  } catch (error) {
    fail(error.message, true);
  }
  const validExpected = SHA.test(expected.testedGitSha ?? '')
    && /^[1-9][0-9]*$/.test(String(expected.runId ?? ''))
    && /^[1-9][0-9]*$/.test(String(expected.runAttempt ?? ''))
    && typeof expected.imageRef === 'string' && expected.imageRef.length > 0
    && typeof expected.imagePlatform === 'string' && expected.imagePlatform.length > 0
    && typeof expected.logicalName === 'string' && expected.logicalName.length > 0
    && typeof expected.source === 'string' && expected.source.length > 0;
  if (!validExpected) fail('Expected run, attempt, tested SHA, image reference, or platform is missing or malformed.', true);

  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    fail('Image identity evidence is missing or malformed.', true);
  } else {
    if (evidence.testedGitSha !== expected.testedGitSha
      || String(evidence.workflowRunId ?? '') !== String(expected.runId ?? '')
      || String(evidence.workflowRunAttempt ?? '') !== String(expected.runAttempt ?? '')
      || evidence.imageRef !== expected.imageRef || evidence.imagePlatform !== expected.imagePlatform
      || !DIGEST.test(evidence.imageIdDigest ?? '')
      || evidence.scannedImageDigest !== evidence.imageIdDigest
      || evidence.dockerEngineId !== evidence.imageIdDigest) {
      fail('Captured image identity does not match this run, attempt, SHA, reference, platform, or immutable image ID.', true);
    }
  }

  let imageId = evidence?.imageIdDigest;
  let parsedInspect;
  let parsedInspectAfter;
  try {
    parsedInspect = parseDockerImageInspect(dockerImageInspect, expected.imagePlatform);
    parsedInspectAfter = parseDockerImageInspect(dockerImageInspectAfterScan, expected.imagePlatform);
    const sameIdentity = ['Id', 'Os', 'Architecture', 'Descriptor', 'RepoTags', 'RepoDigests']
      .every((key) => JSON.stringify(parsedInspect[key] ?? null) === JSON.stringify(parsedInspectAfter[key] ?? null));
    if (!sameIdentity || parsedInspect.Id !== imageId) {
      fail('Pre-scan and post-scan Docker Engine identities differ or do not match the evidence image ID.', true);
    }
  } catch (error) {
    fail(`Docker Engine identity evidence is invalid: ${error.message}`, true);
  }

  let reportValid = false;
  if (!trivyReport || typeof trivyReport !== 'object' || Array.isArray(trivyReport)) {
    fail('Trivy image report is missing or malformed.', true);
  } else {
    if (trivyReport.SchemaVersion !== SECURITY_POLICY.formats.trivyImageSchemaVersion
      || trivyReport.Trivy?.Version !== TRIVY_VERSION
      || typeof trivyReport.ArtifactName !== 'string' || !hasExpectedTrivyImageResults(trivyReport, scanContract)) {
      fail('Trivy image report has an unsupported or incomplete structure.', true);
    } else if (trivyReport.ArtifactName !== imageId || trivyReport.Metadata?.ImageID !== imageId) {
      fail('Trivy report target does not match the immutable image identity.', true);
    } else {
      reportValid = true;
    }
    if (!Number.isFinite(parseTrivyTimestamp(trivyReport.CreatedAt))) fail('Trivy image report has no valid CreatedAt timestamp.', true);
  }
  const trivyInspection = inspectImageScanReports({
    imageReport: trivyReport,
    imageRef: expected.imageRef,
    rawSbom,
    contract: scanContract,
    description: 'image',
    ryukGoScan, ryukGoScanSha256: artifactHashes.ryukGoScan,
    mongoshScan, mongoshScanSha256: artifactHashes.mongoshScan,
    localGoModules, localGoModulesSha256: artifactHashes.localGoModules, imageId: evidence?.imageIdDigest,
    evidenceSha256: artifactHashes.evidence, rawSbomSha256: artifactHashes.rawSbom, scanResult,
  });
  for (const message of trivyInspection.failures) fail(message, true);
  severityCounts = trivyInspection.severityCounts;
  blockingCounts = trivyInspection.blockingCounts;
  const javaPackagesPresent = trivyInspection.javaPackagesPresent;

  const scan = scanResult?.scanner;
  if (!scanResult || scan?.name !== 'trivy' || scan.version !== `v${TRIVY_VERSION}`
    || scan.outcome !== 'success'
    || scan.policy !== BLOCKING_SEVERITIES.join(',')
    || scan.reportedSeverities !== ALL_SEVERITIES.join(',')) {
    fail('Recorded Trivy execution or severity policy does not match the required scan contract.', true);
  }
  if (scanResult && (scanResult.testedGitSha !== expected.testedGitSha
    || String(scanResult.workflowRunId ?? '') !== String(expected.runId ?? '')
    || String(scanResult.workflowRunAttempt ?? '') !== String(expected.runAttempt ?? '')
    || scanResult.imageRef !== expected.imageRef || scanResult.imagePlatform !== expected.imagePlatform
    || scanResult.imageIdDigest !== imageId || scanResult.scannerInputImageId !== imageId)) {
    fail('Recorded scan result does not match this run and captured image identity.', true);
  }

  const sbom = scanResult?.sbom;
  if (!sbom || sbom.format !== SECURITY_POLICY.formats.imageSbom || sbom.generator !== 'syft'
    || sbom.version !== `v${SECURITY_POLICY.tools.syft}` || sbom.outcome !== 'success'
    || sbom.bindingOutcome !== 'success') {
    fail('Recorded independent Syft SBOM generation or identity binding did not succeed.', true);
  }
  const sbomFailures = [];
  if (!rawSbom || typeof rawSbom !== 'object' || Array.isArray(rawSbom)) {
    fail('Raw CycloneDX SBOM is missing or malformed.', true);
  } else {
    verifyCycloneDxDocument(rawSbom, 'Raw image', sbomFailures, trivyInspection.permitsLocalGoComponent);
  }
  if (!boundSbom || typeof boundSbom !== 'object' || Array.isArray(boundSbom)) {
    fail('Identity-bound CycloneDX SBOM is missing or malformed.', true);
  } else {
    verifyCycloneDxDocument(boundSbom, 'Bound image', sbomFailures, trivyInspection.permitsLocalGoComponent);
  }
  verifyRawBoundImageSbom(rawSbom, boundSbom, evidence, 'Image', sbomFailures);
  for (const message of sbomFailures) fail(message, true);

  const databaseChecks = [
    ['vulnerability', vulnerabilityDatabaseMetadata, scan?.vulnerabilityDatabase, true],
    ['Java', javaDatabaseMetadata, scan?.javaDatabase, javaPackagesPresent],
  ];
  for (const [label, rawMetadata, recorded, required] of databaseChecks) {
    if (!rawMetadata && !required && !recorded) continue;
    if (!rawMetadata || !recorded) {
      fail(`Trivy ${label} database metadata is missing.`, true);
      continue;
    }
    try {
      const normalized = normalizeTrivyDatabaseMetadata(rawMetadata, `Trivy ${label} database metadata`);
      const { databaseSha256, ...recordedMetadata } = recorded;
      if (!HASH.test(databaseSha256 ?? '') || JSON.stringify(recordedMetadata) !== JSON.stringify(normalized)) {
        fail(`Recorded Trivy ${label} database provenance is malformed or does not match metadata.json.`, true);
      }
      const created = parseTrivyTimestamp(trivyReport?.CreatedAt);
      if (!Number.isFinite(created) || parseTrivyTimestamp(normalized.updatedAt) > created
        || parseTrivyTimestamp(normalized.downloadedAt) > created
        || created >= parseTrivyTimestamp(normalized.nextUpdate)) {
        fail(`Trivy ${label} database was not current at scan time.`, true);
      }
    } catch (error) {
      fail(error.message, true);
    }
  }

  const fileBindings = [
    ['evidence', 'evidence'], ['dockerImageInspect', 'dockerInspect'],
    ['dockerImageInspectAfterScan', 'dockerImageInspectAfterScan'], ['trivy', 'trivy'],
    ['trivyDatabaseMetadata', 'trivyDatabaseMetadata'],
    ['sbomRaw', 'rawSbom'], ['sbomBound', 'boundSbom'],
  ];
  for (const [resultKey, hashKey] of fileBindings) {
    const actual = artifactHashes[hashKey] ?? null;
    const recorded = scanResult?.artifactSha256?.[resultKey] ?? null;
    if (!actual || !HASH.test(actual) || actual !== recorded) {
      fail(`Image evidence SHA-256 binding for ${resultKey} is missing or incorrect.`, true);
    }
  }
  if (javaPackagesPresent) {
    if (!artifactHashes.trivyJavaDatabaseMetadata
      || scanResult?.artifactSha256?.trivyJavaDatabaseMetadata !== artifactHashes.trivyJavaDatabaseMetadata) {
      fail('Image evidence SHA-256 binding for trivyJavaDatabaseMetadata is missing or incorrect.', true);
    }
  } else if ((artifactHashes.trivyJavaDatabaseMetadata ?? null)
    !== (scanResult?.artifactSha256?.trivyJavaDatabaseMetadata ?? null)) {
    fail('Optional Trivy Java database hash is inconsistent with the recorded scan result.', true);
  }

  const vulnerabilityOutcome = evaluateVulnerabilityPolicy({
    findingCount: Object.values(severityCounts).reduce((sum, count) => sum + count, 0),
    thresholdCount: Object.values(blockingCounts).reduce((sum, count) => sum + count, 0),
    evidenceValid: failures.length === 0, enforcementMode,
  });
  if (vulnerabilityOutcome.enforcementMode === 'enforce') {
    for (const severity of BLOCKING_SEVERITIES) {
      if (blockingCounts[severity] > 0) fail(`Trivy reports ${blockingCounts[severity]} blocking ${severity} finding(s).`);
    }
  }

  return {
    schemaVersion: 1,
    testedGitSha: expected.testedGitSha ?? null,
    workflowRunId: String(expected.runId ?? ''),
    workflowRunAttempt: String(expected.runAttempt ?? ''),
    imageRef: evidence?.imageRef ?? expected.imageRef ?? null,
    imagePlatform: evidence?.imagePlatform ?? expected.imagePlatform ?? null,
    imageIdentity: {
      imageIdDigest: evidence?.imageIdDigest ?? null,
      dockerEngineId: evidence?.dockerEngineId ?? null,
      sourceImageDigest: evidence?.sourceImageDigest ?? null,
      platformManifestDigest: evidence?.platformManifestDigest ?? null,
    },
    scannerExecution: { outcome: outcomes.trivy ?? 'missing', reportValid, version: trivyReport?.Trivy?.Version ?? null },
    sbomGeneration: {
      outcome: outcomes.sbom ?? 'missing', bindingOutcome: outcomes.sbomBinding ?? 'missing',
      rawPresent: Boolean(rawSbom), boundPresent: Boolean(boundSbom),
    },
    evidenceIntegrity: { outcome: integrityFailures.length === 0 ? 'success' : 'failure', failures: integrityFailures },
    severityCounts,
    blockingCounts,
    ...vulnerabilityOutcome,
    failures,
  };
}

export function assertImagePolicyDecision(decision, uploadOutcome) {
  const mode = SECURITY_POLICY.vulnerabilityPolicy.mode;
  const counts = ALL_SEVERITIES.map((severity) => decision?.severityCounts?.[severity]);
  const thresholds = BLOCKING_SEVERITIES.map((severity) => decision?.blockingCounts?.[severity]);
  const correctCounts = counts.every((count) => Number.isSafeInteger(count) && count >= 0)
    && BLOCKING_SEVERITIES.every((severity, index) => thresholds[index] === decision.severityCounts[severity]);
  const outcome = correctCounts ? evaluateVulnerabilityPolicy({
    findingCount: counts.reduce((sum, count) => sum + count, 0),
    thresholdCount: thresholds.reduce((sum, count) => sum + count, 0),
  }) : null;
  if (!decision || decision.schemaVersion !== 1 || decision.policyDecision !== 'PASS'
    || decision.enforcementMode !== mode || decision.executionDecision !== 'PASS'
    || !outcome || outcome.policyDecision !== 'PASS' || outcome.vulnerabilityStatus !== decision.vulnerabilityStatus
    || decision.scannerExecution?.outcome !== 'success' || decision.scannerExecution?.reportValid !== true
    || decision.sbomGeneration?.outcome !== 'success' || decision.sbomGeneration?.bindingOutcome !== 'success'
    || decision.sbomGeneration?.rawPresent !== true || decision.sbomGeneration?.boundPresent !== true
    || !Array.isArray(decision.failures) || decision.failures.length !== 0
    || !Array.isArray(decision.evidenceIntegrity?.failures) || decision.evidenceIntegrity.failures.length !== 0
    || decision.evidenceIntegrity?.outcome !== 'success' || uploadOutcome !== 'success') {
    const failures = Array.isArray(decision?.failures) ? decision.failures : [];
    throw new Error(`Required image policy failed after evidence upload (decision=${decision?.policyDecision ?? 'missing'}, upload=${uploadOutcome ?? 'missing'}): ${failures.join('; ') || 'no valid PASS decision was produced'}`);
  }
}
