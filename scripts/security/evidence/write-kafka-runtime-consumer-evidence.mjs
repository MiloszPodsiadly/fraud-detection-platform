#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY, imageEntry } from '../config/image-inventory.mjs';

const KAFKA_IMAGE_REF = imageEntry('infrastructure', 'apache-kafka-runtime')?.imageRef;

function parseInspectProjection(value, expectedService, label) {
  let projection = value;
  if (typeof value === 'string') {
    try {
      projection = JSON.parse(value);
    } catch {
      throw new Error(`${label} Docker inspect projection is not valid JSON.`);
    }
  }
  const fields = ['id', 'imageId', 'configuredImageRef', 'service', 'project', 'state'];
  if (!projection || typeof projection !== 'object' || Array.isArray(projection)
    || Object.keys(projection).length !== fields.length
    || fields.some((field) => !Object.hasOwn(projection, field))) {
    throw new Error(`${label} Docker inspect projection is incomplete or contains unexpected fields.`);
  }
  const state = projection.state;
  const stateFields = ['status', 'exitCode', 'running', 'health'];
  if (!state || typeof state !== 'object' || Array.isArray(state)
    || Object.keys(state).length !== stateFields.length
    || stateFields.some((field) => !Object.hasOwn(state, field))
    || !/^[a-f0-9]{64}$/.test(projection.id ?? '')
    || !/^sha256:[a-f0-9]{64}$/.test(projection.imageId ?? '')
    || typeof projection.configuredImageRef !== 'string' || projection.configuredImageRef.length === 0
    || projection.service !== expectedService
    || typeof projection.project !== 'string' || projection.project.length === 0
    || typeof state.status !== 'string' || !Number.isSafeInteger(state.exitCode) || state.exitCode < 0
    || typeof state.running !== 'boolean'
    || (state.health !== null && !['healthy', 'unhealthy', 'starting'].includes(state.health))) {
    throw new Error(`${label} Docker inspect projection contains malformed identity or state fields.`);
  }
  return {
    containerId: projection.id,
    imageId: projection.imageId,
    configuredImageRef: projection.configuredImageRef,
    service: projection.service,
    project: projection.project,
    status: state.status,
    exitCode: state.exitCode,
    running: state.running,
    health: state.health,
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
  const expectedProject = environment.KAFKA_RUNTIME_EXPECTED_PROJECT;
  const producerArtifactId = String(environment.KAFKA_VERIFIED_PRODUCER_ARTIFACT_ID ?? '');
  const producerAttempt = String(environment.KAFKA_VERIFIED_PRODUCER_ATTEMPT ?? '');
  if (!expectedJobs.includes(job)) throw new Error(`Job ${job} is not an approved Kafka runtime consumer.`);
  if (environment.KAFKA_PRELOADED_IMAGE !== 'true' || expectedImageRef !== KAFKA_IMAGE_REF
    || expectedPlatform !== SECURITY_POLICY.platforms.image
    || !/^sha256:[a-f0-9]{64}$/.test(expectedId ?? '')
    || !/^sha256:[a-f0-9]{64}$/.test(expectedManifest ?? '')
    || !/^sha256:[a-f0-9]{64}$/.test(expectedConfig ?? '')
    || !/^[a-f0-9]{64}$/.test(expectedArchive ?? '')
    || !/^[a-z0-9][a-z0-9_-]*$/.test(expectedProject ?? '')
    || !/^\d+$/.test(producerArtifactId) || !/^\d+$/.test(producerAttempt)
    || !SECURITY_POLICY.imageIdentity.dockerImageIdKinds.includes(expectedImageIdKind)) {
    throw new Error('Kafka runtime proof is missing its verified preloaded-image identity.');
  }
  if (!/^[a-f0-9]{40}$/.test(environment.GITHUB_SHA ?? '')
    || !/^[1-9][0-9]*$/.test(environment.GITHUB_RUN_ID ?? '')
    || !/^[1-9][0-9]*$/.test(environment.GITHUB_RUN_ATTEMPT ?? '')) {
    throw new Error('Kafka runtime proof is missing its tested SHA, run ID, or attempt.');
  }
  if (!/^[1-9][0-9]*$/.test(producerAttempt)
    || !/^[1-9][0-9]*$/.test(environment.GITHUB_RUN_ATTEMPT ?? '')
    || BigInt(producerAttempt) > BigInt(environment.GITHUB_RUN_ATTEMPT)) {
    throw new Error('Kafka producer artifact attempt is invalid or newer than the runtime consumer attempt.');
  }
  const broker = parseInspectProjection(brokerInspect, 'kafka', 'Kafka broker');
  const initializer = parseInspectProjection(initializerInspect, 'kafka-topics-init', 'Kafka topic initializer');
  if (broker.containerId === initializer.containerId) {
    throw new Error('Kafka broker and topic initializer resolve to the same container.');
  }
  if (broker.project !== expectedProject || initializer.project !== expectedProject) {
    throw new Error('Kafka broker or topic initializer belongs to a different Compose project.');
  }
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
      service: broker.service,
      project: broker.project,
      status: broker.status,
      running: broker.running,
      health: broker.health,
    },
    initializer: {
      containerIdSha256: hashContainerId(initializer.containerId),
      imageId: initializer.imageId,
      configuredImageRef: initializer.configuredImageRef,
      service: initializer.service,
      project: initializer.project,
      status: initializer.status,
      running: initializer.running,
      exitCode: initializer.exitCode,
    },
  };
}

function main(args) {
  if (args.length !== 3) {
    throw new Error('Usage: write-kafka-runtime-consumer-evidence.mjs <variant> <broker-inspect> <initializer-inspect>');
  }
  const [variant, brokerPath, initializerPath] = args;
  const readProjection = (filePath, label) => {
    try {
      return JSON.parse(readFileSync(filePath, 'utf8'));
    } catch {
      throw new Error(`${label} sanitized Docker inspect file is missing or malformed.`);
    }
  };
  const evidence = buildKafkaRuntimeConsumerEvidence({
    job: process.env.GITHUB_JOB ?? '',
    variant,
    brokerInspect: readProjection(brokerPath, 'Kafka broker'),
    initializerInspect: readProjection(initializerPath, 'Kafka topic initializer'),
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
