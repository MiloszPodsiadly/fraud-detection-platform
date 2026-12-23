import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { access, chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
export const outputDir = path.join(repoRoot, 'deployment', '.local', 'signed-source');
export const activationAuthorityOutputDir = path.join(repoRoot, 'deployment', '.local', 'activation-authority');

const requiredFiles = ['source-private.pem', 'compose.env', 'ingest.yml', 'enricher.yml'];
const activationAuthorityFiles = [
  'approver-private.pem', 'policy-owner-private.pem', 'evaluator-private.pem', 'activation-source-private.pem', 'trust.json',
];

function quote(value) {
  return JSON.stringify(value);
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

export async function bootstrapSignedSourceFixtures({ force = false, now = new Date() } = {}) {
  if (!force && await allFilesExist(outputDir, requiredFiles)) {
    return { outputDir, created: false };
  }
  if (!force) {
    try {
      await access(path.join(outputDir, 'source-private.pem'));
      throw new Error('LOCAL_SIGNED_SOURCE_FIXTURES_INCOMPLETE_USE_ROTATE');
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  await chmod(outputDir, 0o700).catch(() => undefined);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicKeyBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const sourceIngestPassword = randomBytes(32).toString('base64url');
  const sourceEnricherPassword = randomBytes(32).toString('base64url');
  const sourceOriginKey = randomBytes(32).toString('base64');
  const sourceRawEncryptionKey = randomBytes(32).toString('base64');
  const enrichedEncryptionKey = randomBytes(32).toString('base64');
  const notBefore = new Date(now.getTime() - 5 * 60_000).toISOString();
  const notAfter = new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
  const trust = sharedTrust(publicKeyBase64, notBefore, notAfter).replace('__SOURCE_ORIGIN_KEY__', quote(sourceOriginKey));
  const ingest = `${trust}  source-ingress:\n    purpose: LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION\n  source-receipts:\n    enabled: true\n    mongo-uri: ${quote(connectionString('source_ingest', sourceIngestPassword))}\n    database: fraud_lineage\n    replay-horizon: PT24H\n    receipt-retention: P7D\n    max-receipts: 10000\n  source-lineage:\n    enabled: true\n    mongo-uri: ${quote(connectionString('source_ingest', sourceIngestPassword))}\n    database: fraud_lineage\n    expected-mongo-user: source_ingest\n  source-raw-publications:\n    enabled: true\n    active-key-id: local-source-raw-1\n    encryption-keys:\n      local-source-raw-1: ${quote(sourceRawEncryptionKey)}\n    poll-interval: PT1S\n    claim-lease: PT30S\n    batch-size: 10\n    max-attempts: 8\n`;
  const enricher = `${trust}  source-lineage:\n    enabled: true\n    mongo-uri: ${quote(connectionString('source_enricher', sourceEnricherPassword))}\n    database: fraud_lineage\n    expected-mongo-user: source_enricher\n  source-enriched-publications:\n    active-key-id: local-source-enriched-1\n    encryption-keys:\n      local-source-enriched-1: ${quote(enrichedEncryptionKey)}\n`;
  const composeEnv = `MONGODB_SOURCE_INGEST_PASSWORD=${sourceIngestPassword}\nMONGODB_SOURCE_ENRICHER_PASSWORD=${sourceEnricherPassword}\n`;

  await writeFile(path.join(outputDir, 'source-private.pem'), privatePem, { mode: 0o600 });
  await writeFile(path.join(outputDir, 'compose.env'), composeEnv, { mode: 0o600 });
  await writeFile(path.join(outputDir, 'ingest.yml'), ingest, { mode: 0o600 });
  await writeFile(path.join(outputDir, 'enricher.yml'), enricher, { mode: 0o600 });
  await Promise.all(requiredFiles.map((name) => chmod(path.join(outputDir, name), 0o600).catch(() => undefined)));
  return { outputDir, created: true };
}

export async function bootstrapLocalActivationAuthority({
  directory = activationAuthorityOutputDir,
  force = false,
  now = new Date(),
} = {}) {
  if (!force && await allFilesExist(directory, activationAuthorityFiles)) {
    return { outputDir: directory, created: false };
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
  const trust = `${JSON.stringify({ version: 1, generation: 1, keys }, null, 2)}\n`;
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
