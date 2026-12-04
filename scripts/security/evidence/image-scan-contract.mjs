import { IMAGE_SECURITY_INVENTORY } from '../config/image-inventory.mjs';
import { mongoshSource } from './mongosh-scan.mjs';

const javaApplicationImages = new Set([
  'transaction-ingest-service',
  'transaction-simulator-service',
  'feature-enricher-service',
  'fraud-scoring-service',
  'alert-service',
  'audit-trust-authority',
  'model-promotion-policy-publisher',
]);

const historicalApplicationImages = new Map([
  ['fdp37-alert-service-image-security', 'alert-service'],
  ['fdp38-alert-service-fixture-image-security', 'alert-service'],
  ['fdp39-release-image-security', 'alert-service'],
  ['fdp39-fixture-image-security', 'alert-service'],
]);
const reviewedPrometheus = 'prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06';
const hasStandalonePrometheus = IMAGE_SECURITY_INVENTORY.groups.infrastructure
  .some(({ logicalName, imageRef }) => logicalName === 'prometheus' && imageRef === reviewedPrometheus);
const hasReviewedMongoShell = IMAGE_SECURITY_INVENTORY.groups.infrastructure
  .some(({ logicalName, imageRef }) => logicalName === 'mongodb' && imageRef === mongoshSource.imageRef);

const languageEcosystems = new Map([
  ...[...javaApplicationImages, 'apache-kafka-runtime'].map((name) => [name, ['maven']]),
  ['ml-inference-service', ['pypi']],
  ['node-builder', ['npm']],
  ['buildkit-builder', ['golang']],
  ['dockerfile-syntax', ['golang']],
  ['mongodb', hasReviewedMongoShell ? ['npm'] : ['golang', 'npm']],
  ['prometheus', ['golang']],
  ['grafana', ['golang', 'npm']],
  ['ollama-opt-in', ['golang']],
  ['testcontainers-ryuk', ['golang']],
  ['keycloak', ['maven']],
  ['python-runtime', ['pypi']],
  ['maven-builder', ['maven']],
  ...[...historicalApplicationImages].map(([, currentImage]) => [currentImage, ['maven']]),
]);

export function expectedScanCategories({ logicalName, source }) {
  const imagePurpose = historicalApplicationImages.get(logicalName) ?? logicalName;
  const hasLanguageInventory = languageEcosystems.has(imagePurpose)
    || (source === 'buildx-loaded-image' && languageEcosystems.has(logicalName));
  // The pinned Dockerfile frontend and Ryuk are scratch images with no OS package database.
  const noOsDatabase = ['dockerfile-syntax', 'testcontainers-ryuk'].includes(logicalName)
    || (logicalName === 'prometheus' && hasStandalonePrometheus);
  const categories = noOsDatabase ? [] : ['os-pkgs'];
  if (hasLanguageInventory) categories.push('lang-pkgs');
  return categories;
}

export function expectedPackageEcosystems({ logicalName }) {
  const imagePurpose = historicalApplicationImages.get(logicalName) ?? logicalName;
  return [...(languageEcosystems.get(imagePurpose) ?? [])];
}

export function resolveImageScanContract({ logicalName, source }) {
  const normalizedSource = source === 'buildx-loaded-image' ? 'buildx'
    : source === 'registry-pinned' ? 'registry' : source;
  const inventoryEntry = Object.values(IMAGE_SECURITY_INVENTORY.groups).flat()
    .find((entry) => entry.logicalName === logicalName && entry.source === normalizedSource);
  const historicalBuildxImage = historicalApplicationImages.has(logicalName) && normalizedSource === 'buildx';
  if ((!inventoryEntry && !historicalBuildxImage) || !['buildx', 'registry'].includes(normalizedSource)) {
    throw new Error(`Image scan contract is not present in the authoritative inventory: ${String(logicalName)} (${String(source)}).`);
  }
  const scanSource = normalizedSource === 'buildx' ? 'buildx-loaded-image' : 'registry-pinned';
  const ryukImageRef = logicalName === 'testcontainers-ryuk' ? inventoryEntry.imageRef : null;
  return Object.freeze({
    logicalName,
    source: normalizedSource,
    expectedScanCategories: expectedScanCategories({ logicalName, source: scanSource }),
    expectedPackageEcosystems: expectedPackageEcosystems({ logicalName }),
    standalonePrometheus: logicalName === 'prometheus' && inventoryEntry?.imageRef === reviewedPrometheus ? reviewedPrometheus : null,
    mongoshImageRef: logicalName === 'mongodb' && inventoryEntry?.imageRef === mongoshSource.imageRef ? mongoshSource.imageRef : null,
    ryukImageRef,
  });
}
