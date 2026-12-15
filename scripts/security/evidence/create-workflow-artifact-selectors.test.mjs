import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { SECURITY_POLICY } from '../config/policy.mjs';
import {
  createArtifactSelectorDocument,
  validateSharedImageProducerMappings,
} from './create-workflow-artifact-selectors.mjs';
import { IMAGE_SECURITY_INVENTORY } from '../config/image-inventory.mjs';

const selectorScript = fileURLToPath(new URL('./create-workflow-artifact-selectors.mjs', import.meta.url));

function runCli(args) {
  return spawnSync(process.execPath, [selectorScript, ...args], { encoding: 'utf8' });
}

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

test('platform selectors authenticate every Kafka consumer execution without downloading consumer artifacts', () => {
  const platformByBase = new Map(createArtifactSelectorDocument('platform').selectors.map((item) => [item.artifactBase, item]));
  const kafkaByBase = new Map(createArtifactSelectorDocument('kafka').selectors.map((item) => [item.artifactBase, item]));
  const metadataBases = [
    ...SECURITY_POLICY.platformGate.kafkaImageConsumers.map((job) =>
      `${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-${job}`),
    ...SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs.map((job) =>
      `${SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix}-${job}`),
  ];

  assert.equal(SECURITY_POLICY.platformGate.kafkaImageConsumers.length, 12);
  assert.equal(SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs.length, 3);
  for (const base of metadataBases) {
    const platformSelector = platformByBase.get(base);
    const kafkaSelector = kafkaByBase.get(base);
    assert.ok(platformSelector, `missing platform selector ${base}`);
    assert.deepEqual({
      producerJobId: platformSelector.producerJobId,
      producerJobName: platformSelector.producerJobName,
      matrixCell: platformSelector.matrixCell,
    }, {
      producerJobId: kafkaSelector.producerJobId,
      producerJobName: kafkaSelector.producerJobName,
      matrixCell: kafkaSelector.matrixCell,
    });
    assert.equal(platformSelector.download, false, `${base} must be metadata-only`);
    assert.equal(platformSelector.producerOutput, false, `${base} must not replace the shared image producer output`);
  }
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

test('shared BuildKit scan selector uses its actual CI producer in image and platform modes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fdp-shared-image-selectors-'));
  const path = join(directory, 'expected.json');
  try {
    const expectedArtifacts = Object.values(IMAGE_SECURITY_INVENTORY.groups).flatMap((entries) => entries.map((entry) => ({
      artifactBase: entry.artifactName,
      logicalName: entry.logicalName,
    })));
    expectedArtifacts.push(...SECURITY_POLICY.platformGate.historicalImageArtifacts.map((artifactBase) => ({
      artifactBase,
      logicalName: artifactBase,
    })));
    writeFileSync(path, JSON.stringify({ expectedArtifacts }));

    const imageSelectors = createArtifactSelectorDocument('image', path).selectors;
    const imageBuildkit = imageSelectors.find((item) => item.artifactBase === 'external-image-buildkit-builder-security');
    const platformBuildkit = createArtifactSelectorDocument('platform').selectors
      .find((item) => item.artifactBase === 'external-image-buildkit-builder-security');
    const expectedProducer = {
      producerJobId: 'hardened-buildkit',
      producerJobName: 'Build and verify the shared BuildKit image',
      matrixCell: null,
    };

    assert.deepEqual({
      producerJobId: imageBuildkit.producerJobId,
      producerJobName: imageBuildkit.producerJobName,
      matrixCell: imageBuildkit.matrixCell,
    }, expectedProducer);
    assert.deepEqual({
      producerJobId: platformBuildkit.producerJobId,
      producerJobName: platformBuildkit.producerJobName,
      matrixCell: platformBuildkit.matrixCell,
    }, expectedProducer);
    assert.equal(imageSelectors.find((item) => item.artifactBase === 'fdp39-release-image-security').producerJobId,
      'fdp39-release-governance');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('shared producer definitions and expected image logical names fail closed when invalid', () => {
  const validConfig = JSON.parse(readFileSync(new URL('../config/workflow-artifact-producers.json', import.meta.url), 'utf8'));
  assert.equal(validateSharedImageProducerMappings(validConfig), true);

  const invalidSharedProducer = structuredClone(validConfig);
  invalidSharedProducer.sharedImageProducers['external-image-buildkit-builder-security'].matrixCell = 'buildkit-builder';
  assert.throws(() => validateSharedImageProducerMappings(invalidSharedProducer), /non-matrix workflow job/);

  const conflictingProducer = structuredClone(validConfig);
  conflictingProducer.historicalImages['external-image-buildkit-builder-security'] = {
    jobId: 'buildkit-builder',
    jobName: 'Docker Compose CI / Infrastructure image / buildkit-builder',
    matrixCell: 'buildkit-builder',
  };
  assert.throws(() => validateSharedImageProducerMappings(conflictingProducer), /conflicting shared and historical/);

  const directory = mkdtempSync(join(tmpdir(), 'fdp-untrusted-logical-name-'));
  const path = join(directory, 'expected.json');
  try {
    writeFileSync(path, JSON.stringify({ expectedArtifacts: [
      { artifactBase: 'external-image-buildkit-builder-security', logicalName: 'fake-matrix-cell' },
    ] }));
    assert.throws(() => createArtifactSelectorDocument('image', path), /logical name does not match/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('Kafka CLI creates a missing nested output directory and preserves exact producer and consumer mappings', () => {
  const root = mkdtempSync(join(tmpdir(), 'fdp-selector-cli-kafka-'));
  try {
    const output = join(root, 'target', 'kafka-image-consumers', 'selectors.json');
    const result = runCli(['kafka', output]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const document = JSON.parse(readFileSync(output, 'utf8'));
    const byBase = new Map(document.selectors.map((item) => [item.artifactBase, item]));
    assert.equal(document.mode, 'kafka');
    assert.equal(byBase.get('kafka-test-image').producerJobId, 'kafka-test-image');
    assert.equal(byBase.get('kafka-test-image').producerJobName, 'Build shared patched Kafka test image');
    assert.equal(byBase.get('kafka-test-image').downloadGroup, 'producer');
    assert.equal(byBase.get('kafka-test-image').download, true);
    for (const consumer of SECURITY_POLICY.platformGate.kafkaImageConsumers) {
      assert.equal(byBase.get(`${SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix}-${consumer}`).downloadGroup, 'consumers');
    }
    for (const job of SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs) {
      assert.equal(byBase.get(`${SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix}-${job}`).downloadGroup, 'runtime');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('platform CLI creates its fresh-runner path with the complete required inventory', () => {
  const root = mkdtempSync(join(tmpdir(), 'fdp-selector-cli-platform-'));
  try {
    const output = join(root, 'target', 'platform-security', 'artifact-selectors.json');
    const result = runCli(['platform', output]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const document = JSON.parse(readFileSync(output, 'utf8'));
    const byBase = new Map(document.selectors.map((item) => [item.artifactBase, item]));
    assert.equal(document.mode, 'platform');
    for (const base of SECURITY_POLICY.platformGate.requiredArtifactBases) assert.ok(byBase.has(base), base);
    assert.equal(byBase.get('kafka-test-image').producerJobId, 'kafka-test-image');
    assert.equal(byBase.get('kafka-test-image').producerOutput, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('ordinary and historical image CLI inventories work with absent and existing parents deterministically', () => {
  const root = mkdtempSync(join(tmpdir(), 'fdp-selector-cli-image-'));
  try {
    const inventory = join(root, 'inventory.json');
    const output = join(root, 'target', 'image-security', 'selectors.json');
    writeFileSync(inventory, JSON.stringify({ expectedArtifacts: [
      { artifactBase: 'backend-image-alert-service-security', logicalName: 'alert-service' },
      { artifactBase: 'fdp39-release-image-security', logicalName: 'fdp39-release-image-security' },
    ] }));
    const first = runCli(['image', inventory, output]);
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const firstBytes = readFileSync(output, 'utf8');
    const document = JSON.parse(firstBytes);
    assert.deepEqual(document.selectors.map((item) => item.producerJobId), ['backend-images', 'fdp39-release-governance']);
    const second = runCli(['image', inventory, output]);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    assert.equal(readFileSync(output, 'utf8'), firstBytes);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CLI failures remove stale selectors and report malformed input, unsupported mode, missing inventory, and blocked parents', () => {
  const root = mkdtempSync(join(tmpdir(), 'fdp-selector-cli-failures-'));
  try {
    const stale = join(root, 'target', 'selectors.json');
    fs.mkdirSync(join(root, 'target'), { recursive: true });
    writeFileSync(stale, '{"stale":true}\n');
    const malformedInventory = join(root, 'bad.json');
    writeFileSync(malformedInventory, '{');
    const malformed = runCli(['image', malformedInventory, stale]);
    assert.notEqual(malformed.status, 0);
    assert.match(malformed.stderr, /Artifact selector preparation failed/);
    assert.equal(fs.existsSync(stale), false);

    const invalidModeOutput = join(root, 'invalid', 'selectors.json');
    const invalidMode = runCli(['unknown', invalidModeOutput]);
    assert.notEqual(invalidMode.status, 0);
    assert.equal(fs.existsSync(invalidModeOutput), false);

    const missingInventoryOutput = join(root, 'missing-inventory', 'selectors.json');
    const missingInventory = runCli(['image', join(root, 'absent.json'), missingInventoryOutput]);
    assert.notEqual(missingInventory.status, 0);
    assert.equal(fs.existsSync(missingInventoryOutput), false);

    const parentFile = join(root, 'parent-file');
    writeFileSync(parentFile, 'not a directory');
    const blockedParent = runCli(['platform', join(parentFile, 'selectors.json')]);
    assert.notEqual(blockedParent.status, 0);
    assert.match(blockedParent.stderr, /Artifact selector preparation failed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
