import { BLOCKING_SEVERITIES, ALL_SEVERITIES, TRIVY_VERSION, validateTrivyVulnerabilityRecord } from '../scanners/trivy-vulnerability-report.mjs';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { normalizeTrivyDatabaseMetadata, parseTrivyTimestamp } from './trivy-database-metadata.mjs';
import { parseDockerImageInspect } from './image-identity.mjs';
import { verifyCycloneDxDocument } from './image-evidence-integrity.mjs';
import { imageSbomIdentityBindings, isImageSbomIdentityProperty } from './image-sbom-identity.mjs';

const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const HASH = /^[a-f0-9]{64}$/;

export function evaluateImagePolicyDecision({
  expected = {}, outcomes = {}, evidence, scanResult, trivyReport,
  vulnerabilityDatabaseMetadata, javaDatabaseMetadata,
  dockerImageInspect, dockerImageInspectAfterScan, rawSbom, boundSbom,
  artifactHashes = {}, initialFailures = [],
}) {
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

  const blockingCounts = Object.fromEntries(BLOCKING_SEVERITIES.map((severity) => [severity, 0]));
  const severityCounts = Object.fromEntries(ALL_SEVERITIES.map((severity) => [severity, 0]));
  const validExpected = SHA.test(expected.testedGitSha ?? '')
    && /^[1-9][0-9]*$/.test(String(expected.runId ?? ''))
    && /^[1-9][0-9]*$/.test(String(expected.runAttempt ?? ''))
    && typeof expected.imageRef === 'string' && expected.imageRef.length > 0
    && typeof expected.imagePlatform === 'string' && expected.imagePlatform.length > 0;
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
  let javaPackagesPresent = false;
  if (!trivyReport || typeof trivyReport !== 'object' || Array.isArray(trivyReport)) {
    fail('Trivy image report is missing or malformed.', true);
  } else {
    if (trivyReport.SchemaVersion !== SECURITY_POLICY.formats.trivyImageSchemaVersion
      || trivyReport.Trivy?.Version !== TRIVY_VERSION
      || typeof trivyReport.ArtifactName !== 'string' || !Array.isArray(trivyReport.Results)
      || trivyReport.Results.length === 0) {
      fail('Trivy image report has an unsupported or incomplete structure.', true);
    } else if (trivyReport.ArtifactName !== imageId || trivyReport.Metadata?.ImageID !== imageId) {
      fail('Trivy report target does not match the immutable image identity.', true);
    } else {
      reportValid = true;
    }
    let packageCount = 0;
    for (const [resultIndex, result] of (Array.isArray(trivyReport.Results) ? trivyReport.Results : []).entries()) {
      if (!result || typeof result !== 'object' || Array.isArray(result)
        || typeof result.Target !== 'string' || result.Target.length === 0
        || !Array.isArray(result.Packages)
        || (result.Vulnerabilities !== undefined && !Array.isArray(result.Vulnerabilities))) {
        fail(`Trivy report contains malformed scan result ${resultIndex}.`, true);
        continue;
      }
      for (const pkg of result.Packages) {
        if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)
          || typeof pkg.Name !== 'string' || pkg.Name.length === 0
          || typeof pkg.Version !== 'string' || pkg.Version.length === 0) {
          fail(`Trivy package inventory contains a malformed package in result ${resultIndex}.`, true);
        } else {
          packageCount += 1;
        }
      }
      if (result.Class === 'lang-pkgs' && typeof result.Type === 'string' && result.Type.toLowerCase() === 'jar') {
        javaPackagesPresent ||= result.Packages.length > 0;
      }
      for (const [findingIndex, finding] of (result.Vulnerabilities ?? []).entries()) {
        try {
          validateTrivyVulnerabilityRecord(finding, `image result ${resultIndex} finding ${findingIndex}`);
          severityCounts[finding.Severity] += 1;
          if (Object.hasOwn(blockingCounts, finding.Severity)) blockingCounts[finding.Severity] += 1;
        } catch (error) {
          fail(error.message, true);
        }
      }
    }
    if (packageCount === 0) fail('Trivy image report contains no resolved package inventory.', true);
    if (!Number.isFinite(parseTrivyTimestamp(trivyReport.CreatedAt))) fail('Trivy image report has no valid CreatedAt timestamp.', true);
  }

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
    verifyCycloneDxDocument(rawSbom, 'Raw image', sbomFailures);
    const rawProperties = Array.isArray(rawSbom.metadata?.properties) ? rawSbom.metadata.properties : [];
    if (rawProperties.some((property) => isImageSbomIdentityProperty(property?.name))) {
      sbomFailures.push('Raw image SBOM contains derived image identity properties.');
    }
  }
  if (!boundSbom || typeof boundSbom !== 'object' || Array.isArray(boundSbom)) {
    fail('Identity-bound CycloneDX SBOM is missing or malformed.', true);
  } else {
    verifyCycloneDxDocument(boundSbom, 'Bound image', sbomFailures);
    if (evidence) {
      for (const [name, value] of imageSbomIdentityBindings(evidence)) {
        const matches = (boundSbom.metadata?.properties ?? []).filter((property) => property?.name === name);
        if (matches.length !== 1 || matches[0]?.value !== value) sbomFailures.push(`Bound image SBOM has missing or mismatched ${name}.`);
      }
    }
  }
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

  for (const severity of BLOCKING_SEVERITIES) {
    if (blockingCounts[severity] > 0) fail(`Trivy reports ${blockingCounts[severity]} blocking ${severity} finding(s).`);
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
    policyDecision: failures.length === 0 ? 'PASS' : 'FAIL',
    failures,
  };
}

export function assertImagePolicyDecision(decision, uploadOutcome) {
  if (!decision || decision.schemaVersion !== 1 || decision.policyDecision !== 'PASS'
    || decision.evidenceIntegrity?.outcome !== 'success' || uploadOutcome !== 'success') {
    const failures = Array.isArray(decision?.failures) ? decision.failures : [];
    throw new Error(`Required image policy failed after evidence upload (decision=${decision?.policyDecision ?? 'missing'}, upload=${uploadOutcome ?? 'missing'}): ${failures.join('; ') || 'no valid PASS decision was produced'}`);
  }
}
