import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
  for (const [fileName, key] of [
    ['approver-private.pem', trust.keys[0]],
    ['policy-owner-private.pem', trust.keys[1]],
    ['evaluator-private.pem', trust.keys[2]],
    ['activation-source-private.pem', trust.keys[3]],
  ]) {
    const privateKey = createPrivateKey(await readFile(path.join(directory, fileName)));
    const publicKey = createPublicKey({ key: Buffer.from(key.publicKeyBase64, 'base64'), format: 'der', type: 'spki' });
    const signature = sign(null, message, privateKey);
    assert.equal(verify(null, message, publicKey, signature), true);
  }

  const reused = await bootstrapLocalActivationAuthority({ directory, now: new Date('2026-12-23T12:30:00Z') });
  assert.equal(reused.created, false);
  assert.equal(await readFile(path.join(directory, 'trust.json'), 'utf8'), trustText);
});
