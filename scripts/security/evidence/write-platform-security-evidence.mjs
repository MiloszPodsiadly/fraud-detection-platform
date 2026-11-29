#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY } from '../config/image-inventory.mjs';
import { validateTrivyVulnerabilityReport } from '../scanners/trivy-vulnerability-report.mjs';
import { mavenCoordinateFromPurl, verifyMavenTrivyPackageCoverage } from '../sbom/maven-sbom-inventory.mjs';
import { verifyOciIdentityEvidence } from './oci-image-archive.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';

const POLICY_PATH = fileURLToPath(new URL('../config/security-policy.json', import.meta.url));
const INVENTORY_PATH = fileURLToPath(new URL('../config/image-security-inventory.json', import.meta.url));
const EVIDENCE_FILES = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const SHA_PATTERN = /^[a-f0-9]{40}$/;

export function buildPlatformSecurityEvidence({
  artifactDirectory,
  needs,
  testedGitSha,
  prHeadSha,
  prMergeSha = '',
  runId,
  runAttempt,
  kafkaProducerArtifactId,
  kafkaProducerAttempt,
  repository,
  ref,
  workflow,
  eventName,
  createdAt = new Date().toISOString(),
}) {
  const failures = [];
  const requiredJobs = SECURITY_POLICY.platformGate.requiredProducerJobs;
  const securityJobs = new Set(SECURITY_POLICY.platformGate.securityEvidenceJobs ?? []);
  const functionalJobs = new Set(SECURITY_POLICY.platformGate.functionalProofJobs ?? []);
  const functionalProducerFailures = [];
  const functionalOnlyProducerFailures = new Set();
  for (const job of [...securityJobs, ...functionalJobs]) {
    if (!requiredJobs.includes(job)) failures.push(`Platform gate domain references a non-required producer: ${job}.`);
  }
  if (!needs || typeof needs !== 'object' || Array.isArray(needs)) {
    failures.push('Producer outcomes are missing or malformed.');
    functionalProducerFailures.push('Producer outcomes are missing or malformed.');
    needs = {};
  }
  const actualJobs = Object.keys(needs);
  for (const job of requiredJobs) {
    const message = !Object.hasOwn(needs, job)
      ? `Required producer result is missing: ${job}.`
      : needs[job]?.result !== 'success'
        ? `Required producer ${job} completed with ${String(needs[job]?.result ?? 'malformed result')}.`
        : null;
    if (message) {
      failures.push(message);
      if (functionalJobs.has(job)) functionalProducerFailures.push(message);
      if (functionalJobs.has(job) && !securityJobs.has(job)) functionalOnlyProducerFailures.add(message);
    }
  }
  for (const job of actualJobs) {
    if (!requiredJobs.includes(job)) failures.push(`Unexpected producer result was supplied: ${job}.`);
  }

  if (!SHA_PATTERN.test(testedGitSha ?? '')) failures.push('Tested revision is not a full Git SHA.');
  if (!SHA_PATTERN.test(prHeadSha ?? '')) failures.push('PR head revision is not a full Git SHA.');
  if (prMergeSha && !SHA_PATTERN.test(prMergeSha)) failures.push('PR merge revision is malformed.');
  if (prMergeSha && prMergeSha !== testedGitSha) failures.push('Tested revision does not match the recorded PR merge revision.');
  if (!/^[1-9][0-9]*$/.test(String(runId ?? ''))) failures.push('Workflow run ID is missing or malformed.');
  if (!/^[1-9][0-9]*$/.test(String(runAttempt ?? ''))) failures.push('Workflow run attempt is missing or malformed.');
  if (!/^\d+$/.test(String(kafkaProducerArtifactId ?? ''))
    || !/^\d+$/.test(String(kafkaProducerAttempt ?? ''))) {
    failures.push('Exact Kafka producer artifact ID or producer attempt is missing or malformed.');
  } else if (String(kafkaProducerAttempt) !== String(runAttempt)) {
    failures.push('Kafka producer artifact belongs to a different workflow run attempt; re-run all jobs so the platform gate receives complete same-attempt evidence.');
  }
  if (typeof repository !== 'string' || !repository.includes('/')) failures.push('Repository identity is missing or malformed.');

  const root = path.resolve(artifactDirectory);
  const artifactNameForCurrentRun = (base) => {
    try {
      return buildWorkflowArtifactName(base, { runId, runAttempt, testedGitSha });
    } catch {
      return base;
    }
  };
  const artifactDirectories = new Map();
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const entryPath = path.join(root, entry.name);
      if (entry.isSymbolicLink()) {
        failures.push(`Downloaded evidence contains a symbolic link: ${entry.name}.`);
      } else if (entry.isDirectory()) {
        artifactDirectories.set(entry.name, entryPath);
      } else {
        failures.push(`Downloaded evidence contains an unexpected root file: ${entry.name}.`);
      }
    }
  } catch (error) {
    failures.push(`Downloaded evidence directory is unavailable: ${error.message}.`);
  }

  const requiredArtifactNames = SECURITY_POLICY.platformGate.requiredArtifactBases
    .map(artifactNameForCurrentRun);
  const imageArtifactNames = [
    ...Object.values(IMAGE_SECURITY_INVENTORY.groups).flat().map((entry) => artifactNameForCurrentRun(entry.artifactName)),
    ...SECURITY_POLICY.platformGate.historicalImageArtifacts.map(artifactNameForCurrentRun),
  ];
  for (const artifactName of [...requiredArtifactNames, ...imageArtifactNames]) {
    if (!artifactDirectories.has(artifactName)) failures.push(`Required same-run evidence artifact is missing: ${artifactName}.`);
  }

  const contractFiles = SECURITY_POLICY.platformGate.requiredFiles;
  const findFile = (artifactName, fileName) => {
    const directory = artifactDirectories.get(artifactName);
    return directory ? findNamedFile(directory, fileName, failures) : null;
  };
  const readArtifactJson = (artifactName, fileName, description) => {
    const file = findFile(artifactName, fileName);
    if (!file) {
      failures.push(`${description} is missing from ${artifactName}.`);
      return null;
    }
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      failures.push(`${description} is malformed JSON: ${error.message}.`);
      return null;
    }
  };

  const npmAudit = readArtifactJson(artifactNameForCurrentRun('npm-audit'), contractFiles.npmAudit, 'npm audit report');
  if (npmAudit) {
    const counts = npmAudit.metadata?.vulnerabilities;
    const levels = ['info', 'low', 'moderate', 'high', 'critical'];
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)
      || !Number.isInteger(counts.total) || levels.some((level) => !Number.isInteger(counts[level]) || counts[level] < 0)
      || counts.total !== levels.reduce((total, level) => total + counts[level], 0)) {
      failures.push('npm audit report has a malformed vulnerability summary.');
    } else if (SECURITY_POLICY.vulnerabilityPolicy.npmBlockingSeverities.some((severity) => counts[severity] > 0)) {
      const blockingFindings = SECURITY_POLICY.vulnerabilityPolicy.npmBlockingSeverities
        .map((severity) => `${counts[severity]} ${severity}`).join(' and ');
      failures.push(`npm audit report contains blocking vulnerabilities (${blockingFindings}).`);
    }
  }
  const pythonAudit = readArtifactJson(artifactNameForCurrentRun('pip-audit'), contractFiles.pythonAudit, 'pip-audit report');
  if (pythonAudit) {
    if (!Array.isArray(pythonAudit.dependencies) || pythonAudit.dependencies.length === 0 || !Array.isArray(pythonAudit.fixes)
      || pythonAudit.dependencies.some((dependency) => !dependency || typeof dependency.name !== 'string'
        || typeof dependency.version !== 'string' || !Array.isArray(dependency.vulns)
        || Object.hasOwn(dependency, 'skip_reason'))) {
      failures.push('pip-audit report has an unsupported or incomplete schema.');
    } else {
      const vulnerabilityCount = pythonAudit.dependencies.reduce((count, dependency) => count + dependency.vulns.length, 0);
      if (vulnerabilityCount > 0) failures.push(`pip-audit report contains ${vulnerabilityCount} vulnerabilities.`);
    }
  }
  const repositoryConfig = readArtifactJson(
    artifactNameForCurrentRun('repository-config-scan'), contractFiles.repositoryConfig, 'repository configuration report',
  );
  if (repositoryConfig && (!Array.isArray(repositoryConfig.Results) || !Number.isInteger(repositoryConfig.SchemaVersion))) {
    failures.push('Repository configuration report has an unsupported Trivy JSON schema.');
  }
  const secretProof = readArtifactJson(artifactNameForCurrentRun('repository-secret-proof'), contractFiles.secretProof, 'safe secret proof summary');
  if (secretProof && (secretProof.testedGitSha !== testedGitSha
    || secretProof.trivyVersion !== SECURITY_POLICY.tools.trivy
    || secretProof.offlineSecretOnlyScan !== 'success'
    || secretProof.expectedRuleId !== SECURITY_POLICY.secretProof.expectedRuleId
    || secretProof.expectedSeverity !== SECURITY_POLICY.secretProof.expectedSeverity
    || secretProof.findingTarget !== SECURITY_POLICY.secretProof.expectedTarget
    || secretProof.findingCount !== SECURITY_POLICY.secretProof.expectedFindingCount
    || secretProof.cleanControl !== 'passed'
    || secretProof.independentOfflineMavenFailure !== 'passed')) {
    failures.push('Safe secret proof summary does not match the required revision and controls.');
  }

  const vulnerabilityArtifact = artifactNameForCurrentRun('repository-vulnerability-evidence');
  const vulnerabilityCombined = readArtifactJson(vulnerabilityArtifact, contractFiles.vulnerabilityCombined, 'combined Trivy vulnerability report');
  const vulnerabilitySummary = readArtifactJson(vulnerabilityArtifact, contractFiles.vulnerabilitySummary, 'Trivy vulnerability decision summary');
  const repositoryReport = readArtifactJson(vulnerabilityArtifact, contractFiles.vulnerabilityRepositoryReport, 'repository Trivy source report');
  const mavenReport = readArtifactJson(vulnerabilityArtifact, contractFiles.vulnerabilityMavenReport, 'resolved Maven Trivy source report');
  const sbomArtifact = artifactNameForCurrentRun('resolved-cyclonedx-sbom');
  let mavenPackageCoverage = null;
  let trivySourcesValid = false;
  if (repositoryReport && mavenReport && vulnerabilityCombined) {
    try {
      validateTrivyVulnerabilityReport(repositoryReport, 'repository', { repository, testedGitSha });
      validateTrivyVulnerabilityReport(mavenReport, 'resolved Maven artifact');
      validateTrivyVulnerabilityReport(vulnerabilityCombined, 'combined');
      trivySourcesValid = true;
      const expectedResults = [...repositoryReport.Results, ...mavenReport.Results];
      if (JSON.stringify(vulnerabilityCombined.Results) !== JSON.stringify(expectedResults)) {
        failures.push('Combined Trivy vulnerability report does not contain the complete repository and Maven source results.');
      }
    } catch (error) {
      failures.push(`Trivy vulnerability source report failed validation: ${error.message}.`);
    }
  }
  if (vulnerabilitySummary && (vulnerabilitySummary.decision !== 'PASS'
    || vulnerabilitySummary.trivyVersion !== SECURITY_POLICY.tools.trivy
    || vulnerabilitySummary.blockingVulnerabilities !== 0)) {
    failures.push('Repository vulnerability evidence does not record a clean blocking policy decision.');
  }
  if (vulnerabilityCombined && (vulnerabilityCombined.Trivy?.Version !== SECURITY_POLICY.tools.trivy
    || !Array.isArray(vulnerabilityCombined.Results) || vulnerabilityCombined.Results.length === 0)) {
    failures.push('Combined Trivy vulnerability report is incomplete or uses another scanner version.');
  }
  if (vulnerabilityCombined && vulnerabilitySummary) {
    const combinedPath = findFile(vulnerabilityArtifact, contractFiles.vulnerabilityCombined);
    if (combinedPath && vulnerabilitySummary.combinedReportSha256 !== hashFile(combinedPath)) {
      failures.push('Trivy vulnerability summary hash does not match the combined report bytes.');
    }
    if (trivySourcesValid) {
      const expectedSources = [
        ['repository', repositoryReport],
        ['resolved-maven-artifacts', mavenReport],
      ];
      const sources = vulnerabilitySummary.sources;
      if (!Array.isArray(sources) || sources.length !== expectedSources.length) {
        failures.push('Trivy vulnerability summary does not describe both source reports.');
      } else {
        for (const [index, [name, report]] of expectedSources.entries()) {
          const source = sources[index];
          const expectedHash = createHash('sha256').update(JSON.stringify(report)).digest('hex');
          const packageCount = report.Results.reduce((count, result) => count + result.Packages.length, 0);
          const vulnerabilityCount = report.Results.reduce((count, result) => count + (result.Vulnerabilities?.length ?? 0), 0);
          if (source?.name !== name || source.artifactName !== report.ArtifactName
            || source.targetCount !== report.Results.length || source.packageCount !== packageCount
            || source.vulnerabilityCount !== vulnerabilityCount || source.reportSha256 !== expectedHash) {
            failures.push(`Trivy vulnerability summary does not match its ${name} source report.`);
          }
        }
      }
      if (Array.isArray(vulnerabilityCombined.Results)) {
        const counts = Object.fromEntries(SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.map((severity) => [severity, 0]));
        for (const result of [...repositoryReport.Results, ...mavenReport.Results]) {
          for (const finding of result.Vulnerabilities ?? []) counts[finding.Severity] += 1;
        }
        const summarizedCounts = vulnerabilitySummary.countsBySeverity;
        if (!summarizedCounts || JSON.stringify(summarizedCounts) !== JSON.stringify(counts)
          || vulnerabilitySummary.totalVulnerabilities !== Object.values(counts).reduce((total, count) => total + count, 0)
          || vulnerabilitySummary.blockingVulnerabilities !== SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities
            .reduce((total, severity) => total + counts[severity], 0)) {
          failures.push('Trivy vulnerability summary counts do not match the raw source reports.');
        }
      }
    }
  }

  if (trivySourcesValid) {
    const mavenSbom = readArtifactJson(sbomArtifact, 'maven-resolved.cdx.json', 'resolved Maven CycloneDX SBOM');
    const sbomManifest = readArtifactJson(sbomArtifact, 'sbom-manifest.json', 'resolved SBOM inventory manifest');
    if (mavenSbom && sbomManifest) {
      try {
        const sbomPath = findFile(sbomArtifact, 'maven-resolved.cdx.json');
        const manifestMavenEntry = Array.isArray(sbomManifest.files)
          ? sbomManifest.files.find((entry) => entry?.ecosystem === 'maven')
          : null;
        const sbomPurls = flattenComponentPurls(mavenSbom.components);
        const sortedSbomPurls = [...sbomPurls].sort();
        if (mavenSbom.bomFormat !== 'CycloneDX' || mavenSbom.specVersion !== '1.6'
          || !Array.isArray(mavenSbom.components) || sbomPurls.length === 0
          || sbomManifest.testedGitSha !== testedGitSha
          || !manifestMavenEntry || manifestMavenEntry.path !== 'target/sbom/maven-resolved.cdx.json'
          || manifestMavenEntry.sha256 !== hashFile(sbomPath)
          || manifestMavenEntry.componentCount !== sbomPurls.length
          || JSON.stringify(manifestMavenEntry.componentPackageUrls) !== JSON.stringify(sortedSbomPurls)) {
          throw new Error('Maven SBOM content does not match its same-run resolved inventory manifest.');
        }
        const sbomCoordinates = [...new Set(sbomPurls.map((purl) => mavenCoordinateFromPurl(purl, 'Resolved Maven SBOM')))].sort();
        if (!Array.isArray(sbomManifest.mavenSbomComponentCoordinates)
          || JSON.stringify(sbomManifest.mavenSbomComponentCoordinates) !== JSON.stringify(sbomCoordinates)) {
          throw new Error('Maven SBOM coordinates do not match the resolved dependency inventory.');
        }
        const moduleCount = Array.isArray(sbomManifest.mavenModulePoms) ? sbomManifest.mavenModulePoms.length : 0;
        const pluginResolutions = sbomManifest.mavenBuildPluginResolutions;
        if (moduleCount === 0 || !Array.isArray(sbomManifest.mavenDependencyTrees)
          || sbomManifest.mavenDependencyTrees.length !== moduleCount
          || !Array.isArray(pluginResolutions) || pluginResolutions.length !== moduleCount
          || !Array.isArray(sbomManifest.mavenDependencyOccurrences)
          || sbomManifest.mavenDependencyOccurrences.length === 0) {
          throw new Error('Resolved Maven dependency or plugin inventory is incomplete.');
        }
        for (const resolution of pluginResolutions) {
          if (!Array.isArray(resolution?.plugins) || resolution.plugins.length === 0
            || resolution.plugins.some((plugin) => !Array.isArray(plugin.dependencies) || plugin.dependencies.length === 0)) {
            throw new Error('Resolved Maven build-plugin inventory is incomplete.');
          }
        }
        const scannedMavenPurls = mavenReport.Results.flatMap((result) => result.Packages)
          .map((pkg) => pkg.Identifier?.PURL)
          .filter((purl) => typeof purl === 'string' && purl.startsWith('pkg:maven/'));
        mavenPackageCoverage = verifyMavenTrivyPackageCoverage(
          scannedMavenPurls,
          manifestMavenEntry.componentPackageUrls,
          pluginResolutions,
        );
      } catch (error) {
        failures.push(`Resolved Maven Trivy coverage verification failed: ${error.message}.`);
      }
    }
  }

  const kafkaConsumersArtifact = artifactNameForCurrentRun('kafka-image-consumers');
  const kafkaConsumersSummary = readArtifactJson(
    kafkaConsumersArtifact, contractFiles.kafkaImageConsumers, 'shared Kafka image consumer summary',
  );
  if (kafkaConsumersSummary) {
    const expectedConsumers = SECURITY_POLICY.platformGate.kafkaImageConsumers;
    const actualConsumers = Array.isArray(kafkaConsumersSummary.consumers)
      ? kafkaConsumersSummary.consumers.map((consumer) => consumer?.job)
      : [];
    if (kafkaConsumersSummary.schemaVersion !== 2 || kafkaConsumersSummary.outcome !== 'success'
      || kafkaConsumersSummary.testedGitSha !== testedGitSha
      || kafkaConsumersSummary.runId !== String(runId)
      || String(kafkaConsumersSummary.runAttempt) !== String(runAttempt)
      || String(kafkaConsumersSummary.producerArtifactId) !== String(kafkaProducerArtifactId)
      || String(kafkaConsumersSummary.producerRunAttempt) !== String(kafkaProducerAttempt)
      || kafkaConsumersSummary.imagePlatform !== SECURITY_POLICY.platforms.image
      || !/^sha256:[a-f0-9]{64}$/.test(kafkaConsumersSummary.imageIdDigest ?? '')
      || !SECURITY_POLICY.imageIdentity.dockerImageIdKinds.includes(kafkaConsumersSummary.dockerImageIdKind)
      || !/^sha256:[a-f0-9]{64}$/.test(kafkaConsumersSummary.buildxManifestDigest ?? '')
      || !/^sha256:[a-f0-9]{64}$/.test(kafkaConsumersSummary.buildxConfigDigest ?? '')
      || !/^[a-f0-9]{64}$/.test(kafkaConsumersSummary.ociArchiveSha256 ?? '')
      || kafkaConsumersSummary.consumerCount !== expectedConsumers.length
      || JSON.stringify(actualConsumers) !== JSON.stringify(expectedConsumers)) {
      failures.push('Shared Kafka consumer summary is incomplete or belongs to another image, revision, or run attempt.');
    } else if (kafkaConsumersSummary.consumers.some((consumer) =>
      consumer.producerArtifactId !== kafkaConsumersSummary.producerArtifactId
      || String(consumer.producerRunAttempt) !== String(kafkaConsumersSummary.producerRunAttempt)
      || String(consumer.consumerRunAttempt) !== String(runAttempt)
      || consumer.imageIdDigest !== kafkaConsumersSummary.imageIdDigest
      || consumer.manifestDigest !== kafkaConsumersSummary.buildxManifestDigest
      || consumer.configDigest !== kafkaConsumersSummary.buildxConfigDigest
      || consumer.ociArchiveSha256 !== kafkaConsumersSummary.ociArchiveSha256)) {
      failures.push('A Kafka consumer does not match the aggregated producer image identity.');
    }
    const runtimeJobs = SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs;
    const runtimeConsumerJobs = Array.isArray(kafkaConsumersSummary.runtimeConsumers)
      ? kafkaConsumersSummary.runtimeConsumers.map((consumer) => consumer?.job)
      : [];
    if (kafkaConsumersSummary.runtimeConsumerCount !== runtimeJobs.length
      || JSON.stringify(runtimeConsumerJobs) !== JSON.stringify(runtimeJobs)
      || JSON.stringify(kafkaConsumersSummary.runtimeEvidenceJobs) !== JSON.stringify(runtimeJobs)) {
      failures.push('Shared Kafka runtime consumption evidence is missing or has an ambiguous job inventory.');
    }
    if (Array.isArray(kafkaConsumersSummary.runtimeConsumers) && kafkaConsumersSummary.runtimeConsumers.some((consumer) =>
      consumer.producerArtifactId !== kafkaConsumersSummary.producerArtifactId
      || String(consumer.producerRunAttempt) !== String(kafkaConsumersSummary.producerRunAttempt)
      || consumer.imageIdDigest !== kafkaConsumersSummary.imageIdDigest
      || consumer.manifestDigest !== kafkaConsumersSummary.buildxManifestDigest
      || consumer.configDigest !== kafkaConsumersSummary.buildxConfigDigest
      || consumer.ociArchiveSha256 !== kafkaConsumersSummary.ociArchiveSha256
      || consumer.brokerImageId !== kafkaConsumersSummary.imageIdDigest
      || consumer.initializerImageId !== kafkaConsumersSummary.imageIdDigest)) {
      failures.push('A Kafka runtime consumer does not match the aggregated producer image identity.');
    }
  }

  const kafkaScanEntry = Object.values(IMAGE_SECURITY_INVENTORY.groups).flat()
    .find((entry) => entry.logicalName === 'apache-kafka-runtime');
  if (!kafkaScanEntry) {
    failures.push('Central image inventory has no apache-kafka-runtime scan entry.');
  } else {
    const kafkaScanArtifact = artifactNameForCurrentRun(kafkaScanEntry.artifactName);
    const kafkaScanEvidence = readArtifactJson(kafkaScanArtifact, EVIDENCE_FILES.evidence, 'Kafka image scan identity evidence');
    const kafkaScanResult = readArtifactJson(kafkaScanArtifact, EVIDENCE_FILES.scanResult, 'Kafka image scan result');
    const kafkaBuildMetadata = readArtifactJson(kafkaScanArtifact, EVIDENCE_FILES.buildxMetadata, 'Kafka Buildx metadata');
    if (kafkaScanEvidence) {
      if (kafkaScanEvidence.testedGitSha !== testedGitSha
        || String(kafkaScanEvidence.workflowRunId) !== String(runId)
        || String(kafkaScanEvidence.workflowRunAttempt) !== String(runAttempt)
        || kafkaScanEvidence.imageRef !== kafkaConsumersSummary?.imageRef
        || kafkaScanEvidence.imagePlatform !== kafkaConsumersSummary?.imagePlatform
        || kafkaScanEvidence.imageIdDigest !== kafkaConsumersSummary?.imageIdDigest
        || kafkaScanEvidence.dockerImageIdKind !== kafkaConsumersSummary?.dockerImageIdKind
        || kafkaScanEvidence.buildxDigest !== kafkaConsumersSummary?.buildxManifestDigest
        || kafkaScanEvidence.buildxConfigDigest !== kafkaConsumersSummary?.buildxConfigDigest
        || kafkaScanEvidence.buildxOciArchiveSha256 !== kafkaConsumersSummary?.ociArchiveSha256) {
        failures.push('Kafka image scanner evidence belongs to a different image, SHA, run attempt, or platform than the shared consumers.');
      }
      try {
        const rawIdentity = verifyOciIdentityEvidence({
          identityEvidence: kafkaScanEvidence.buildxOciIdentity,
          expectedRef: kafkaScanEvidence.imageRef,
          expectedPlatform: kafkaScanEvidence.imagePlatform,
          metadata: kafkaBuildMetadata,
          actionDigest: kafkaScanEvidence.buildxActionDigest,
        });
        if (rawIdentity.manifestDigest !== kafkaConsumersSummary?.buildxManifestDigest
          || rawIdentity.configDigest !== kafkaConsumersSummary?.buildxConfigDigest) {
          failures.push('Kafka scanner raw OCI documents disagree with the shared producer and consumer manifest/config identity.');
        }
      } catch (error) {
        failures.push(`Kafka scanner raw OCI identity could not be independently verified: ${error.message}`);
      }
    }
    if (!kafkaScanResult || kafkaScanResult.scannerInputImageId !== kafkaConsumersSummary?.imageIdDigest
      || kafkaScanResult.testedGitSha !== testedGitSha
      || kafkaScanResult.workflowRunId !== String(runId)
      || kafkaScanResult.workflowRunAttempt !== String(runAttempt)) {
      failures.push('Kafka Trivy scanner target is not bound to the same immutable shared consumer image and run attempt.');
    }
  }

  for (const fileName of contractFiles.sbomDocuments) {
    if (!findFile(sbomArtifact, fileName)) failures.push(`Required resolved SBOM evidence is missing: ${fileName}.`);
  }

  const expectedImageCounts = {
    [artifactNameForCurrentRun('image-scan-validation')]: {
      count: Object.values(IMAGE_SECURITY_INVENTORY.groups).flat().length,
      requiredJobs: SECURITY_POLICY.platformGate.imageValidationJobs.inventory,
    },
    [artifactNameForCurrentRun('fdp-image-scan-validation')]: {
      count: SECURITY_POLICY.platformGate.historicalImageArtifacts.length,
      requiredJobs: SECURITY_POLICY.platformGate.imageValidationJobs.historical,
    },
  };
  const imageSummaries = [];
  for (const [artifactName, expected] of Object.entries(expectedImageCounts)) {
    const summary = readArtifactJson(artifactName, contractFiles.imageValidationSummary, `${artifactName} validation summary`);
    if (!summary) continue;
    const actualJobs = summary.requiredScanJobs && typeof summary.requiredScanJobs === 'object'
      && !Array.isArray(summary.requiredScanJobs) ? Object.keys(summary.requiredScanJobs).sort() : [];
    const expectedJobs = [...expected.requiredJobs].sort();
    if (summary.schemaVersion !== 2 || summary.outcome !== 'success' || summary.testedGitSha !== testedGitSha
      || String(summary.runId ?? '') !== String(runId)
      || String(summary.runAttempt ?? '') !== String(runAttempt)
      || summary.expectedArtifactCount !== expected.count || summary.artifactCount !== expected.count
      || JSON.stringify(actualJobs) !== JSON.stringify(expectedJobs)
      || expectedJobs.some((job) => summary.requiredScanJobs?.[job] !== 'success')) {
      failures.push(`${artifactName} does not prove complete successful image evidence for the tested revision.`);
    }
    imageSummaries.push({ artifactName, expectedArtifactCount: expected.count, artifactCount: summary.artifactCount });
  }

  for (const artifactName of imageArtifactNames) {
    const directory = artifactDirectories.get(artifactName);
    if (!directory) continue;
    for (const fileName of [
      EVIDENCE_FILES.evidence,
      EVIDENCE_FILES.dockerInspect,
      EVIDENCE_FILES.dockerInspectAfterScan,
      EVIDENCE_FILES.scanResult,
      EVIDENCE_FILES.trivy,
      EVIDENCE_FILES.trivyDatabaseMetadata,
      EVIDENCE_FILES.rawSbom,
      EVIDENCE_FILES.boundSbom,
    ]) {
      if (!findNamedFile(directory, fileName, failures)) failures.push(`${artifactName} is missing validated image evidence file ${fileName}.`);
    }
  }

  const artifactReferences = [];
  for (const [name, directory] of [...artifactDirectories.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const files = [];
    walkEvidenceFiles(directory, root, files, failures);
    artifactReferences.push({
      artifactName: name,
      fileCount: files.length,
      totalBytes: files.reduce((total, file) => total + file.sizeBytes, 0),
      files,
    });
  }

  const evidence = {
    schemaVersion: 1,
    finalDecision: failures.length === 0 ? 'PASS' : 'FAIL',
    securityEvidenceStatus: failures.every((failure) => functionalOnlyProducerFailures.has(failure)) ? 'PASS' : 'FAIL',
    functionalProofStatus: functionalProducerFailures.length === 0 ? 'PASS' : 'FAIL',
    combinedReadiness: failures.length === 0 ? 'PASS' : 'FAIL',
    createdAt,
    repository,
    workflow,
    eventName,
    ref,
    testedGitSha,
    pullRequest: { headSha: prHeadSha, mergeSha: prMergeSha || null },
    run: { id: String(runId ?? ''), attempt: Number(runAttempt) || null },
    policy: {
      sha256: hashFile(POLICY_PATH),
      imageInventorySha256: hashFile(INVENTORY_PATH),
      tools: SECURITY_POLICY.tools,
      platforms: SECURITY_POLICY.platforms,
      vulnerabilityPolicy: SECURITY_POLICY.vulnerabilityPolicy,
      formats: SECURITY_POLICY.formats,
      imageArtifactCount: imageArtifactNames.length,
    },
    producerOutcomes: Object.fromEntries(requiredJobs.map((job) => [job, needs[job]?.result ?? 'missing'])),
    imageEvidence: imageSummaries,
    resolvedMavenPackageCoverage: mavenPackageCoverage,
    artifactReferences,
    failures,
  };
  return evidence;
}

function findNamedFile(directory, fileName, failures) {
  const pending = [directory];
  const matches = [];
  while (pending.length > 0) {
    const current = pending.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      if (entry.isFile() && entry.name === fileName) matches.push(target);
      if (entry.isDirectory()) pending.push(target);
    }
  }
  if (matches.length > 1) {
    failures.push(`Evidence file ${fileName} appears more than once under ${path.basename(directory)}.`);
    return null;
  }
  return matches[0] ?? null;
}

function flattenComponentPurls(components) {
  if (!Array.isArray(components)) return [];
  const purls = [];
  const pending = [...components];
  while (pending.length > 0) {
    const component = pending.pop();
    if (!component || typeof component !== 'object' || Array.isArray(component)) {
      throw new Error('Maven SBOM contains a malformed component entry.');
    }
    if (typeof component.purl !== 'string' || !component.purl.startsWith('pkg:maven/')) {
      throw new Error('Maven SBOM contains a component without a Maven package URL.');
    }
    purls.push(component.purl);
    if (component.components !== undefined) {
      if (!Array.isArray(component.components)) throw new Error('Maven SBOM component nesting is malformed.');
      pending.push(...component.components);
    }
  }
  return purls;
}

function walkEvidenceFiles(directory, root, output, failures) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    failures.push(`Unable to read downloaded evidence directory: ${error.message}.`);
    return;
  }
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      failures.push(`Downloaded evidence contains a symbolic link: ${path.relative(root, target)}.`);
    } else if (entry.isDirectory()) {
      walkEvidenceFiles(target, root, output, failures);
    } else if (entry.isFile()) {
      try {
        const stat = lstatSync(target);
        output.push({
          path: path.relative(root, target).replaceAll('\\', '/'),
          sizeBytes: stat.size,
          sha256: hashFile(target),
        });
      } catch (error) {
        failures.push(`Unable to hash downloaded evidence ${path.relative(root, target)}: ${error.message}.`);
      }
    }
  }
}

function hashFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function renderSummary(evidence) {
  const lines = [
    '# Platform Security Gate',
    '',
    `**Combined readiness: ${evidence.combinedReadiness}**`,
    `- Security evidence: ${evidence.securityEvidenceStatus}`,
    `- Functional proofs: ${evidence.functionalProofStatus}`,
    '',
    `- Tested SHA: \`${evidence.testedGitSha}\``,
    `- Pull request head SHA: \`${evidence.pullRequest.headSha}\``,
    `- Pull request merge SHA: \`${evidence.pullRequest.mergeSha ?? 'not applicable'}\``,
    `- Workflow run: \`${evidence.run.id}\`, attempt \`${evidence.run.attempt ?? 'unknown'}\``,
    `- Verified artifact files: ${evidence.artifactReferences.reduce((total, artifact) => total + artifact.fileCount, 0)}`,
    '',
    '| Producer | Result |',
    '| --- | --- |',
    ...Object.entries(evidence.producerOutcomes).map(([job, result]) => `| ${job} | ${result} |`),
    '',
  ];
  if (evidence.failures.length > 0) {
    lines.push('## Failures', '', ...evidence.failures.map((failure) => `- ${failure}`), '');
  }
  return `${lines.join('\n')}\n`;
}

function main(args) {
  const [artifactDirectory, outputPath] = args;
  if (!artifactDirectory || !outputPath || args.length !== 2) {
    throw new Error('Usage: node write-platform-security-evidence.mjs <artifact-directory> <output.json>');
  }
  const needs = JSON.parse(process.env.PLATFORM_SECURITY_NEEDS_JSON ?? 'null');
  const evidence = buildPlatformSecurityEvidence({
    artifactDirectory,
    needs,
    testedGitSha: process.env.TESTED_GIT_SHA,
    prHeadSha: process.env.PR_HEAD_SHA,
    prMergeSha: process.env.PR_MERGE_SHA ?? '',
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    kafkaProducerArtifactId: process.env.KAFKA_PRODUCER_ARTIFACT_ID,
    kafkaProducerAttempt: process.env.KAFKA_PRODUCER_ATTEMPT,
    repository: process.env.GITHUB_REPOSITORY,
    ref: process.env.GITHUB_REF,
    workflow: process.env.GITHUB_WORKFLOW,
    eventName: process.env.GITHUB_EVENT_NAME,
  });
  const resolvedOutputPath = path.resolve(outputPath);
  const markdownPath = resolvedOutputPath.replace(/\.json$/i, '.md');
  mkdirSync(path.dirname(resolvedOutputPath), { recursive: true });
  writeFileSync(resolvedOutputPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  const summary = renderSummary(evidence);
  writeFileSync(markdownPath, summary, 'utf8');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary, 'utf8');
  if (evidence.failures.length > 0) {
    console.error('Platform Security Gate failed:');
    for (const failure of evidence.failures) console.error(`- ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Platform Security Gate passed for ${evidence.testedGitSha}; ${evidence.artifactReferences.length} evidence artifacts and ${evidence.artifactReferences.reduce((total, artifact) => total + artifact.fileCount, 0)} hashed files.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`Platform Security Gate evidence generation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
