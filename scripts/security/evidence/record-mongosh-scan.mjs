#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { sha256File } from './image-evidence-integrity.mjs';
import { mongoshSbomFile, mongoshSource } from './mongosh-scan.mjs';

const output = process.env.OUTPUT_DIRECTORY;
const cache = process.env.TRIVY_CACHE_DIR;
if (!output || !cache) throw new Error('MongoDB Shell scan requires an evidence directory and Trivy cache.');
const files = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const evidencePath = join(output, files.evidence);
const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
if (evidence.imageRef !== mongoshSource.imageRef || evidence.imagePlatform !== mongoshSource.platform
  || !/^sha256:[a-f0-9]{64}$/.test(evidence.imageIdDigest ?? '')) {
  throw new Error('MongoDB Shell scan requires the reviewed immutable MongoDB image.');
}

const temporary = mkdtempSync(join(tmpdir(), 'mongosh-scan-'));
let container;
try {
  const archive = join(temporary, 'mongosh.tgz');
  execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', '--max-time', '180', '--output', archive, mongoshSource.archive]);
  if (sha256File(archive) !== mongoshSource.archiveSha256) throw new Error('MongoDB Shell release archive SHA-256 mismatch.');

  container = docker('create', '--platform', mongoshSource.platform, evidence.imageIdDigest);
  if (docker('container', 'inspect', '--format', '{{.Image}}', container) !== evidence.imageIdDigest) {
    throw new Error('MongoDB Shell was extracted from a different Docker image.');
  }
  const imageBinary = join(temporary, 'image-mongosh');
  docker('cp', `${container}:${mongoshSource.binaryPath}`, imageBinary);
  const binarySha256 = sha256File(imageBinary);
  if (binarySha256 !== mongoshSource.binarySha256) throw new Error('MongoDB image contains a different MongoDB Shell binary.');

  const vendorBinary = join(temporary, 'vendor-mongosh');
  const sbom = join(temporary, mongoshSbomFile);
  const extract = (member, file) => writeFileSync(file, execFileSync('tar',
    ['-xOf', archive, '--', `${mongoshSource.archivePrefix}/${member}`], { maxBuffer: 256 * 1024 * 1024 }));
  extract('bin/mongosh', vendorBinary);
  extract('.sbom.json', sbom);
  if (sha256File(vendorBinary) !== binarySha256 || sha256File(sbom) !== mongoshSource.vendorSbomSha256) {
    throw new Error('The vendor SBOM is not linked to the exact MongoDB Shell bytes in the image.');
  }

  const database = join(cache, 'db', 'trivy.db');
  const databaseSha256 = sha256File(database);
  const report = JSON.parse(execFileSync('trivy', [
    'sbom', '--cache-dir', cache, '--skip-db-update', '--skip-java-db-update', '--skip-version-check',
    '--scanners', 'vuln', '--offline-scan', '--list-all-pkgs', '--format', 'json',
    '--severity', SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.join(','), '--exit-code', '0', sbom,
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  if (sha256File(database) !== databaseSha256) throw new Error('The MongoDB Shell vulnerability database changed during scanning.');
  writeFileSync(join(output, files.mongoshScan), JSON.stringify({
    schemaVersion: 1, imageIdDigest: evidence.imageIdDigest, imageEvidenceSha256: sha256File(evidencePath),
    binaryPath: mongoshSource.binaryPath, binarySha256, archiveSha256: mongoshSource.archiveSha256,
    vulnerabilityDatabaseSha256: databaseSha256, vendorSbomBase64: readFileSync(sbom).toString('base64'), report,
  }) + '\n');
} finally {
  if (container) docker('rm', container);
  rmSync(temporary, { recursive: true, force: true });
}
