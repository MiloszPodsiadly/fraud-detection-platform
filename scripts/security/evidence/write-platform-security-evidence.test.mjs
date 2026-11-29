import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY, imageEntry } from '../config/image-inventory.mjs';
import { mavenCoordinateKey } from '../sbom/maven-sbom-inventory.mjs';
import { createOciImageArchive } from './oci-image-archive.test-support.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';
import { buildPlatformSecurityEvidence } from './write-platform-security-evidence.mjs';

const sha = 'a'.repeat(40);
const fixtureArtifactIdentity = { runId: '12345', runAttempt: '2', testedGitSha: sha };
const artifactName = (base) => buildWorkflowArtifactName(base, fixtureArtifactIdentity);

test('writes a pass decision only with every required producer and same-run evidence artifact', () => {
  const fixture = createEvidenceFixture();
  try {
    const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.equal(evidence.finalDecision, 'PASS', evidence.failures.join('\n'));
    assert.equal(evidence.securityEvidenceStatus, 'PASS');
    assert.equal(evidence.functionalProofStatus, 'PASS');
    assert.equal(evidence.combinedReadiness, 'PASS');
    assert.deepEqual(evidence.failures, []);
    assert.equal(evidence.producerOutcomes['compose-ci'], 'success');
    assert.equal(evidence.imageEvidence.reduce((total, summary) => total + summary.artifactCount, 0), 30);
    assert.deepEqual(evidence.resolvedMavenPackageCoverage, {
      resolvedJarPackageCount: 2,
      scannedJarPackageCount: 2,
      coveredJarPackageCount: 2,
    });
    assert.ok(evidence.artifactReferences.every((artifact) => artifact.files.every((file) => /^[a-f0-9]{64}$/.test(file.sha256))));
  } finally {
    fixture.cleanup();
  }
});

test('rejects missing, failed, skipped, and cancelled producer outcomes', () => {
  const fixture = createEvidenceFixture();
  try {
    for (const result of ['failure', 'skipped', 'cancelled']) {
      const needs = { ...fixture.input.needs, backend: { result } };
      const evidence = buildPlatformSecurityEvidence({ ...fixture.input, needs, testedGitSha: sha });
      assert.equal(evidence.finalDecision, 'FAIL');
      assert.equal(evidence.securityEvidenceStatus, 'PASS');
      assert.equal(evidence.functionalProofStatus, 'FAIL');
      assert.equal(evidence.combinedReadiness, 'FAIL');
      assert.ok(evidence.failures.some((failure) => failure.includes(`backend completed with ${result}`)));
    }
    const needs = { ...fixture.input.needs };
    delete needs['resolved-sbom'];
    const missing = buildPlatformSecurityEvidence({ ...fixture.input, needs, testedGitSha: sha });
    assert.equal(missing.securityEvidenceStatus, 'FAIL');
    assert.equal(missing.functionalProofStatus, 'PASS');
    assert.ok(missing.failures.some((failure) => failure.includes('Required producer result is missing: resolved-sbom')));
  } finally {
    fixture.cleanup();
  }
});

test('rejects evidence from a stale revision and incomplete artifact inventory', () => {
  const fixture = createEvidenceFixture();
  try {
    const stale = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: 'b'.repeat(40) });
    assert.equal(stale.finalDecision, 'FAIL');
    assert.ok(stale.failures.some((failure) => failure.includes('PR merge revision')));
    assert.ok(stale.failures.some((failure) => failure.includes('resolved-cyclonedx-sbom-12345-2-b')));

    const expectedImage = path.join(fixture.root, artifactName(IMAGE_SECURITY_INVENTORY.groups.backend[0].artifactName));
    fs.rmSync(expectedImage, { recursive: true, force: true });
    const incomplete = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.ok(incomplete.failures.some((failure) => failure.includes(path.basename(expectedImage))));
  } finally {
    fixture.cleanup();
  }
});

test('rejects an image validation summary that omits required scan jobs', () => {
  const fixture = createEvidenceFixture();
  try {
    const summaryPath = path.join(fixture.root, artifactName('image-scan-validation'), 'validated-image-scan-summary.json');
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
    summary.requiredScanJobs = {};
    fs.writeFileSync(summaryPath, `${JSON.stringify(summary)}\n`);
    const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('image-scan-validation-')
      && failure.includes('complete successful image evidence')));
  } finally {
    fixture.cleanup();
  }
});

test('rejects ambiguous duplicate evidence files within an artifact', () => {
  const fixture = createEvidenceFixture();
  try {
    const artifact = path.join(fixture.root, artifactName('pip-audit'));
    const duplicate = path.join(artifact, 'nested', 'pip-audit.json');
    fs.mkdirSync(path.dirname(duplicate), { recursive: true });
    fs.copyFileSync(path.join(artifact, 'pip-audit.json'), duplicate);
    const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('pip-audit.json appears more than once')));
  } finally {
    fixture.cleanup();
  }
});

test('keeps a readable failure contract when a Trivy source report is malformed', () => {
  const fixture = createEvidenceFixture();
  try {
    const reportPath = path.join(fixture.root, artifactName('repository-vulnerability-evidence'), 'repository.json');
    fs.writeFileSync(reportPath, JSON.stringify({ SchemaVersion: 2, Results: [] }));
    const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('Trivy vulnerability source report failed validation')));
  } finally {
    fixture.cleanup();
  }
});

test('recomputes dependency vulnerability decisions from the downloaded reports', () => {
  const fixture = createEvidenceFixture();
  try {
    const npmPath = path.join(fixture.root, artifactName('npm-audit'), 'npm-audit.json');
    const npm = JSON.parse(fs.readFileSync(npmPath, 'utf8'));
    npm.metadata.vulnerabilities.high = 1;
    npm.metadata.vulnerabilities.total = 1;
    fs.writeFileSync(npmPath, `${JSON.stringify(npm)}\n`);
    const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('npm audit report contains blocking vulnerabilities')));
  } finally {
    fixture.cleanup();
  }
});

function createEvidenceFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdp157-platform-security-evidence-'));
  const kafkaImageEntry = imageEntry('infrastructure', 'apache-kafka-runtime');
  const kafkaArtifactName = artifactName(kafkaImageEntry.artifactName);
  fs.mkdirSync(path.join(root, kafkaArtifactName), { recursive: true });
  const kafkaArchiveFixture = createOciImageArchive({
    imageRef: kafkaImageEntry.imageRef,
    platform: SECURITY_POLICY.platforms.image,
    parentDirectory: path.join(root, kafkaArtifactName),
  });
  const requiredArtifactNames = SECURITY_POLICY.platformGate.requiredArtifactBases.map(artifactName);
  const imageArtifactNames = [
    ...Object.values(IMAGE_SECURITY_INVENTORY.groups).flat().map((entry) => artifactName(entry.artifactName)),
    ...SECURITY_POLICY.platformGate.historicalImageArtifacts.map(artifactName),
  ];
  for (const name of [...requiredArtifactNames, ...imageArtifactNames]) fs.mkdirSync(path.join(root, name), { recursive: true });

  writeArtifactJson(root, artifactName('npm-audit'), 'npm-audit.json', {
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
  });
  writeArtifactJson(root, artifactName('pip-audit'), 'pip-audit.json', {
    dependencies: [{ name: 'locked-package', version: '1.0.0', vulns: [] }], fixes: [],
  });
  writeArtifactJson(root, artifactName('repository-config-scan'), 'trivy-config.json', { SchemaVersion: 2, Results: [] });
  writeArtifactJson(root, artifactName('repository-secret-proof'), 'secret-proof-summary.json', {
    testedGitSha: sha,
    trivyVersion: SECURITY_POLICY.tools.trivy,
    offlineSecretOnlyScan: 'success',
    expectedRuleId: SECURITY_POLICY.secretProof.expectedRuleId,
    expectedSeverity: SECURITY_POLICY.secretProof.expectedSeverity,
    findingTarget: SECURITY_POLICY.secretProof.expectedTarget,
    findingCount: SECURITY_POLICY.secretProof.expectedFindingCount,
    cleanControl: 'passed',
    independentOfflineMavenFailure: 'passed',
  });
  const kafkaImageIdDigest = kafkaArchiveFixture.configDigest;
  const kafkaManifestDigest = kafkaArchiveFixture.manifestDigest;
  const kafkaConfigDigest = kafkaArchiveFixture.configDigest;
  const kafkaArchiveSha256 = kafkaArchiveFixture.archiveSha256;
  const kafkaConsumers = SECURITY_POLICY.platformGate.kafkaImageConsumers.map((job) => ({
    job,
    consumerRunAttempt: '2',
    producerArtifactId: '987654',
    producerRunAttempt: '2',
    imageIdDigest: kafkaImageIdDigest,
    manifestDigest: kafkaManifestDigest,
    configDigest: kafkaConfigDigest,
    ociArchiveSha256: kafkaArchiveSha256,
  }));
  writeArtifactJson(root, artifactName('kafka-image-consumers'), 'kafka-image-consumers.json', {
    schemaVersion: 2,
    outcome: 'success',
    testedGitSha: sha,
    runId: '12345',
    runAttempt: '2',
    producerArtifactId: '987654',
    producerRunAttempt: '2',
    imagePlatform: SECURITY_POLICY.platforms.image,
    imageRef: kafkaImageEntry.imageRef,
    imageIdDigest: kafkaImageIdDigest,
    dockerImageIdKind: 'config-digest',
    buildxManifestDigest: kafkaManifestDigest,
    buildxConfigDigest: kafkaConfigDigest,
    ociArchiveSha256: kafkaArchiveSha256,
    consumerCount: kafkaConsumers.length,
    consumers: kafkaConsumers,
    runtimeEvidenceJobs: SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs,
    runtimeConsumerCount: SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs.length,
    runtimeConsumers: SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs.map((job) => ({
      job,
      producerArtifactId: '987654',
      producerRunAttempt: '2',
      imageIdDigest: kafkaImageIdDigest,
      manifestDigest: kafkaManifestDigest,
      configDigest: kafkaConfigDigest,
      ociArchiveSha256: kafkaArchiveSha256,
      brokerImageId: kafkaImageIdDigest,
      initializerImageId: kafkaImageIdDigest,
    })),
  });
  const repositoryReport = trivyReport('repository source');
  const mavenReport = trivyReport('resolved Maven source');
  const combinedReport = {
    SchemaVersion: 2,
    Trivy: { Version: SECURITY_POLICY.tools.trivy },
    ArtifactName: 'fraud-detection-platform repository and resolved Maven artifacts',
    ArtifactType: 'filesystem',
    Results: [...repositoryReport.Results, ...mavenReport.Results],
  };
  const combinedBytes = `${JSON.stringify(combinedReport, null, 2)}\n`;
  const reportSummary = {
    trivyVersion: SECURITY_POLICY.tools.trivy,
    policy: {
      blockingSeverities: [...SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities],
      visibleSeverities: [...SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities],
    },
    decision: 'PASS',
    countsBySeverity: Object.fromEntries(SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.map((severity) => [severity, 0])),
    totalVulnerabilities: 0,
    blockingVulnerabilities: 0,
    sources: [
      sourceSummary('repository', repositoryReport),
      sourceSummary('resolved-maven-artifacts', mavenReport),
    ],
    combinedReportSha256: createHash('sha256').update(combinedBytes).digest('hex'),
  };
  writeArtifactJson(root, artifactName('repository-vulnerability-evidence'), 'repository.json', repositoryReport);
  writeArtifactJson(root, artifactName('repository-vulnerability-evidence'), 'resolved-maven.json', mavenReport);
  writeArtifactJson(root, artifactName('repository-vulnerability-evidence'), 'summary.json', reportSummary);
  writeArtifactText(root, artifactName('repository-vulnerability-evidence'), 'combined.json', combinedBytes);
  for (const file of SECURITY_POLICY.platformGate.requiredFiles.sbomDocuments) {
    writeArtifactJson(root, artifactName('resolved-cyclonedx-sbom'), file, { bomFormat: 'CycloneDX' });
  }
  const mavenPurl = 'pkg:maven/example/locked-package@1.0.0';
  const pluginPurl = 'pkg:maven/example/build-plugin@2.0.0';
  const mavenSbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    version: 1,
    metadata: { component: { name: 'resolved-maven-fixture', type: 'application' } },
    components: [{
      name: 'locked-package', type: 'library', version: '1.0.0', purl: mavenPurl, 'bom-ref': mavenPurl,
    }],
  };
  const mavenSbomContents = `${JSON.stringify(mavenSbom)}\n`;
  writeArtifactText(root, artifactName('resolved-cyclonedx-sbom'), 'maven-resolved.cdx.json', mavenSbomContents);
  writeArtifactJson(root, artifactName('resolved-cyclonedx-sbom'), 'sbom-manifest.json', {
    testedGitSha: sha,
    files: [{
      path: 'target/sbom/maven-resolved.cdx.json',
      ecosystem: 'maven',
      sha256: createHash('sha256').update(mavenSbomContents).digest('hex'),
      componentCount: 1,
      componentPackageUrls: [mavenPurl],
    }],
    mavenSbomComponentCoordinates: [mavenCoordinateKey({
      groupId: 'example', artifactId: 'locked-package', version: '1.0.0', type: 'jar', classifier: '',
    })],
    mavenModulePoms: [{ path: 'alert-service/pom.xml', artifactId: 'alert-service' }],
    mavenDependencyTrees: [{ path: 'alert-service/target/maven-dependency-tree.json' }],
    mavenDependencyOccurrences: [{ groupId: 'example', artifactId: 'locked-package', version: '1.0.0' }],
    mavenBuildPluginResolutions: [{
      path: 'alert-service/target/maven-plugin-dependencies.txt',
      plugins: [{ dependencies: [{
        groupId: 'example', artifactId: 'build-plugin', version: '2.0.0', type: 'jar', classifier: '',
      }] }],
    }],
  });
  const inventoryCount = Object.values(IMAGE_SECURITY_INVENTORY.groups).flat().length;
  writeImageSummary(root, artifactName('image-scan-validation'), inventoryCount, {
    'backend-images': 'success', 'service-images': 'success', 'infrastructure-images': 'success',
  });
  writeImageSummary(root, artifactName('fdp-image-scan-validation'), 4, {
    fdp37: 'success', fdp38: 'success', fdp39: 'success',
  });
  for (const artifactName of imageArtifactNames) {
    for (const file of [
      SECURITY_POLICY.artifacts.imageEvidenceFiles.evidence,
      SECURITY_POLICY.artifacts.imageEvidenceFiles.dockerInspect,
      SECURITY_POLICY.artifacts.imageEvidenceFiles.dockerInspectAfterScan,
      SECURITY_POLICY.artifacts.imageEvidenceFiles.scanResult,
      SECURITY_POLICY.artifacts.imageEvidenceFiles.trivy,
      SECURITY_POLICY.artifacts.imageEvidenceFiles.trivyDatabaseMetadata,
      SECURITY_POLICY.artifacts.imageEvidenceFiles.rawSbom,
      SECURITY_POLICY.artifacts.imageEvidenceFiles.boundSbom,
    ]) {
      writeArtifactJson(root, artifactName, file, {});
    }
  }

  const imageEvidenceFiles = SECURITY_POLICY.artifacts.imageEvidenceFiles;
  writeArtifactJson(root, kafkaArtifactName, imageEvidenceFiles.evidence, {
    schemaVersion: SECURITY_POLICY.imageIdentity.evidenceSchemaVersion,
    testedGitSha: sha,
    workflowRunId: '12345',
    workflowRunAttempt: '2',
    imageRef: kafkaImageEntry.imageRef,
    imagePlatform: SECURITY_POLICY.platforms.image,
    imageIdDigest: kafkaImageIdDigest,
    dockerImageIdKind: 'config-digest',
    buildxDigest: kafkaManifestDigest,
    buildxConfigDigest: kafkaConfigDigest,
    buildxOciArchiveSha256: kafkaArchiveSha256,
    buildxActionDigest: kafkaManifestDigest,
    buildxOciIdentity: kafkaArchiveFixture.rawIdentityEvidence,
  });
  writeArtifactJson(root, kafkaArtifactName, imageEvidenceFiles.buildxMetadata, kafkaArchiveFixture.metadata);
  writeArtifactJson(root, kafkaArtifactName, imageEvidenceFiles.scanResult, {
    scannerInputImageId: kafkaImageIdDigest,
    testedGitSha: sha,
    workflowRunId: '12345',
    workflowRunAttempt: '2',
  });
  kafkaArchiveFixture.cleanup();

  const needs = Object.fromEntries(SECURITY_POLICY.platformGate.requiredProducerJobs.map((job) => [job, { result: 'success' }]));
  return {
    root,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
    input: {
      artifactDirectory: root,
      needs,
      testedGitSha: sha,
      prHeadSha: 'b'.repeat(40),
      prMergeSha: sha,
      runId: '12345',
      runAttempt: '2',
      kafkaProducerArtifactId: '987654',
      kafkaProducerAttempt: '2',
      repository: 'example/fraud-detection-platform',
      ref: 'refs/pull/157/merge',
      workflow: 'CI',
      eventName: 'pull_request',
    },
  };
}

test('rejects a Kafka summary that does not bind the exact producer artifact and attempt', () => {
  const fixture = createEvidenceFixture();
  try {
    const summaryPath = path.join(fixture.root, artifactName('kafka-image-consumers'), 'kafka-image-consumers.json');
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
    summary.producerRunAttempt = '1';
    fs.writeFileSync(summaryPath, `${JSON.stringify(summary)}\n`);
    const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('Shared Kafka consumer summary is incomplete')));
  } finally {
    fixture.cleanup();
  }
});

test('rejects a producer artifact from a previous workflow attempt and instructs a full rerun', () => {
  const fixture = createEvidenceFixture();
  try {
    const evidence = buildPlatformSecurityEvidence({
      ...fixture.input,
      testedGitSha: sha,
      kafkaProducerAttempt: '1',
    });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('re-run all jobs')));
  } finally {
    fixture.cleanup();
  }
});

function writeImageSummary(root, artifactName, count, requiredScanJobs) {
  writeArtifactJson(root, artifactName, 'validated-image-scan-summary.json', {
    schemaVersion: 2,
    outcome: 'success',
    testedGitSha: sha,
    runId: fixtureArtifactIdentity.runId,
    runAttempt: fixtureArtifactIdentity.runAttempt,
    expectedArtifactCount: count,
    artifactCount: count,
    requiredScanJobs,
  });
}

function writeArtifactJson(root, artifactName, fileName, value) {
  const directory = path.join(root, artifactName);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, fileName), `${JSON.stringify(value)}\n`);
}

function writeArtifactText(root, artifactName, fileName, contents) {
  const directory = path.join(root, artifactName);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, fileName), contents);
}

function trivyReport(source) {
  const isRepository = source === 'repository source';
  const artifactType = 'filesystem';
  const artifactName = isRepository ? '.' : 'target/security/home/.m2/repository';
  return {
    SchemaVersion: 2,
    Trivy: { Version: SECURITY_POLICY.tools.trivy },
    ArtifactName: artifactName,
    ArtifactType: artifactType,
    ...(isRepository ? { Metadata: {
      RepoURL: 'https://github.com/example/fraud-detection-platform',
      Commit: sha,
    } } : {}),
    Results: [{
      Target: isRepository ? 'analyst-console-ui/package-lock.json' : 'target/security/home/.m2/repository/example/locked-package/1.0/locked-package-1.0.jar',
      Packages: [{
        Name: 'locked-package',
        Version: '1.0.0',
        Identifier: { PURL: 'pkg:maven/example/locked-package@1.0.0' },
      }, ...(!isRepository ? [{
        Name: 'build-plugin',
        Version: '2.0.0',
        Identifier: { PURL: 'pkg:maven/example/build-plugin@2.0.0' },
      }] : [])],
      Vulnerabilities: [],
    }],
  };
}

function sourceSummary(name, report) {
  return {
    name,
    artifactName: report.ArtifactName,
    artifactType: report.ArtifactType,
    targetCount: report.Results.length,
    packageCount: report.Results.reduce((count, result) => count + result.Packages.length, 0),
    vulnerabilityCount: report.Results.reduce((count, result) => count + (result.Vulnerabilities?.length ?? 0), 0),
    reportSha256: createHash('sha256').update(JSON.stringify(report)).digest('hex'),
  };
}
