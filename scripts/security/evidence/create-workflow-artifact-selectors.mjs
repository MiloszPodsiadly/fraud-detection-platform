#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY } from '../config/image-inventory.mjs';

const PRODUCER_CONFIG_PATH = fileURLToPath(new URL('../config/workflow-artifact-producers.json', import.meta.url));
const config = JSON.parse(readFileSync(PRODUCER_CONFIG_PATH, 'utf8'));
if (config.schemaVersion !== 1) throw new Error('Artifact producer inventory has an unsupported schema.');

export function validateSharedImageProducerMappings(producerConfig = config) {
  const shared = producerConfig.sharedImageProducers;
  if (!shared || typeof shared !== 'object' || Array.isArray(shared)) {
    throw new Error('Trusted shared image producer mappings must be an object.');
  }
  const historical = producerConfig.historicalImages ?? {};
  const inventoryEntries = Object.values(IMAGE_SECURITY_INVENTORY.groups).flat();
  const inventoryArtifactBases = new Set(inventoryEntries.map((entry) => entry.artifactName));

  for (const [artifactBase, producer] of Object.entries(shared)) {
    if (!inventoryArtifactBases.has(artifactBase)) {
      throw new Error(`Shared image producer ${artifactBase} is absent from the trusted image inventory.`);
    }
    if (Object.hasOwn(historical, artifactBase)) {
      throw new Error(`Image artifact ${artifactBase} has conflicting shared and historical producer mappings.`);
    }
    if (!producer || typeof producer !== 'object' || Array.isArray(producer)
        || Object.keys(producer).sort().join(',') !== 'jobId,jobName,matrixCell'
        || typeof producer.jobId !== 'string' || !producer.jobId.trim()
        || typeof producer.jobName !== 'string' || !producer.jobName.trim()
        || producer.matrixCell !== null
        || Object.hasOwn(producerConfig.imageMatrixJobs ?? {}, producer.jobId)) {
      throw new Error(`Shared image producer ${artifactBase} must bind a named non-matrix workflow job.`);
    }
  }
  return true;
}

validateSharedImageProducerMappings();

function addSelector(selectors, artifactBase, producer, extras = {}) {
  if (!producer || typeof producer.jobId !== 'string' || typeof producer.jobName !== 'string') {
    throw new Error(`Trusted producer mapping is missing for artifact ${artifactBase}.`);
  }
  selectors.push({
    artifactBase,
    producerJobId: producer.jobId,
    producerJobName: producer.jobName,
    matrixCell: producer.matrixCell ?? null,
    downloadGroup: extras.downloadGroup ?? 'default',
    download: extras.download ?? producer.download !== false,
    producerOutput: extras.producerOutput ?? false,
  });
}

function imageProducer(artifactBase, logicalName) {
  const inventoryEntry = Object.entries(IMAGE_SECURITY_INVENTORY.groups)
    .flatMap(([group, entries]) => entries.map((item) => ({ group, item })))
    .find(({ item }) => item.artifactName === artifactBase);
  if (!config.historicalImages[artifactBase] && inventoryEntry
      && logicalName !== undefined && logicalName !== inventoryEntry.item.logicalName) {
    throw new Error(`Image artifact ${artifactBase} logical name does not match the trusted image inventory.`);
  }
  if (config.historicalImages[artifactBase]) return config.historicalImages[artifactBase];
  if (config.sharedImageProducers[artifactBase]) return config.sharedImageProducers[artifactBase];
  if (!inventoryEntry) return null;
  const { group, item } = inventoryEntry;
  const jobId = group === 'backend' ? 'backend-images' : group === 'services' ? 'service-images' : 'infrastructure-images';
  const groupConfig = config.imageMatrixJobs[jobId];
  if (!groupConfig) throw new Error(`Trusted image matrix mapping is missing for ${jobId}.`);
  return { jobId, jobName: groupConfig.jobNamePrefix + item.logicalName, matrixCell: item.logicalName };
}

function imageSelectors(expectedInventoryPath) {
  const expected = JSON.parse(readFileSync(resolve(expectedInventoryPath), 'utf8'));
  if (!Array.isArray(expected.expectedArtifacts) || expected.expectedArtifacts.length === 0) {
    throw new Error('Expected image inventory has no artifacts.');
  }
  return expected.expectedArtifacts.map((entry) => {
    const producer = imageProducer(entry.artifactBase, entry.logicalName);
    if (!producer) throw new Error(`Image artifact ${entry.artifactBase} is absent from the trusted inventory.`);
    return {
      artifactBase: entry.artifactBase,
      producerJobId: producer.jobId,
      producerJobName: producer.jobName,
      matrixCell: producer.matrixCell ?? null,
      downloadGroup: 'images',
      download: true,
      producerOutput: false,
    };
  });
}

function platformSelectors() {
  const selectors = [];
  for (const base of SECURITY_POLICY.platformGate.requiredArtifactBases) {
    addSelector(selectors, base, config.platformArtifacts[base], { downloadGroup: 'platform' });
  }
  addSelector(selectors, 'kafka-test-image', config.platformArtifacts['kafka-test-image'], { download: false, producerOutput: true });
  const consumerPrefix = SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix;
  for (const consumer of SECURITY_POLICY.platformGate.kafkaImageConsumers) {
    addSelector(selectors, `${consumerPrefix}-${consumer}`, config.kafkaConsumers[consumer], {
      downloadGroup: 'platform', download: false,
    });
  }
  const runtimePrefix = SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix;
  for (const job of SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs) {
    addSelector(selectors, `${runtimePrefix}-${job}`, config.kafkaRuntimeJobs[job], {
      downloadGroup: 'platform', download: false,
    });
  }
  for (const [group, entries] of Object.entries(IMAGE_SECURITY_INVENTORY.groups)) {
    for (const entry of entries) {
      const jobId = group === 'backend' ? 'backend-images' : group === 'services' ? 'service-images' : 'infrastructure-images';
      addSelector(selectors, entry.artifactName, imageProducer(entry.artifactName, entry.logicalName), {
        downloadGroup: 'platform', matrixCell: entry.logicalName,
      });
    }
  }
  for (const base of SECURITY_POLICY.platformGate.historicalImageArtifacts) {
    addSelector(selectors, base, config.historicalImages[base], { downloadGroup: 'platform' });
  }
  return selectors;
}

function kafkaSelectors() {
  const selectors = [];
  addSelector(selectors, 'kafka-test-image', config.platformArtifacts['kafka-test-image'], { downloadGroup: 'producer', producerOutput: true, download: true });
  const consumerPrefix = SECURITY_POLICY.platformGate.kafkaImageConsumerArtifactPrefix;
  for (const consumer of SECURITY_POLICY.platformGate.kafkaImageConsumers) {
    addSelector(selectors, `${consumerPrefix}-${consumer}`, config.kafkaConsumers[consumer], { downloadGroup: 'consumers' });
  }
  const runtimePrefix = SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceArtifactPrefix;
  for (const job of SECURITY_POLICY.platformGate.kafkaRuntimeEvidenceJobs) {
    addSelector(selectors, `${runtimePrefix}-${job}`, config.kafkaRuntimeJobs[job], { downloadGroup: 'runtime' });
  }
  return selectors;
}

export function createArtifactSelectorDocument(mode, expectedInventoryPath = null) {
  const selectors = mode === 'platform' ? platformSelectors()
    : mode === 'kafka' ? kafkaSelectors()
      : mode === 'image' && expectedInventoryPath ? imageSelectors(expectedInventoryPath) : null;
  if (!selectors) throw new Error('Artifact selector mode must be platform, kafka, or image with an expected inventory.');
  const bases = selectors.map((item) => item.artifactBase);
  if (new Set(bases).size !== bases.length) throw new Error('Trusted selector generation produced duplicate artifact bases.');
  return { schemaVersion: 1, mode, selectors };
}

function writeSelectorDocumentAtomically(destination, document) {
  mkdirSync(dirname(destination), { recursive: true });
  const temporary = `${destination}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`, { flag: 'wx' });
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const [mode, second, third] = process.argv.slice(2);
    const expectedInventoryPath = mode === 'image' ? second : null;
    const outputPath = mode === 'image' ? third : second;
    if (!outputPath || (mode === 'image' && !expectedInventoryPath) || process.argv.length !== (mode === 'image' ? 5 : 4)) {
      throw new Error('Usage: node create-workflow-artifact-selectors.mjs <platform|kafka> <output.json> | image <expected-inventory.json> <output.json>');
    }
    const destination = resolve(outputPath);
    rmSync(destination, { force: true });
    const document = createArtifactSelectorDocument(mode, expectedInventoryPath);
    writeSelectorDocumentAtomically(destination, document);
    console.log(`Created ${document.selectors.length} trusted ${mode} artifact selectors.`);
  } catch (error) {
    console.error(`Artifact selector preparation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
