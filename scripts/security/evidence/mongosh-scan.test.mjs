import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectMongoshScan, mongoshSource } from './mongosh-scan.mjs';
import { resolveImageScanContract } from './image-scan-contract.mjs';

const imageId = 'sha256:' + 'a'.repeat(64);
const evidenceSha256 = 'b'.repeat(64);
const scanSha256 = 'c'.repeat(64);
const databaseSha256 = 'd'.repeat(64);
const input = {
  imageRef: mongoshSource.imageRef,
  imageId,
  evidenceSha256,
  scanSha256,
  label: 'mongodb',
  scanResult: { artifactSha256: { mongoshScan: scanSha256 }, scanner: { vulnerabilityDatabase: { databaseSha256 } } },
};

test('the exact MongoDB image requires independent MongoDB Shell coverage', () => {
  const contract = resolveImageScanContract({ logicalName: 'mongodb', source: 'registry' });
  assert.equal(contract.mongoshImageRef, mongoshSource.imageRef);
  assert.deepEqual(contract.expectedPackageEcosystems, ['npm']);
  const result = inspectMongoshScan(input);
  assert.equal(result.results.length, 0);
  assert.match(result.failures[0], /missing|invalid/);
});

test('a locally generated MongoDB Shell SBOM does not replace the reviewed vendor bytes', () => {
  const result = inspectMongoshScan({ ...input, scan: {
    schemaVersion: 1, imageIdDigest: imageId, imageEvidenceSha256: evidenceSha256,
    binaryPath: mongoshSource.binaryPath, binarySha256: mongoshSource.binarySha256,
    archiveSha256: mongoshSource.archiveSha256, vulnerabilityDatabaseSha256: databaseSha256,
    vendorSbomBase64: Buffer.from(JSON.stringify({ bomFormat: 'CycloneDX', components: [] })).toString('base64'),
  } });
  assert.equal(result.results.length, 0);
  assert.match(result.failures[0], /does not match the reviewed release bytes/);
});
