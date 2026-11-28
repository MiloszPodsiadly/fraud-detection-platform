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

function input(overrides = {}) {
  return {
    job: SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs[0],
    variant: 'dev',
    brokerInspect: `${brokerContainerId}|${id}|${imageRef}|running|0|true|healthy`,
    initializerInspect: `${initializerContainerId}|${id}|${imageRef}|exited|0|false|<no value>`,
    environment: {
      KAFKA_PRELOADED_IMAGE: 'true',
      KAFKA_VERIFIED_IMAGE_ID: id,
      KAFKA_VERIFIED_MANIFEST_DIGEST: manifest,
      KAFKA_VERIFIED_CONFIG_DIGEST: config,
      KAFKA_VERIFIED_ARCHIVE_SHA256: archive,
      KAFKA_VERIFIED_IMAGE_ID_KIND: 'config-digest',
      KAFKA_VERIFIED_IMAGE_REF: imageRef,
      KAFKA_VERIFIED_IMAGE_PLATFORM: SECURITY_POLICY.platforms.image,
      KAFKA_VERIFIED_PRODUCER_ARTIFACT_ID: '987654',
      KAFKA_VERIFIED_PRODUCER_ATTEMPT: '1',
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
  assert.equal(evidence.producerRunAttempt, '1');
  assert.match(evidence.broker.containerIdSha256, /^[a-f0-9]{64}$/);
});

test('rejects a broker retagged to another loaded image', () => {
  const evidence = input({ brokerInspect: `${brokerContainerId}|sha256:${'5'.repeat(64)}|${imageRef}|running|0|true|healthy` });
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(evidence), /does not use the verified shared image/);
});

test('rejects a missing or failed initializer container', () => {
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({ initializerInspect: '' })), /inspect projection is incomplete/);
  assert.throws(() => buildKafkaRuntimeConsumerEvidence(input({
    initializerInspect: `${initializerContainerId}|${id}|${imageRef}|exited|1|false|<no value>`,
  })), /not retained as a successful stopped container/);
});
