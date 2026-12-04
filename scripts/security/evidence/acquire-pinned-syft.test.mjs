import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { acquirePinnedSyftArchive, assertPinnedSyftVersion, syftReleaseAsset } from './acquire-pinned-syft.mjs';

const payload = Buffer.from('trusted syft archive fixture');
const payloadSha256 = createHash('sha256').update(payload).digest('hex');

async function withServer(handler, callback) {
  const server = createServer(handler);
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  try {
    const address = server.address();
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolveClose) => {
      server.close(() => resolveClose());
      server.closeAllConnections();
    });
  }
}

function tempDirectory() {
  return mkdtempSync(join(tmpdir(), 'syft-acquisition-'));
}

function fixtureFetch(url) {
  return (_releaseUrl, options) => fetch(url, options);
}

test('builds the exact pinned official release asset and rejects unsupported platforms', () => {
  assert.deepEqual(syftReleaseAsset('1.57.2', 'linux', 'x64'), {
    asset: 'syft_1.57.2_linux_amd64.tar.gz',
    url: 'https://github.com/anchore/syft/releases/download/v1.57.2/syft_1.57.2_linux_amd64.tar.gz',
  });
  assert.throws(() => syftReleaseAsset('1.57.2', 'win32', 'x64'), /only linux\/amd64/);
  assert.throws(() => syftReleaseAsset('latest', 'linux', 'x64'), /version is malformed/);
});

test('requires the extracted executable to report the centrally pinned Syft version', () => {
  assert.doesNotThrow(() => assertPinnedSyftVersion('Application: syft\nVersion: 1.57.2', '1.57.2'));
  assert.throws(() => assertPinnedSyftVersion('Version: 1.57.20', '1.57.2'), /centrally pinned version/);
  assert.throws(() => assertPinnedSyftVersion('Version: 1.57.2', 'latest'), /centrally pinned version/);
});

test('downloads the pinned archive after HTTP 429 and publishes only verified bytes', async () => {
  let requests = 0;
  let authorization;
  const waits = [];
  const directory = tempDirectory();
  try {
    await withServer((request, response) => {
      requests += 1;
      authorization = request.headers.authorization;
      if (requests === 1) {
        response.writeHead(429, { 'Retry-After': '0' });
        response.end('rate limited');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': payload.length });
      response.end(payload);
    }, async (url) => {
      const archivePath = join(directory, 'syft.tar.gz');
      const result = await acquirePinnedSyftArchive({
        version: '1.57.2', expectedSha256: payloadSha256, archivePath,
        fetchImpl: fixtureFetch(url), sleep: async (ms) => waits.push(ms), random: () => 0,
        platform: 'linux', architecture: 'x64',
      });
      assert.equal(result.cacheHit, false);
      assert.equal(result.sha256, payloadSha256);
      assert.deepEqual(readFileSync(archivePath), payload);
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  assert.equal(requests, 2);
  assert.equal(authorization, undefined, 'the public release download must not receive a token');
  assert.deepEqual(waits, [0]);
});

test('rejects a corrupt cache hit without silently replacing it', async () => {
  const directory = tempDirectory();
  const archivePath = join(directory, 'syft.tar.gz');
  const corrupt = Buffer.from('corrupt cache bytes');
  writeFileSync(archivePath, corrupt);
  let requests = 0;
  try {
    await assert.rejects(acquirePinnedSyftArchive({
      version: '1.57.2', expectedSha256: payloadSha256, archivePath,
      fetchImpl: async () => { requests += 1; throw new Error('must not fetch after a corrupt cache hit'); },
      platform: 'linux', architecture: 'x64',
    }), /Cached Syft .* trusted SHA-256/);
    assert.deepEqual(readFileSync(archivePath), corrupt);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  assert.equal(requests, 0);
});

test('rejects a wrong release digest without publishing an archive or partial file', async () => {
  const directory = tempDirectory();
  const archivePath = join(directory, 'syft.tar.gz');
  try {
    await withServer((_request, response) => {
      response.writeHead(200, { 'Content-Length': payload.length });
      response.end(payload);
    }, async (url) => {
      await assert.rejects(acquirePinnedSyftArchive({
        version: '1.57.2', expectedSha256: '0'.repeat(64), archivePath,
        fetchImpl: fixtureFetch(url),
        platform: 'linux', architecture: 'x64',
      }), /Downloaded Syft .* trusted SHA-256/);
    });
    assert.deepEqual(readdirSync(directory), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('retries a transient response-body disconnect without reusing partial bytes', async () => {
  let requests = 0;
  const directory = tempDirectory();
  try {
    await withServer((_request, response) => {
      requests += 1;
      if (requests === 1) {
        response.writeHead(200, { 'Content-Length': '100' });
        response.write('partial');
        response.destroy();
        return;
      }
      response.writeHead(200, { 'Content-Length': payload.length });
      response.end(payload);
    }, async (url) => {
      const archivePath = join(directory, 'syft.tar.gz');
      const result = await acquirePinnedSyftArchive({
        version: '1.57.2', expectedSha256: payloadSha256, archivePath,
        fetchImpl: fixtureFetch(url), sleep: async () => {}, random: () => 0,
        platform: 'linux', architecture: 'x64',
      });
      assert.equal(result.cacheHit, false);
      assert.deepEqual(readFileSync(archivePath), payload);
    });
    assert.deepEqual(readdirSync(directory), ['syft.tar.gz']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  assert.equal(requests, 2);
});

test('verifies existing archive bytes on every cache hit', async () => {
  const directory = tempDirectory();
  const archivePath = join(directory, 'syft.tar.gz');
  writeFileSync(archivePath, payload);
  let requests = 0;
  try {
    const result = await acquirePinnedSyftArchive({
      version: '1.57.2', expectedSha256: payloadSha256, archivePath,
      fetchImpl: async () => { requests += 1; throw new Error('cache hit must avoid a release request'); },
      platform: 'linux', architecture: 'x64',
    });
    assert.equal(result.cacheHit, true);
    assert.equal(result.sha256, payloadSha256);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  assert.equal(requests, 0);
});
