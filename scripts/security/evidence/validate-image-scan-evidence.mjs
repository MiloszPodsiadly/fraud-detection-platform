#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { decodeHashedManifest, sha256File, verifyCycloneDxDocument } from './image-evidence-integrity.mjs';
import { imageSbomIdentityBindings, isImageSbomIdentityProperty } from './image-sbom-identity.mjs';
import { parseDockerImageInspect, verifyImageEngineBinding } from './image-identity.mjs';
import { verifyOciIdentityEvidence } from './oci-image-archive.mjs';
import { expectedPackageEcosystems, expectedScanCategories } from './image-scan-contract.mjs';
import { validateTrivyVulnerabilityRecord } from '../scanners/trivy-vulnerability-report.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';
import { normalizeTrivyDatabaseMetadata, parseTrivyTimestamp } from './trivy-database-metadata.mjs';

const [inventoryPathArgument, artifactsPathArgument] = process.argv.slice(2);
if (!inventoryPathArgument || !artifactsPathArgument || process.argv.length !== 4) {
  throw new Error('Usage: node validate-image-scan-evidence.mjs <expected-inventory.json> <downloaded-artifacts-directory>');
}

const inventoryPath = resolve(inventoryPathArgument);
const artifactsPath = resolve(artifactsPathArgument);
const evidenceFiles = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const failures = [];
const shaPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const allowedSources = new Set(SECURITY_POLICY.imageIdentity.allowedSources);
const manifestMediaTypes = new Set(SECURITY_POLICY.imageIdentity.manifestMediaTypes);
const indexMediaTypes = new Set(SECURITY_POLICY.imageIdentity.indexMediaTypes);

function readJson(file, description) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    failures.push(`${description} is missing or invalid JSON: ${error.message}`);
    return null;
  }
}

function failUnless(condition, message) {
  if (!condition) failures.push(message);
}

function isDigest(value) {
  return typeof value === 'string' && digestPattern.test(value);
}

function databaseEvidenceMatches(recorded, normalized) {
  if (normalized === null) return recorded === null || recorded === undefined;
  if (!recorded || typeof recorded !== 'object' || Array.isArray(recorded)) return false;
  const { databaseSha256, ...metadata } = recorded;
  return /^[a-f0-9]{64}$/.test(databaseSha256 ?? '')
    && JSON.stringify(metadata) === JSON.stringify(normalized);
}

function writeDiagnosticSummary({
  testedGitSha,
  requiredScanJobs,
  expectedArtifactCount,
  summaries,
  runId = process.env.GITHUB_RUN_ID ?? null,
  runAttempt = process.env.GITHUB_RUN_ATTEMPT ?? null,
}) {
  const summaryPath = join(dirname(inventoryPath), 'validated-image-scan-summary.json');
  mkdirSync(dirname(inventoryPath), { recursive: true });
  const artifactDiagnostics = (Array.isArray(inventory?.expectedArtifacts) ? inventory.expectedArtifacts : [])
    .filter((expected) => typeof expected?.artifactName === 'string')
    .map((expected) => {
      const artifactFailures = failures.filter((failure) => failure.includes(expected.artifactName));
      const validated = summaries.some((summary) => summary.artifactName === expected.artifactName);
      return {
        artifactName: expected.artifactName,
        status: validated && artifactFailures.length === 0 ? 'success' : 'failure',
        missingEvidence: artifactFailures.filter((failure) => /missing|unavailable|invalid JSON/i.test(failure)),
        failures: artifactFailures,
      };
    });
  const missingEvidence = failures.filter((failure) => /missing|unavailable|invalid JSON/i.test(failure));
  writeFileSync(summaryPath, `${JSON.stringify({
    schemaVersion: 2,
    outcome: failures.length === 0 ? 'success' : 'failure',
    scanStatus: failures.length === 0 ? 'success' : 'failure',
    errorCategory: failures.length === 0 ? null
      : missingEvidence.length > 0 ? 'missing-or-invalid-evidence' : 'evidence-validation-failure',
    testedGitSha,
    runId: String(runId ?? ''),
    runAttempt: String(runAttempt ?? ''),
    requiredScanJobs,
    expectedArtifactCount,
    artifactCount: summaries.length,
    artifacts: summaries,
    artifactDiagnostics,
    missingEvidence,
    failures,
  }, null, 2)}\n`);
}

const inventory = readJson(inventoryPath, 'Expected image inventory');
if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) {
  if (failures.length === 0) failures.push('Expected image inventory must be a JSON object.');
  writeDiagnosticSummary({ testedGitSha: null, requiredScanJobs: null, expectedArtifactCount: null, summaries: [] });
  process.exit(1);
}
const expectedSha = inventory.testedGitSha;
const expectedRunId = String(process.env.GITHUB_RUN_ID ?? '');
const expectedRunAttempt = String(process.env.GITHUB_RUN_ATTEMPT ?? '');
failUnless(inventory.schemaVersion === 2, 'Expected image inventory has an unsupported schemaVersion.');
failUnless(shaPattern.test(expectedSha ?? ''), 'Expected image inventory does not contain a 40-character tested Git SHA.');
failUnless(process.env.TESTED_GIT_SHA === expectedSha,
  'Expected image inventory SHA does not match the revision selected by the workflow.');
failUnless(/^[1-9][0-9]*$/.test(expectedRunId) && /^[1-9][0-9]*$/.test(expectedRunAttempt),
  'Workflow run ID or attempt is missing or malformed.');
failUnless(String(inventory.runId ?? '') === expectedRunId && String(inventory.runAttempt ?? '') === expectedRunAttempt,
  'Expected image inventory does not match the current workflow run and attempt.');
failUnless(Array.isArray(inventory.expectedArtifacts) && inventory.expectedArtifacts.length > 0,
  'Expected image inventory must contain at least one required artifact.');

const jobResultsRaw = process.env.IMAGE_SCAN_JOB_RESULTS ?? '';
let jobResults;
try {
  jobResults = JSON.parse(jobResultsRaw);
} catch (error) {
  failures.push(`IMAGE_SCAN_JOB_RESULTS is missing or invalid JSON: ${error.message}`);
  jobResults = null;
}
if (!jobResults || typeof jobResults !== 'object' || Array.isArray(jobResults) || Object.keys(jobResults).length === 0) {
  failures.push('IMAGE_SCAN_JOB_RESULTS must contain the required scan job outcomes.');
} else {
  const requiredJobs = Array.isArray(inventory.requiredScanJobs) ? inventory.requiredScanJobs : [];
  if (requiredJobs.length === 0) failures.push('Expected image inventory must name every required scan job.');
  if (new Set(requiredJobs).size !== requiredJobs.length) failures.push('Expected image inventory contains duplicate required scan job names.');
  for (const job of requiredJobs) {
    if (!Object.hasOwn(jobResults, job)) failures.push(`Required image scan job result is missing: ${job}`);
  }
  for (const job of Object.keys(jobResults)) {
    if (!requiredJobs.includes(job)) failures.push(`Unexpected image scan job result was provided: ${job}`);
  }
  for (const [job, outcome] of Object.entries(jobResults)) {
    if (outcome !== 'success') failures.push(`Required image scan job ${job} completed with status ${String(outcome)}.`);
  }
}

if (!Array.isArray(inventory.expectedArtifacts)) {
  writeDiagnosticSummary({
    testedGitSha: expectedSha,
    requiredScanJobs: jobResults ?? null,
    expectedArtifactCount: null,
    summaries: [],
  });
  process.exit(1);
}
const expectedNames = new Set();
for (const expected of inventory.expectedArtifacts) {
  if (!expected || typeof expected !== 'object') {
    failures.push('Expected image inventory contains a non-object entry.');
    continue;
  }
  if (typeof expected.artifactName !== 'string' || !expected.artifactName) {
    failures.push('Expected image inventory contains an artifact without a name.');
    continue;
  }
  try {
    const physicalName = buildWorkflowArtifactName(expected.artifactBase, {
      runId: expectedRunId,
      runAttempt: expectedRunAttempt,
      testedGitSha: expectedSha,
    });
    failUnless(expected.artifactName === physicalName,
      expected.artifactName + ': artifact name does not match its run, attempt, base, and tested SHA.');
  } catch (error) {
    failures.push('Expected image inventory contains an invalid artifact identity: ' + error.message);
  }
  if (expectedNames.has(expected.artifactName)) failures.push(`Expected image artifact is listed more than once: ${expected.artifactName}`);
  expectedNames.add(expected.artifactName);
  if (!allowedSources.has(expected.source)) failures.push(`${expected.artifactName}: unsupported image identity source ${String(expected.source)}.`);
  if (typeof expected.imageRef !== 'string' || !expected.imageRef || expected.imageRef.includes('$')) {
    failures.push(`${expected.artifactName}: expected image reference is missing or unresolved.`);
  }
  if (expected.expectedPlatform !== SECURITY_POLICY.platforms.image) {
    failures.push(`${expected.artifactName}: unsupported expected platform ${String(expected.expectedPlatform)}.`);
  }
  const requiredCategories = expectedScanCategories(expected);
  if (!Array.isArray(expected.expectedScanCategories)
    || JSON.stringify(expected.expectedScanCategories) !== JSON.stringify(requiredCategories)) {
    failures.push(`${expected.artifactName}: expected scan categories do not match its image type.`);
  }
}

let actualDirectories = [];
try {
  const entries = readdirSync(artifactsPath, { withFileTypes: true });
  actualDirectories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  for (const entry of entries) {
    if (!entry.isDirectory()) failures.push(`Unexpected non-directory entry in downloaded image artifacts: ${entry.name}`);
  }
} catch (error) {
  failures.push(`Downloaded image evidence directory is missing or unreadable: ${error.message}`);
}
for (const name of [...expectedNames].sort()) {
  if (!actualDirectories.includes(name)) failures.push(`Required image evidence artifact is missing: ${name}`);
}
for (const name of actualDirectories) {
  if (!expectedNames.has(name)) failures.push(`Unexpected or duplicate image evidence artifact was downloaded: ${name}`);
}

const summaries = [];
for (const expected of inventory.expectedArtifacts) {
  if (!expected || typeof expected.artifactName !== 'string') continue;
  try {
  const artifactDirectory = join(artifactsPath, expected.artifactName);
  if (!actualDirectories.includes(expected.artifactName) || !statSync(artifactDirectory).isDirectory()) continue;
  const evidencePath = join(artifactDirectory, evidenceFiles.evidence);
  const dockerInspectPath = join(artifactDirectory, evidenceFiles.dockerInspect);
  const dockerInspectAfterPath = join(artifactDirectory, evidenceFiles.dockerInspectAfterScan);
  const resultPath = join(artifactDirectory, evidenceFiles.scanResult);
  const policyDecisionPath = join(artifactDirectory, evidenceFiles.policyDecision);
  const trivyPath = join(artifactDirectory, evidenceFiles.trivy);
  const trivyDatabaseMetadataPath = join(artifactDirectory, evidenceFiles.trivyDatabaseMetadata);
  const trivyJavaDatabaseMetadataPath = join(artifactDirectory, evidenceFiles.trivyJavaDatabaseMetadata);
  const rawSbomPath = join(artifactDirectory, evidenceFiles.rawSbom);
  const boundSbomPath = join(artifactDirectory, evidenceFiles.boundSbom);
  const evidence = readJson(evidencePath, `${expected.artifactName}/${evidenceFiles.evidence}`);
  const dockerInspect = readJson(dockerInspectPath, `${expected.artifactName}/${evidenceFiles.dockerInspect}`);
  const dockerInspectAfter = readJson(dockerInspectAfterPath, `${expected.artifactName}/${evidenceFiles.dockerInspectAfterScan}`);
  const result = readJson(resultPath, `${expected.artifactName}/${evidenceFiles.scanResult}`);
  const policyDecision = readJson(policyDecisionPath, `${expected.artifactName}/${evidenceFiles.policyDecision}`);
  const trivy = readJson(trivyPath, `${expected.artifactName}/${evidenceFiles.trivy}`);
  const trivyDatabaseMetadata = existsSync(trivyDatabaseMetadataPath)
    ? readJson(trivyDatabaseMetadataPath, `${expected.artifactName}/${evidenceFiles.trivyDatabaseMetadata}`) : null;
  const trivyJavaDatabaseMetadata = existsSync(trivyJavaDatabaseMetadataPath)
    ? readJson(trivyJavaDatabaseMetadataPath, `${expected.artifactName}/${evidenceFiles.trivyJavaDatabaseMetadata}`) : null;
  const rawSbom = readJson(rawSbomPath, `${expected.artifactName}/${evidenceFiles.rawSbom}`);
  const boundSbom = readJson(boundSbomPath, `${expected.artifactName}/${evidenceFiles.boundSbom}`);
  const buildxMetadata = expected.source === 'buildx-loaded-image'
    ? readJson(join(artifactDirectory, evidenceFiles.buildxMetadata), `${expected.artifactName}/${evidenceFiles.buildxMetadata}`)
    : null;
  const registryIdentity = expected.source === 'registry-pinned'
    ? readJson(join(artifactDirectory, evidenceFiles.registryIdentity), `${expected.artifactName}/${evidenceFiles.registryIdentity}`)
    : null;
  if (!evidence || !dockerInspect || !dockerInspectAfter || !result || !policyDecision || !trivy || !rawSbom || !boundSbom
    || (expected.source === 'buildx-loaded-image' && !buildxMetadata)
    || (expected.source === 'registry-pinned' && !registryIdentity)) continue;

  const expectedRef = expected.imageRef;
  const imageId = evidence.imageIdDigest;
  const dockerInspectRecord = Array.isArray(dockerInspect) ? dockerInspect[0] : dockerInspect;
  const dockerInspectAfterRecord = Array.isArray(dockerInspectAfter) ? dockerInspectAfter[0] : dockerInspectAfter;
  failUnless(dockerInspectRecord?.Id === imageId && dockerInspectAfterRecord?.Id === imageId
    && dockerInspectRecord?.Os === expected.expectedPlatform.split('/')[0]
    && dockerInspectRecord?.Architecture === expected.expectedPlatform.split('/')[1]
    && dockerInspectAfterRecord?.Os === dockerInspectRecord?.Os
    && dockerInspectAfterRecord?.Architecture === dockerInspectRecord?.Architecture
    && JSON.stringify(dockerInspectAfterRecord?.Descriptor ?? null) === JSON.stringify(dockerInspectRecord?.Descriptor ?? null)
    && JSON.stringify(dockerInspectAfterRecord?.RepoTags ?? []) === JSON.stringify(dockerInspectRecord?.RepoTags ?? [])
    && JSON.stringify(dockerInspectAfterRecord?.RepoDigests ?? []) === JSON.stringify(dockerInspectRecord?.RepoDigests ?? []),
  `${expected.artifactName}: Docker Engine image reference changed after scan execution.`);
  failUnless(evidence.schemaVersion === 3, `${expected.artifactName}: unsupported image evidence schema.`);
  failUnless(evidence.testedGitSha === expectedSha, `${expected.artifactName}: scanned evidence belongs to a different Git SHA.`);
  failUnless(String(evidence.workflowRunId ?? '') === expectedRunId
    && String(evidence.workflowRunAttempt ?? '') === expectedRunAttempt,
  `${expected.artifactName}: scanned evidence belongs to a different workflow run or attempt.`);
  failUnless(evidence.imageRef === expectedRef, `${expected.artifactName}: scanned image reference does not match the derived inventory.`);
  failUnless(evidence.imagePlatform === expected.expectedPlatform, `${expected.artifactName}: scanned platform does not match the required platform.`);
  failUnless(isDigest(imageId), `${expected.artifactName}: Docker Engine image ID is invalid.`);
  failUnless(evidence.scannedImageDigest === imageId && evidence.scannedImageIdentitySource === 'docker-engine-image-id'
    && evidence.dockerEngineId === imageId,
  `${expected.artifactName}: scanner input differs from the captured Docker Engine image ID.`);
  failUnless(isDigest(evidence.dockerEngineConfigDigest)
    && evidence.dockerEngineConfigDigest === evidence.platformConfigDigest,
  `${expected.artifactName}: Docker Engine config digest is missing or differs from the independently selected platform config.`);
  failUnless(Array.isArray(evidence.repoDigests), `${expected.artifactName}: repository digest evidence is missing.`);

  if (expected.source === 'buildx-loaded-image') {
    const descriptor = buildxMetadata['containerimage.descriptor'];
    const buildxManifestDigest = buildxMetadata['containerimage.digest'];
    const buildxConfigDigest = buildxMetadata['containerimage.config.digest'];
    const descriptorMediaType = descriptor?.mediaType;
    const descriptorConfig = descriptor?.annotations?.['config.digest'];
    failUnless(isDigest(buildxManifestDigest)
      && (buildxConfigDigest === undefined || isDigest(buildxConfigDigest)),
    `${expected.artifactName}: Buildx output metadata has a malformed manifest or reported config digest.`);
    failUnless(descriptor && descriptor.digest === buildxManifestDigest
      && manifestMediaTypes.has(descriptorMediaType)
      && (descriptorConfig === undefined || buildxConfigDigest === undefined || descriptorConfig === buildxConfigDigest),
    `${expected.artifactName}: Buildx descriptor does not bind its output manifest.`);
    failUnless(evidence.buildxActionDigest === buildxManifestDigest
      && evidence.buildxDigest === buildxManifestDigest
      && isDigest(evidence.buildxConfigDigest)
      && (buildxConfigDigest === undefined || evidence.buildxConfigDigest === buildxConfigDigest)
      && (descriptorConfig === undefined || evidence.buildxConfigDigest === descriptorConfig),
    `${expected.artifactName}: Buildx action output differs from the preserved exporter metadata or hashed OCI config.`);
    failUnless(evidence.buildxConfigDigest === evidence.dockerEngineConfigDigest
      && /^[a-f0-9]{64}$/.test(evidence.buildxOciArchiveSha256 ?? ''),
    `${expected.artifactName}: hashed OCI export does not bind the Docker Engine config identity.`);
    try {
      const rawIdentity = verifyOciIdentityEvidence({
        identityEvidence: evidence.buildxOciIdentity,
        expectedRef,
        expectedPlatform: expected.expectedPlatform,
        metadata: buildxMetadata,
        actionDigest: evidence.buildxActionDigest,
      });
      failUnless(rawIdentity.manifestDigest === evidence.buildxDigest
        && rawIdentity.configDigest === evidence.buildxConfigDigest
        && rawIdentity.mediaType === descriptorMediaType,
      `${expected.artifactName}: retained raw OCI documents do not bind the expected manifest/config identity.`);
    } catch (error) {
      failures.push(`${expected.artifactName}: retained raw OCI identity validation failed: ${error.message}`);
    }
    failUnless(['config-digest', 'manifest-descriptor'].includes(evidence.dockerImageIdKind)
      && evidence.sourceImageDigest === buildxManifestDigest
      && evidence.sourceManifestMediaType === descriptorMediaType
      && evidence.sourceManifestContentDigest === buildxManifestDigest
      && evidence.platformManifestDigest === buildxManifestDigest
      && evidence.platformManifestMediaType === descriptorMediaType
      && evidence.platformManifestContentDigest === buildxManifestDigest,
    `${expected.artifactName}: Buildx manifest/config identity evidence is inconsistent.`);
    try {
      const inspected = parseDockerImageInspect(
        JSON.stringify(Array.isArray(dockerInspect) ? dockerInspect : [dockerInspect]), expected.expectedPlatform,
      );
      const binding = verifyImageEngineBinding({
        image: inspected,
        expectedPlatform: expected.expectedPlatform,
        expectedRef,
        manifestDigest: buildxManifestDigest,
        manifestMediaType: descriptorMediaType,
        configDigest: evidence.buildxConfigDigest,
        acceptedRepoDigests: [buildxManifestDigest],
      });
      failUnless(binding.dockerEngineId === imageId
        && binding.dockerEngineIdKind === evidence.dockerImageIdKind
        && binding.dockerEngineConfigDigest === evidence.dockerEngineConfigDigest
        && binding.dockerEngineDescriptorDigest === evidence.dockerEngineDescriptorDigest
        && binding.dockerEngineDescriptorMediaType === evidence.dockerEngineDescriptorMediaType
        && binding.dockerEngineDescriptorConfigDigest === evidence.dockerEngineDescriptorConfigDigest,
      `${expected.artifactName}: preserved Docker inspection does not prove the recorded Buildx identity.`);
      failUnless(JSON.stringify(dockerInspectRecord?.RepoDigests ?? []) === JSON.stringify(evidence.repoDigests),
        `${expected.artifactName}: recorded RepoDigests differ from Docker Engine inspection.`);
    } catch (error) {
      failures.push(`${expected.artifactName}: Buildx Docker Engine identity verification failed: ${error.message}`);
    }
  } else if (expected.source === 'registry-pinned') {
    const pinnedDigest = expectedRef.match(/@(?<digest>sha256:[a-f0-9]{64})$/)?.groups?.digest;
    const registryRepository = expectedRef.slice(0, expectedRef.lastIndexOf('@'));
    failUnless(Boolean(pinnedDigest), `${expected.artifactName}: registry image reference is not pinned by digest.`);
    failUnless(registryIdentity.repository === registryRepository
      && registryIdentity.expectedPlatform === expected.expectedPlatform,
    `${expected.artifactName}: registry identity was inspected for another repository or platform.`);
    const sourceManifest = decodeHashedManifest(registryIdentity.sourceManifestRawBase64,
      `${expected.artifactName}/source`, pinnedDigest, failures);
    const platformManifest = decodeHashedManifest(registryIdentity.platformManifestRawBase64,
      `${expected.artifactName}/platform`, registryIdentity.platformManifestDigest, failures);
    const sourceIsIndex = indexMediaTypes.has(registryIdentity.sourceManifestMediaType);
    const sourceIsManifest = manifestMediaTypes.has(registryIdentity.sourceManifestMediaType);
    if (sourceIsIndex && sourceManifest) {
      const [expectedOs, expectedArchitecture] = expected.expectedPlatform.split('/');
      const matching = Array.isArray(sourceManifest.manifests) ? sourceManifest.manifests.filter((entry) =>
        entry?.platform?.os === expectedOs && entry?.platform?.architecture === expectedArchitecture) : [];
      failUnless(matching.length === 1 && matching[0].digest === registryIdentity.platformManifestDigest,
        `${expected.artifactName}: registry index does not identify exactly one expected platform manifest.`);
    } else if (sourceIsManifest) {
      failUnless(registryIdentity.platformManifestDigest === pinnedDigest
        && registryIdentity.platformManifestRawBase64 === registryIdentity.sourceManifestRawBase64,
      `${expected.artifactName}: direct platform manifest identity differs from the pinned registry manifest.`);
    } else {
      failures.push(`${expected.artifactName}: registry source uses an unsupported OCI manifest media type.`);
    }
    failUnless(platformManifest && manifestMediaTypes.has(platformManifest.mediaType)
      && platformManifest.config?.digest === evidence.dockerEngineConfigDigest
      && registryIdentity.platformConfigDigest === evidence.dockerEngineConfigDigest,
    `${expected.artifactName}: Docker Engine config does not match the independently hashed platform config.`);
    failUnless(registryIdentity.sourceImageDigest === pinnedDigest
      && registryIdentity.sourceManifestContentDigest === pinnedDigest
      && registryIdentity.platformManifestContentDigest === registryIdentity.platformManifestDigest
      && registryIdentity.platformManifestMediaType === platformManifest?.mediaType
      && ['config-digest', 'manifest-descriptor', 'source-index-descriptor'].includes(registryIdentity.dockerEngineIdKind)
      && registryIdentity.dockerEngineId === imageId
      && registryIdentity.dockerEngineConfigDigest === evidence.dockerEngineConfigDigest
      && registryIdentity.dockerEngineDescriptorDigest === evidence.dockerEngineDescriptorDigest
      && registryIdentity.dockerEngineDescriptorMediaType === evidence.dockerEngineDescriptorMediaType
      && registryIdentity.dockerEngineDescriptorConfigDigest === evidence.dockerEngineDescriptorConfigDigest,
    `${expected.artifactName}: registry manifest provenance is inconsistent with its raw content.`);
    failUnless(evidence.buildxDigest === null && evidence.buildxConfigDigest === null
      && evidence.dockerImageIdKind === registryIdentity.dockerEngineIdKind
      && evidence.sourceImageDigest === pinnedDigest
      && evidence.sourceManifestMediaType === registryIdentity.sourceManifestMediaType
      && evidence.sourceManifestContentDigest === pinnedDigest
      && evidence.platformManifestDigest === registryIdentity.platformManifestDigest
      && evidence.platformManifestMediaType === registryIdentity.platformManifestMediaType
      && evidence.platformManifestContentDigest === registryIdentity.platformManifestContentDigest
      && evidence.platformConfigDigest === evidence.dockerEngineConfigDigest,
    `${expected.artifactName}: evidence does not preserve the pinned registry/index/platform/config relationship.`);
    failUnless(evidence.repoDigests.some((repoDigest) => typeof repoDigest === 'string'
      && (repoDigest.endsWith(`@${pinnedDigest}`)
        || repoDigest.endsWith(`@${registryIdentity.platformManifestDigest}`))),
    `${expected.artifactName}: Docker RepoDigests do not reference the pinned source or selected platform manifest.`);
    try {
      const inspected = parseDockerImageInspect(
        JSON.stringify(Array.isArray(dockerInspect) ? dockerInspect : [dockerInspect]), expected.expectedPlatform,
      );
      const binding = verifyImageEngineBinding({
        image: inspected,
        expectedPlatform: expected.expectedPlatform,
        expectedRef,
        manifestDigest: registryIdentity.platformManifestDigest,
        manifestMediaType: registryIdentity.platformManifestMediaType,
        configDigest: registryIdentity.platformConfigDigest,
        sourceDigest: registryIdentity.sourceImageDigest,
        sourceMediaType: registryIdentity.sourceManifestMediaType,
        acceptedRepoDigests: [pinnedDigest, registryIdentity.platformManifestDigest],
        requireRepoDigest: true,
      });
      failUnless(binding.dockerEngineId === imageId
        && binding.dockerEngineIdKind === evidence.dockerImageIdKind
        && binding.dockerEngineConfigDigest === evidence.dockerEngineConfigDigest
        && binding.dockerEngineDescriptorDigest === evidence.dockerEngineDescriptorDigest
        && binding.dockerEngineDescriptorMediaType === evidence.dockerEngineDescriptorMediaType
        && binding.dockerEngineDescriptorConfigDigest === evidence.dockerEngineDescriptorConfigDigest,
      `${expected.artifactName}: preserved Docker inspection does not prove the recorded registry identity.`);
      failUnless(JSON.stringify(dockerInspectRecord?.RepoDigests ?? []) === JSON.stringify(evidence.repoDigests),
        `${expected.artifactName}: recorded RepoDigests differ from Docker Engine inspection.`);
    } catch (error) {
      failures.push(`${expected.artifactName}: registry Docker Engine identity verification failed: ${error.message}`);
    }
  }

  const identityFields = [
    'testedGitSha', 'workflowRunId', 'workflowRunAttempt', 'imageRef', 'imagePlatform', 'imageIdDigest', 'dockerImageIdKind',
    'dockerEngineId', 'dockerEngineConfigDigest', 'dockerEngineDescriptorDigest',
    'dockerEngineDescriptorMediaType', 'dockerEngineDescriptorConfigDigest',
    'scannedImageDigest', 'scannedImageIdentitySource', 'repoDigests', 'sourceImageDigest',
    'sourceManifestMediaType', 'sourceManifestContentDigest', 'platformManifestDigest',
    'platformManifestMediaType', 'platformManifestContentDigest', 'platformConfigDigest',
    'buildxDigest', 'buildxActionDigest', 'buildxConfigDigest', 'buildxOciArchiveSha256',
  ];
  for (const field of identityFields) {
    failUnless(JSON.stringify(result[field]) === JSON.stringify(evidence[field]),
      `${expected.artifactName}: scan result identity field ${field} differs from captured image evidence.`);
  }
  failUnless(result.scannerInputImageId === imageId,
    `${expected.artifactName}: recorded scanner input is not the immutable Docker image ID.`);
  failUnless(policyDecision.schemaVersion === 1
    && policyDecision.testedGitSha === expectedSha
    && String(policyDecision.workflowRunId ?? '') === expectedRunId
    && String(policyDecision.workflowRunAttempt ?? '') === expectedRunAttempt
    && policyDecision.imageRef === expectedRef
    && policyDecision.imagePlatform === expected.expectedPlatform
    && policyDecision.imageIdentity?.imageIdDigest === imageId,
  `${expected.artifactName}: image policy decision is missing or bound to another run or image.`);
  failUnless(policyDecision.scannerExecution?.outcome === result.scanner?.outcome
    && policyDecision.sbomGeneration?.outcome === result.sbom?.outcome
    && policyDecision.sbomGeneration?.bindingOutcome === result.sbom?.bindingOutcome,
  `${expected.artifactName}: image policy decision does not preserve scanner and SBOM execution outcomes.`);

  const expectedHashes = {
    evidence: sha256File(evidencePath),
    dockerImageInspect: sha256File(dockerInspectPath),
    dockerImageInspectAfterScan: sha256File(dockerInspectAfterPath),
    trivy: sha256File(trivyPath),
    trivyDatabaseMetadata: existsSync(trivyDatabaseMetadataPath) ? sha256File(trivyDatabaseMetadataPath) : null,
    trivyJavaDatabaseMetadata: existsSync(trivyJavaDatabaseMetadataPath) ? sha256File(trivyJavaDatabaseMetadataPath) : null,
    sbomRaw: sha256File(rawSbomPath),
    sbomBound: sha256File(boundSbomPath),
    buildxMetadata: expected.source === 'buildx-loaded-image' ? sha256File(join(artifactDirectory, evidenceFiles.buildxMetadata)) : null,
    registryIdentity: expected.source === 'registry-pinned' ? sha256File(join(artifactDirectory, evidenceFiles.registryIdentity)) : null,
  };
  for (const [name, digest] of Object.entries(expectedHashes)) {
    failUnless(result.artifactSha256?.[name] === digest,
      `${expected.artifactName}: SHA-256 evidence for ${name} is missing or incorrect.`);
  }
  failUnless(policyDecision.evidenceIntegrity?.outcome === 'success'
    && policyDecision.evidenceIntegrity?.failures?.length === 0,
  `${expected.artifactName}: producer policy decision reports invalid image evidence integrity.`);

  failUnless(result.testedGitSha === expectedSha && result.imageRef === expectedRef,
    `${expected.artifactName}: scan result does not match the expected revision and image reference.`);
  failUnless(result.imagePlatform === expected.expectedPlatform,
    `${expected.artifactName}: scan result platform does not match the expected platform.`);
  failUnless(result.scanner?.name === 'trivy'
    && result.scanner.version === `v${SECURITY_POLICY.tools.trivy}`
    && result.scanner.outcome === 'success'
    && result.scanner.policy === SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.join(',')
    && result.scanner.reportedSeverities === SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.join(','),
  `${expected.artifactName}: Trivy did not complete with the required version, report scope, and ${SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.join('/')} policy.`);
  failUnless(result.sbom?.format === SECURITY_POLICY.formats.imageSbom
    && result.sbom.generator === 'syft'
    && result.sbom.version === `v${SECURITY_POLICY.tools.syft}`
    && result.sbom.outcome === 'success'
    && result.sbom.bindingOutcome === 'success',
  `${expected.artifactName}: CycloneDX generation or image identity binding did not complete successfully.`);

  failUnless(trivy.SchemaVersion === SECURITY_POLICY.formats.trivyImageSchemaVersion
    && trivy.Trivy?.Version === SECURITY_POLICY.tools.trivy
    && typeof trivy.ArtifactName === 'string' && Array.isArray(trivy.Results),
  `${expected.artifactName}: Trivy JSON does not have the expected report structure.`);
  const trivyResults = Array.isArray(trivy.Results) ? trivy.Results : null;
  let normalizedVulnerabilityDatabase = null;
  let normalizedJavaDatabase = null;
  try {
    if (trivyDatabaseMetadata) {
      normalizedVulnerabilityDatabase = normalizeTrivyDatabaseMetadata(trivyDatabaseMetadata,
        `${expected.artifactName}: Trivy vulnerability database metadata`);
    }
  } catch (error) {
    failures.push(error.message);
  }
  try {
    if (trivyJavaDatabaseMetadata) {
      normalizedJavaDatabase = normalizeTrivyDatabaseMetadata(trivyJavaDatabaseMetadata,
        `${expected.artifactName}: Trivy Java database metadata`);
    }
  } catch (error) {
    failures.push(error.message);
  }
  failUnless(normalizedVulnerabilityDatabase !== null,
    `${expected.artifactName}: Trivy vulnerability database metadata is missing or invalid.`);
  failUnless(databaseEvidenceMatches(result.scanner?.vulnerabilityDatabase, normalizedVulnerabilityDatabase),
  `${expected.artifactName}: recorded Trivy vulnerability database provenance does not match its metadata file.`);
  failUnless(databaseEvidenceMatches(result.scanner?.javaDatabase, normalizedJavaDatabase),
    `${expected.artifactName}: recorded Trivy Java database provenance does not match its metadata file.`);
  const hasJavaPackages = (trivyResults ?? []).some((entry) => entry?.Class === 'lang-pkgs'
    && typeof entry.Type === 'string' && entry.Type.toLowerCase() === 'jar');
  failUnless(!hasJavaPackages || normalizedJavaDatabase !== null,
    `${expected.artifactName}: Java package scan has no valid Trivy Java database metadata.`);
  const scanCreatedAt = parseTrivyTimestamp(trivy.CreatedAt);
  failUnless(Number.isFinite(scanCreatedAt), `${expected.artifactName}: Trivy report has no valid CreatedAt timestamp.`);
  for (const [description, metadata] of [
    ['vulnerability', normalizedVulnerabilityDatabase],
    ['Java', normalizedJavaDatabase],
  ]) {
    if (!metadata || !Number.isFinite(scanCreatedAt)) continue;
    failUnless(parseTrivyTimestamp(metadata.updatedAt) <= scanCreatedAt
      && parseTrivyTimestamp(metadata.downloadedAt) <= scanCreatedAt
      && scanCreatedAt < parseTrivyTimestamp(metadata.nextUpdate),
    `${expected.artifactName}: Trivy ${description} database was not current at scan time.`);
  }
  failUnless(trivy.ArtifactName === imageId,
    `${expected.artifactName}: Trivy report target does not match its immutable scanner input.`);
  failUnless(trivy.Metadata && typeof trivy.Metadata === 'object'
    && trivy.Metadata.ImageID === imageId,
  `${expected.artifactName}: Trivy report does not identify the Docker Engine image ID used as scanner input.`);
  const expectedCategories = Array.isArray(expected.expectedScanCategories) ? expected.expectedScanCategories : [];
  const observedCategories = new Set((trivyResults ?? [])
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.Class === 'string')
    .map((entry) => entry.Class));
  for (const category of expectedCategories) {
    failUnless(observedCategories.has(category),
      `${expected.artifactName}: Trivy report is missing expected ${category} package scan results.`);
    failUnless((trivyResults ?? []).some((entry) => entry?.Class === category
      && typeof entry.Target === 'string' && entry.Target.length > 0),
    `${expected.artifactName}: expected ${category} scan result has no target.`);
  }
  if (expectedCategories.length > 0) {
    failUnless(trivyResults !== null && trivyResults.length > 0,
      `${expected.artifactName}: Trivy Results is missing, invalid, or empty for an image with expected packages.`);
  }
  if (expectedCategories.includes('os-pkgs')) {
    failUnless(typeof trivy.Metadata.OS?.Family === 'string' && trivy.Metadata.OS.Family.length > 0,
      `${expected.artifactName}: Trivy OS package scan has no detected OS identity.`);
  }
  const ecosystemEvidence = new Set();
  const severityCounts = Object.fromEntries(SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.map((severity) => [severity, 0]));
  for (const [resultIndex, scanResult] of (trivyResults ?? []).entries()) {
    if (!scanResult || typeof scanResult !== 'object' || Array.isArray(scanResult)
      || typeof scanResult.Target !== 'string' || scanResult.Target.length === 0
      || (Object.hasOwn(scanResult, 'Class') && (typeof scanResult.Class !== 'string' || scanResult.Class.length === 0))
      || (Object.hasOwn(scanResult, 'Type') && (typeof scanResult.Type !== 'string' || scanResult.Type.length === 0))
      || (scanResult.Vulnerabilities !== undefined && !Array.isArray(scanResult.Vulnerabilities))
      || (scanResult.Packages !== undefined && !Array.isArray(scanResult.Packages))) {
      failures.push(`${expected.artifactName}: Trivy JSON contains malformed scan result ${resultIndex}.`);
      continue;
    }
    for (const pkg of scanResult.Packages ?? []) {
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)
        || typeof pkg.Name !== 'string' || pkg.Name.length === 0
        || typeof pkg.Version !== 'string' || pkg.Version.length === 0
        || (Object.hasOwn(pkg, 'Identifier') && (!pkg.Identifier || typeof pkg.Identifier !== 'object'
          || Array.isArray(pkg.Identifier)
          || (Object.hasOwn(pkg.Identifier, 'PURL') && typeof pkg.Identifier.PURL !== 'string')))) {
        failures.push(`${expected.artifactName}: Trivy package inventory contains a malformed package identity in result ${resultIndex}.`);
        continue;
      }
      const packageUrl = pkg.Identifier?.PURL;
      if (scanResult.Class === 'lang-pkgs' && typeof packageUrl === 'string') {
        const match = packageUrl.match(/^pkg:([^/]+)\//);
        if (match) ecosystemEvidence.add(match[1].toLowerCase());
      }
    }
    for (const [findingIndex, vulnerability] of (scanResult.Vulnerabilities ?? []).entries()) {
      try {
        validateTrivyVulnerabilityRecord(vulnerability, `image ${expected.artifactName} result ${resultIndex} finding ${findingIndex}`);
      } catch (error) {
        failures.push(`${expected.artifactName}: ${error.message}`);
        continue;
      }
      severityCounts[vulnerability.Severity] += 1;
      if (SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.includes(vulnerability?.Severity)) {
        failures.push(`${expected.artifactName}: Trivy reports ${vulnerability.Severity} ${vulnerability.VulnerabilityID ?? 'vulnerability'} in ${vulnerability.PkgName ?? 'an image package'}.`);
      }
    }
  }
  for (const category of expectedCategories) {
    failUnless((trivyResults ?? []).some((result) => result?.Class === category
      && Array.isArray(result.Packages) && result.Packages.length > 0),
    `${expected.artifactName}: expected ${category} coverage has no complete package inventory; enable Trivy list-all-pkgs.`);
  }
  const expectedEcosystems = expectedPackageEcosystems(expected);
  for (const ecosystem of expectedEcosystems) {
    failUnless(ecosystemEvidence.has(ecosystem),
      `${expected.artifactName}: Trivy lang-pkgs inventory is missing expected ${ecosystem} package identities.`);
    const sbomHasEcosystem = Array.isArray(rawSbom.components) && rawSbom.components.some((component) =>
      typeof component?.purl === 'string' && component.purl.toLowerCase().startsWith(`pkg:${ecosystem}/`));
    failUnless(sbomHasEcosystem,
      `${expected.artifactName}: independent Syft SBOM is missing expected ${ecosystem} package identities.`);
  }

  verifyCycloneDxDocument(rawSbom, `${expected.artifactName} raw`, failures);
  verifyCycloneDxDocument(boundSbom, `${expected.artifactName} bound`, failures);
  const requiredProperties = imageSbomIdentityBindings({
    ...evidence,
    imageRef: expectedRef,
    imageIdDigest: imageId,
    scannedImageDigest: imageId,
    imagePlatform: expected.expectedPlatform,
    testedGitSha: expectedSha,
  });
  const rawProperties = Array.isArray(rawSbom.metadata?.properties) ? rawSbom.metadata.properties : [];
  const boundProperties = Array.isArray(boundSbom.metadata?.properties) ? boundSbom.metadata.properties : [];
  const derivedPropertyNames = new Set(requiredProperties.keys());
  failUnless(!rawProperties.some((property) => isImageSbomIdentityProperty(property?.name)),
  `${expected.artifactName}: raw SBOM already contains derived identity properties.`);
  for (const [propertyName, propertyValue] of requiredProperties) {
    const matches = boundProperties.filter((property) => property?.name === propertyName);
    failUnless(matches.length === 1 && matches[0].value === propertyValue,
      `${expected.artifactName}: SBOM identity binding ${propertyName} is missing, duplicated, or mismatched.`);
  }
  const unboundRaw = structuredClone(rawSbom);
  const unboundBound = structuredClone(boundSbom);
  unboundRaw.metadata.properties ??= [];
  unboundBound.metadata.properties = boundProperties.filter((property) => !derivedPropertyNames.has(property?.name));
  failUnless(JSON.stringify(unboundRaw) === JSON.stringify(unboundBound),
    `${expected.artifactName}: identity binding changed raw Syft SBOM evidence outside the derived identity properties.`);

  const blockingCounts = Object.fromEntries(SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.map((severity) => [
    severity, severityCounts[severity],
  ]));
  for (const [severity, count] of Object.entries(severityCounts)) {
    failUnless(policyDecision.severityCounts?.[severity] === count,
      `${expected.artifactName}: image policy decision has an incorrect ${severity} finding count.`);
  }
  for (const [severity, count] of Object.entries(blockingCounts)) {
    failUnless(policyDecision.blockingCounts?.[severity] === count,
      `${expected.artifactName}: image policy decision has an incorrect blocking ${severity} count.`);
  }
  const artifactFailures = failures.some((failure) => failure.includes(expected.artifactName));
  failUnless(policyDecision.policyDecision === (artifactFailures ? 'FAIL' : 'PASS'),
    `${expected.artifactName}: producer policy decision does not match the independently validated report and evidence.`);

  summaries.push({
    artifactName: expected.artifactName,
    imageRef: expectedRef,
    scannedImageDigest: evidence.scannedImageDigest,
    imageIdDigest: evidence.imageIdDigest,
    imagePlatform: evidence.imagePlatform,
    testedGitSha: evidence.testedGitSha,
    trivyOutcome: result.scanner?.outcome ?? null,
    sbomOutcome: result.sbom?.outcome ?? null,
    policyDecision: policyDecision.policyDecision ?? null,
    sbomComponentCount: Array.isArray(boundSbom.components) ? boundSbom.components.length : 0,
  });
  } catch (error) {
    const errorCategory = error instanceof TypeError ? 'malformed artifact structure' : 'artifact validation exception';
    failures.push(`${expected.artifactName}: validation stopped safely after ${errorCategory}.`);
  }
}

failUnless(summaries.length === inventory.expectedArtifacts.length,
  'Not every expected image artifact produced a complete evidence summary.');

writeDiagnosticSummary({
  testedGitSha: expectedSha,
  requiredScanJobs: jobResults,
  expectedArtifactCount: inventory.expectedArtifacts.length,
  summaries,
});

if (failures.length > 0) {
  console.error('Image scan evidence validation failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Validated ${summaries.length} image scan and CycloneDX evidence artifacts for ${expectedSha}.`);
