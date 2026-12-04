import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { createArtifactSelectorDocument } from './create-workflow-artifact-selectors.mjs';

test('platform selector inventory covers required evidence, every image, and its actual producer job', () => {
  const document = createArtifactSelectorDocument('platform');
  const byBase = new Map(document.selectors.map((item) => [item.artifactBase, item]));
  for (const base of SECURITY_POLICY.platformGate.requiredArtifactBases) assert.ok(byBase.has(base), base);
  assert.equal(byBase.get('npm-audit').producerJobName, 'Frontend npm Audit');
  assert.equal(byBase.get('external-image-dockerfile-syntax-security').producerJobName,
    'Docker Compose CI / Infrastructure image / dockerfile-syntax');
  assert.equal(byBase.get('kafka-test-image').download, false);
  assert.equal(new Set(document.selectors.map((item) => item.artifactBase)).size, document.selectors.length);
});

test('Kafka selectors require actual consuming jobs and isolate the producer download', () => {
  const document = createArtifactSelectorDocument('kafka');
  const byBase = new Map(document.selectors.map((item) => [item.artifactBase, item]));
  assert.equal(byBase.get('kafka-test-image').downloadGroup, 'producer');
  assert.equal(byBase.get('kafka-test-image').download, true);
  for (const job of SECURITY_POLICY.platformGate.kafkaImageConsumers) {
    assert.equal(byBase.get(`${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-${job}`).downloadGroup, 'consumers');
  }
  for (const job of SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs) {
    assert.equal(byBase.get(`${SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix}-${job}`).downloadGroup, 'runtime');
  }
});

test('image selector resolves current scan inventory against the trusted matrix jobs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fdp-artifact-selectors-'));
  const path = join(directory, 'expected.json');
  try {
    writeFileSync(path, JSON.stringify({ expectedArtifacts: [
      { artifactBase: 'backend-image-alert-service-security', logicalName: 'alert-service' },
      { artifactBase: 'fdp39-release-image-security', logicalName: 'fdp39-release-image-security' },
    ] }));
    const document = createArtifactSelectorDocument('image', path);
    assert.deepEqual(document.selectors.map((item) => item.producerJobId), ['backend-images', 'fdp39-release-governance']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
