import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRequiredKafkaConsumerJobResults } from './kafka-consumer-job-results.mjs';

const requiredJobs = ['kafka-test-image', 'backend', 'runtime-smoke'];

function successfulSelection(...extra) {
  return {
    selectedArtifacts: [
      ...requiredJobs.map((producerJobId) => ({
        producerJobId,
        producerStatus: 'completed',
        producerConclusion: 'success',
      })),
      ...extra,
    ],
  };
}

test('unrelated Compose failure does not invalidate complete Kafka consumer proofs', () => {
  const result = evaluateRequiredKafkaConsumerJobResults(successfulSelection({
    producerJobId: 'compose-ci',
    producerStatus: 'completed',
    producerConclusion: 'failure',
  }), requiredJobs);

  assert.deepEqual(result.jobResults, {
    'kafka-test-image': 'success',
    backend: 'success',
    'runtime-smoke': 'success',
  });
  assert.deepEqual(result.failures, []);
});

test('a failed effective Kafka consumer remains blocking', () => {
  const selection = successfulSelection({
    producerJobId: 'backend',
    producerStatus: 'completed',
    producerConclusion: 'failure',
  });
  const result = evaluateRequiredKafkaConsumerJobResults(selection, requiredJobs);

  assert.equal(result.jobResults.backend, 'failure');
  assert.ok(result.failures.some((failure) => failure.includes('Kafka consumer prerequisite backend completed with failure.')));
});

test('missing effective producer selection remains blocking', () => {
  const selection = { selectedArtifacts: successfulSelection().selectedArtifacts.filter((entry) => entry.producerJobId !== 'backend') };
  const result = evaluateRequiredKafkaConsumerJobResults(selection, requiredJobs);

  assert.equal(result.jobResults.backend, 'missing');
  assert.ok(result.failures.some((failure) => failure.includes('backend has no trusted effective producer selection.')));
});
