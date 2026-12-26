import { createHash, createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_TRUST_WINDOW_FILE } from './bootstrap-local-signed-source.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const localSourceDirectory = path.join(scriptDir, '..', 'deployment', '.local', 'signed-source');
export const localRunManifestDirectory = path.join(localSourceDirectory, 'runs');
const privateKeyPath = path.join(localSourceDirectory, 'source-private.pem');
export const MAX_EVENTS = 50;
export const EVENT_STEP_MS = 10_000;
export const MAX_NEW_EVENT_AGE_MS = 15 * 60_000;
export const MAX_REPLAY_HORIZON_MS = 24 * 60 * 60_000;
export const MAX_RESPONSE_BYTES = 16_384;
const INGEST_PATH = '/api/v1/transactions/attested';
const SCENARIO_VERSION = 'local-source-scenarios-v1';
const DEFAULT_BASE_URL = 'http://127.0.0.1:8081';
const SOURCE = Object.freeze({
  issuer: 'local-simulation-source',
  institution: 'local-simulation-institution',
  source: 'local-simulation-terminal',
  sourceEpoch: 'local-simulation-epoch-1',
  signingKeyVersion: 'local-ephemeral-1',
  purpose: 'LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION',
  audience: 'fraud-platform.ingest.v1',
});

function safeRunId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(value);
}

function publicKeyFingerprint(privateKey) {
  const der = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex');
}

function parseBaseUrl(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 512 || value !== value.trim()) {
    throw new Error('LOCAL_SIMULATION_ENDPOINT_INVALID');
  }
  let url;
  try { url = new URL(value); } catch { throw new Error('LOCAL_SIMULATION_ENDPOINT_INVALID'); }
  const authority = value.match(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/)?.[1];
  const rawPath = value.match(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?/)?.[1] ?? '/';
  if (!authority || authority.includes('@') || authority.toLowerCase() !== url.host.toLowerCase()
      || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('LOCAL_SIMULATION_ENDPOINT_INVALID');
  }
  if (rawPath.length > 128 || rawPath.includes('%') || rawPath.includes('\\')
      || rawPath.includes('//') || rawPath.split('/').some((part) => part === '.' || part === '..')
      || url.pathname.length > 128 || url.pathname.includes('%') || url.pathname.includes('\\')
      || url.pathname.includes('//') || url.pathname.split('/').some((part) => part === '.' || part === '..')
      || !/^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)?\/?$/.test(rawPath)
      || !/^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)?\/?$/.test(url.pathname)) {
    throw new Error('LOCAL_SIMULATION_ENDPOINT_INVALID');
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  return { url, normalized: `${url.protocol}//${url.host}${pathname}` };
}

function isLoopbackHost(hostname) {
  const unwrapped = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1) : hostname;
  if (unwrapped.toLowerCase() === 'localhost') return true;
  const ipVersion = isIP(unwrapped);
  if (ipVersion === 4) return Number(unwrapped.split('.')[0]) === 127;
  return ipVersion === 6 && unwrapped.toLowerCase() === '::1';
}

function parseApprovedDevBaseUrl(value) {
  const parsed = parseBaseUrl(value);
  const hostname = parsed.url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (parsed.url.protocol !== 'https:' || isIP(hostname) || hostname === 'localhost'
      || !hostname.includes('.') || hostname.endsWith('.') || hostname.startsWith('xn--')) {
    throw new Error('LOCAL_SIMULATION_APPROVED_DEV_ENDPOINT_INVALID');
  }
  return parsed.normalized;
}

export function normalizeSimulationBaseUrl(value, approvedDevBaseUrl = null) {
  const parsed = parseBaseUrl(value);
  if (isLoopbackHost(parsed.url.hostname)) return parsed.normalized;
  if (approvedDevBaseUrl == null || approvedDevBaseUrl === '') {
    throw new Error('LOCAL_SIMULATION_ENDPOINT_NOT_LOOPBACK');
  }
  const approved = parseApprovedDevBaseUrl(approvedDevBaseUrl);
  if (parsed.normalized !== approved) throw new Error('LOCAL_SIMULATION_ENDPOINT_NOT_APPROVED');
  return parsed.normalized;
}

function field(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

export function sourcePayloadCommitment(payload) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(payload.length);
  return createHash('sha256').update('fraud-source-payload/v1\0', 'ascii').update(length).update(payload).digest('hex');
}

export function sourceSignedBytes(claims, payload) {
  const version = Buffer.alloc(4);
  version.writeUInt32BE(claims.protocolVersion);
  return Buffer.concat([
    field('fraud-source-attestation/v1'),
    version,
    ...[
      claims.algorithm, claims.issuer, claims.institution, claims.source, claims.sourceEpoch,
      claims.signingKeyVersion, claims.sourceEventId, claims.eventTime, claims.purpose,
      claims.audience, claims.payloadCommitment,
    ].map(field),
    field(payload),
  ]);
}

function canonicalInstant(epochMilliseconds) {
  return new Date(Math.floor(epochMilliseconds / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

export function buildLocalSimulationRequest(index, seed, eventTime, runId) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(seed) || seed < 0 || seed > 2_147_483_647
      || !safeRunId(runId) || typeof eventTime !== 'string' || !Number.isFinite(Date.parse(eventTime))) {
    throw new Error('LOCAL_SIMULATION_EVENT_BINDING_INVALID');
  }
  const suffix = `${runId}-${String(index + 1).padStart(4, '0')}`;
  const scenarioIndex = index + seed;
  const customerId = `local-customer-${scenarioIndex % 5}`;
  const accountId = `local-account-${scenarioIndex % 5}`;
  const deviceId = `local-device-${scenarioIndex % 4}`;
  const merchantId = `local-merchant-${scenarioIndex % 6}`;
  return {
    transactionId: `local-txn-${suffix}`,
    customerId,
    accountId,
    paymentInstrumentId: `local-card-${scenarioIndex % 5}`,
    transactionTimestamp: eventTime,
    transactionAmount: { amount: ((scenarioIndex % 89) + 10) + '.00', currency: 'USD' },
    merchantInfo: {
      merchantId,
      merchantName: `Local Merchant ${scenarioIndex % 6}`,
      merchantCategoryCode: '5411',
      merchantCategory: 'grocery',
      acquiringCountryCode: 'PL',
      channel: scenarioIndex % 2 === 0 ? 'ECOMMERCE' : 'POS',
      cardPresent: scenarioIndex % 2 !== 0,
      attributes: {},
    },
    deviceInfo: {
      deviceId,
      fingerprint: `local-fingerprint-${scenarioIndex % 4}`,
      ipAddress: `192.0.2.${(scenarioIndex % 200) + 1}`,
      userAgent: 'fraud-platform-local-simulation',
      platform: 'WEB',
      browser: 'CHROME',
      trustedDevice: scenarioIndex % 3 !== 0,
      proxyDetected: scenarioIndex % 17 === 0,
      vpnDetected: false,
      attributes: {},
    },
    locationInfo: {
      countryCode: 'PL',
      region: 'mazowieckie',
      city: 'Warsaw',
      postalCode: '00-001',
      latitude: 52.23 + (scenarioIndex % 10) * 0.001,
      longitude: 21.01 + (scenarioIndex % 10) * 0.001,
      timezone: 'Europe/Warsaw',
      highRiskCountry: false,
    },
    customerContext: {
      customerId,
      accountId,
      segment: 'STANDARD',
      emailDomain: 'example.test',
      accountAgeDays: 180 + (scenarioIndex % 365),
      emailVerified: true,
      phoneVerified: true,
      homeCountryCode: 'PL',
      preferredCurrency: 'USD',
      knownDeviceIds: [deviceId],
      attributes: {},
    },
    transactionType: 'PURCHASE',
    authorizationMethod: 'CARD',
    sourceSystem: 'LOCAL_SIMULATION',
    traceId: `local-trace-${suffix}`,
    attributes: {
      environment: 'LOCAL_SIMULATION',
    },
  };
}

export function signLocalSimulationRequest(request, sourceEventId, eventTime, privateKey) {
  const payload = Buffer.from(JSON.stringify(request), 'utf8');
  const claims = {
    protocolVersion: 1,
    algorithm: 'Ed25519',
    ...SOURCE,
    sourceEventId,
    eventTime,
    payloadCommitment: sourcePayloadCommitment(payload),
  };
  const signature = sign(null, sourceSignedBytes(claims, payload), privateKey).toString('base64url');
  const proof = Buffer.from(JSON.stringify({ ...claims, signature }), 'utf8');
  return { payload, proof: proof.toString('base64url'), claims };
}

function validatedTrustWindow(trustWindow, privateKey, now) {
  if (!trustWindow || trustWindow.version !== 1 || trustWindow.issuer !== SOURCE.issuer
      || trustWindow.sourceEpoch !== SOURCE.sourceEpoch || trustWindow.signingKeyVersion !== SOURCE.signingKeyVersion
      || !Number.isFinite(Date.parse(trustWindow.notBefore)) || !Number.isFinite(Date.parse(trustWindow.notAfter))
      || Date.parse(trustWindow.notBefore) >= Date.parse(trustWindow.notAfter)
      || !Number.isSafeInteger(trustWindow.maxEventAgeMs) || trustWindow.maxEventAgeMs < MAX_EVENTS * EVENT_STEP_MS
      || !Number.isSafeInteger(trustWindow.replayHorizonMs) || trustWindow.replayHorizonMs < EVENT_STEP_MS) {
    throw new Error('LOCAL_SIMULATION_TRUST_WINDOW_INVALID');
  }
  if (trustWindow.publicKeySha256 !== publicKeyFingerprint(privateKey)) {
    throw new Error('LOCAL_SIMULATION_SIGNING_KEY_CHANGED');
  }
  const nowMs = now.getTime();
  if (nowMs < Date.parse(trustWindow.notBefore) || nowMs >= Date.parse(trustWindow.notAfter)) {
    throw new Error('LOCAL_SIMULATION_SOURCE_TRUST_EXPIRED');
  }
  return trustWindow;
}

function sourceEventId(runId, index) {
  return `local-source-${runId}-${String(index + 1).padStart(4, '0')}`;
}

function manifestFields(manifest) {
  return JSON.stringify([
    manifest.version, manifest.runId, manifest.seed, manifest.count, manifest.scenarioVersion,
    manifest.eventTimes, manifest.payloadCommitments, manifest.issuer, manifest.sourceEpoch,
    manifest.signingKeyVersion, manifest.publicKeySha256, manifest.trustNotBefore, manifest.trustNotAfter,
  ]);
}

function assertEventWindow(eventTimes, trustWindow, now, replay) {
  if (!Array.isArray(eventTimes) || eventTimes.length < 1 || eventTimes.length > MAX_EVENTS) {
    throw new Error('LOCAL_SIMULATION_MANIFEST_INVALID');
  }
  const lowerBound = Date.parse(trustWindow.notBefore);
  const upperBound = Date.parse(trustWindow.notAfter);
  const maxAge = replay ? Math.min(MAX_REPLAY_HORIZON_MS, trustWindow.replayHorizonMs)
    : Math.min(MAX_NEW_EVENT_AGE_MS, trustWindow.maxEventAgeMs);
  let priorTime = null;
  for (const eventTime of eventTimes) {
    const eventMs = Date.parse(eventTime);
    if (!Number.isFinite(eventMs) || canonicalInstant(eventMs) !== eventTime
        || eventMs < lowerBound || eventMs >= upperBound || eventMs > now.getTime()
        || now.getTime() - eventMs > maxAge
        || priorTime != null && eventMs - priorTime !== EVENT_STEP_MS) {
      throw new Error(replay ? 'LOCAL_SIMULATION_REPLAY_WINDOW_EXPIRED' : 'LOCAL_SIMULATION_EVENT_WINDOW_INVALID');
    }
    priorTime = eventMs;
  }
}

function makeEvents(manifest, privateKey) {
  const events = manifest.eventTimes.map((eventTime, index) => {
    const request = buildLocalSimulationRequest(index, manifest.seed, eventTime, manifest.runId);
    const signed = signLocalSimulationRequest(request, sourceEventId(manifest.runId, index), eventTime, privateKey);
    return { eventId: sourceEventId(manifest.runId, index), signed };
  });
  if (events.some((event, index) => sourcePayloadCommitment(event.signed.payload)
      !== manifest.payloadCommitments[index])) {
    throw new Error('LOCAL_SIMULATION_SCENARIO_VERSION_MISMATCH');
  }
  return events;
}

export function createLocalSimulationRunManifest({
  count = MAX_EVENTS,
  seed = 7341,
  runId = randomUUID(),
  now = new Date(),
  trustWindow,
  privateKey,
}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !safeRunId(runId)
      || !Number.isSafeInteger(count) || count < 1 || count > MAX_EVENTS
      || !Number.isSafeInteger(seed) || seed < 0 || seed > 2_147_483_647 || !privateKey) {
    throw new Error(`LOCAL_SIMULATION_BOUNDS_INVALID (count 1-${MAX_EVENTS}, seed 0-2147483647)`);
  }
  validatedTrustWindow(trustWindow, privateKey, now);
  const latestSourceTime = Math.floor(now.getTime() / 1000) * 1000 - EVENT_STEP_MS;
  const eventTimes = Array.from({ length: count }, (_, index) => canonicalInstant(
    latestSourceTime - (count - index - 1) * EVENT_STEP_MS));
  assertEventWindow(eventTimes, trustWindow, now, false);
  const unsigned = {
    version: 1,
    runId,
    seed,
    count,
    scenarioVersion: SCENARIO_VERSION,
    eventTimes,
    payloadCommitments: eventTimes.map((eventTime, index) => sourcePayloadCommitment(
      Buffer.from(JSON.stringify(buildLocalSimulationRequest(index, seed, eventTime, runId)), 'utf8'))),
    issuer: SOURCE.issuer,
    sourceEpoch: SOURCE.sourceEpoch,
    signingKeyVersion: SOURCE.signingKeyVersion,
    publicKeySha256: trustWindow.publicKeySha256,
    trustNotBefore: trustWindow.notBefore,
    trustNotAfter: trustWindow.notAfter,
  };
  const signature = sign(null, Buffer.from(manifestFields(unsigned), 'utf8'), privateKey).toString('base64url');
  return { ...unsigned, signature };
}

function validateReplayManifest(manifest, trustWindow, privateKey, now) {
  if (!manifest || manifest.version !== 1 || !safeRunId(manifest.runId)
      || manifest.scenarioVersion !== SCENARIO_VERSION || !Number.isSafeInteger(manifest.seed)
      || manifest.seed < 0 || manifest.seed > 2_147_483_647 || manifest.count !== manifest.eventTimes?.length
      || manifest.count < 1 || manifest.count > MAX_EVENTS
      || !Array.isArray(manifest.payloadCommitments) || manifest.payloadCommitments.length !== manifest.count
      || manifest.payloadCommitments.some((commitment) => !/^[0-9a-f]{64}$/.test(commitment))
      || manifest.issuer !== SOURCE.issuer || manifest.sourceEpoch !== SOURCE.sourceEpoch
      || manifest.signingKeyVersion !== SOURCE.signingKeyVersion
      || manifest.publicKeySha256 !== trustWindow.publicKeySha256
      || typeof manifest.signature !== 'string' || manifest.signature.length < 80 || manifest.signature.length > 128
      || !Number.isFinite(Date.parse(manifest.trustNotBefore))
      || !Number.isFinite(Date.parse(manifest.trustNotAfter))
      || manifest.eventTimes.some((eventTime) => Date.parse(eventTime) < Date.parse(manifest.trustNotBefore)
        || Date.parse(eventTime) >= Date.parse(manifest.trustNotAfter))) {
    throw new Error('LOCAL_SIMULATION_RUN_MANIFEST_INVALID');
  }
  const publicKey = createPublicKey(privateKey);
  const signature = Buffer.from(manifest.signature ?? '', 'base64url');
  if (!signature.length || !verify(null, Buffer.from(manifestFields(manifest), 'utf8'), publicKey, signature)) {
    throw new Error('LOCAL_SIMULATION_RUN_MANIFEST_SIGNATURE_INVALID');
  }
  assertEventWindow(manifest.eventTimes, trustWindow, now, true);
  makeEvents(manifest, privateKey);
  return manifest;
}

export async function readLocalSourceTrustWindow(directory = localSourceDirectory) {
  let trustWindow;
  try {
    trustWindow = JSON.parse(await readFile(path.join(directory, SOURCE_TRUST_WINDOW_FILE), 'utf8'));
  } catch {
    throw new Error('LOCAL_SIMULATION_TRUST_MANIFEST_MISSING_RUN_BOOTSTRAP');
  }
  for (const fileName of ['ingest.yml', 'enricher.yml']) {
    let configuration;
    try { configuration = await readFile(path.join(directory, fileName), 'utf8'); }
    catch { throw new Error('LOCAL_SIMULATION_TRUST_CONFIGURATION_MISSING'); }
    const notBefore = configuration.match(/^\s*not-before:\s*"([^"]+)"\s*$/m)?.[1];
    const notAfter = configuration.match(/^\s*not-after:\s*"([^"]+)"\s*$/m)?.[1];
    const publicKey = configuration.match(/^\s*public-key-base64:\s*"([A-Za-z0-9+/=]+)"\s*$/m)?.[1];
    const expectedClaims = [
      ['issuer', SOURCE.issuer],
      ['source', SOURCE.source],
      ['source-epoch', SOURCE.sourceEpoch],
      ['signing-key-version', SOURCE.signingKeyVersion],
      ['purpose', SOURCE.purpose],
      ['audience', SOURCE.audience],
    ];
    if (notBefore !== trustWindow.notBefore || notAfter !== trustWindow.notAfter || !publicKey
        || createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex') !== trustWindow.publicKeySha256) {
      throw new Error('LOCAL_SIMULATION_TRUST_CONFIGURATION_MISMATCH');
    }
    const missingClaim = expectedClaims.find(([name, expected]) =>
      !configuration.split(/\r?\n/).some((line) => {
        const match = line.match(/^\s*(?:-\s*)?([A-Za-z0-9-]+):\s*(.*?)\s*$/);
        return match && match[1] === name && match[2] === expected;
      }));
    if (missingClaim) throw new Error(`LOCAL_SIMULATION_TRUST_CLAIM_MISMATCH_${missingClaim[0].toUpperCase()}`);
    if (!/^\s*environment:\s*LOCAL_SIMULATION\s*$/m.test(configuration)
        || !/^\s*allow-local-simulation:\s*true\s*$/m.test(configuration)) {
      throw new Error('LOCAL_SIMULATION_TRUST_ENVIRONMENT_MISMATCH');
    }
  }
  return trustWindow;
}

async function readRunManifest(runId) {
  if (!safeRunId(runId)) throw new Error('LOCAL_SIMULATION_RUN_ID_INVALID');
  try { return JSON.parse(await readFile(path.join(localRunManifestDirectory, `${runId}.json`), 'utf8')); }
  catch (error) {
    if (error?.code === 'ENOENT') throw new Error('LOCAL_SIMULATION_RUN_NOT_FOUND');
    if (error instanceof SyntaxError) throw new Error('LOCAL_SIMULATION_RUN_MANIFEST_INVALID');
    throw error;
  }
}

async function writeRunManifest(manifest) {
  await mkdir(localRunManifestDirectory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(path.join(localRunManifestDirectory, `${manifest.runId}.json`),
      `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') throw new Error('LOCAL_SIMULATION_RUN_ID_ALREADY_EXISTS');
    throw error;
  }
}

async function boundedJson(response) {
  const contentLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new Error('LOCAL_SIMULATION_RESPONSE_TOO_LARGE');
  }
  const reader = response.body?.getReader?.();
  if (!reader) throw new Error('LOCAL_SIMULATION_RESPONSE_INVALID');
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error('LOCAL_SIMULATION_RESPONSE_TOO_LARGE');
    }
    chunks.push(Buffer.from(value));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('LOCAL_SIMULATION_RESPONSE_INVALID'); }
}

export function parseSimulationArguments(argv) {
  const values = { count: MAX_EVENTS, seed: 7341, baseUrl: DEFAULT_BASE_URL };
  let countProvided = false;
  let seedProvided = false;
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    const argument = argv[index + 1];
    if (option === '--count' && argument != null) { values.count = Number(argument); countProvided = true; index += 1; }
    else if (option === '--seed' && argument != null) { values.seed = Number(argument); seedProvided = true; index += 1; }
    else if (option === '--base-url' && argument != null) { values.baseUrl = argument; index += 1; }
    else if (option === '--run-id' && argument != null) { values.runId = argument; index += 1; }
    else if (option === '--replay-run-id' && argument != null) { values.replayRunId = argument; index += 1; }
    else throw new Error('LOCAL_SIMULATION_ARGUMENT_INVALID');
  }
  if (!Number.isSafeInteger(values.count) || values.count < 1 || values.count > MAX_EVENTS
      || !Number.isSafeInteger(values.seed) || values.seed < 0 || values.seed > 2_147_483_647
      || values.runId && !safeRunId(values.runId) || values.replayRunId && !safeRunId(values.replayRunId)
      || values.runId && values.replayRunId || values.replayRunId && (countProvided || seedProvided)) {
    throw new Error(`LOCAL_SIMULATION_BOUNDS_INVALID (count 1-${MAX_EVENTS}, seed 0-2147483647)`);
  }
  values.baseUrl = normalizeSimulationBaseUrl(values.baseUrl,
    process.env.FDP_ISOLATED_DEV_INGRESS_BASE_URL ?? null);
  return values;
}

export async function runLocalSimulation({
  count = MAX_EVENTS,
  seed = 7341,
  runId,
  replayManifest = null,
  baseUrl = DEFAULT_BASE_URL,
  approvedDevBaseUrl = null,
  sourceDirectory = localSourceDirectory,
  privateKey,
  now = new Date(),
  fetchImpl = globalThis.fetch,
  persistManifest = null,
}) {
  const normalizedBaseUrl = normalizeSimulationBaseUrl(baseUrl, approvedDevBaseUrl);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || typeof fetchImpl !== 'function') {
    throw new Error('LOCAL_SIMULATION_RUN_ARGUMENT_INVALID');
  }
  const trustWindow = await readLocalSourceTrustWindow(sourceDirectory);
  validatedTrustWindow(trustWindow, privateKey, now);
  let manifest;
  if (replayManifest != null) {
    manifest = validateReplayManifest(replayManifest, trustWindow, privateKey, now);
  } else {
    manifest = createLocalSimulationRunManifest({ count, seed, runId: runId ?? randomUUID(), now, trustWindow, privateKey });
  }
  const events = makeEvents(manifest, privateKey);
  const saveManifest = persistManifest
    ?? (sourceDirectory === localSourceDirectory ? writeRunManifest : null);
  if (replayManifest == null && saveManifest) await saveManifest(manifest);
  const endpoint = `${normalizedBaseUrl}${INGEST_PATH}`;
  let accepted = 0;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-source-proof': event.signed.proof },
      body: event.signed.payload,
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status !== 202) {
      throw new Error(`LOCAL_SIMULATION_INGRESS_REJECTED status=${response.status} accepted=${accepted}`);
    }
    const result = await boundedJson(response);
    if (result.eventId !== event.eventId || result.status !== 'ACCEPTED') {
      throw new Error(`LOCAL_SIMULATION_INGRESS_BINDING_INVALID accepted=${accepted}`);
    }
    accepted += 1;
    if (index + 1 < events.length) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return {
    accepted,
    sourceEventCount: manifest.count,
    maximumCount: MAX_EVENTS,
    runId: manifest.runId,
    replayed: replayManifest != null,
    firstEventTime: manifest.eventTimes[0],
    lastEventTime: manifest.eventTimes.at(-1),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseSimulationArguments(process.argv.slice(2));
    const privateKey = createPrivateKey(await readFile(privateKeyPath));
    const replayManifest = options.replayRunId ? await readRunManifest(options.replayRunId) : null;
    const result = await runLocalSimulation({
      ...options,
      privateKey,
      approvedDevBaseUrl: process.env.FDP_ISOLATED_DEV_INGRESS_BASE_URL ?? null,
      replayManifest,
      persistManifest: async (manifest) => {
        await writeRunManifest(manifest);
        process.stdout.write(`Prepared local signed run ${manifest.runId}.\n`);
      },
    });
    process.stdout.write(`Accepted ${result.accepted}/${result.sourceEventCount} local events for run ${result.runId}`
      + `${result.replayed ? ' (exact replay)' : ''}.\n`);
    process.stdout.write(`Event time range: ${result.firstEventTime} through ${result.lastEventTime}.\n`);
    process.stdout.write('Run manifest contains only deterministic replay metadata; source private key remains local.\n');
  } catch (error) {
    process.stderr.write(`${error.message ?? 'LOCAL_SIMULATION_FAILED'}\n`);
    process.exitCode = 1;
  }
}
