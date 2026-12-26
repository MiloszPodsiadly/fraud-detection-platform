import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { access, chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
export const outputDir = path.join(repoRoot, 'deployment', '.local', 'signed-source');
export const activationAuthorityOutputDir = path.join(repoRoot, 'deployment', '.local', 'activation-authority');
export const SOURCE_TRUST_WINDOW_FILE = 'source-trust.json';
export const LOCAL_SOURCE_NOT_BEFORE_SKEW_MS = 15 * 60_000;
export const LOCAL_SOURCE_TRUST_TTL_MS = 24 * 60 * 60_000;

const sourceFixtureFiles = ['source-private.pem', 'compose.env', 'ingest.yml', 'enricher.yml'];
const requiredFiles = [...sourceFixtureFiles, SOURCE_TRUST_WINDOW_FILE];
const activationAuthorityFiles = [
  'approver-private.pem', 'policy-owner-private.pem', 'evaluator-private.pem', 'activation-source-private.pem', 'trust.json',
];
const activationAuthorityPrivateFiles = activationAuthorityFiles.filter((name) => name !== 'trust.json');

function quote(value) {
  return JSON.stringify(value);
}

function localSourceTrustWindow(publicKeyBase64, now) {
  const publicKeyBytes = Buffer.from(publicKeyBase64, 'base64');
  if (publicKeyBytes.toString('base64') !== publicKeyBase64) {
    throw new Error('LOCAL_SIGNED_SOURCE_PUBLIC_KEY_INVALID');
  }
  return {
    version: 1,
    issuer: 'local-simulation-source',
    sourceEpoch: 'local-simulation-epoch-1',
    signingKeyVersion: 'local-ephemeral-1',
    publicKeySha256: createHash('sha256').update(publicKeyBytes).digest('hex'),
    notBefore: new Date(now.getTime() - LOCAL_SOURCE_NOT_BEFORE_SKEW_MS).toISOString(),
    notAfter: new Date(now.getTime() + LOCAL_SOURCE_TRUST_TTL_MS).toISOString(),
    maxEventAgeMs: LOCAL_SOURCE_NOT_BEFORE_SKEW_MS,
    replayHorizonMs: LOCAL_SOURCE_TRUST_TTL_MS,
  };
}

function replaceTrustBoundaries(configuration, notBefore, notAfter) {
  let updated = configuration.replace(/^(\s*not-before:\s*).+$/gm, (_, prefix) => `${prefix}${quote(notBefore)}`);
  const beforeCount = (configuration.match(/^\s*not-before:\s*.+$/gm) ?? []).length;
  const afterCount = (configuration.match(/^\s*not-after:\s*.+$/gm) ?? []).length;
  if (beforeCount !== 1 || afterCount !== 1) {
    throw new Error('LOCAL_SIGNED_SOURCE_TRUST_CONFIGURATION_INVALID');
  }
  updated = updated.replace(/^(\s*not-after:\s*).+$/gm, (_, prefix) => `${prefix}${quote(notAfter)}`);
  return updated;
}

function configuredPublicKey(configuration) {
  const match = configuration.match(/^\s*public-key-base64:\s*"([A-Za-z0-9+/=]+)"\s*$/m);
  if (!match) throw new Error('LOCAL_SIGNED_SOURCE_TRUST_CONFIGURATION_INVALID');
  return match[1];
}

async function refreshExistingLocalSourceTrust(directory, now) {
  const privatePem = await readFile(path.join(directory, 'source-private.pem'), 'utf8');
  const privateKey = createPrivateKey(privatePem);
  const publicKeyBase64 = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  const ingestPath = path.join(directory, 'ingest.yml');
  const enricherPath = path.join(directory, 'enricher.yml');
  const configurations = await Promise.all([
    readFile(ingestPath, 'utf8'),
    readFile(enricherPath, 'utf8'),
  ]);
  if (configurations.some((configuration) => configuredPublicKey(configuration) !== publicKeyBase64)) {
    throw new Error('LOCAL_SIGNED_SOURCE_KEY_CONFIGURATION_MISMATCH_USE_ROTATE');
  }
  const trustWindowPath = path.join(directory, SOURCE_TRUST_WINDOW_FILE);
  try {
    const existing = JSON.parse(await readFile(trustWindowPath, 'utf8'));
    if (existing.publicKeySha256 !== createHash('sha256')
      .update(Buffer.from(publicKeyBase64, 'base64')).digest('hex')
        || configurations.some((configuration) =>
          configuration.match(/^\s*not-before:\s*"([^"]+)"\s*$/m)?.[1] !== existing.notBefore
          || configuration.match(/^\s*not-after:\s*"([^"]+)"\s*$/m)?.[1] !== existing.notAfter)) {
      throw new Error('LOCAL_SIGNED_SOURCE_TRUST_MANIFEST_MISMATCH_USE_ROTATE');
    }
    return existing;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const trustWindow = localSourceTrustWindow(publicKeyBase64, now);
  await Promise.all([
    writeFile(ingestPath, replaceTrustBoundaries(configurations[0], trustWindow.notBefore, trustWindow.notAfter), { mode: 0o600 }),
    writeFile(enricherPath, replaceTrustBoundaries(configurations[1], trustWindow.notBefore, trustWindow.notAfter), { mode: 0o600 }),
    writeFile(trustWindowPath, `${JSON.stringify(trustWindow, null, 2)}\n`, { mode: 0o600 }),
  ]);
  await Promise.all([ingestPath, enricherPath, trustWindowPath]
    .map((file) => chmod(file, 0o600).catch(() => undefined)));
  return trustWindow;
}

function connectionString(username, password) {
  return `mongodb://${username}:${password}@mongodb:27017/fraud_lineage?authSource=fraud_lineage&replicaSet=rs0&serverSelectionTimeoutMS=5000&connectTimeoutMS=3000&socketTimeoutMS=5000`;
}

function sharedTrust(publicKeyBase64, notBefore, notAfter) {
  return `fraud:\n  source-verification:\n    environment: LOCAL_SIMULATION\n    allow-local-simulation: true\n    keys:\n      - issuer: local-simulation-source\n        institution: local-simulation-institution\n        source: local-simulation-terminal\n        source-epoch: local-simulation-epoch-1\n        signing-key-version: local-ephemeral-1\n        algorithm: Ed25519\n        public-key-base64: ${quote(publicKeyBase64)}\n        not-before: ${quote(notBefore)}\n        not-after: ${quote(notAfter)}\n        revoked: false\n        purpose: LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION\n        audience: fraud-platform.ingest.v1\n        policy-version: local-simulation-policy-1\n  source-origin:\n    enabled: true\n    active-key-id: local-simulation-origin-1\n    keys:\n      local-simulation-origin-1: __SOURCE_ORIGIN_KEY__\n`;
}

async function allFilesExist(dir, names) {
  try {
    await Promise.all(names.map((name) => access(path.join(dir, name))));
    return true;
  } catch {
    return false;
  }
}

async function readExistingActivationAuthorityTrust(directory, verifyPrivateMaterial = true) {
  try {
    const trust = JSON.parse(await readFile(path.join(directory, 'trust.json'), 'utf8'));
    const roles = [
      'INDEPENDENT_ACTIVATION_APPROVER', 'ACTIVATION_POLICY_OWNER', 'QUALITY_EVALUATOR', 'SOURCE_EVIDENCE_SIGNER',
    ];
    const keys = Array.isArray(trust.keys) ? trust.keys : [];
    const issuers = keys.map((key) => key.issuer);
    const keyIds = keys.map((key) => key.keyId);
    const publicKeys = keys.map((key) => key.publicKeyBase64);
    const validFrom = keys[0]?.validFrom;
    const validUntil = keys[0]?.validUntil;
    if (trust.version !== 1 || !Number.isSafeInteger(trust.generation) || trust.generation < 1
        || keys.length !== roles.length || new Set(keys.map((key) => key.role)).size !== roles.length
        || roles.some((role) => !keys.some((key) => key.role === role))
        || new Set(issuers).size !== roles.length || new Set(keyIds).size !== roles.length
        || new Set(publicKeys).size !== roles.length
        || keys.some((key) => typeof key.issuer !== 'string' || typeof key.keyId !== 'string'
          || typeof key.publicKeyBase64 !== 'string' || !Number.isFinite(Date.parse(key.validFrom))
          || !Number.isFinite(Date.parse(key.validUntil)) || Date.parse(key.validFrom) >= Date.parse(key.validUntil)
          || key.environment !== 'LOCAL_SIMULATION' || key.revoked !== false
          || key.validFrom !== validFrom || key.validUntil !== validUntil)) {
      throw new Error('LOCAL_ACTIVATION_AUTHORITY_TRUST_INVALID_USE_EXPLICIT_REPAIR');
    }
    if (verifyPrivateMaterial) {
      const privateFileByRole = {
        INDEPENDENT_ACTIVATION_APPROVER: 'approver-private.pem',
        ACTIVATION_POLICY_OWNER: 'policy-owner-private.pem',
        QUALITY_EVALUATOR: 'evaluator-private.pem',
        SOURCE_EVIDENCE_SIGNER: 'activation-source-private.pem',
      };
      for (const key of keys) {
        try {
          const privateKey = createPrivateKey(await readFile(path.join(directory, privateFileByRole[key.role])));
          const publicKeyBase64 = createPublicKey(privateKey)
            .export({ type: 'spki', format: 'der' }).toString('base64');
          if (publicKeyBase64 !== key.publicKeyBase64) {
            throw new Error('LOCAL_ACTIVATION_AUTHORITY_KEY_CONFIGURATION_MISMATCH');
          }
        } catch {
          throw new Error('LOCAL_ACTIVATION_AUTHORITY_KEY_CONFIGURATION_MISMATCH_USE_ROTATE_AUTHORITY');
        }
      }
    }
    return trust;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    const existingPrivateMaterial = await Promise.all(activationAuthorityPrivateFiles.map(async (name) => {
      try { await access(path.join(directory, name)); return true; } catch { return false; }
    }));
    if (existingPrivateMaterial.some(Boolean)) {
      throw new Error('LOCAL_ACTIVATION_AUTHORITY_GENERATION_UNAVAILABLE_USE_EXPLICIT_REPAIR');
    }
    return null;
  }
}

export async function bootstrapSignedSourceFixtures({ directory = outputDir, force = false, now = new Date() } = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('LOCAL_SIGNED_SOURCE_BOOTSTRAP_TIME_INVALID');
  }
  if (!force && await allFilesExist(directory, sourceFixtureFiles)) {
    const trustWindow = await refreshExistingLocalSourceTrust(directory, now);
    return { outputDir: directory, created: false, trustWindow };
  }
  if (!force) {
    try {
      await access(path.join(directory, 'source-private.pem'));
      throw new Error('LOCAL_SIGNED_SOURCE_FIXTURES_INCOMPLETE_USE_ROTATE');
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700).catch(() => undefined);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicKeyBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const sourceIngestPassword = randomBytes(32).toString('base64url');
  const sourceEnricherPassword = randomBytes(32).toString('base64url');
  const sourceOriginKey = randomBytes(32).toString('base64');
  const sourceRawEncryptionKey = randomBytes(32).toString('base64');
  const enrichedEncryptionKey = randomBytes(32).toString('base64');
  const trustWindow = localSourceTrustWindow(publicKeyBase64, now);
  const notBefore = trustWindow.notBefore;
  const notAfter = trustWindow.notAfter;
  const trust = sharedTrust(publicKeyBase64, notBefore, notAfter).replace('__SOURCE_ORIGIN_KEY__', quote(sourceOriginKey));
  const ingest = `${trust}  source-ingress:\n    purpose: LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION\n  source-receipts:\n    enabled: true\n    mongo-uri: ${quote(connectionString('source_ingest', sourceIngestPassword))}\n    database: fraud_lineage\n    replay-horizon: PT24H\n    receipt-retention: P7D\n    max-receipts: 10000\n  source-lineage:\n    enabled: true\n    mongo-uri: ${quote(connectionString('source_ingest', sourceIngestPassword))}\n    database: fraud_lineage\n    expected-mongo-user: source_ingest\n  source-raw-publications:\n    enabled: true\n    active-key-id: local-source-raw-1\n    encryption-keys:\n      local-source-raw-1: ${quote(sourceRawEncryptionKey)}\n    poll-interval: PT1S\n    claim-lease: PT30S\n    batch-size: 10\n    max-attempts: 8\n`;
  const enricher = `${trust}  source-lineage:\n    enabled: true\n    mongo-uri: ${quote(connectionString('source_enricher', sourceEnricherPassword))}\n    database: fraud_lineage\n    expected-mongo-user: source_enricher\n  source-enriched-publications:\n    active-key-id: local-source-enriched-1\n    encryption-keys:\n      local-source-enriched-1: ${quote(enrichedEncryptionKey)}\n`;
  const composeEnv = `MONGODB_SOURCE_INGEST_PASSWORD=${sourceIngestPassword}\nMONGODB_SOURCE_ENRICHER_PASSWORD=${sourceEnricherPassword}\n`;

  await writeFile(path.join(directory, 'source-private.pem'), privatePem, { mode: 0o600 });
  await writeFile(path.join(directory, 'compose.env'), composeEnv, { mode: 0o600 });
  await writeFile(path.join(directory, 'ingest.yml'), ingest, { mode: 0o600 });
  await writeFile(path.join(directory, 'enricher.yml'), enricher, { mode: 0o600 });
  await writeFile(path.join(directory, SOURCE_TRUST_WINDOW_FILE), `${JSON.stringify(trustWindow, null, 2)}\n`, { mode: 0o600 });
  await Promise.all(requiredFiles.map((name) => chmod(path.join(directory, name), 0o600).catch(() => undefined)));
  return { outputDir: directory, created: true, trustWindow };
}

export async function bootstrapLocalActivationAuthority({
  directory = activationAuthorityOutputDir,
  force = false,
  now = new Date(),
} = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('LOCAL_ACTIVATION_AUTHORITY_BOOTSTRAP_TIME_INVALID');
  }
  if (!force && await allFilesExist(directory, activationAuthorityFiles)) {
    const trust = await readExistingActivationAuthorityTrust(directory);
    if (!trust) throw new Error('LOCAL_ACTIVATION_AUTHORITY_TRUST_MISSING_USE_EXPLICIT_REPAIR');
    const validFrom = Date.parse(trust.keys[0].validFrom);
    const validUntil = Date.parse(trust.keys[0].validUntil);
    if (now.getTime() < validFrom || now.getTime() >= validUntil) {
      throw new Error('LOCAL_ACTIVATION_AUTHORITY_EXPIRED_USE_ROTATE_AUTHORITY');
    }
    return { outputDir: directory, created: false };
  }
  const previousTrust = await readExistingActivationAuthorityTrust(directory, !force);
  const generation = previousTrust ? previousTrust.generation + 1 : 1;
  if (!Number.isSafeInteger(generation)) {
    throw new Error('LOCAL_ACTIVATION_AUTHORITY_GENERATION_EXHAUSTED');
  }
  if (!force) {
    const existing = await Promise.all(activationAuthorityFiles.map(async (name) => {
      try { await access(path.join(directory, name)); return true; } catch { return false; }
    }));
    if (existing.some(Boolean)) throw new Error('LOCAL_ACTIVATION_AUTHORITY_INCOMPLETE_USE_ROTATE_AUTHORITY');
  }

  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700).catch(() => undefined);
  const validFrom = new Date(now.getTime() - 5 * 60_000).toISOString();
  const validUntil = new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
  const roleSpecifications = [
    ['approver-private.pem', 'local-activation-approver', 'approver-v1', 'INDEPENDENT_ACTIVATION_APPROVER', 'engine-activation'],
    ['policy-owner-private.pem', 'local-activation-policy-owner', 'policy-owner-v1', 'ACTIVATION_POLICY_OWNER', 'engine-activation'],
    ['evaluator-private.pem', 'local-activation-evaluator', 'evaluator-v1', 'QUALITY_EVALUATOR', 'engine-activation'],
    ['activation-source-private.pem', 'local-activation-source', 'source-v1', 'SOURCE_EVIDENCE_SIGNER', 'engine-activation-synthetic-source'],
  ];
  const keys = [];
  const privateFiles = [];
  for (const [fileName, issuer, keyId, role, purpose] of roleSpecifications) {
    const pair = generateKeyPairSync('ed25519');
    privateFiles.push([fileName, pair.privateKey.export({ type: 'pkcs8', format: 'pem' })]);
    keys.push({
      issuer,
      keyId,
      role,
      environment: 'LOCAL_SIMULATION',
      institution: 'local-simulation-institution',
      source: 'local-simulation-terminal',
      sourceEpoch: 'local-simulation-epoch-1',
      audience: 'fraud-scoring-service',
      purpose,
      publicKeyBase64: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
      validFrom,
      validUntil,
      revoked: false,
    });
  }
  const trust = `${JSON.stringify({ version: 1, generation, keys }, null, 2)}\n`;
  for (const [fileName, privatePem] of privateFiles) {
    await writeFile(path.join(directory, fileName), privatePem, { mode: 0o600 });
  }
  await writeFile(path.join(directory, 'trust.json'), trust, { mode: 0o600 });
  await Promise.all(activationAuthorityFiles.map((name) => chmod(path.join(directory, name), 0o600).catch(() => undefined)));
  return { outputDir: directory, created: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rotateSource = process.argv.includes('--rotate');
  const rotateAuthority = process.argv.includes('--rotate-authority');
  const unknown = process.argv.slice(2).filter((argument) => argument !== '--rotate' && argument !== '--rotate-authority');
  if (unknown.length > 0) {
    process.stderr.write('Usage: node scripts/bootstrap-local-signed-source.mjs [--rotate] [--rotate-authority]\n');
    process.exitCode = 2;
  } else {
    const source = await bootstrapSignedSourceFixtures({ force: rotateSource });
    const authority = await bootstrapLocalActivationAuthority({ force: rotateAuthority });
    process.stdout.write(`${source.created ? 'Created' : 'Reused'} local signed-source fixtures in deployment/.local/signed-source/.\n`);
    process.stdout.write(`${authority.created ? 'Created' : 'Reused'} short-lived role-separated activation trust in deployment/.local/activation-authority/.\n`);
    process.stdout.write('Generated private keys and Mongo passwords are outside Git and are not printed. Use --rotate or --rotate-authority to rotate the selected material.\n');
  }
}
