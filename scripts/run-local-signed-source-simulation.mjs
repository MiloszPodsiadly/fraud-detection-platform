import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const privateKeyPath = path.join(scriptDir, '..', 'deployment', '.local', 'signed-source', 'source-private.pem');
const MAX_EVENTS = 500;
const SOURCE = Object.freeze({
  issuer: 'local-simulation-source',
  institution: 'local-simulation-institution',
  source: 'local-simulation-terminal',
  sourceEpoch: 'local-simulation-epoch-1',
  signingKeyVersion: 'local-ephemeral-1',
  purpose: 'LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION',
  audience: 'fraud-platform.ingest.v1',
});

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

export function buildLocalSimulationRequest(index, seed, eventTime) {
  const suffix = `${seed}-${String(index + 1).padStart(4, '0')}`;
  const customerId = `local-customer-${index % 5}`;
  const accountId = `local-account-${index % 5}`;
  const deviceId = `local-device-${index % 4}`;
  const merchantId = `local-merchant-${index % 6}`;
  const label = (index + seed) % 5 === 0 ? 'FRAUD' : 'LEGITIMATE';
  return {
    transactionId: `local-txn-${suffix}`,
    customerId,
    accountId,
    paymentInstrumentId: `local-card-${index % 5}`,
    transactionTimestamp: eventTime,
    transactionAmount: { amount: ((index % 89) + 10) + '.00', currency: 'USD' },
    merchantInfo: {
      merchantId,
      merchantName: `Local Merchant ${index % 6}`,
      merchantCategoryCode: '5411',
      merchantCategory: 'grocery',
      acquiringCountryCode: 'PL',
      channel: index % 2 === 0 ? 'ECOMMERCE' : 'POS',
      cardPresent: index % 2 !== 0,
      attributes: {},
    },
    deviceInfo: {
      deviceId,
      fingerprint: `local-fingerprint-${index % 4}`,
      ipAddress: `192.0.2.${(index % 200) + 1}`,
      userAgent: 'fraud-platform-local-simulation',
      platform: 'WEB',
      browser: 'CHROME',
      trustedDevice: index % 3 !== 0,
      proxyDetected: index % 17 === 0,
      vpnDetected: false,
      attributes: {},
    },
    locationInfo: {
      countryCode: 'PL',
      region: 'mazowieckie',
      city: 'Warsaw',
      postalCode: '00-001',
      latitude: 52.23,
      longitude: 21.01,
      timezone: 'Europe/Warsaw',
      highRiskCountry: false,
    },
    customerContext: {
      customerId,
      accountId,
      segment: 'STANDARD',
      emailDomain: 'example.test',
      accountAgeDays: 180 + (index % 365),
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
      independentScenarioLabel: label,
      scenarioVersion: 'local-source-scenarios-v1',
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

function parseArguments(argv) {
  const values = { count: 50, seed: 7341, baseUrl: 'http://127.0.0.1:8081' };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--count') values.count = Number(argv[++index]);
    else if (option === '--seed') values.seed = Number(argv[++index]);
    else if (option === '--base-url') values.baseUrl = argv[++index];
    else throw new Error('LOCAL_SIMULATION_ARGUMENT_INVALID');
  }
  if (!Number.isSafeInteger(values.count) || values.count < 1 || values.count > MAX_EVENTS
      || !Number.isSafeInteger(values.seed) || values.seed < 0 || values.seed > 2_147_483_647) {
    throw new Error(`LOCAL_SIMULATION_BOUNDS_INVALID (count 1-${MAX_EVENTS}, seed 0-2147483647)`);
  }
  const base = new URL(values.baseUrl);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new Error('LOCAL_SIMULATION_ENDPOINT_INVALID');
  }
  values.baseUrl = base.toString().replace(/\/$/, '');
  return values;
}

export async function runLocalSimulation({ count, seed, baseUrl, privateKey }) {
  const endpoint = `${baseUrl}/api/v1/transactions/attested`;
  const latestSourceTime = Date.now() - 10_000;
  let accepted = 0;
  for (let index = 0; index < count; index += 1) {
    const eventTime = canonicalInstant(latestSourceTime - (count - index - 1) * 10_000);
    const sourceEventId = `local-source-${seed}-${String(index + 1).padStart(4, '0')}`;
    const request = buildLocalSimulationRequest(index, seed, eventTime);
    const signed = signLocalSimulationRequest(request, sourceEventId, eventTime, privateKey);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-source-proof': signed.proof },
      body: signed.payload,
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status !== 202) {
      throw new Error(`LOCAL_SIMULATION_INGRESS_REJECTED status=${response.status} accepted=${accepted}`);
    }
    const result = await response.json();
    if (result.eventId !== sourceEventId || result.status !== 'ACCEPTED') {
      throw new Error(`LOCAL_SIMULATION_INGRESS_BINDING_INVALID accepted=${accepted}`);
    }
    accepted += 1;
    if (index + 1 < count) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return { accepted, sourceEventCount: count, maximumCount: MAX_EVENTS };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const privateKey = createPrivateKey(await readFile(privateKeyPath));
    const result = await runLocalSimulation({ ...options, privateKey });
    process.stdout.write(`Accepted ${result.accepted}/${result.sourceEventCount} locally signed synthetic events through attested ingress.\n`);
    process.stdout.write('Source is marked LOCAL_SIMULATION in the signed purpose, source identity, sourceSystem, and labels.\n');
  } catch (error) {
    process.stderr.write(`${error.message ?? 'LOCAL_SIMULATION_FAILED'}\n`);
    process.exitCode = 1;
  }
}
