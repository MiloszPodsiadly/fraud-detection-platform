#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY, imageEntry } from '../config/image-inventory.mjs';

const KAFKA_IMAGE_REF = imageEntry('infrastructure', 'apache-kafka-runtime')?.imageRef;

function parseInspectLine(value, service) {
  const fields = String(value ?? '').split('|');
  if (fields.length !== 7 || fields.some((field) => field.length === 0)) {
    throw new Error(`${service} Docker inspect projection is incomplete.`);
  }
  const [containerId, imageId, configuredImageRef, status, exitCode, running, health] = fields;
  if (!/^[a-f0-9]{64}$/.test(containerId) || !/^sha256:[a-f0-9]{64}$/.test(imageId)
    || !/^\d+$/.test(exitCode) || !['true', 'false'].includes(running)) {
    throw new Error(`${service} Docker inspect projection contains malformed identity fields.`);
  }
  return {
    containerId,
    imageId,
    configuredImageRef,
    status,
    exitCode: Number(exitCode),
    running: running === 'true',
    health: health === '<no value>' ? null : health,
  };
}

export function buildKafkaRuntimeConsumerEvidence({ job, variant, brokerInspect, initializerInspect, environment }) {
  const expectedJobs = SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs;
  const expectedId = environment.KAFKA_VERIFIED_IMAGE_ID;
  const expectedManifest = environment.KAFKA_VERIFIED_MANIFEST_DIGEST;
  const expectedConfig = environment.KAFKA_VERIFIED_CONFIG_DIGEST;
  const expectedArchive = environment.KAFKA_VERIFIED_ARCHIVE_SHA256;
  const expectedImageIdKind = environment.KAFKA_VERIFIED_IMAGE_ID_KIND;
  const expectedImageRef = environment.KAFKA_VERIFIED_IMAGE_REF;
  const expectedPlatform = environment.KAFKA_VERIFIED_IMAGE_PLATFORM;
  const producerArtifactId = String(environment.KAFKA_VERIFIED_PRODUCER_ARTIFACT_ID ?? '');
  const producerAttempt = String(environment.KAFKA_VERIFIED_PRODUCER_ATTEMPT ?? '');
  if (!expectedJobs.includes(job)) throw new Error(`Job ${job} is not an approved Kafka runtime consumer.`);
  if (environment.KAFKA_PRELOADED_IMAGE !== 'true' || expectedImageRef !== KAFKA_IMAGE_REF
    || expectedPlatform !== SECURITY_POLICY.platforms.image
    || !/^sha256:[a-f0-9]{64}$/.test(expectedId ?? '')
    || !/^sha256:[a-f0-9]{64}$/.test(expectedManifest ?? '')
    || !/^sha256:[a-f0-9]{64}$/.test(expectedConfig ?? '')
    || !/^[a-f0-9]{64}$/.test(expectedArchive ?? '')
    || !/^\d+$/.test(producerArtifactId) || !/^\d+$/.test(producerAttempt)
    || !SECURITY_POLICY.imageIdentity.dockerImageIdKinds.includes(expectedImageIdKind)) {
    throw new Error('Kafka runtime proof is missing its verified preloaded-image identity.');
  }
  if (!/^[a-f0-9]{40}$/.test(environment.GITHUB_SHA ?? '')
    || !/^\d+$/.test(environment.GITHUB_RUN_ID ?? '')
    || !/^\d+$/.test(environment.GITHUB_RUN_ATTEMPT ?? '')) {
    throw new Error('Kafka runtime proof is missing its tested SHA, run ID, or attempt.');
  }
  const broker = parseInspectLine(brokerInspect, 'Kafka broker');
  const initializer = parseInspectLine(initializerInspect, 'Kafka topic initializer');
  if (broker.imageId !== expectedId || initializer.imageId !== expectedId
    || broker.configuredImageRef !== expectedImageRef || initializer.configuredImageRef !== expectedImageRef) {
    throw new Error('Kafka broker or topic initializer does not use the verified shared image.');
  }
  if (broker.status !== 'running' || broker.running !== true || broker.health !== 'healthy') {
    throw new Error('Kafka broker is not running and healthy after startup.');
  }
  if (initializer.status !== 'exited' || initializer.running !== false || initializer.exitCode !== 0) {
    throw new Error('Kafka topic initializer was not retained as a successful stopped container.');
  }
  const hashContainerId = (containerId) => createHash('sha256').update(containerId).digest('hex');
  return {
    schemaVersion: 1,
    outcome: 'success',
    testedGitSha: environment.GITHUB_SHA,
    runId: environment.GITHUB_RUN_ID,
    runAttempt: environment.GITHUB_RUN_ATTEMPT,
    producerArtifactId,
    producerRunAttempt: producerAttempt,
    job,
    variant,
    imageRef: expectedImageRef,
    imagePlatform: expectedPlatform,
    imageIdDigest: expectedId,
    dockerImageIdKind: expectedImageIdKind,
    manifestDigest: expectedManifest,
    configDigest: expectedConfig,
    ociArchiveSha256: expectedArchive,
    broker: {
      containerIdSha256: hashContainerId(broker.containerId),
      imageId: broker.imageId,
      configuredImageRef: broker.configuredImageRef,
      status: broker.status,
      health: broker.health,
    },
    initializer: {
      containerIdSha256: hashContainerId(initializer.containerId),
      imageId: initializer.imageId,
      configuredImageRef: initializer.configuredImageRef,
      status: initializer.status,
      exitCode: initializer.exitCode,
    },
  };
}

function main(args) {
  if (args.length !== 3) {
    throw new Error('Usage: write-kafka-runtime-consumer-evidence.mjs <variant> <broker-inspect> <initializer-inspect>');
  }
  const [variant, brokerInspect, initializerInspect] = args;
  const evidence = buildKafkaRuntimeConsumerEvidence({
    job: process.env.GITHUB_JOB ?? '',
    variant,
    brokerInspect,
    initializerInspect,
    environment: process.env,
  });
  const outputPath = path.resolve('target/kafka-runtime-consumption-evidence.json');
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  process.stdout.write('Verified Kafka broker and topic initializer use the shared immutable image.\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
