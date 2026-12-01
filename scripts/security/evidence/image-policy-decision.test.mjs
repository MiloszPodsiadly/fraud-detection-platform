import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { ALL_SEVERITIES, TRIVY_VERSION } from '../scanners/trivy-vulnerability-report.mjs';
import { imageSbomIdentityBindings } from './image-sbom-identity.mjs';
import { assertImagePolicyDecision, evaluateImagePolicyDecision } from './image-policy-decision.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const serialize = (value) => JSON.stringify(value);
const timestamp = {
  UpdatedAt: '2026-11-29T00:00:00Z',
  DownloadedAt: '2026-11-29T00:01:00Z',
  NextUpdate: '2026-11-30T00:00:00Z',
};

function fixture({ severity, emptyInventory = false, database = timestamp } = {}) {
  const imageId = `sha256:${'a'.repeat(64)}`;
  const testedGitSha = 'b'.repeat(40);
  const imageEvidence = {
    schemaVersion: SECURITY_POLICY.imageIdentity.evidenceSchemaVersion,
    testedGitSha,
    workflowRunId: '12345',
    workflowRunAttempt: '1',
    imageRef: 'registry.example/service@sha256:' + 'c'.repeat(64),
    imagePlatform: 'linux/amd64',
    imageIdDigest: imageId,
    scannedImageDigest: imageId,
    dockerEngineId: imageId,
    dockerImageIdKind: 'config-digest',
    dockerEngineConfigDigest: imageId,
    dockerEngineDescriptorDigest: null,
    dockerEngineDescriptorConfigDigest: null,
    sourceImageDigest: null,
    sourceManifestMediaType: null,
    sourceManifestContentDigest: null,
    platformManifestDigest: null,
    platformManifestMediaType: null,
    platformManifestContentDigest: null,
    platformConfigDigest: imageId,
  };
  const inspect = serialize([{ Id: imageId, Os: 'linux', Architecture: 'amd64', RepoTags: [], RepoDigests: [] }]);
  const vulnerabilityDatabaseMetadata = { Version: 2, ...database };
  const normalizedDatabase = {
    schemaVersion: 2,
    updatedAt: database.UpdatedAt,
    nextUpdate: database.NextUpdate,
    downloadedAt: database.DownloadedAt,
  };
  const finding = severity ? [{
    VulnerabilityID: 'CVE-2026-0001', PkgName: 'example', InstalledVersion: '1.0', Severity: severity,
  }] : [];
  const trivyReport = {
    SchemaVersion: SECURITY_POLICY.formats.trivyImageSchemaVersion,
    Trivy: { Version: TRIVY_VERSION },
    ArtifactName: imageId,
    CreatedAt: '2026-11-29T00:02:00Z',
    Metadata: { ImageID: imageId },
    Results: [{
      Target: 'rootfs', Class: 'os-pkgs', Type: 'debian',
      Packages: emptyInventory ? [] : [{ Name: 'example', Version: '1.0' }],
      Vulnerabilities: finding,
    }],
  };
  const component = {
    type: 'library', name: 'example', version: '1.0', 'bom-ref': 'pkg:generic/example@1.0',
    purl: 'pkg:generic/example@1.0',
  };
  const rawSbom = {
    bomFormat: 'CycloneDX', specVersion: '1.6', version: 1, serialNumber: 'urn:uuid:12345678-1234-1234-1234-123456789abc',
    metadata: { timestamp: '2026-11-29T00:03:00Z', tools: { components: [{ name: 'syft', version: '1.0.0' }] }, properties: [] },
    components: [component],
  };
  const boundSbom = structuredClone(rawSbom);
  boundSbom.metadata.properties = [...imageSbomIdentityBindings(imageEvidence)].map(([name, value]) => ({ name, value }));
  const rawSbomText = serialize(rawSbom);
  const boundSbomText = serialize(boundSbom);
  const dbText = serialize(vulnerabilityDatabaseMetadata);
  const artifactHashes = {
    evidence: sha(serialize(imageEvidence)),
    dockerInspect: sha(inspect),
    dockerImageInspectAfterScan: sha(inspect),
    trivy: sha(serialize(trivyReport)),
    trivyDatabaseMetadata: sha(dbText),
    rawSbom: sha(rawSbomText),
    boundSbom: sha(boundSbomText),
  };
  const scanResult = {
    testedGitSha,
    workflowRunId: '12345', workflowRunAttempt: '1',
    imageRef: imageEvidence.imageRef, imagePlatform: imageEvidence.imagePlatform, imageIdDigest: imageId,
    scannerInputImageId: imageId,
    artifactSha256: {
      evidence: artifactHashes.evidence,
      dockerImageInspect: artifactHashes.dockerInspect,
      dockerImageInspectAfterScan: artifactHashes.dockerImageInspectAfterScan,
      trivy: artifactHashes.trivy,
      trivyDatabaseMetadata: artifactHashes.trivyDatabaseMetadata,
      trivyJavaDatabaseMetadata: null,
      sbomRaw: artifactHashes.rawSbom,
      sbomBound: artifactHashes.boundSbom,
    },
    scanner: {
      name: 'trivy', version: `v${TRIVY_VERSION}`, outcome: 'success',
      policy: SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.join(','),
      reportedSeverities: ALL_SEVERITIES.join(','),
      vulnerabilityDatabase: { ...normalizedDatabase, databaseSha256: 'd'.repeat(64) }, javaDatabase: null,
    },
    sbom: {
      format: SECURITY_POLICY.formats.imageSbom, generator: 'syft', version: `v${SECURITY_POLICY.tools.syft}`,
      outcome: 'success', bindingOutcome: 'success',
    },
  };
  const expected = {
    testedGitSha, runId: '12345', runAttempt: '1',
    imageRef: imageEvidence.imageRef, imagePlatform: imageEvidence.imagePlatform,
    logicalName: 'testcontainers-alpine', source: 'registry',
  };
  const outcomes = {
    imageEvidence: 'success', trivy: 'success', sbom: 'success', sbomBinding: 'success',
    identityRecheck: 'success', scanResult: 'success',
  };
  const input = {
    expected, outcomes, evidence: imageEvidence, scanResult, trivyReport,
    vulnerabilityDatabaseMetadata, dockerImageInspect: inspect, dockerImageInspectAfterScan: inspect,
    rawSbom, boundSbom, artifactHashes,
  };
  return { input, trivyReport, artifactHashes, scanResult, expected, vulnerabilityDatabaseMetadata };
}

test('a complete image scan with no blocking findings receives PASS', () => {
  const result = evaluateImagePolicyDecision(fixture().input);
  assert.equal(result.policyDecision, 'PASS');
  assert.equal(result.evidenceIntegrity.outcome, 'success');
  assert.deepEqual(result.blockingCounts, { HIGH: 0, CRITICAL: 0 });
  assert.equal(result.testedGitSha, 'b'.repeat(40));
});

for (const severity of ['HIGH', 'CRITICAL']) {
  test(`${severity} image findings fail policy while remaining countable`, () => {
    const result = evaluateImagePolicyDecision(fixture({ severity }).input);
    assert.equal(result.policyDecision, 'FAIL');
    assert.equal(result.blockingCounts[severity], 1);
  });
}

test('MEDIUM-only image findings remain visible without blocking', () => {
  const result = evaluateImagePolicyDecision(fixture({ severity: 'MEDIUM' }).input);
  assert.equal(result.policyDecision, 'PASS');
  assert.equal(result.severityCounts.MEDIUM, 1);
});

test('an empty package inventory fails closed', () => {
  const result = evaluateImagePolicyDecision(fixture({ emptyInventory: true }).input);
  assert.equal(result.policyDecision, 'FAIL');
  assert.match(result.failures.join('\n'), /no resolved package inventory/);
});

test('a versionless external package and malformed package URL fail closed', () => {
  const missingVersion = structuredClone(fixture().input);
  delete missingVersion.trivyReport.Results[0].Packages[0].Version;
  const missingVersionResult = evaluateImagePolicyDecision(missingVersion);
  assert.equal(missingVersionResult.policyDecision, 'FAIL');
  assert.match(missingVersionResult.failures.join('\n'), /malformed package identity/i);

  const invalidPurl = structuredClone(fixture().input);
  invalidPurl.trivyReport.Results[0].Packages[0].Identifier = { PURL: 'pkg:broken' };
  const invalidPurlResult = evaluateImagePolicyDecision(invalidPurl);
  assert.equal(invalidPurlResult.policyDecision, 'FAIL');
  assert.match(invalidPurlResult.failures.join('\n'), /invalid package URL/i);
});

test('raw and bound SBOMs must differ only by verified image identity properties', () => {
  const input = structuredClone(fixture().input);
  input.boundSbom.components[0].version = '9.9.9';
  input.artifactHashes.boundSbom = sha(serialize(input.boundSbom));
  input.scanResult.artifactSha256.sbomBound = input.artifactHashes.boundSbom;
  const result = evaluateImagePolicyDecision(input);
  assert.equal(result.policyDecision, 'FAIL');
  assert.equal(result.evidenceIntegrity.outcome, 'failure');
  assert.match(result.failures.join('\n'), /changed raw Syft SBOM evidence/i);
});

test('unknown and malformed vulnerability records fail closed', () => {
  for (const finding of [
    { VulnerabilityID: 'CVE-2026-0002', PkgName: 'example', InstalledVersion: '1.0', Severity: 'UNKNOWN-NEW' },
    { VulnerabilityID: 'CVE-2026-0002', PkgName: 'example', Severity: 'HIGH' },
  ]) {
    const sample = fixture();
    sample.trivyReport.Results[0].Vulnerabilities = [finding];
    sample.artifactHashes.trivy = sha(serialize(sample.trivyReport));
    sample.scanResult.artifactSha256.trivy = sample.artifactHashes.trivy;
    const result = evaluateImagePolicyDecision({ ...sample.input, trivyReport: sample.trivyReport,
      artifactHashes: sample.artifactHashes, scanResult: sample.scanResult });
    assert.equal(result.policyDecision, 'FAIL');
  }
});

test('scanner errors and missing reports fail closed', () => {
  const sample = fixture();
  const scannerError = evaluateImagePolicyDecision({ ...sample.input,
    outcomes: { ...sample.input.outcomes, trivy: 'failure' } });
  assert.equal(scannerError.policyDecision, 'FAIL');
  const missing = evaluateImagePolicyDecision({ ...sample.input, trivyReport: null });
  assert.equal(missing.policyDecision, 'FAIL');
  assert.match(missing.failures.join('\n'), /report is missing/);
});

test('stale database metadata and incorrect evidence hashes fail closed', () => {
  const sample = fixture({ database: {
    UpdatedAt: '2026-11-30T00:00:00Z', DownloadedAt: '2026-11-30T00:01:00Z',
    NextUpdate: '2026-12-01T00:00:00Z',
  } });
  const stale = evaluateImagePolicyDecision(sample.input);
  assert.equal(stale.policyDecision, 'FAIL');
  assert.match(stale.failures.join('\n'), /not current at scan time/);
  const mismatch = evaluateImagePolicyDecision({ ...fixture().input,
    artifactHashes: { ...fixture().artifactHashes, trivy: 'e'.repeat(64) } });
  assert.equal(mismatch.policyDecision, 'FAIL');
  assert.equal(mismatch.evidenceIntegrity.outcome, 'failure');
});

test('wrong image identity, tested SHA, run, or attempt fails closed', () => {
  for (const change of [
    (input) => { input.expected.imageRef = 'registry.example/other@sha256:' + 'f'.repeat(64); },
    (input) => { input.expected.testedGitSha = 'e'.repeat(40); },
    (input) => { input.expected.runId = '54321'; },
    (input) => { input.expected.runAttempt = '2'; },
  ]) {
    const input = structuredClone(fixture().input);
    change(input);
    assert.equal(evaluateImagePolicyDecision(input).policyDecision, 'FAIL');
  }
});

test('upload failure prevents a PASS from being accepted', () => {
  const decision = evaluateImagePolicyDecision(fixture().input);
  assert.throws(() => assertImagePolicyDecision(decision, 'failure'), /after evidence upload/);
  assert.doesNotThrow(() => assertImagePolicyDecision(decision, 'success'));
});
