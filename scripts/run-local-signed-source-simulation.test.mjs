import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bootstrapSignedSourceFixtures } from './bootstrap-local-signed-source.mjs';
import {
  buildLocalSimulationRequest,
  createLocalSimulationRunManifest,
  MAX_RESPONSE_BYTES,
  MAX_EVENTS,
  normalizeSimulationBaseUrl,
  runLocalSimulation,
  signLocalSimulationRequest,
  sourcePayloadCommitment,
  sourceSignedBytes,
} from './run-local-signed-source-simulation.mjs';

async function localSourceFixture(context) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'fdp-local-source-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const now = new Date('2026-12-25T12:00:00.000Z');
  const bootstrap = await bootstrapSignedSourceFixtures({ directory, now });
  const privateKey = createPrivateKey(await readFile(path.join(directory, 'source-private.pem')));
  const publicKey = createPublicKey(privateKey);
  return { directory, now, trustWindow: bootstrap.trustWindow, privateKey, publicKey };
}

function acceptedFetch(calls = []) {
  return async (url, options) => {
    const proof = JSON.parse(Buffer.from(options.headers['x-source-proof'], 'base64url').toString('utf8'));
    calls.push({ url, options, eventId: proof.sourceEventId });
    return new Response(JSON.stringify({ eventId: proof.sourceEventId, status: 'ACCEPTED' }), { status: 202 });
  };
}

test('local source bootstrap provisions a bounded clock-skew interval and a public trust manifest', async (context) => {
  const fixture = await localSourceFixture(context);
  const trustText = await readFile(path.join(fixture.directory, 'source-trust.json'), 'utf8');
  const ingest = await readFile(path.join(fixture.directory, 'ingest.yml'), 'utf8');
  const enricher = await readFile(path.join(fixture.directory, 'enricher.yml'), 'utf8');

  assert.equal(Date.parse(fixture.trustWindow.notBefore), fixture.now.getTime() - 15 * 60_000);
  assert.equal(Date.parse(fixture.trustWindow.notAfter), fixture.now.getTime() + 24 * 60 * 60_000);
  assert.equal(fixture.trustWindow.maxEventAgeMs, 15 * 60_000);
  assert.equal(fixture.trustWindow.replayHorizonMs, 24 * 60 * 60_000);
  assert.match(ingest, new RegExp(`not-before: "${fixture.trustWindow.notBefore}"`));
  assert.match(enricher, new RegExp(`not-after: "${fixture.trustWindow.notAfter}"`));
  assert.equal(trustText.includes('BEGIN PRIVATE KEY'), false);
  assert.equal(trustText.includes('source-private.pem'), false);

  const reused = await bootstrapSignedSourceFixtures({
    directory: fixture.directory,
    now: new Date(fixture.now.getTime() + 30 * 60_000),
  });
  assert.equal(reused.created, false);
  assert.deepEqual(reused.trustWindow, fixture.trustWindow);
});

test('local source envelope signs exact payload bytes and binds a deterministic run event', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const eventTime = '2026-12-25T08:30:00Z';
  const runId = 'history-a';
  const request = buildLocalSimulationRequest(4, 7342, eventTime, runId);
  const sourceEventId = 'local-source-history-a-0005';
  const signed = signLocalSimulationRequest(request, sourceEventId, eventTime, privateKey);
  const claims = JSON.parse(Buffer.from(signed.proof, 'base64url').toString('utf8'));

  assert.equal(claims.purpose, 'LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION');
  assert.equal(claims.sourceEventId, sourceEventId);
  assert.equal(claims.eventTime, eventTime);
  assert.equal(claims.payloadCommitment, sourcePayloadCommitment(signed.payload));
  assert.equal(request.sourceSystem, 'LOCAL_SIMULATION');
  assert.match(request.transactionId, /^local-txn-history-a-/);
  assert.equal(Object.hasOwn(request.attributes, 'independentScenarioLabel'), false);
  assert.equal(Object.hasOwn(request.attributes, 'scenarioVersion'), false);
  assert.equal(verify(null, sourceSignedBytes(claims, signed.payload), publicKey, Buffer.from(claims.signature, 'base64url')), true);

  const changedPayload = Buffer.from(`${signed.payload.toString('utf8')} `, 'utf8');
  assert.equal(verify(null, sourceSignedBytes(claims, changedPayload), publicKey, Buffer.from(claims.signature, 'base64url')), false);
});

test('default and maximum history stay inside the local trust window and remain chronological', async (context) => {
  const fixture = await localSourceFixture(context);
  const manifest = createLocalSimulationRunManifest({
    count: MAX_EVENTS,
    seed: 7341,
    runId: 'default-history',
    now: fixture.now,
    trustWindow: fixture.trustWindow,
    privateKey: fixture.privateKey,
  });

  assert.equal(manifest.count, 50);
  assert.equal(manifest.eventTimes.length, 50);
  assert.equal(Date.parse(manifest.eventTimes.at(-1)), fixture.now.getTime() - 10_000);
  assert.equal(Date.parse(manifest.eventTimes[0]), fixture.now.getTime() - 500_000);
  assert.equal(Date.parse(manifest.eventTimes[0]) >= Date.parse(fixture.trustWindow.notBefore), true);
  assert.equal(Date.parse(manifest.eventTimes.at(-1)) < Date.parse(fixture.trustWindow.notAfter), true);
  assert.equal(manifest.eventTimes.every((time, index) => index === 0
    || Date.parse(time) - Date.parse(manifest.eventTimes[index - 1]) === 10_000), true);

  const firstRequest = buildLocalSimulationRequest(0, manifest.seed, manifest.eventTimes[0], manifest.runId);
  const firstProof = signLocalSimulationRequest(firstRequest, 'local-source-default-history-0001',
    manifest.eventTimes[0], fixture.privateKey);
  const firstClaims = JSON.parse(Buffer.from(firstProof.proof, 'base64url').toString('utf8'));
  assert.equal(verify(null, sourceSignedBytes(firstClaims, firstProof.payload), fixture.publicKey,
    Buffer.from(firstClaims.signature, 'base64url')), true);
  const lastIndex = manifest.count - 1;
  const lastRequest = buildLocalSimulationRequest(lastIndex, manifest.seed,
    manifest.eventTimes[lastIndex], manifest.runId);
  const lastProof = signLocalSimulationRequest(lastRequest,
    `local-source-default-history-${String(manifest.count).padStart(4, '0')}`,
    manifest.eventTimes[lastIndex], fixture.privateKey);
  const lastClaims = JSON.parse(Buffer.from(lastProof.proof, 'base64url').toString('utf8'));
  assert.equal(sourcePayloadCommitment(lastProof.payload), manifest.payloadCommitments.at(-1));
  assert.equal(verify(null, sourceSignedBytes(lastClaims, lastProof.payload), fixture.publicKey,
    Buffer.from(lastClaims.signature, 'base64url')), true);
});

test('same-run replay resends identical signed bytes and a new run gets distinct identities', async (context) => {
  const fixture = await localSourceFixture(context);
  const firstCalls = [];
  let savedManifest;
  const first = await runLocalSimulation({
    count: 2,
    seed: 7341,
    runId: 'stable-run',
    baseUrl: 'http://127.0.0.1:8081',
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl: acceptedFetch(firstCalls),
    persistManifest: async (value) => { savedManifest = value; },
  });
  const replayCalls = [];
  const replay = await runLocalSimulation({
    replayManifest: savedManifest,
    baseUrl: 'http://127.0.0.1:8081/',
    now: new Date(fixture.now.getTime() + 30_000),
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl: acceptedFetch(replayCalls),
  });
  const newRunCalls = [];
  const newRun = await runLocalSimulation({
    count: 2,
    seed: 7341,
    runId: 'separate-run',
    baseUrl: 'http://127.0.0.1:8081',
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl: acceptedFetch(newRunCalls),
  });

  assert.equal(first.accepted, 2);
  assert.equal(replay.replayed, true);
  assert.equal(replay.runId, first.runId);
  assert.deepEqual(replayCalls.map(({ options }) => [options.body.toString(), options.headers['x-source-proof']]),
    firstCalls.map(({ options }) => [options.body.toString(), options.headers['x-source-proof']]));
  assert.equal(newRun.runId, 'separate-run');
  assert.equal(new Set([...firstCalls, ...newRunCalls].map((call) => call.eventId)).size, 4);
  assert.equal(firstCalls.every(({ options }) => options.redirect === 'error'), true);
});

test('expired or rotated trust and invalid network targets fail before any signed request', async (context) => {
  const fixture = await localSourceFixture(context);
  let sends = 0;
  const fetchImpl = async () => { sends += 1; throw new Error('fetch should not run'); };

  await assert.rejects(() => runLocalSimulation({
    count: 1,
    baseUrl: 'http://127.0.0.1:8081',
    now: new Date(fixture.trustWindow.notAfter),
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl,
  }), /LOCAL_SIMULATION_SOURCE_TRUST_EXPIRED/);
  await assert.rejects(() => runLocalSimulation({
    count: 1,
    baseUrl: 'https://example.com',
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl,
  }), /LOCAL_SIMULATION_ENDPOINT_NOT_LOOPBACK/);
  await assert.rejects(() => runLocalSimulation({
    count: 1,
    baseUrl: 'http://user:pass@127.0.0.1:8081',
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl,
  }), /LOCAL_SIMULATION_ENDPOINT_INVALID/);
  for (const baseUrl of [
    'https://8.8.8.8',
    'http://remote.example.test:8081',
    'http://127.0.0.1:8081?next=https://remote.example.test',
    'http://127.0.0.1:8081#fragment',
    'http://127.0.0.1:8081/a/../b',
    'http://127.0.0.1:8081/a%2fb',
  ]) {
    assert.throws(() => normalizeSimulationBaseUrl(baseUrl), /LOCAL_SIMULATION_ENDPOINT/);
  }
  assert.equal(normalizeSimulationBaseUrl('http://localhost:8081'), 'http://localhost:8081');
  assert.equal(sends, 0);

  const rotated = generateKeyPairSync('ed25519').privateKey;
  await assert.rejects(() => runLocalSimulation({
    replayManifest: {
      version: 1,
      runId: 'expired-key-run',
    },
    baseUrl: 'http://127.0.0.1:8081',
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: rotated,
    fetchImpl,
  }), /LOCAL_SIMULATION_SIGNING_KEY_CHANGED/);
  assert.equal(sends, 0);
});

test('approved isolated DEV URL must match exactly and redirects are never followed', async (context) => {
  const fixture = await localSourceFixture(context);
  const approvedDevBaseUrl = 'https://fraud-dev.example.test:8443/isolated';
  let observedOptions;
  await assert.rejects(() => runLocalSimulation({
    count: 1,
    baseUrl: 'https://fraud-dev.example.test:8443/other',
    approvedDevBaseUrl,
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl: async () => { throw new Error('unapproved endpoint must not send'); },
  }), /LOCAL_SIMULATION_ENDPOINT_NOT_APPROVED/);
  await assert.rejects(() => runLocalSimulation({
    count: 1,
    baseUrl: approvedDevBaseUrl,
    approvedDevBaseUrl,
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl: async (_url, options) => {
      observedOptions = options;
      throw new TypeError('redirect mode error');
    },
  }), /redirect mode error/);
  assert.equal(observedOptions.redirect, 'error');
  assert.equal(observedOptions.signal.aborted, false);
  assert.equal(observedOptions.signal.reason, undefined);
});

test('oversized ingress responses fail within the configured response bound', async (context) => {
  const fixture = await localSourceFixture(context);
  await assert.rejects(() => runLocalSimulation({
    count: 1,
    baseUrl: 'http://127.0.0.1:8081',
    now: fixture.now,
    sourceDirectory: fixture.directory,
    privateKey: fixture.privateKey,
    fetchImpl: async () => new Response('x', {
      status: 202,
      headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) },
    }),
  }), /LOCAL_SIMULATION_RESPONSE_TOO_LARGE/);
});

test('small scenario fixture has chronological device and merchant coverage without label leakage', async (context) => {
  const fixture = await localSourceFixture(context);
  const manifest = createLocalSimulationRunManifest({
    count: 20,
    seed: 7341,
    runId: 'coverage-run',
    now: fixture.now,
    trustWindow: fixture.trustWindow,
    privateKey: fixture.privateKey,
  });
  const requests = manifest.eventTimes.map((eventTime, index) =>
    buildLocalSimulationRequest(index, manifest.seed, eventTime, manifest.runId));
  const customers = requests.filter((request) => request.customerId === 'local-customer-0');
  const alternateSeed = buildLocalSimulationRequest(0, manifest.seed + 1,
    manifest.eventTimes[0], manifest.runId);

  assert.equal(new Set(requests.map((request) => request.deviceInfo.deviceId)).size, 4);
  assert.equal(new Set(requests.map((request) => request.merchantInfo.merchantId)).size, 6);
  assert.equal(new Set(customers.map((request) => request.deviceInfo.deviceId)).size, 4);
  assert.notDeepEqual(alternateSeed, requests[0]);
  assert.equal(requests.every((request) => request.sourceSystem === 'LOCAL_SIMULATION'
    && request.attributes.environment === 'LOCAL_SIMULATION'
    && !Object.hasOwn(request.attributes, 'independentScenarioLabel')), true);
});
