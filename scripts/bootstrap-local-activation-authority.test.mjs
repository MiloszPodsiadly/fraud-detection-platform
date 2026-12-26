import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bootstrapLocalActivationAuthority } from './bootstrap-local-signed-source.mjs';

test('local activation bootstrap creates distinct role keys and reuses short-lived trust', async (context) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'fdp-activation-authority-'));
  context.after(() => rm(directory, { recursive: true, force: true }));

  const first = await bootstrapLocalActivationAuthority({ directory, now: new Date('2026-12-23T12:00:00Z') });
  const trustText = await readFile(path.join(directory, 'trust.json'), 'utf8');
  const trust = JSON.parse(trustText);
  assert.equal(first.created, true);
  assert.equal(trust.version, 1);
  assert.equal(trust.generation, 1);
  assert.deepEqual(new Set(trust.keys.map((key) => key.role)), new Set([
    'INDEPENDENT_ACTIVATION_APPROVER',
    'ACTIVATION_POLICY_OWNER',
    'QUALITY_EVALUATOR',
    'SOURCE_EVIDENCE_SIGNER',
  ]));
  assert.equal(new Set(trust.keys.map((key) => key.issuer)).size, 4);
  assert.equal(new Set(trust.keys.map((key) => key.publicKeyBase64)).size, 4);
  assert.equal(trust.keys.every((key) => key.environment === 'LOCAL_SIMULATION' && key.revoked === false), true);
  assert.equal(trustText.includes('BEGIN PRIVATE KEY'), false);

  const message = Buffer.from('local activation trust role separation');
  const privateMaterials = new Map();
  for (const [fileName, key] of [
    ['approver-private.pem', trust.keys[0]],
    ['policy-owner-private.pem', trust.keys[1]],
    ['evaluator-private.pem', trust.keys[2]],
    ['activation-source-private.pem', trust.keys[3]],
  ]) {
    const privatePem = await readFile(path.join(directory, fileName));
    privateMaterials.set(fileName, privatePem);
    const privateKey = createPrivateKey(privatePem);
    const publicKey = createPublicKey({ key: Buffer.from(key.publicKeyBase64, 'base64'), format: 'der', type: 'spki' });
    const signature = sign(null, message, privateKey);
    assert.equal(verify(null, message, publicKey, signature), true);
  }

  const reused = await bootstrapLocalActivationAuthority({ directory, now: new Date('2026-12-23T12:30:00Z') });
  assert.equal(reused.created, false);
  assert.equal(await readFile(path.join(directory, 'trust.json'), 'utf8'), trustText);

  await writeFile(path.join(directory, 'approver-private.pem'), 'invalid key material');
  await assert.rejects(() => bootstrapLocalActivationAuthority({
    directory,
    now: new Date('2026-12-23T12:31:00Z'),
  }), /LOCAL_ACTIVATION_AUTHORITY_KEY_CONFIGURATION_MISMATCH_USE_ROTATE_AUTHORITY/);
  await writeFile(path.join(directory, 'approver-private.pem'), privateMaterials.get('approver-private.pem'));

  await assert.rejects(() => bootstrapLocalActivationAuthority({
    directory,
    now: new Date('2026-12-24T13:00:00Z'),
  }), /LOCAL_ACTIVATION_AUTHORITY_EXPIRED_USE_ROTATE_AUTHORITY/);
  const rotated = await bootstrapLocalActivationAuthority({
    directory,
    force: true,
    now: new Date('2026-12-24T13:00:00Z'),
  });
  const rotatedTrust = JSON.parse(await readFile(path.join(directory, 'trust.json'), 'utf8'));
  assert.equal(rotated.created, true);
  assert.equal(rotatedTrust.generation, 2);
  assert.notDeepEqual(rotatedTrust.keys.map((key) => key.publicKeyBase64),
    trust.keys.map((key) => key.publicKeyBase64));
});
