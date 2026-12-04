#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { fetchWithBoundedRetry } from '../network/bounded-http-retry.mjs';

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

export function syftReleaseAsset(version, platform = process.platform, architecture = process.arch) {
  if (!VERSION_PATTERN.test(version ?? '')) throw new Error('The pinned Syft version is malformed.');
  if (platform !== 'linux' || architecture !== 'x64') {
    throw new Error(`Pinned Syft acquisition supports only linux/amd64, not ${platform}/${architecture}.`);
  }
  const asset = `syft_${version}_linux_amd64.tar.gz`;
  return {
    asset,
    url: `https://github.com/anchore/syft/releases/download/v${version}/${asset}`,
  };
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function assertPinnedSyftVersion(versionOutput, version) {
  if (!VERSION_PATTERN.test(version ?? '')
    || !new RegExp(`\\b${version.replaceAll('.', '\\.')}\\b`).test(String(versionOutput ?? ''))) {
    throw new Error('Installed Syft binary does not report the centrally pinned version.');
  }
}

export async function acquirePinnedSyftArchive({
  version,
  expectedSha256,
  archivePath,
  fetchImpl = fetch,
  sleep,
  random,
  now,
  onRetry,
  platform = process.platform,
  architecture = process.arch,
}) {
  if (!SHA256_PATTERN.test(expectedSha256 ?? '')) throw new Error('The pinned Syft archive SHA-256 is missing or malformed.');
  const { url, asset } = syftReleaseAsset(version, platform, architecture);
  const destination = resolve(archivePath ?? '');
  if (!archivePath || !destination) throw new Error('The Syft archive cache path is missing.');
  mkdirSync(join(destination, '..'), { recursive: true });

  if (existsSync(destination)) {
    const metadata = lstatSync(destination);
    if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error('Cached Syft archive is not a regular file.');
    const actualDigest = sha256(readFileSync(destination));
    if (actualDigest !== expectedSha256) {
      throw new Error(`Cached Syft ${asset} failed its trusted SHA-256 check.`);
    }
    return { archivePath: destination, url, asset, cacheHit: true, sha256: actualDigest };
  }

  const bytes = await fetchWithBoundedRetry(url, {
    fetchImpl,
    sleep,
    random,
    now,
    onRetry,
    operation: `Syft ${asset} download`,
    headers: { Accept: 'application/octet-stream' },
    consumeResponse: async (response) => new Uint8Array(await response.arrayBuffer()),
  });
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error(`Syft ${asset} download was empty.`);
  const actualDigest = sha256(bytes);
  if (actualDigest !== expectedSha256) throw new Error(`Downloaded Syft ${asset} failed its trusted SHA-256 check.`);

  const temporary = `${destination}.${process.pid}.${Date.now()}.part`;
  try {
    writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
  return { archivePath: destination, url, asset, cacheHit: false, sha256: actualDigest };
}

export function installPinnedSyft({ archivePath, installDirectory, version }) {
  if (!VERSION_PATTERN.test(version ?? '')) throw new Error('The pinned Syft version is malformed.');
  const archive = resolve(archivePath ?? '');
  const destinationDirectory = resolve(installDirectory ?? '');
  if (!archivePath || !installDirectory || !existsSync(archive)) throw new Error('The verified Syft archive is unavailable.');
  mkdirSync(destinationDirectory, { recursive: true });
  const extractionDirectory = mkdtempSync(join(destinationDirectory, '.extract-'));
  const candidate = join(extractionDirectory, 'syft');
  const installed = join(destinationDirectory, 'syft');
  try {
    execFileSync('tar', ['-xzf', archive, '-C', extractionDirectory, 'syft'], { stdio: 'pipe', windowsHide: true });
    const candidateMetadata = lstatSync(candidate);
    if (!candidateMetadata.isFile() || candidateMetadata.isSymbolicLink() || candidateMetadata.size === 0) {
      throw new Error('Pinned Syft archive did not contain a regular non-empty syft executable.');
    }
    chmodSync(candidate, 0o755);
    const versionOutput = execFileSync(candidate, ['version'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, windowsHide: true,
    });
    assertPinnedSyftVersion(versionOutput, version);
    renameSync(candidate, installed);
    return installed;
  } catch (error) {
    if (error?.message?.includes('Pinned Syft') || error?.message?.includes('Installed Syft')) throw error;
    throw new Error(`Verified Syft archive extraction or version validation failed: ${error.message}`);
  } finally {
    rmSync(extractionDirectory, { recursive: true, force: true });
  }
}

async function main() {
  const version = process.env.SYFT_VERSION ?? SECURITY_POLICY.tools.syft;
  const expectedSha256 = process.env.SYFT_SHA256 ?? SECURITY_POLICY.downloadIntegrity.syftLinuxAmd64Sha256;
  const runnerTemp = resolve(process.env.RUNNER_TEMP ?? '');
  if (!process.env.RUNNER_TEMP || !process.env.GITHUB_OUTPUT) throw new Error('RUNNER_TEMP and GITHUB_OUTPUT are required.');
  const archivePath = process.env.SYFT_ARCHIVE_PATH ?? join(runnerTemp, `syft_${version}_linux_amd64.tar.gz`);
  const installDirectory = process.env.SYFT_INSTALL_DIRECTORY ?? join(runnerTemp, `syft-${version}-linux-amd64-bin`);
  const result = await acquirePinnedSyftArchive({
    version,
    expectedSha256,
    archivePath,
    onRetry: ({ status, attempt, waitMs, remainingMs }) => {
      console.warn(`Transient Syft download response: status=${status ?? 'transport'}, attempt=${attempt}, waitMs=${waitMs}, remainingMs=${remainingMs}.`);
    },
  });
  const executable = installPinnedSyft({ archivePath: result.archivePath, installDirectory, version });
  writeFileSync(process.env.GITHUB_OUTPUT, `syft_path=${executable}\n`, { flag: 'a' });
  console.log(`Acquired verified Syft ${version} archive (${result.cacheHit ? 'verified cache hit' : 'verified release download'}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(`Pinned Syft acquisition failed: ${error.message}`);
    process.exitCode = 1;
  });
}
