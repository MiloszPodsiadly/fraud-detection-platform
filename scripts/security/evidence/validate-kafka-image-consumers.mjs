#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { verifyOciImageArchive } from './oci-image-archive.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';

const [producerDirectoryArgument, consumersDirectoryArgument, runtimeDirectoryArgument, outputPathArgument] = process.argv.slice(2);
if (!producerDirectoryArgument || !consumersDirectoryArgument || !runtimeDirectoryArgument || !outputPathArgument || process.argv.length !== 6) {
  throw new Error('Usage: node validate-kafka-image-consumers.mjs <producer-artifact-dir> <consumer-artifacts-dir> <runtime-artifacts-dir> <summary.json>');
}

const producerDirectory = resolve(producerDirectoryArgument);
const consumersDirectory = resolve(consumersDirectoryArgument);
const runtimeDirectory = resolve(runtimeDirectoryArgument);
const outputPath = resolve(outputPathArgument);
const testedGitSha = process.env.TESTED_GIT_SHA ?? '';
const runId = String(process.env.GITHUB_RUN_ID ?? '');
const runAttempt = String(process.env.GITHUB_RUN_ATTEMPT ?? '');
const producerArtifactId = String(process.env.KAFKA_PRODUCER_ARTIFACT_ID ?? '');
const producerAttempt = String(process.env.KAFKA_PRODUCER_ATTEMPT ?? '');
const failures = [];
const producerEvidencePath = join(producerDirectory, 'producer-evidence.json');
const archivePath = join(producerDirectory, 'image.oci.tar');
const metadataPath = join(producerDirectory, 'buildx-metadata.json');
const digestPath = join(producerDirectory, 'buildx-digest.txt');

function readJson(filePath, description) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    failures.push(`${description} is missing or malformed: ${error.message}`);
    return null;
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

const producerEvidence = readJson(producerEvidencePath, 'Kafka image producer evidence');
const metadata = readJson(metadataPath, 'Kafka Buildx metadata');
let archiveIdentity = null;
if (producerEvidence && metadata) {
  try {
    const actionDigest = readFileSync(digestPath, 'utf8').trim();
    archiveIdentity = verifyOciImageArchive({
      archivePath,
      expectedRef: producerEvidence.imageRef,
      expectedPlatform: SECURITY_POLICY.platforms.image,
      metadata,
      actionDigest,
    });
    if (archiveIdentity.manifestDigest !== producerEvidence.buildxManifestDigest
      || archiveIdentity.configDigest !== producerEvidence.buildxConfigDigest
      || archiveIdentity.archiveSha256 !== producerEvidence.buildxOciArchiveSha256
      || actionDigest !== producerEvidence.buildxActionDigest) {
      failures.push('Kafka producer evidence does not match the downloaded OCI artifact bytes.');
    }
  } catch (error) {
    failures.push(`Kafka OCI artifact verification failed: ${error.message}`);
  }
}

if (!/^[a-f0-9]{40}$/.test(testedGitSha)) failures.push('Tested Git SHA is missing or malformed.');
if (!/^[1-9][0-9]*$/.test(runId) || !/^[1-9][0-9]*$/.test(runAttempt)) failures.push('Workflow run ID or attempt is missing or malformed.');
if (!/^[1-9][0-9]*$/.test(producerArtifactId) || !/^[1-9][0-9]*$/.test(producerAttempt)) {
  failures.push('Exact Kafka producer artifact ID or producer attempt is missing or malformed.');
}
if (/^[1-9][0-9]*$/.test(runAttempt) && /^[1-9][0-9]*$/.test(producerAttempt)
  && producerAttempt !== runAttempt) {
  failures.push('Kafka producer artifact must belong to the current run attempt; re-run all jobs so producer and every consumer emit complete same-attempt evidence.');
}
if (producerEvidence && (producerEvidence.testedGitSha !== testedGitSha
  || String(producerEvidence.runId) !== runId
  || String(producerEvidence.runAttempt) !== producerAttempt
  || producerEvidence.imagePlatform !== SECURITY_POLICY.platforms.image)) {
  failures.push('Kafka producer evidence does not belong to the selected revision, run, attempt, and platform.');
}

const expectedConsumers = SECURITY_POLICY.platformGate.kafkaImageConsumers;
const workflowArtifactIdentityValid = /^[a-f0-9]{40}$/.test(testedGitSha)
  && /^[1-9][0-9]*$/.test(runId)
  && /^[1-9][0-9]*$/.test(runAttempt);
let actualArtifactDirectories = [];
try {
  actualArtifactDirectories = readdirSync(consumersDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
} catch (error) {
  failures.push(`Kafka consumer evidence directory is unavailable: ${error.message}`);
}
const consumerPrefix = SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix;
const expectedArtifactDirectories = workflowArtifactIdentityValid
  ? expectedConsumers
    .map((job) => buildWorkflowArtifactName(consumerPrefix + '-' + job, { runId, runAttempt, testedGitSha }))
    .sort()
  : [];
if (workflowArtifactIdentityValid) {
  for (const artifactName of expectedArtifactDirectories) {
    if (!actualArtifactDirectories.includes(artifactName)) failures.push(`Required Kafka consumer artifact is missing: ${artifactName}.`);
  }
  for (const artifactName of actualArtifactDirectories) {
    if (!expectedArtifactDirectories.includes(artifactName)) failures.push(`Unexpected Kafka consumer artifact was downloaded: ${artifactName}.`);
  }
}

const fieldsToMatch = [
  'testedGitSha', 'runId', 'imageRef', 'imagePlatform', 'imageIdDigest',
  'dockerImageIdKind', 'buildxActionDigest', 'buildxManifestDigest', 'buildxConfigDigest',
  'buildxOciArchiveSha256', 'buildxOciIdentity', 'dockerfileSha256', 'kafkaVersion', 'javaVersion',
  'kafkaArchiveSha512', 'compressionJars', 'dockerUser',
];
const consumers = [];
for (const job of expectedConsumers) {
  if (!workflowArtifactIdentityValid) break;
  const artifactName = buildWorkflowArtifactName(consumerPrefix + '-' + job, { runId, runAttempt, testedGitSha });
  if (!actualArtifactDirectories.includes(artifactName)) continue;
  const evidencePath = join(consumersDirectory, artifactName, 'kafka-test-image-evidence.json');
  const evidence = readJson(evidencePath, `${job} Kafka consumer evidence`);
  if (!evidence) continue;
  if (evidence.job !== job) failures.push(`${job} Kafka evidence records another consumer job.`);
  if (String(evidence.runAttempt) !== runAttempt
    || String(evidence.producerRunAttempt) !== producerAttempt
    || String(evidence.producerArtifactId) !== producerArtifactId) {
    failures.push(`${job} Kafka evidence does not bind the current consumer attempt to the exact selected producer artifact and attempt.`);
  }
  for (const field of fieldsToMatch) {
    if (JSON.stringify(evidence[field]) !== JSON.stringify(producerEvidence?.[field])) {
      failures.push(`${job} Kafka consumer identity differs from producer field ${field}.`);
    }
  }
  consumers.push({
    job,
    evidenceSha256: sha256File(evidencePath),
    consumerRunAttempt: runAttempt,
    producerArtifactId,
    producerRunAttempt: producerAttempt,
    imageIdDigest: evidence.imageIdDigest,
    manifestDigest: evidence.buildxManifestDigest,
    configDigest: evidence.buildxConfigDigest,
    ociArchiveSha256: evidence.buildxOciArchiveSha256,
  });
}

const runtimeJobs = SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs;
const runtimePrefix = SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix;
let actualRuntimeArtifactDirectories = [];
try {
  actualRuntimeArtifactDirectories = readdirSync(runtimeDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
} catch (error) {
  failures.push(`Kafka runtime evidence directory is unavailable: ${error.message}`);
}
const expectedRuntimeArtifactDirectories = workflowArtifactIdentityValid
  ? runtimeJobs
    .map((job) => buildWorkflowArtifactName(runtimePrefix + '-' + job, { runId, runAttempt, testedGitSha }))
    .sort()
  : [];
if (workflowArtifactIdentityValid) {
  for (const artifactName of expectedRuntimeArtifactDirectories) {
    if (!actualRuntimeArtifactDirectories.includes(artifactName)) failures.push(`Required Kafka runtime evidence artifact is missing: ${artifactName}.`);
  }
  for (const artifactName of actualRuntimeArtifactDirectories) {
    if (!expectedRuntimeArtifactDirectories.includes(artifactName)) failures.push(`Unexpected Kafka runtime evidence artifact was downloaded: ${artifactName}.`);
  }
}
const runtimeConsumers = [];
const variantsByJob = {
  'runtime-smoke': 'dev',
  'app-hardening-runtime-smoke': 'app-hardening',
  'full-security-runtime-smoke': 'full-security-hardened',
};
for (const job of runtimeJobs) {
  if (!workflowArtifactIdentityValid) break;
  const artifactName = buildWorkflowArtifactName(runtimePrefix + '-' + job, {
    runId,
    runAttempt,
    testedGitSha,
  });
  if (!actualRuntimeArtifactDirectories.includes(artifactName)) continue;
  const evidencePath = join(runtimeDirectory, artifactName, SECURITY_POLICY.platformGate.requiredFiles.kafkaRuntimeConsumerEvidence);
  const evidence = readJson(evidencePath, `${job} Kafka runtime consumption evidence`);
  if (!evidence) continue;
  if (evidence.schemaVersion !== 1 || evidence.outcome !== 'success'
    || evidence.testedGitSha !== testedGitSha || String(evidence.runId) !== runId
    || String(evidence.runAttempt) !== runAttempt || evidence.job !== job
    || String(evidence.producerArtifactId) !== producerArtifactId
    || String(evidence.producerRunAttempt) !== producerAttempt
    || evidence.variant !== variantsByJob[job]
    || evidence.imageRef !== producerEvidence?.imageRef
    || evidence.imagePlatform !== producerEvidence?.imagePlatform
    || evidence.imageIdDigest !== producerEvidence?.imageIdDigest
    || evidence.dockerImageIdKind !== producerEvidence?.dockerImageIdKind
    || evidence.manifestDigest !== producerEvidence?.buildxManifestDigest
    || evidence.configDigest !== producerEvidence?.buildxConfigDigest
    || evidence.ociArchiveSha256 !== producerEvidence?.buildxOciArchiveSha256) {
    failures.push(`${job} Kafka runtime evidence is incomplete or belongs to another image, revision, run, or attempt.`);
  }
  for (const [name, container] of [['broker', evidence.broker], ['initializer', evidence.initializer]]) {
    if (!container || container.imageId !== producerEvidence?.imageIdDigest
      || container.configuredImageRef !== producerEvidence?.imageRef
      || !/^[a-f0-9]{64}$/.test(container.containerIdSha256 ?? '')) {
      failures.push(`${job} Kafka runtime ${name} evidence does not prove the verified image identity.`);
    }
  }
  if (evidence.broker?.service !== 'kafka' || evidence.initializer?.service !== 'kafka-topics-init'
    || typeof evidence.broker?.project !== 'string' || evidence.broker.project.length === 0
    || evidence.initializer?.project !== evidence.broker.project
    || evidence.broker?.containerIdSha256 === evidence.initializer?.containerIdSha256
    || evidence.broker?.status !== 'running' || evidence.broker?.running !== true
    || evidence.broker?.health !== 'healthy'
    || evidence.initializer?.status !== 'exited' || evidence.initializer?.running !== false
    || evidence.initializer?.exitCode !== 0) {
    failures.push(`${job} Kafka broker or topic initializer runtime state is not successful.`);
  }
  runtimeConsumers.push({
    job,
    evidenceSha256: sha256File(evidencePath),
    producerArtifactId,
    producerRunAttempt: producerAttempt,
    imageIdDigest: evidence.imageIdDigest,
    manifestDigest: evidence.manifestDigest,
    configDigest: evidence.configDigest,
    ociArchiveSha256: evidence.ociArchiveSha256,
    brokerImageId: evidence.broker?.imageId ?? null,
    initializerImageId: evidence.initializer?.imageId ?? null,
  });
}

let jobResults = {};
try {
  jobResults = JSON.parse(process.env.KAFKA_CONSUMER_JOB_RESULTS ?? '');
} catch (error) {
  failures.push(`Kafka consumer job results are missing or malformed: ${error.message}`);
}
const requiredStatusJobs = SECURITY_POLICY.platformGate.kafkaImageRequiredStatusJobs;
for (const job of requiredStatusJobs) {
  if (jobResults[job] !== 'success') failures.push(`Kafka consumer prerequisite ${job} completed with ${String(jobResults[job] ?? 'missing')}.`);
}

const summary = {
  schemaVersion: 2,
  outcome: failures.length === 0 ? 'success' : 'failure',
  testedGitSha,
  runId,
  runAttempt,
  producerArtifactId,
  producerRunAttempt: producerAttempt,
  imageRef: producerEvidence?.imageRef ?? null,
  imagePlatform: producerEvidence?.imagePlatform ?? null,
  imageIdDigest: producerEvidence?.imageIdDigest ?? null,
  dockerImageIdKind: producerEvidence?.dockerImageIdKind ?? null,
  buildxManifestDigest: archiveIdentity?.manifestDigest ?? producerEvidence?.buildxManifestDigest ?? null,
  buildxConfigDigest: archiveIdentity?.configDigest ?? producerEvidence?.buildxConfigDigest ?? null,
  ociArchiveSha256: archiveIdentity?.archiveSha256 ?? producerEvidence?.buildxOciArchiveSha256 ?? null,
  producerEvidenceSha256: producerEvidence ? sha256File(producerEvidencePath) : null,
  producerArtifactBytes: archiveIdentity ? statSync(archivePath).size : null,
  requiredConsumers: expectedConsumers,
  consumerCount: consumers.length,
  consumers,
  runtimeEvidenceJobs: runtimeJobs,
  runtimeConsumerCount: runtimeConsumers.length,
  runtimeConsumers,
  failures,
};
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`);
if (failures.length > 0) {
  console.error('Kafka image consumer validation failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`Validated the shared Kafka OCI artifact across ${consumers.length} same-run consumers.`);
}
