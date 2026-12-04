import assert from 'node:assert/strict';
import test from 'node:test';
import { selectEffectiveWorkflowArtifacts } from './select-effective-workflow-artifacts.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';

const runId = '47220766747';
const sha = 'a'.repeat(40);
const jobName = 'Frontend npm Audit';
const selector = { artifactBase: 'npm-audit', producerJobId: 'frontend-dependency-audit', producerJobName: jobName };
const interval = { started_at: '2026-12-04T10:00:00Z', completed_at: '2026-12-04T10:05:00Z' };

function artifact(attempt, overrides = {}) {
  return {
    id: 700 + attempt,
    name: buildWorkflowArtifactName('npm-audit', { runId, runAttempt: attempt, testedGitSha: sha }),
    expired: false,
    size_in_bytes: 4096,
    digest: 'sha256:' + String(attempt).repeat(64),
    created_at: '2026-12-04T10:02:00Z',
    workflow_run: { id: Number(runId), head_sha: sha },
    ...overrides,
  };
}

function execution(attempt, conclusion = 'success') {
  return {
    attempt,
    jobs: [{ id: 900 + attempt, name: jobName, status: 'completed', conclusion, ...interval }],
  };
}

function select({ attempts = [execution(1)], artifacts = [artifact(1)], selectors = [selector] } = {}) {
  return selectEffectiveWorkflowArtifacts({
    selectors, artifacts, jobsByAttempt: attempts, runId, currentAttempt: 3, testedGitSha: sha,
  });
}

test('selects an unchanged successful producer artifact from an earlier attempt by exact identity', () => {
  const [selected] = select();
  assert.equal(selected.artifactId, '701');
  assert.equal(selected.producerAttempt, 1);
  assert.equal(selected.testedGitSha, sha);
});

test('uses the latest successful producer execution after a partial rerun', () => {
  const [selected] = select({ attempts: [execution(1), execution(2)], artifacts: [artifact(1), artifact(2)] });
  assert.equal(selected.artifactId, '702');
  assert.equal(selected.producerAttempt, 2);
});

test('rejects older success when the latest producer execution failed or was skipped', () => {
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    assert.throws(() => select({
      attempts: [execution(1), execution(2, conclusion)], artifacts: [artifact(1)],
    }), /older evidence is rejected/);
  }
});

test('rejects duplicate, expired, wrong-SHA, wrong-run and missing-digest artifacts', () => {
  assert.throws(() => select({ artifacts: [artifact(1), artifact(1, { id: 999 })] }), /found 2/);
  assert.throws(() => select({ artifacts: [artifact(1, { expired: true })] }), /expired/);
  assert.throws(() => select({ artifacts: [artifact(1, { workflow_run: { id: Number(runId), head_sha: 'b'.repeat(40) } })] }), /current run and tested SHA/);
  assert.throws(() => select({ artifacts: [artifact(1, { workflow_run: { id: Number(runId) + 1, head_sha: sha } })] }), /current run and tested SHA/);
  assert.throws(() => select({ artifacts: [artifact(1, { digest: null })] }), /digest is missing/);
});

test('rejects artifact creation outside the authenticated job interval and ambiguous executions', () => {
  assert.throws(() => select({ artifacts: [artifact(1, { created_at: '2026-12-04T10:10:00Z' })] }), /cannot be bound/);
  assert.throws(() => select({ attempts: [{ attempt: 1, jobs: [execution(1).jobs[0], execution(1).jobs[0]] }] }), /ambiguous/);
});
