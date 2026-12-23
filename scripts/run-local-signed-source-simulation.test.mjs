import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import {
  buildLocalSimulationRequest,
  signLocalSimulationRequest,
  sourcePayloadCommitment,
  sourceSignedBytes,
} from './run-local-signed-source-simulation.mjs';

test('local source envelope signs exact payload bytes and binds a deterministic source event', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const eventTime = '2026-12-23T08:30:00Z';
  const request = buildLocalSimulationRequest(4, 7342, eventTime);
  const sourceEventId = 'local-source-7342-0005';
  const signed = signLocalSimulationRequest(request, sourceEventId, eventTime, privateKey);
  const claims = JSON.parse(Buffer.from(signed.proof, 'base64url').toString('utf8'));

  assert.equal(claims.purpose, 'LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION');
  assert.equal(claims.sourceEventId, sourceEventId);
  assert.equal(claims.eventTime, eventTime);
  assert.equal(claims.payloadCommitment, sourcePayloadCommitment(signed.payload));
  assert.equal(request.sourceSystem, 'LOCAL_SIMULATION');
  assert.equal(request.attributes.independentScenarioLabel, 'LEGITIMATE');
  assert.equal(verify(null, sourceSignedBytes(claims, signed.payload), publicKey, Buffer.from(claims.signature, 'base64url')), true);

  const changedPayload = Buffer.from(`${signed.payload.toString('utf8')} `, 'utf8');
  assert.equal(verify(null, sourceSignedBytes(claims, changedPayload), publicKey, Buffer.from(claims.signature, 'base64url')), false);
});
