import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SECURITY_POLICY, evaluateVulnerabilityPolicy } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY, imageEntry } from '../config/image-inventory.mjs';
import { mavenCoordinateKey } from '../sbom/maven-sbom-inventory.mjs';
import { createOciImageArchive } from './oci-image-archive.test-support.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';
import { createArtifactSelectorDocument } from './create-workflow-artifact-selectors.mjs';
import { buildPlatformSecurityEvidence } from './write-platform-security-evidence.mjs';
import { defaultRequirementsPath, parseLockedPackages } from '../sbom/run-pip-audit.mjs';
import { combineAndEvaluateTrivyReports, REPOSITORY_TRIVY_DATABASE_FILES, verifyRepositoryTrivyDatabases } from '../scanners/trivy-vulnerability-report.mjs';

const npmLock = JSON.parse(fs.readFileSync(new URL('../../../analyst-console-ui/package-lock.json', import.meta.url), 'utf8'));
const sbomNpmLock = JSON.parse(fs.readFileSync(new URL('../sbom/npm-sbom-tools/package-lock.json', import.meta.url), 'utf8'));
const scannedAt = '2026-12-01T10:00:00Z';

const sha = 'a'.repeat(40);
const fixtureArtifactIdentity = { runId: '12345', runAttempt: '2', testedGitSha: sha };
const artifactName = (base) => buildWorkflowArtifactName(base, fixtureArtifactIdentity);

function effectivePlatformSelections({ attemptFor = () => fixtureArtifactIdentity.runAttempt, missingBases = [] } = {}) {
  return new Map(createArtifactSelectorDocument('platform').selectors.flatMap((selector, index) => {
    if (missingBases.includes(selector.artifactBase)) return [];
    const producerAttempt = String(attemptFor(selector.artifactBase));
    return [[selector.artifactBase, {
      ...selector,
      artifactName: buildWorkflowArtifactName(selector.artifactBase, {
        runId: fixtureArtifactIdentity.runId, runAttempt: producerAttempt, testedGitSha: sha,
      }),
      artifactId: selector.artifactBase === 'kafka-test-image' ? '987654' : String(1000 + index),
      producerJobRunId: String(2000 + index),
      producerAttempt,
    }]];
  }));
}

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
    assert.equal(evidence.resolvedMavenPackageCoverage.resolvedJarPackageCount, 2);
    assert.equal(evidence.resolvedMavenPackageCoverage.scannedJarPackageCount, 2);
    assert.equal(evidence.resolvedMavenPackageCoverage.coveredJarPackageCount, 2);
    assert.deepEqual(evidence.resolvedMavenPackageCoverage.missingJarCoordinates, []);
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

test('rejects dependency reports with forged finding counts', () => {
  const fixture = createEvidenceFixture();
  try {
    const npmPath = path.join(fixture.root, artifactName('npm-audit'), 'npm-audit.json');
    const npm = JSON.parse(fs.readFileSync(npmPath, 'utf8'));
    npm.metadata.vulnerabilities.high = 1;
    npm.metadata.vulnerabilities.total = 1;
    fs.writeFileSync(npmPath, `${JSON.stringify(npm)}\n`);
    const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('npm audit report vulnerability counts disagree')));
  } finally {
    fixture.cleanup();
  }
});

for (const mode of ['report-only', 'enforce']) {
  test(`keeps security and functional workflow failures blocking in ${mode}`, () => {
    const fixture = createEvidenceFixture(mode);
    try {
      const baseline = buildPlatformSecurityEvidence(fixture.input, mode);
      assert.equal(baseline.finalDecision, 'PASS', baseline.failures.join('\n'));
      assert.equal(baseline.vulnerabilityEvidence.vulnerabilityStatus, 'CLEAN');
      for (const job of ['compose-ci', 'backend']) {
        assert.ok(Object.hasOwn(fixture.input.needs, job));
        const needs = { ...fixture.input.needs, [job]: { result: 'failure' } };
        const evidence = buildPlatformSecurityEvidence({ ...fixture.input, needs }, mode);
        assert.equal(evidence.finalDecision, 'FAIL');
        assert.ok(evidence.failures.some((failure) => failure.includes(`${job} completed with failure`)));
      }
      writeArtifactJson(fixture.root, artifactName('repository-config-scan'), 'trivy-config.json', {
        SchemaVersion: 2,
        Results: [{ Target: 'Dockerfile', Misconfigurations: [{ ID: 'DS-0002', Status: 'FAIL', Severity: 'HIGH' }] }],
      });
      const withFinding = buildPlatformSecurityEvidence(fixture.input, mode);
      assert.equal(withFinding.finalDecision, 'FAIL');
      assert.ok(withFinding.failures.includes('Repository configuration report contains blocking misconfigurations.'));
    } finally {
      fixture.cleanup();
    }
  });

  test(`rejects stale Maven database metadata and a mismatched producer mode in ${mode}`, () => {
    const fixture = createEvidenceFixture(mode);
    try {
      const report = path.join(fixture.root, artifactName('image-scan-validation'), 'validated-image-scan-summary.json');
      const forged = JSON.parse(fs.readFileSync(report, 'utf8'));
      forged.enforcementMode = mode === 'report-only' ? 'enforce' : 'report-only';
      fs.writeFileSync(report, JSON.stringify(forged));
      const file = path.join(fixture.root, artifactName('repository-vulnerability-evidence'), 'resolved-maven-java-db-metadata.json');
      const database = JSON.parse(fs.readFileSync(file, 'utf8'));
      database.NextUpdate = '2026-12-01T09:30:00Z';
      fs.writeFileSync(file, JSON.stringify(database));
      const evidence = buildPlatformSecurityEvidence(fixture.input, mode);
      assert.equal(evidence.finalDecision, 'FAIL');
      assert.equal(evidence.vulnerabilityEvidence.executionDecision, 'FAIL');
      assert.ok(evidence.failures.some((failure) => failure.includes('resolved-maven-java-db-metadata.json') && failure.includes('was not current')));
      assert.ok(evidence.failures.some((failure) => failure.includes('image-scan-validation') && failure.includes('complete successful image evidence')));
    } finally {
      fixture.cleanup();
    }
  });

  test(`rejects JSON null in a required audit artifact in ${mode}`, () => {
    const fixture = createEvidenceFixture(mode);
    try {
      writeArtifactJson(fixture.root, artifactName('npm-audit'), 'npm-audit.json', null);
      const evidence = buildPlatformSecurityEvidence(fixture.input, mode);
      assert.equal(evidence.finalDecision, 'FAIL');
      assert.ok(evidence.failures.some((failure) => failure.includes('npm audit report is malformed JSON')));
    } finally {
      fixture.cleanup();
    }
  });
}

test('reports genuine dependency findings in report-only and blocks them in enforce', () => {
  for (const [mode, decision] of [['report-only', 'PASS'], ['enforce', 'FAIL']]) {
    const repositoryFindings = ['HIGH', 'CRITICAL'].map((Severity) => ({
      Severity, VulnerabilityID: `TEST-${Severity}`, PkgName: 'locked-package', InstalledVersion: '1.0.0',
    }));
    const fixture = createEvidenceFixture(mode, repositoryFindings);
    try {
      const npmPath = path.join(fixture.root, artifactName('npm-audit'), 'npm-audit.json');
      const npm = JSON.parse(fs.readFileSync(npmPath, 'utf8'));
      const node = Object.keys(npmLock.packages).find((key) => key.startsWith('node_modules/'));
      const name = node.split('node_modules/').at(-1);
      npm.vulnerabilities[name] = {
        name, severity: 'high', range: '*', nodes: [node],
        via: [{ source: 123, severity: 'high', url: 'https://example.test/advisory' }],
      };
      npm.metadata.vulnerabilities.high = 1;
      npm.metadata.vulnerabilities.total = 1;
      fs.writeFileSync(npmPath, `${JSON.stringify(npm)}\n`);
      const evidence = buildPlatformSecurityEvidence({ ...fixture.input, testedGitSha: sha }, mode);
      assert.equal(evidence.finalDecision, decision, evidence.failures.join('\n'));
      assert.equal(evidence.vulnerabilityEvidence.reports.npm.vulnerabilities.high, 1);
      assert.equal(evidence.vulnerabilityEvidence.reports.npm.executionDecision, 'PASS');
      assert.equal(evidence.vulnerabilityEvidence.reports.repository.blockingVulnerabilities, 2);
      assert.equal(evidence.vulnerabilityEvidence.reports.repository.executionDecision, 'PASS');
      assert.equal(evidence.vulnerabilityEvidence.vulnerabilityStatus, 'FINDINGS_PRESENT');
    } finally {
      fixture.cleanup();
    }
  }
});

for (const withFindings of [false, true]) {
  test(`marks incomplete vulnerability evidence invalid with findings=${withFindings}`, () => {
    const findings = withFindings
      ? [{ Severity: 'HIGH', VulnerabilityID: 'TEST-HIGH', PkgName: 'locked-package', InstalledVersion: '1.0.0' }]
      : [];
    const fixture = createEvidenceFixture('report-only', findings);
    try {
      const npmArtifact = path.join(fixture.root, artifactName('npm-audit'), 'npm-audit.json');
      fs.unlinkSync(npmArtifact);
      const evidence = buildPlatformSecurityEvidence(fixture.input, 'report-only');
      assert.equal(evidence.vulnerabilityEvidence.executionDecision, 'FAIL');
      assert.equal(evidence.vulnerabilityEvidence.vulnerabilityStatus, 'INVALID');
      assert.equal(evidence.vulnerabilityEvidence.reports.repository.blockingVulnerabilities, findings.length);
      assert.equal(evidence.securityEvidenceStatus, 'FAIL');
    } finally {
      fixture.cleanup();
    }
  });
}

function createEvidenceFixture(enforcementMode = SECURITY_POLICY.vulnerabilityPolicy.mode, repositoryFindings = []) {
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
  const inventoryImageNames = Object.values(IMAGE_SECURITY_INVENTORY.groups).flat().map((entry) => artifactName(entry.artifactName));
  const historicalImageNames = SECURITY_POLICY.platformGate.historicalImageArtifacts.map(artifactName);
  const imageArtifactNames = [...inventoryImageNames, ...historicalImageNames];
  const cleanDisposition = evaluateVulnerabilityPolicy({ findingCount: 0, thresholdCount: 0, enforcementMode });
  for (const name of [...requiredArtifactNames, ...imageArtifactNames]) fs.mkdirSync(path.join(root, name), { recursive: true });

  writeArtifactJson(root, artifactName('npm-audit'), 'npm-audit.json', cleanNpmReport(npmLock));
  writeArtifactJson(root, artifactName('pip-audit'), 'pip-audit.json', {
    dependencies: parseLockedPackages(fs.readFileSync(defaultRequirementsPath, 'utf8'))
      .map((pkg) => ({ ...pkg, vulns: [] })),
    fixes: [],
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
  repositoryReport.Results[0].Vulnerabilities = repositoryFindings;
  const { combinedReport, summary: reportSummary } = combineAndEvaluateTrivyReports(
    repositoryReport, mavenReport, { repository: 'example/fraud-detection-platform', testedGitSha: sha }, enforcementMode,
  );
  const combinedBytes = `${JSON.stringify(combinedReport, null, 2)}\n`;
  reportSummary.combinedReportSha256 = createHash('sha256').update(combinedBytes).digest('hex');
  reportSummary.databases = verifyRepositoryTrivyDatabases({ repository: repositoryReport, maven: mavenReport }, (file) => {
    const raw = Buffer.from(`${JSON.stringify({
      Version: REPOSITORY_TRIVY_DATABASE_FILES[file].schemaVersion,
      UpdatedAt: '2026-12-01T05:00:00Z', NextUpdate: '2026-12-02T05:00:00Z', DownloadedAt: '2026-12-01T09:00:00Z',
    })}\n`);
    writeArtifactText(root, artifactName('repository-vulnerability-evidence'), file, raw);
    return raw;
  });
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
  const sbomAudits = {
    npmSbomToolchain: ['npm-sbom-toolchain-audit.json', cleanNpmReport(sbomNpmLock)],
  };
  for (const [name, file, lock] of [
    ['pythonSbomToolchain', 'cyclonedx-python-toolchain-audit.json', 'cyclonedx-bom-requirements.txt'],
    ['pipAuditToolchain', 'pip-audit-toolchain-audit.json', 'pip-audit-requirements.txt'],
  ]) {
    const packages = parseLockedPackages(fs.readFileSync(new URL(`../config/${lock}`, import.meta.url), 'utf8'));
    sbomAudits[name] = [file, { dependencies: packages.map((pkg) => ({ ...pkg, vulns: [] })), fixes: [] }];
  }
  const auditManifest = Object.fromEntries(Object.entries(sbomAudits).map(([name, [file, report]]) => {
    const contents = `${JSON.stringify(report)}\n`;
    writeArtifactText(root, artifactName('resolved-cyclonedx-sbom'), file, contents);
    return [name, { auditReport: {
      path: `target/sbom/${file}`,
      sha256: createHash('sha256').update(contents).digest('hex'),
      vulnerabilities: report.metadata?.vulnerabilities ?? 0,
      ...cleanDisposition,
    } }];
  }));
  writeArtifactJson(root, artifactName('resolved-cyclonedx-sbom'), 'sbom-manifest.json', {
    testedGitSha: sha,
    ...auditManifest,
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
  const imageReport = (name) => ({
    artifactName: name,
    testedGitSha: sha,
    ...cleanDisposition,
    severityCounts: Object.fromEntries(SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.map((severity) => [severity, 0])),
    blockingCounts: Object.fromEntries(SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.map((severity) => [severity, 0])),
  });
  writeImageSummary(root, artifactName('image-scan-validation'), inventoryImageNames.map(imageReport), enforcementMode, {
    'backend-images': 'success', 'service-images': 'success', 'infrastructure-images': 'success',
  });
  writeImageSummary(root, artifactName('fdp-image-scan-validation'), historicalImageNames.map(imageReport), enforcementMode, {
    fdp37: 'success', fdp38: 'success', fdp39: 'success',
  });
  for (const artifactName of imageArtifactNames) {
    writeArtifactJson(root, artifactName, SECURITY_POLICY.artifacts.imageEvidenceFiles.policyDecision, imageReport(artifactName));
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

test('rejects a prior-attempt producer when no authenticated artifact selection is provided', () => {
  const fixture = createEvidenceFixture();
  try {
    const evidence = buildPlatformSecurityEvidence({
      ...fixture.input,
      testedGitSha: sha,
      kafkaProducerAttempt: '1',
    });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes('different workflow run attempt')));
  } finally {
    fixture.cleanup();
  }
});

test('accepts a prior-attempt Kafka producer only when its exact ID and effective attempt are selected', () => {
  const fixture = createEvidenceFixture();
  try {
    const kafkaAttempts = new Map();
    SECURITY_POLICY.platformGate.kafkaImageConsumers.forEach((job, index) => {
      kafkaAttempts.set(`${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-${job}`, String(index % 2 + 1));
    });
    SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs.forEach((job, index) => {
      kafkaAttempts.set(`${SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix}-${job}`, String(index % 2 + 1));
    });
    const kafkaProducerArtifactId = fixture.input.kafkaProducerArtifactId;
    const effectiveArtifactSelections = effectivePlatformSelections({
      attemptFor: (base) => base === 'kafka-test-image' ? '1' : kafkaAttempts.get(base) ?? fixtureArtifactIdentity.runAttempt,
    });
    const kafkaArtifact = path.join(fixture.root, artifactName('kafka-image-consumers'), 'kafka-image-consumers.json');
    const summary = JSON.parse(fs.readFileSync(kafkaArtifact, 'utf8'));
    summary.producerRunAttempt = '1';
    for (const consumer of summary.consumers) {
      consumer.producerRunAttempt = '1';
      consumer.consumerRunAttempt = kafkaAttempts.get(`${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-${consumer.job}`);
    }
    for (const consumer of summary.runtimeConsumers) {
      consumer.producerRunAttempt = '1';
      consumer.runtimeJobAttempt = kafkaAttempts.get(`${SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix}-${consumer.job}`);
    }
    fs.writeFileSync(kafkaArtifact, `${JSON.stringify(summary)}\n`);

    const evidence = buildPlatformSecurityEvidence({
      ...fixture.input,
      testedGitSha: sha,
      runAttempt: '3',
      kafkaProducerAttempt: '1',
      effectiveArtifactSelections,
    });
    assert.equal(evidence.finalDecision, 'PASS', evidence.failures.join('\n'));
    assert.equal(evidence.run.attempt, 3);

    const contradictoryConsumer = structuredClone(summary);
    contradictoryConsumer.consumers[0].consumerRunAttempt = '3';
    fs.writeFileSync(kafkaArtifact, `${JSON.stringify(contradictoryConsumer)}\n`);
    const consumerMismatch = buildPlatformSecurityEvidence({
      ...fixture.input, testedGitSha: sha, runAttempt: '3', kafkaProducerAttempt: '1', effectiveArtifactSelections,
    });
    assert.equal(consumerMismatch.finalDecision, 'FAIL');
    assert.ok(consumerMismatch.failures.some((failure) => failure.includes('Kafka consumer does not match')));

    const contradictoryRuntime = structuredClone(summary);
    contradictoryRuntime.runtimeConsumers[0].runtimeJobAttempt = '3';
    fs.writeFileSync(kafkaArtifact, `${JSON.stringify(contradictoryRuntime)}\n`);
    const runtimeMismatch = buildPlatformSecurityEvidence({
      ...fixture.input, testedGitSha: sha, runAttempt: '3', kafkaProducerAttempt: '1', effectiveArtifactSelections,
    });
    assert.equal(runtimeMismatch.finalDecision, 'FAIL');
    assert.ok(runtimeMismatch.failures.some((failure) => failure.includes('Kafka runtime consumer does not match')));

    fs.writeFileSync(kafkaArtifact, `${JSON.stringify(summary)}\n`);
    const rejected = buildPlatformSecurityEvidence({
      ...fixture.input,
      testedGitSha: sha,
      runAttempt: '3',
      kafkaProducerArtifactId: '987655',
      kafkaProducerAttempt: '1',
      effectiveArtifactSelections,
    });
    assert.equal(rejected.finalDecision, 'FAIL');
    assert.ok(rejected.failures.some((failure) => failure.includes('authenticated effective producer selection')));
  } finally {
    fixture.cleanup();
  }
});

test('rejects a missing authenticated Kafka consumer metadata selector instead of using the gate attempt', () => {
  const fixture = createEvidenceFixture();
  try {
    const missingBase = `${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-backend`;
    const evidence = buildPlatformSecurityEvidence({
      ...fixture.input,
      testedGitSha: sha,
      runAttempt: '3',
      effectiveArtifactSelections: effectivePlatformSelections({
        attemptFor: () => '2', missingBases: [missingBase],
      }),
    });
    assert.equal(evidence.finalDecision, 'FAIL');
    assert.ok(evidence.failures.some((failure) => failure.includes(`Required Kafka execution ${missingBase}`)));
    assert.ok(evidence.failures.some((failure) => failure.includes(`Required producer ${missingBase} has no authenticated effective execution selection`)));
  } finally {
    fixture.cleanup();
  }
});

function writeImageSummary(root, artifactName, artifacts, enforcementMode, requiredScanJobs) {
  writeArtifactJson(root, artifactName, 'validated-image-scan-summary.json', {
    schemaVersion: 2,
    outcome: 'success',
    testedGitSha: sha,
    runId: fixtureArtifactIdentity.runId,
    runAttempt: fixtureArtifactIdentity.runAttempt,
    expectedArtifactCount: artifacts.length,
    artifactCount: artifacts.length,
    enforcementMode,
    artifacts,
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
    CreatedAt: scannedAt,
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

function cleanNpmReport(lockfile) {
  return {
    auditReportVersion: 2,
    vulnerabilities: {},
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 },
      dependencies: { total: Object.keys(lockfile.packages).length - 1 },
    },
  };
}
