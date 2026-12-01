import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { RYUK_BINARY_PATH } from './ryuk-go-scan.mjs';
import { resolveImageScanContract } from './image-scan-contract.mjs';

const files = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const { OUTPUT_DIRECTORY, TRIVY_CACHE_DIR } = process.env;
if (!OUTPUT_DIRECTORY || !TRIVY_CACHE_DIR) throw new Error('OUTPUT_DIRECTORY and TRIVY_CACHE_DIR are required.');
const directory = resolve(OUTPUT_DIRECTORY);
const cacheDirectory = resolve(TRIVY_CACHE_DIR);
const evidencePath = join(directory, files.evidence);
const rawSbomPath = join(directory, files.rawSbom);
const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
const contract = resolveImageScanContract({ logicalName: 'testcontainers-ryuk', source: 'registry' });
if (evidence.imageRef !== contract.ryukImageRef || evidence.imagePlatform !== SECURITY_POLICY.platforms.image
  || !/^sha256:[a-f0-9]{64}$/.test(evidence.imageIdDigest ?? '')) {
  throw new Error('Ryuk supplementary scan requires the exact pinned image and policy platform.');
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

const scratch = mkdtempSync(join(tmpdir(), 'fdp-ryuk-scan-'));
const binaryPath = join(scratch, 'ryuk');
const reportPath = join(scratch, 'trivy-sbom.json');
try {
  const container = execFileSync('docker', ['create', '--pull=never', '--platform', evidence.imagePlatform, evidence.imageIdDigest], {
    encoding: 'utf8', timeout: 30_000,
  }).trim();
  if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Docker did not return a valid Ryuk container ID.');
  try {
    execFileSync('docker', ['cp', `${container}:${RYUK_BINARY_PATH}`, binaryPath], { timeout: 30_000 });
  } finally {
    execFileSync('docker', ['rm', '-v', container], { timeout: 30_000 });
  }
  if (!lstatSync(binaryPath).isFile()) throw new Error('Ryuk binary copy did not produce a regular file.');

  const database = join(cacheDirectory, 'db', 'trivy.db');
  const [binarySha256, imageEvidenceSha256, rawSbomSha256, vulnerabilityDatabaseSha256] = await Promise.all([
    hashFile(binaryPath), hashFile(evidencePath), hashFile(rawSbomPath), hashFile(database),
  ]);
  execFileSync('trivy', [
    'sbom', '--cache-dir', cacheDirectory, '--cache-backend', 'memory', '--skip-db-update', '--skip-java-db-update',
    '--skip-version-check', '--offline-scan', '--scanners', 'vuln', '--list-all-pkgs', '--no-progress',
    '--severity', SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.join(','), '--format', 'json', '--exit-code', '0',
    '--timeout', SECURITY_POLICY.vulnerabilityPolicy.imageTimeout, '--output', reportPath, files.rawSbom,
  ], { cwd: directory, stdio: 'inherit' });
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  writeFileSync(join(directory, files.ryukGoScan), JSON.stringify({
    schemaVersion: 1, binaryPath: RYUK_BINARY_PATH, binarySha256, imageEvidenceSha256,
    rawSbomSha256, vulnerabilityDatabaseSha256, report,
  }, null, 2) + '\n');
} finally {
  rmSync(binaryPath, { force: true });
  rmSync(reportPath, { force: true });
  rmdirSync(scratch);
}
