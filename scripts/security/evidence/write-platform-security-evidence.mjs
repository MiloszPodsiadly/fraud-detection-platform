#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY, evaluateVulnerabilityPolicy, vulnerabilityStatusLabel } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY } from '../config/image-inventory.mjs';
import { combineAndEvaluateTrivyReports, validateTrivyVulnerabilityReport, verifyRepositoryTrivyDatabases } from '../scanners/trivy-vulnerability-report.mjs';
import { mavenCoordinateFromPurl, verifyMavenTrivyPackageCoverage } from '../sbom/maven-sbom-inventory.mjs';
import { readExactMavenEvidence, verifyExactMavenEvidence } from '../sbom/resolved-maven-artifacts.mjs';
import { evaluateNpmAuditReport } from '../sbom/npm-audit-evidence.mjs';
import { defaultRequirementsPath, evaluatePipAuditFindings, parseLockedPackages, validateAuditReport } from '../sbom/run-pip-audit.mjs';
import { verifyNpmSbomToolchainEvidence } from '../sbom/verify-npm-sbom-toolchain.mjs';
import { verifyOciIdentityEvidence } from './oci-image-archive.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';
import { readWorkflowArtifactSelection } from './workflow-artifact-selection.mjs';
import { getWorkflowIdentityFromEnvironment } from './workflow-run-identity.mjs';

const POLICY_PATH = fileURLToPath(new URL('../config/security-policy.json', import.meta.url));
const INVENTORY_PATH = fileURLToPath(new URL('../config/image-security-inventory.json', import.meta.url));
const EVIDENCE_FILES = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const SHA_PATTERN = /^[a-f0-9]{40}$/;
const toolchainAuditReports = {
  npmSbomToolchain: ['npm-sbom-toolchain-audit.json'],
  pythonSbomToolchain: ['cyclonedx-python-toolchain-audit.json', 'cyclonedx-bom-requirements.txt'],
  pipAuditToolchain: ['pip-audit-toolchain-audit.json', 'pip-audit-requirements.txt'],
};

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
  effectiveArtifactSelections = null,
  effectiveArtifactSelectionError = null,
  repository,
  ref,
  workflow,
  eventName,
  createdAt = new Date().toISOString(),
}, enforcementMode = SECURITY_POLICY.vulnerabilityPolicy.mode) {
  const failures = [];
  const vulnerabilityReports = {};
  const requiredJobs = SECURITY_POLICY.platformGate.requiredProducerJobs;
  const securityJobs = new Set(SECURITY_POLICY.platformGate.securityEvidenceJobs ?? []);
  const functionalJobs = new Set(SECURITY_POLICY.platformGate.functionalProofJobs ?? []);
  const functionalProducerFailures = [];
  const functionalOnlyProducerFailures = new Set();
  if (effectiveArtifactSelectionError) failures.push(`Effective artifact selection is invalid: ${effectiveArtifactSelectionError}`);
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
  } else if (effectiveArtifactSelections) {
    const selectedProducer = effectiveArtifactSelections.get('kafka-test-image');
    if (!selectedProducer || !selectedProducer.producerOutput || selectedProducer.download
      || String(selectedProducer.artifactId) !== String(kafkaProducerArtifactId)
      || String(selectedProducer.producerAttempt) !== String(kafkaProducerAttempt)) {
      failures.push('Kafka producer artifact ID or attempt does not match the authenticated effective producer selection.');
    }
  } else if (String(kafkaProducerAttempt) !== String(runAttempt)) {
    failures.push('Kafka producer artifact belongs to a different workflow run attempt.');
  }
  if (typeof repository !== 'string' || !repository.includes('/')) failures.push('Repository identity is missing or malformed.');

  const root = path.resolve(artifactDirectory);
  const artifactNameForCurrentRun = (base) => {
    try {
      const selected = effectiveArtifactSelections?.get(base);
      if (selected) return selected.artifactName;
      if (effectiveArtifactSelections) throw new Error(`No effective artifact selection exists for ${base}.`);
      return buildWorkflowArtifactName(base, { runId, runAttempt, testedGitSha });
    } catch {
      return base;
    }
  };
  const missingProducerSelections = new Set();
  const producerAttemptFor = (base) => {
    const selected = effectiveArtifactSelections?.get(base);
    if (effectiveArtifactSelections && (!selected || !/^[1-9][0-9]*$/.test(String(selected.producerAttempt)))) {
      if (!missingProducerSelections.has(base)) {
        failures.push(`Required producer ${base} has no authenticated effective execution selection.`);
        missingProducerSelections.add(base);
      }
      return '';
    }
    return String(selected?.producerAttempt ?? runAttempt ?? '');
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

  const expectedSelectedBases = [
    ...SECURITY_POLICY.platformGate.requiredArtifactBases,
    ...Object.values(IMAGE_SECURITY_INVENTORY.groups).flat().map((entry) => entry.artifactName),
    ...SECURITY_POLICY.platformGate.historicalImageArtifacts,
  ];
  const kafkaExecutionSelectionBases = [
    ...SECURITY_POLICY.platformGate.kafkaImageConsumers.map((job) =>
      `${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-${job}`),
    ...SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs.map((job) =>
      `${SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix}-${job}`),
  ];
  if (effectiveArtifactSelections) {
    for (const base of expectedSelectedBases) {
      const selected = effectiveArtifactSelections.get(base);
      if (!selected || !selected.download || selected.downloadGroup !== 'platform') {
        failures.push(`Required platform artifact ${base} has no exact authenticated download selection.`);
      }
    }
    for (const base of kafkaExecutionSelectionBases) {
      const selected = effectiveArtifactSelections.get(base);
      if (!selected || selected.download !== false || selected.producerOutput !== false) {
        failures.push(`Required Kafka execution ${base} has no exact authenticated metadata-only selection.`);
      }
      producerAttemptFor(base);
    }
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
      const report = JSON.parse(readFileSync(file, 'utf8'));
      if (!report || typeof report !== 'object' || Array.isArray(report)) {
        throw new Error('expected a JSON object');
      }
      return report;
    } catch (error) {
      failures.push(`${description} is malformed JSON: ${error.message}.`);
      return null;
    }
  };

  const npmAudit = readArtifactJson(artifactNameForCurrentRun('npm-audit'), contractFiles.npmAudit, 'npm audit report');
  if (npmAudit) {
    try {
      const lockfile = JSON.parse(readFileSync(new URL('../../../analyst-console-ui/package-lock.json', import.meta.url), 'utf8'));
      vulnerabilityReports.npm = evaluateNpmAuditReport(npmAudit, lockfile, { enforcementMode });
      if (vulnerabilityReports.npm.policyDecision !== 'PASS') {
        failures.push(`npm audit report contains blocking vulnerabilities (${vulnerabilityReports.npm.thresholdCount}).`);
      }
    } catch (error) {
      failures.push(`npm audit report failed validation: ${error.message}`);
    }
  }
  const pythonAudit = readArtifactJson(artifactNameForCurrentRun('pip-audit'), contractFiles.pythonAudit, 'pip-audit report');
  if (pythonAudit) {
    try {
      const packages = parseLockedPackages(readFileSync(defaultRequirementsPath, 'utf8'));
      const audit = validateAuditReport(JSON.stringify(pythonAudit), packages);
      vulnerabilityReports.pip = { ...audit, ...evaluatePipAuditFindings(audit, enforcementMode) };
      if (vulnerabilityReports.pip.policyDecision !== 'PASS') {
        failures.push(`pip-audit report contains ${audit.vulnerabilityCount} vulnerabilities.`);
      }
    } catch (error) {
      failures.push(`pip-audit report has an unsupported or incomplete schema: ${error.message}`);
    }
  }
  const repositoryConfig = readArtifactJson(
    artifactNameForCurrentRun('repository-config-scan'), contractFiles.repositoryConfig, 'repository configuration report',
  );
  if (repositoryConfig && (!Array.isArray(repositoryConfig.Results) || !Number.isInteger(repositoryConfig.SchemaVersion))) {
    failures.push('Repository configuration report has an unsupported Trivy JSON schema.');
  } else if (repositoryConfig) {
    for (const result of repositoryConfig.Results) {
      const findings = result?.Misconfigurations ?? [];
      if (!result || !Array.isArray(findings) || findings.some((finding) =>
        !SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.includes(finding?.Severity)
        || typeof finding.ID !== 'string' || finding.ID.length === 0)) {
        failures.push('Repository configuration report contains malformed Trivy findings.');
        continue;
      }
      if (findings.some((finding) => SECURITY_POLICY.misconfigurationPolicy.blockingSeverities.includes(finding.Severity))) {
        failures.push('Repository configuration report contains blocking misconfigurations.');
      }
    }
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
  const sbomManifest = readArtifactJson(sbomArtifact, 'sbom-manifest.json', 'resolved SBOM inventory manifest');
  for (const [toolchain, [file, requirements]] of Object.entries(toolchainAuditReports)) {
    const rawPath = findFile(sbomArtifact, file);
    if (!rawPath) {
      failures.push(`Required SBOM toolchain audit is missing: ${file}.`);
      continue;
    }
    try {
      const raw = readFileSync(rawPath);
      const contents = raw.toString('utf8').replace(/^\uFEFF/, '');
      let verified;
      if (requirements) {
        const packages = parseLockedPackages(readFileSync(new URL(`../config/${requirements}`, import.meta.url), 'utf8'));
        const audit = validateAuditReport(contents, packages);
        verified = { ...audit, ...evaluatePipAuditFindings(audit, enforcementMode) };
      } else {
        const readToolchainFile = (name) => JSON.parse(readFileSync(new URL(`../sbom/npm-sbom-tools/${name}`, import.meta.url), 'utf8'));
        verified = verifyNpmSbomToolchainEvidence(
          readToolchainFile('package.json'), readToolchainFile('package-lock.json'), JSON.parse(contents), toolchain, enforcementMode,
        );
      }
      const recorded = sbomManifest?.[toolchain]?.auditReport;
      const counts = requirements ? verified.vulnerabilityCount : verified.vulnerabilities;
      if (recorded?.path !== `target/sbom/${file}` || recorded.sha256 !== createHash('sha256').update(raw).digest('hex')
        || recorded.enforcementMode !== verified.enforcementMode || recorded.policyDecision !== verified.policyDecision
        || recorded.executionDecision !== verified.executionDecision || recorded.vulnerabilityStatus !== verified.vulnerabilityStatus
        || JSON.stringify(recorded.vulnerabilities) !== JSON.stringify(counts)) {
        throw new Error('Audit evidence does not match the SBOM manifest.');
      }
      vulnerabilityReports[toolchain] = verified;
      if (verified.policyDecision !== 'PASS') failures.push(`${file} contains findings above the enforcement threshold.`);
    } catch (error) {
      failures.push(`${file} failed validation: ${error.message}`);
    }
  }
  let mavenPackageCoverage = null;
  let exactMavenReport = null;
  const initialRepositoryFailureCount = failures.length;
  let trivySourcesValid = false;
  if (repositoryReport && mavenReport && vulnerabilityCombined) {
    try {
      const mavenPath = findFile(vulnerabilityArtifact, contractFiles.vulnerabilityMavenReport);
      const supplement = readExactMavenEvidence(path.dirname(mavenPath));
      if (supplement) {
        const database = findFile(vulnerabilityArtifact, 'resolved-maven-db-metadata.json');
        if (!database) throw new Error('Supplementary Maven scan requires the resolved Maven vulnerability database metadata.');
        exactMavenReport = verifyExactMavenEvidence(supplement, mavenReport, readFileSync(database));
      }
      const recomputed = combineAndEvaluateTrivyReports(repositoryReport, mavenReport,
        { repository, testedGitSha }, enforcementMode, exactMavenReport);
      recomputed.summary.databases = verifyRepositoryTrivyDatabases({ repository: repositoryReport, maven: mavenReport }, (file) => {
        const filePath = findFile(vulnerabilityArtifact, file);
        if (!filePath) throw new Error(`Required Trivy database metadata is missing: ${file}.`);
        return readFileSync(filePath);
      });
      validateTrivyVulnerabilityReport(vulnerabilityCombined, 'combined');
      trivySourcesValid = true;
      vulnerabilityReports.repository = recomputed.summary;
      const expectedResults = recomputed.combinedReport.Results;
      if (JSON.stringify(vulnerabilityCombined.Results) !== JSON.stringify(expectedResults)) {
        failures.push('Combined Trivy vulnerability report does not contain the complete repository and Maven source results.');
      }
    } catch (error) {
      failures.push(`Trivy vulnerability source report failed validation: ${error.message}.`);
    }
  }
  if (vulnerabilitySummary && vulnerabilityReports.repository) {
    const recomputed = vulnerabilityReports.repository;
    for (const key of ['decision', 'enforcementMode', 'executionDecision', 'vulnerabilityStatus', 'trivyVersion']) {
      if (vulnerabilitySummary[key] !== recomputed[key]) {
        failures.push(`Repository vulnerability evidence has an incorrect ${key} for its raw reports and tested policy.`);
      }
    }
    if (JSON.stringify(vulnerabilitySummary.databases) !== JSON.stringify(recomputed.databases)
      || JSON.stringify(vulnerabilitySummary.sources) !== JSON.stringify(recomputed.sources)
      || JSON.stringify(vulnerabilitySummary.policy) !== JSON.stringify(recomputed.policy)) {
      failures.push('Repository vulnerability evidence does not match the scanner databases or policy thresholds.');
    }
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
      const expectedSources = vulnerabilityReports.repository.sources;
      const sources = vulnerabilitySummary.sources;
      if (!Array.isArray(sources) || sources.length !== expectedSources.length) {
        failures.push('Trivy vulnerability summary does not describe both source reports.');
      } else {
        for (const [index, expected] of expectedSources.entries()) {
          const source = sources[index];
          if (!Object.entries(expected).every(([key, value]) => source?.[key] === value)) {
            failures.push(`Trivy vulnerability summary does not match its ${expected.name} source report.`);
          }
        }
      }
      const recomputed = vulnerabilityReports.repository;
      if (JSON.stringify(vulnerabilitySummary.countsBySeverity) !== JSON.stringify(recomputed.countsBySeverity)
        || vulnerabilitySummary.totalVulnerabilities !== recomputed.totalVulnerabilities
        || vulnerabilitySummary.blockingVulnerabilities !== recomputed.blockingVulnerabilities) {
        failures.push('Trivy vulnerability summary counts do not match the raw source reports.');
      }
    }
  }
  const repositoryEvidenceValid = trivySourcesValid && Boolean(vulnerabilitySummary)
    && initialRepositoryFailureCount === failures.length;
  if (vulnerabilityReports.repository?.decision === 'FAIL') {
    failures.push('Repository vulnerability evidence exceeds the configured threshold.');
  }

  if (trivySourcesValid) {
    const mavenSbom = readArtifactJson(sbomArtifact, 'maven-resolved.cdx.json', 'resolved Maven CycloneDX SBOM');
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
        const scannedMavenPurls = [...mavenReport.Results, ...(exactMavenReport?.Results ?? [])].flatMap((result) => result.Packages)
          .map((pkg) => pkg.Identifier?.PURL)
          .filter((purl) => typeof purl === 'string' && purl.startsWith('pkg:maven/'));
        mavenPackageCoverage = verifyMavenTrivyPackageCoverage(
          scannedMavenPurls,
          manifestMavenEntry.componentPackageUrls,
          pluginResolutions,
        );
      } catch (error) {
        mavenPackageCoverage = error.coverage ?? null;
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
      || String(kafkaConsumersSummary.runAttempt) !== producerAttemptFor('kafka-image-consumers')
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
      || String(consumer.consumerRunAttempt) !== producerAttemptFor(`${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-${consumer.job}`)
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
      || (effectiveArtifactSelections && String(consumer.runtimeJobAttempt) !== producerAttemptFor(`${SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix}-${consumer.job}`))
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
        || String(kafkaScanEvidence.workflowRunAttempt) !== producerAttemptFor(kafkaScanEntry.artifactName)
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
      || kafkaScanResult.workflowRunAttempt !== producerAttemptFor(kafkaScanEntry.artifactName)) {
      failures.push('Kafka Trivy scanner target is not bound to the same immutable shared consumer image and run attempt.');
    }
  }

  for (const fileName of contractFiles.sbomDocuments) {
    if (!findFile(sbomArtifact, fileName)) failures.push(`Required resolved SBOM evidence is missing: ${fileName}.`);
  }

  const expectedImages = {
    [artifactNameForCurrentRun('image-scan-validation')]: {
      validationBase: 'image-scan-validation',
      bases: Object.values(IMAGE_SECURITY_INVENTORY.groups).flat().map((entry) => entry.artifactName),
      requiredJobs: SECURITY_POLICY.platformGate.imageValidationJobs.inventory,
    },
    [artifactNameForCurrentRun('fdp-image-scan-validation')]: {
      validationBase: 'fdp-image-scan-validation',
      bases: SECURITY_POLICY.platformGate.historicalImageArtifacts,
      requiredJobs: SECURITY_POLICY.platformGate.imageValidationJobs.historical,
    },
  };
  const imageSummaries = [];
  const imageVulnerabilityReports = [];
  for (const [artifactName, expected] of Object.entries(expectedImages)) {
    const summary = readArtifactJson(artifactName, contractFiles.imageValidationSummary, `${artifactName} validation summary`);
    if (!summary) continue;
    const actualJobs = summary.requiredScanJobs && typeof summary.requiredScanJobs === 'object'
      && !Array.isArray(summary.requiredScanJobs) ? Object.keys(summary.requiredScanJobs).sort() : [];
    const expectedJobs = [...expected.requiredJobs].sort();
    const expectedNames = expected.bases.map(artifactNameForCurrentRun).sort();
    const reports = Array.isArray(summary.artifacts) ? summary.artifacts : [];
    const reportedNames = reports.map((report) => report?.artifactName).sort();
    if (summary.schemaVersion !== 2 || summary.outcome !== 'success' || summary.testedGitSha !== testedGitSha
      || summary.enforcementMode !== enforcementMode
      || String(summary.runId ?? '') !== String(runId)
      || String(summary.runAttempt ?? '') !== producerAttemptFor(expected.validationBase)
      || summary.expectedArtifactCount !== expectedNames.length || summary.artifactCount !== expectedNames.length
      || JSON.stringify(reportedNames) !== JSON.stringify(expectedNames)
      || JSON.stringify(actualJobs) !== JSON.stringify(expectedJobs)
      || expectedJobs.some((job) => summary.requiredScanJobs?.[job] !== 'success')) {
      failures.push(`${artifactName} does not prove complete successful image evidence for the tested revision.`);
      continue;
    }
    imageSummaries.push({ artifactName, expectedArtifactCount: expectedNames.length, artifactCount: summary.artifactCount });
    for (const report of reports) {
      const counts = SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.map((severity) => report.severityCounts?.[severity]);
      const thresholdCounts = SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.map((severity) => report.severityCounts?.[severity]);
      const producer = readArtifactJson(report.artifactName, EVIDENCE_FILES.policyDecision, 'Image producer policy decision');
      if (counts.some((count) => !Number.isSafeInteger(count) || count < 0)
        || !SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.every((severity) => producer?.severityCounts?.[severity] === report.severityCounts?.[severity])
        || !SECURITY_POLICY.vulnerabilityPolicy.blockingSeverities.every((severity) => report.blockingCounts?.[severity] === report.severityCounts?.[severity])) {
        failures.push(`${report.artifactName} has inconsistent image vulnerability counts.`);
        continue;
      }
      const disposition = evaluateVulnerabilityPolicy({
        findingCount: counts.reduce((total, count) => total + count, 0),
        thresholdCount: thresholdCounts.reduce((total, count) => total + count, 0),
        enforcementMode,
      });
      if (producer?.testedGitSha !== testedGitSha || report.testedGitSha !== testedGitSha
        || disposition.policyDecision !== 'PASS'
        || !Object.entries(disposition).every(([key, value]) => producer[key] === value && report[key] === value)) {
        failures.push(`${report.artifactName} has an inconsistent image vulnerability policy decision.`);
        continue;
      }
      imageVulnerabilityReports.push(report);
    }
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

  const vulnerabilityReportsComplete = repositoryEvidenceValid && ['npm', 'pip', ...Object.keys(toolchainAuditReports)]
    .every((key) => Object.hasOwn(vulnerabilityReports, key)) && imageVulnerabilityReports.length === imageArtifactNames.length;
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
      vulnerabilityPolicy: { ...SECURITY_POLICY.vulnerabilityPolicy, mode: enforcementMode },
      misconfigurationPolicy: SECURITY_POLICY.misconfigurationPolicy,
      formats: SECURITY_POLICY.formats,
      imageArtifactCount: imageArtifactNames.length,
    },
    producerOutcomes: Object.fromEntries(requiredJobs.map((job) => [job, needs[job]?.result ?? 'missing'])),
    imageEvidence: imageSummaries,
    vulnerabilityEvidence: {
      enforcementMode,
      executionDecision: vulnerabilityReportsComplete ? 'PASS' : 'FAIL',
      vulnerabilityStatus: !vulnerabilityReportsComplete ? 'INVALID'
        : [...Object.values(vulnerabilityReports), ...imageVulnerabilityReports]
          .some((report) => report?.vulnerabilityStatus === 'FINDINGS_PRESENT') ? 'FINDINGS_PRESENT' : 'CLEAN',
      reports: vulnerabilityReports,
      images: imageVulnerabilityReports,
    },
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
    `**${vulnerabilityStatusLabel(evidence.vulnerabilityEvidence)}**`,
    `- Vulnerability mode: ${evidence.vulnerabilityEvidence.enforcementMode}`,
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
  const [artifactDirectory, outputPath, selectionPath] = args;
  if (!artifactDirectory || !outputPath || !selectionPath || args.length !== 3) {
    throw new Error('Usage: node write-platform-security-evidence.mjs <artifact-directory> <output.json> <artifact-selection.json>');
  }
  const needs = JSON.parse(process.env.PLATFORM_SECURITY_NEEDS_JSON ?? 'null');
  let trustedWorkflowIdentity = null;
  let trustedWorkflowIdentityError = null;
  try {
    trustedWorkflowIdentity = getWorkflowIdentityFromEnvironment();
  } catch (error) {
    trustedWorkflowIdentityError = error.message;
  }
  let effectiveArtifactSelections = null;
  let effectiveArtifactSelectionError = trustedWorkflowIdentityError;
  try {
    if (!trustedWorkflowIdentity) throw new Error(trustedWorkflowIdentityError ?? 'Trusted workflow identity is unavailable.');
    if (process.env.TESTED_GIT_SHA !== trustedWorkflowIdentity.testedGitSha) {
      throw new Error('TESTED_GIT_SHA does not match the trusted checkout and workflow event.');
    }
    effectiveArtifactSelections = readWorkflowArtifactSelection(selectionPath, {
      ...trustedWorkflowIdentity,
      manifestSha256: process.env.ARTIFACT_SELECTION_SHA256,
    }).byBase;
  } catch (error) {
    effectiveArtifactSelectionError = error.message;
  }
  const evidence = buildPlatformSecurityEvidence({
    artifactDirectory,
    needs,
    testedGitSha: trustedWorkflowIdentity?.testedGitSha ?? process.env.TESTED_GIT_SHA,
    prHeadSha: trustedWorkflowIdentity?.pullRequest?.headSha ?? trustedWorkflowIdentity?.testedGitSha,
    prMergeSha: trustedWorkflowIdentity?.pullRequest ? trustedWorkflowIdentity.testedGitSha : '',
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    kafkaProducerArtifactId: process.env.KAFKA_PRODUCER_ARTIFACT_ID,
    kafkaProducerAttempt: process.env.KAFKA_PRODUCER_ATTEMPT,
    effectiveArtifactSelections,
    effectiveArtifactSelectionError,
    repository: trustedWorkflowIdentity?.repository ?? process.env.GITHUB_REPOSITORY,
    ref: trustedWorkflowIdentity?.workflowRef ?? process.env.GITHUB_REF,
    workflow: process.env.GITHUB_WORKFLOW,
    eventName: trustedWorkflowIdentity?.eventName ?? process.env.GITHUB_EVENT_NAME,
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
