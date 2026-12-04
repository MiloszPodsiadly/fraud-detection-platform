import assert from 'node:assert/strict';
import test from 'node:test';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { imageEntry } from '../config/image-inventory.mjs';
import { buildKafkaRuntimeConsumerEvidence } from './write-kafka-runtime-consumer-evidence.mjs';

const imageRef = imageEntry('infrastructure', 'apache-kafka-runtime').imageRef;
const id = `sha256:${'1'.repeat(64)}`;
const manifest = `sha256:${'2'.repeat(64)}`;
const config = `sha256:${'3'.repeat(64)}`;
const archive = '4'.repeat(64);
const brokerContainerId = 'a'.repeat(64);
const initializerContainerId = 'b'.repeat(64);
const composeProject = 'fdp86-dev-12345-2-local';

function projection({ id, imageId = id, configuredImageRef = imageRef, service, status, running, exitCode,
  health, project = composeProject } = {}) {
  return {
    id,
    imageId,
    configuredImageRef,
    service,
    project,
    state: { status, exitCode, running, health },
  };
}

const brokerProjection = (overrides = {}) => projection({
  id: brokerContainerId,
  imageId: id,
  service: 'kafka',
  status: 'running',
  running: true,
  exitCode: 0,
  health: 'healthy',
  ...overrides,
});
const initializerProjection = (overrides = {}) => projection({
  id: initializerContainerId,
  imageId: id,
  service: 'kafka-topics-init',
  status: 'exited',
  running: false,
  exitCode: 0,
  health: null,
  ...overrides,
});

function input(overrides = {}) {
  return {
    job: SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs[0],
    variant: 'dev',
    brokerInspect: brokerProjection(),
    initializerInspect: initializerProjection(),
    environment: {
      KAFKA_PRELOADED_IMAGE: 'true',
      KAFKA_VERIFIED_IMAGE_ID: id,
      KAFKA_VERIFIED_MANIFEST_DIGEST: manifest,
      KAFKA_VERIFIED_CONFIG_DIGEST: config,
      KAFKA_VERIFIED_ARCHIVE_SHA256: archive,
      KAFKA_VERIFIED_IMAGE_ID_KIND: 'config-digest',
      KAFKA_VERIFIED_IMAGE_REF: imageRef,
      KAFKA_VERIFIED_IMAGE_PLATFORM: SECURITY_POLICY.platforms.image,
      KAFKA_RUNTIME_EXPECTED_PROJECT: composeProject,
      KAFKA_VERIFIED_PRODUCER_ARTIFACT_ID: '987654',
      KAFKA_VERIFIED_PRODUCER_ATTEMPT: '2',
      GITHUB_SHA: 'a'.repeat(40),
      GITHUB_RUN_ID: '12345',
      GITHUB_RUN_ATTEMPT: '2',
    },
    ...overrides,
  };
}

test('records runtime evidence only when broker and stopped initializer use the verified image', () => {
  const evidence = buildKafkaRuntimeConsumerEvidence(input());
  assert.equal(evidence.outcome, 'success');
  assert.equal(evidence.broker.imageId, id);
  assert.equal(evidence.initializer.imageId, id);
  assert.equal(evidence.initializer.exitCode, 0);
  assert.equal(evidence.producerArtifactId, '987654');
  assert.equal(evidence.producerRunAttempt, '2');
  assert.equal(evidence.broker.running, true);
  assert.equal(evidence.initializer.running, false);
  assert.match(evidence.broker.containerIdSha256, /^[a-f0-9]{64}$/);

  const partialRerunEvidence = buildKafkaRuntimeConsumerEvidence(input({
    environment: { ...input().environment, KAFKA_VERIFIED_PRODUCER_ATTEMPT: '1' },
  }));
  assert.equal(partialRerunEvidence.runAttempt, '2');
  assert.equal(partialRerunEvidence.producerRunAttempt, '1');
});

test('rejects a broker retagged to another loaded image', () => {
  const evidence = input({ brokerInspect: brokerProjection({ imageId: `sha256:${'5'.repeat(64)}` }) });
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(evidence), /does not use the verified shared image/);
});

test('rejects a missing or failed initializer container', () => {
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({ initializerInspect: '' })), /projection is not valid JSON/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    initializerInspect: initializerProjection({ exitCode: 1 }),
  })), /not retained as a successful stopped container/);
});

test('accepts an initializer with absent health but requires a healthy broker', () => {
  assert.equal(buildKafkaRuntimeConsumerEvidence(input({
    initializerInspect: initializerProjection({ health: null }),
  })).initializer.health, undefined);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    brokerInspect: brokerProjection({ health: null }),
  })), /not running and healthy/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    brokerInspect: brokerProjection({ health: 'unhealthy' }),
  })), /not running and healthy/);
});

test('rejects wrong Compose service, project, duplicate container identity, and future producer attempt', () => {
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    brokerInspect: brokerProjection({ service: 'wrong-service' }),
  })), /malformed identity or state/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    initializerInspect: initializerProjection({ project: 'other-project' }),
  })), /different Compose project/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    initializerInspect: initializerProjection({ id: brokerContainerId, imageId: id }),
  })), /same container/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    environment: { ...input().environment, KAFKA_VERIFIED_PRODUCER_ATTEMPT: '3' },
  })), /invalid or newer than the runtime consumer attempt/);
});

test('rejects malformed or secret-bearing inspect projections', () => {
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({ brokerInspect: '{' })), /valid JSON/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    brokerInspect: { ...brokerProjection(), environment: ['password=hidden'] },
  })), /unexpected fields/);
});

test('rejects missing or unrelated requested Compose project before accepting container projections', () => {
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    environment: { ...input().environment, KAFKA_RUNTIME_EXPECTED_PROJECT: '' },
  })), /missing its verified preloaded-image identity/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    environment: { ...input().environment, KAFKA_RUNTIME_EXPECTED_PROJECT: 'other-project' },
  })), /different Compose project/);
});
