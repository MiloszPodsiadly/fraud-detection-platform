import assert from 'node:assert/strict';
import test from 'node:test';
import { selectEffectiveWorkflowArtifacts } from './select-effective-workflow-artifacts.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';
import { createArtifactSelectorDocument } from './create-workflow-artifact-selectors.mjs';

const runId = '47220766747';
const sha = 'a'.repeat(40);
const workflowHeadSha = 'b'.repeat(40);
const identity = {
  repository: 'owner/repo', repositoryId: '1', runId, aggregationAttempt: 3,
  testedGitSha: sha, workflowHeadSha, eventName: 'pull_request', workflowRef: 'refs/pull/250/merge',
  pullRequest: {
    number: '250', headSha: workflowHeadSha, baseSha: 'c'.repeat(40),
    headRepository: 'owner/repo', headRepositoryId: '1',
    baseRepository: 'owner/repo', baseRepositoryId: '1',
  },
};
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
    workflow_run: { id: Number(runId), head_sha: workflowHeadSha, repository_id: 1, head_repository_id: 1 },
    ...overrides,
  };
}

function execution(attempt, conclusion = 'success') {
  return {
    attempt,
    jobs: [{ id: 900 + attempt, run_id: Number(runId), run_attempt: attempt,
      name: jobName, status: 'completed', conclusion, ...interval }],
  };
}

function select({ attempts = [execution(1)], artifacts = [artifact(1)], selectors = [selector] } = {}) {
  return selectEffectiveWorkflowArtifacts({
    selectors, artifacts, jobsByAttempt: attempts, identity,
  });
}

test('selects an unchanged successful producer artifact from an earlier attempt by exact identity', () => {
  const [selected] = select();
  assert.equal(selected.artifactId, '701');
  assert.equal(selected.producerAttempt, 1);
  assert.equal(selected.testedGitSha, sha);
});

test('replays the authenticated CI 944 BuildKit producer and scan artifact metadata', () => {
  const run = '47353027080';
  const testedSha = '74fa35fb82a4d9ec0a9887fdca67c79c97a62138';
  const workflowHead = '65c374f3d714538ca3adbc48923f9bf350e27187';
  const [selector] = createArtifactSelectorDocument('platform').selectors
    .filter((item) => item.artifactBase === 'external-image-buildkit-builder-security');
  const job = {
    id: 145110169553,
    run_id: Number(run),
    run_attempt: 1,
    name: 'Build and verify the shared BuildKit image',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-04T14:21:18Z',
    completed_at: '2026-12-04T14:24:54Z',
  };
  const artifact = {
    id: 15851480339,
    name: buildWorkflowArtifactName('external-image-buildkit-builder-security', {
      runId: run, runAttempt: 1, testedGitSha: testedSha,
    }),
    expired: false,
    size_in_bytes: 243315,
    digest: 'sha256:b1728ecffbf956e2baa84123b0eb0255b79937e6248d9c727451577e569388aa',
    created_at: '2026-12-04T14:24:37Z',
    workflow_run: {
      id: Number(run),
      repository_id: 1216142682,
      head_repository_id: 1216142682,
      head_sha: workflowHead,
    },
  };
  const identity = {
    repository: 'MiloszPodsiadly/fraud-detection-platform',
    repositoryId: '1216142682',
    runId: run,
    aggregationAttempt: 1,
    testedGitSha: testedSha,
    workflowHeadSha: workflowHead,
    eventName: 'pull_request',
    workflowRef: 'refs/pull/250/merge',
    pullRequest: {
      number: '250',
      headSha: workflowHead,
      baseSha: '622cbd8af06a40448e0d62761faf4a3d333bd798',
      headRepository: 'MiloszPodsiadly/fraud-detection-platform',
      headRepositoryId: '1216142682',
      baseRepository: 'MiloszPodsiadly/fraud-detection-platform',
      baseRepositoryId: '1216142682',
    },
  };

  const [selected] = selectEffectiveWorkflowArtifacts({
    selectors: [selector],
    artifacts: [artifact],
    jobsByAttempt: [{ attempt: 1, jobs: [job] }],
    identity,
  });
  assert.equal(selector.producerJobId, 'hardened-buildkit');
  assert.equal(selector.producerJobName, job.name);
  assert.equal(selector.matrixCell, null);
  assert.equal(selected.artifactId, '15851480339');
  assert.equal(selected.producerJobRunId, '145110169553');
  assert.equal(selected.archiveDigest, artifact.digest);
  assert.equal(selected.producerAttempt, 1);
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

test('keeps the PR head separate from the tested merge SHA and verifies repository metadata', () => {
  const [selected] = select();
  assert.equal(selected.testedGitSha, sha);
  assert.equal(selected.workflowHeadSha, workflowHeadSha);
  assert.equal(selected.eventName, 'pull_request');
  assert.throws(() => select({ artifacts: [artifact(1, {
    workflow_run: { id: Number(runId), head_sha: sha, repository_id: 1, head_repository_id: 1 },
  })] }), /workflow head SHA/);
  assert.throws(() => select({ artifacts: [artifact(1, {
    workflow_run: { id: Number(runId), head_sha: workflowHeadSha, repository_id: 99, head_repository_id: 1 },
  })] }), /repository ID/);
  assert.throws(() => select({ artifacts: [artifact(1, {
    workflow_run: { id: Number(runId), head_sha: workflowHeadSha, repository_id: 1, head_repository_id: 99 },
  })] }), /head repository ID/);
});

test('rejects duplicate, expired, wrong workflow head, wrong run and missing-digest artifacts', () => {
  assert.throws(() => select({ artifacts: [artifact(1), artifact(1, { id: 999 })] }), /found 2/);
  assert.throws(() => select({ artifacts: [artifact(1, { expired: true })] }), /expired/);
  assert.throws(() => select({ artifacts: [artifact(1, { workflow_run: { id: Number(runId), head_sha: 'd'.repeat(40) } })] }), /workflow head SHA/);
  assert.throws(() => select({ artifacts: [artifact(1, { workflow_run: { id: Number(runId) + 1, head_sha: workflowHeadSha } })] }), /run ID/);
  const wrongPhysicalRevision = artifact(1, { name: buildWorkflowArtifactName('npm-audit', { runId, runAttempt: 1, testedGitSha: 'e'.repeat(40) }) });
  assert.throws(() => select({ artifacts: [wrongPhysicalRevision] }), /found 0/);
  assert.throws(() => select({ artifacts: [artifact(1, { digest: null })] }), /digest is missing/);
});

test('rejects artifact creation outside the authenticated job interval and ambiguous executions', () => {
  assert.throws(() => select({ artifacts: [artifact(1, { created_at: '2026-12-04T10:10:00Z' })] }), /cannot be bound/);
  assert.throws(() => select({ attempts: [{ attempt: 1, jobs: [execution(1).jobs[0], execution(1).jobs[0]] }] }), /ambiguous/);
  assert.throws(() => select({ attempts: [{ attempt: 1, jobs: [{ ...execution(1).jobs[0], run_attempt: 2 }] }] }), /reports attempt/);
  assert.throws(() => select({ attempts: [{ attempt: 1, jobs: [{ ...execution(1).jobs[0], run_id: '999' }] }] }), /reports run ID/);
});
