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
const interval = { started_at: '2026-12-04T10:01:00Z', completed_at: '2026-12-04T10:05:00Z' };

function attemptsFor(runIdentity = identity, starts = null) {
  const attemptCount = runIdentity.aggregationAttempt;
  const boundaries = starts ?? Array.from({ length: attemptCount }, (_, index) => `2026-12-04T10:${String(index * 10).padStart(2, '0')}:00Z`);
  return boundaries.map((startedAt, index) => ({
    attempt: index + 1,
    id: runIdentity.runId,
    workflowId: '44',
    workflowName: 'CI',
    headBranch: runIdentity.eventName === 'pull_request' ? 'FDP-157' : 'master',
    headSha: runIdentity.workflowHeadSha,
    event: runIdentity.eventName,
    startedAt,
    updatedAt: index < attemptCount - 1 ? new Date(Date.parse(boundaries[index + 1]) - 1_000).toISOString() : '2026-12-04T10:30:00Z',
    status: 'completed',
    conclusion: 'failure',
  }));
}

function artifact(attempt, overrides = {}) {
  return {
    id: 700 + attempt,
    name: buildWorkflowArtifactName('npm-audit', { runId, runAttempt: attempt, testedGitSha: sha }),
    expired: false,
    size_in_bytes: 4096,
    digest: 'sha256:' + String(attempt).repeat(64),
    created_at: `2026-12-04T10:${String((attempt - 1) * 10 + 2).padStart(2, '0')}:00Z`,
    workflow_run: { id: Number(runId), head_sha: workflowHeadSha, repository_id: 1, head_repository_id: 1 },
    ...overrides,
  };
}

function makeJob({ id, snapshotAttempt, runIdentity = identity, name = jobName,
  startedAt = interval.started_at, completedAt = interval.completed_at, conclusion = 'success' }) {
  const steps = [
    { number: 1, name: 'Set up job', status: 'completed', conclusion: 'success' },
    { number: 2, name: 'Run authenticated producer', status: 'completed', conclusion },
    { number: 3, name: 'Complete job', status: 'completed', conclusion: 'success' },
  ];
  return {
    id, run_id: Number(runIdentity.runId), run_attempt: snapshotAttempt,
    workflow_name: 'CI', head_branch: runIdentity.eventName === 'pull_request' ? 'FDP-157' : 'master',
    head_sha: runIdentity.workflowHeadSha, name, labels: ['ubuntu-latest'],
    status: 'completed', conclusion, started_at: startedAt, completed_at: completedAt, steps,
  };
}

function execution(attempt, conclusion = 'success', overrides = {}) {
  const minute = (attempt - 1) * 10 + 1;
  return {
    attempt,
    id: overrides.id ?? 900 + attempt,
    conclusion,
    startedAt: overrides.startedAt ?? `2026-12-04T10:${String(minute).padStart(2, '0')}:00Z`,
    completedAt: overrides.completedAt ?? `2026-12-04T10:${String(minute + 4).padStart(2, '0')}:00Z`,
  };
}

function snapshotsFromExecutions(executions, runIdentity = identity) {
  return Array.from({ length: runIdentity.aggregationAttempt }, (_, index) => {
    const snapshotAttempt = index + 1;
    const prior = executions.filter((item) => item.attempt <= snapshotAttempt).sort((a, b) => a.attempt - b.attempt);
    if (prior.length === 0) return { attempt: snapshotAttempt, jobs: [] };
    const actual = prior.at(-1);
    const preserved = actual.attempt !== snapshotAttempt;
    return {
      attempt: snapshotAttempt,
      jobs: [makeJob({
        id: preserved ? 90_000 + snapshotAttempt : actual.id,
        snapshotAttempt,
        runIdentity,
        startedAt: actual.startedAt,
        completedAt: actual.completedAt,
        conclusion: actual.conclusion,
      })],
    };
  });
}

function select({ executions = [execution(1)], attempts = null, workflowAttempts = attemptsFor(), artifacts = [artifact(1)], selectors = [selector], runIdentity = identity } = {}) {
  return selectEffectiveWorkflowArtifacts({
    selectors, artifacts, jobsByAttempt: attempts ?? snapshotsFromExecutions(executions, runIdentity),
    workflowAttempts, identity: runIdentity,
  });
}

function rerunIdentity(aggregationAttempt = 2) {
  const headSha = '91204c83cdbcfa0fe0d3de0aaa33df00bb519722';
  return {
    repository: 'MiloszPodsiadly/fraud-detection-platform', repositoryId: '1216142682',
    runId: '49573091813', aggregationAttempt,
    testedGitSha: '2c5f6f950bdb85169819ccc6856355e40ce4317d',
    workflowHeadSha: headSha, eventName: 'pull_request', workflowRef: 'refs/pull/265/merge',
    pullRequest: {
      number: '265', headSha, baseSha: 'd'.repeat(40),
      headRepository: 'MiloszPodsiadly/fraud-detection-platform', headRepositoryId: '1216142682',
      baseRepository: 'MiloszPodsiadly/fraud-detection-platform', baseRepositoryId: '1216142682',
    },
  };
}

function rerunWorkflowAttempts(runIdentity, starts, updatedAt) {
  return starts.map((startedAt, index) => ({
    attempt: index + 1, id: runIdentity.runId, workflowId: '264065149', workflowName: 'CI',
    headBranch: 'FDP-158', headSha: runIdentity.workflowHeadSha, event: 'pull_request',
    startedAt, updatedAt: updatedAt[index], status: 'completed', conclusion: 'failure',
  }));
}

function rerunExecutedJob(runIdentity, { id, attempt, name, startedAt, completedAt, conclusion = 'success', steps }) {
  return {
    ...makeJob({
      id, snapshotAttempt: attempt, runIdentity, name, startedAt, completedAt, conclusion,
    }),
    run_id: Number(runIdentity.runId), run_attempt: attempt, workflow_name: 'CI',
    head_branch: 'FDP-158', head_sha: runIdentity.workflowHeadSha,
    ...(steps ? { steps } : {}),
  };
}

function skippedWithoutExecution(runIdentity, { id, attempt, name, startedAt, completedAt }) {
  return {
    id, run_id: Number(runIdentity.runId), run_attempt: attempt, workflow_name: 'CI',
    head_branch: 'FDP-158', head_sha: runIdentity.workflowHeadSha, name,
    labels: ['ubuntu-latest'], status: 'completed', conclusion: 'skipped',
    started_at: startedAt, completed_at: completedAt, steps: [],
  };
}

function rerunArtifact(runIdentity, { id, base, attempt, createdAt, digest }) {
  return {
    id, name: buildWorkflowArtifactName(base, {
      runId: runIdentity.runId, runAttempt: attempt, testedGitSha: runIdentity.testedGitSha,
    }),
    expired: false, size_in_bytes: 4096, digest,
    created_at: createdAt,
    workflow_run: {
      id: Number(runIdentity.runId), head_sha: runIdentity.workflowHeadSha,
      repository_id: Number(runIdentity.repositoryId), head_repository_id: Number(runIdentity.pullRequest.headRepositoryId),
    },
  };
}

test('selects an unchanged successful producer artifact from an earlier attempt by exact identity', () => {
  const [selected] = select();
  assert.equal(selected.artifactId, '701');
  assert.equal(selected.producerAttempt, 1);
  assert.equal(selected.producerJobRunId, '901');
  assert.equal(selected.testedGitSha, sha);
});

test('replays the authenticated CI 944 BuildKit producer and scan artifact metadata', () => {
  const run = '47353027080';
  const testedSha = '74fa35fb82a4d9ec0a9887fdca67c79c97a62138';
  const workflowHead = '65c374f3d714538ca3adbc48923f9bf350e27187';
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
  const [selector] = createArtifactSelectorDocument('platform').selectors
    .filter((item) => item.artifactBase === 'external-image-buildkit-builder-security');
  const job = makeJob({
    id: 145110169553, snapshotAttempt: 1, runIdentity: identity,
    name: 'Build and verify the shared BuildKit image',
    startedAt: '2026-12-04T14:21:18Z', completedAt: '2026-12-04T14:24:54Z',
  });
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
  const [selected] = selectEffectiveWorkflowArtifacts({
    selectors: [selector],
    artifacts: [artifact],
    jobsByAttempt: [{ attempt: 1, jobs: [job] }],
    workflowAttempts: [{
      attempt: 1, id: run, workflowId: '44', workflowName: 'CI', headBranch: 'FDP-157',
      headSha: workflowHead, event: 'pull_request', startedAt: '2026-12-04T14:20:00Z',
      updatedAt: '2026-12-04T14:30:00Z', status: 'completed', conclusion: 'failure',
    }],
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
  const [selected] = select({ executions: [execution(1), execution(2)], artifacts: [artifact(1), artifact(2)] });
  assert.equal(selected.artifactId, '702');
  assert.equal(selected.producerAttempt, 2);
});

test('rejects older success when the latest producer execution failed or was skipped', () => {
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    assert.throws(() => select({
      executions: [execution(1), execution(2, conclusion)], artifacts: [artifact(1)],
    }), /older evidence is rejected/);
  }
});

test('selects FDP-39 attempt 2 after its authenticated empty-step skip while preserving FDP-37 attempt 1', () => {
  const runIdentity = rerunIdentity();
  const workflowAttempts = rerunWorkflowAttempts(runIdentity,
    ['2026-12-15T15:00:00Z', '2026-12-15T16:01:00Z'],
    ['2026-12-15T16:00:00Z', '2026-12-15T16:30:00Z']);
  const fdp39Name = 'FDP-39 Release Governance Gate';
  const fdp37Name = 'FDP-37 Production Image Chaos Proof';
  const skippedFdp39 = skippedWithoutExecution(runIdentity, {
    id: 152664553960, attempt: 1, name: fdp39Name,
    startedAt: '2026-12-15T15:40:08Z', completedAt: '2026-12-15T15:40:07Z',
  });
  const fdp37Attempt1 = rerunExecutedJob(runIdentity, {
    id: 152679622724, attempt: 1, name: fdp37Name,
    startedAt: '2026-12-15T15:26:00Z', completedAt: '2026-12-15T15:36:00Z',
  });
  const fdp37PreservedInAttempt2 = {
    ...fdp37Attempt1, id: 152693000001, run_attempt: 2,
  };
  const successfulFdp39Attempt2 = rerunExecutedJob(runIdentity, {
    id: 152693433944, attempt: 2, name: fdp39Name,
    startedAt: '2026-12-15T16:15:00Z', completedAt: '2026-12-15T16:21:00Z',
  });
  const selected = selectEffectiveWorkflowArtifacts({
    identity: runIdentity,
    workflowAttempts,
    jobsByAttempt: [
      { attempt: 1, jobs: [skippedFdp39, fdp37Attempt1] },
      { attempt: 2, jobs: [successfulFdp39Attempt2, fdp37PreservedInAttempt2] },
    ],
    selectors: [
      { artifactBase: 'fdp39-release-image-security', producerJobId: 'fdp39-release-governance', producerJobName: fdp39Name },
      { artifactBase: 'fdp37-production-image-chaos-reports', producerJobId: 'fdp37-production-image-chaos', producerJobName: fdp37Name },
    ],
    artifacts: [
      rerunArtifact(runIdentity, {
        id: 16903440870, base: 'fdp39-release-image-security', attempt: 2,
        createdAt: '2026-12-15T16:18:36Z',
        digest: 'sha256:b7c6bf4caa029e394695dfdf52ec263981201a167c9a969d3b600cc32fa3ee77',
      }),
      rerunArtifact(runIdentity, {
        id: 16898708313, base: 'fdp37-production-image-chaos-reports', attempt: 1,
        createdAt: '2026-12-15T15:35:03Z',
        digest: 'sha256:922bbe1a68ff58f609e83b3f84dae307d9cd88ab79937ab42db8634c5f9dd073',
      }),
    ],
  });
  assert.deepEqual(selected.map(({ artifactId, producerAttempt }) => [artifactId, producerAttempt]), [
    ['16903440870', 2], ['16898708313', 1],
  ]);
});

test('selects a later successful execution after multiple authenticated empty-step skips', () => {
  const runIdentity = rerunIdentity(3);
  const workflowAttempts = rerunWorkflowAttempts(runIdentity,
    ['2026-12-15T15:00:00Z', '2026-12-15T16:00:00Z', '2026-12-15T17:00:00Z'],
    ['2026-12-15T15:59:59Z', '2026-12-15T16:59:59Z', '2026-12-15T17:30:00Z']);
  const producer = 'FDP-39 Release Governance Gate';
  const selected = selectEffectiveWorkflowArtifacts({
    identity: runIdentity,
    workflowAttempts,
    jobsByAttempt: [
      { attempt: 1, jobs: [skippedWithoutExecution(runIdentity, {
        id: 152664553960, attempt: 1, name: producer,
        startedAt: '2026-12-15T15:40:08Z', completedAt: '2026-12-15T15:40:07Z',
      })] },
      { attempt: 2, jobs: [skippedWithoutExecution(runIdentity, {
        id: 152690000001, attempt: 2, name: producer,
        startedAt: '2026-12-15T16:10:08Z', completedAt: '2026-12-15T16:10:07Z',
      })] },
      { attempt: 3, jobs: [rerunExecutedJob(runIdentity, {
        id: 152700000001, attempt: 3, name: producer,
        startedAt: '2026-12-15T17:05:00Z', completedAt: '2026-12-15T17:10:00Z',
      })] },
    ],
    selectors: [{ artifactBase: 'fdp39-release-image-security', producerJobId: 'fdp39-release-governance', producerJobName: producer }],
    artifacts: [rerunArtifact(runIdentity, {
      id: 16903440870, base: 'fdp39-release-image-security', attempt: 3,
      createdAt: '2026-12-15T17:08:00Z', digest: `sha256:${'a'.repeat(64)}`,
    })],
  });
  assert.equal(selected[0].producerAttempt, 3);
  assert.equal(selected[0].artifactId, '16903440870');
});

test('selects a Kafka consumer success from attempt 2 after its attempt 1 failure in a gate run at attempt 3', () => {
  const runIdentity = rerunIdentity(3);
  const workflowAttempts = rerunWorkflowAttempts(runIdentity,
    ['2026-12-15T15:00:00Z', '2026-12-15T16:01:00Z', '2026-12-15T17:01:00Z'],
    ['2026-12-15T16:00:00Z', '2026-12-15T17:00:00Z', '2026-12-15T17:30:00Z']);
  const producerJobName = 'Backend Maven Build';
  const artifactBase = 'kafka-test-image-consumer-backend';
  const failedAttempt1 = rerunExecutedJob(runIdentity, {
    id: 152660000001, attempt: 1, name: producerJobName,
    startedAt: '2026-12-15T15:20:00Z', completedAt: '2026-12-15T15:30:00Z', conclusion: 'failure',
  });
  const successfulAttempt2 = rerunExecutedJob(runIdentity, {
    id: 152690000001, attempt: 2, name: producerJobName,
    startedAt: '2026-12-15T16:20:00Z', completedAt: '2026-12-15T16:30:00Z',
  });
  const preservedAttempt2InSnapshot3 = rerunExecutedJob(runIdentity, {
    id: 152700000001, attempt: 3, name: producerJobName,
    startedAt: '2026-12-15T16:20:00Z', completedAt: '2026-12-15T16:30:00Z',
  });
  const [selected] = selectEffectiveWorkflowArtifacts({
    identity: runIdentity,
    workflowAttempts,
    jobsByAttempt: [
      { attempt: 1, jobs: [failedAttempt1] },
      { attempt: 2, jobs: [successfulAttempt2] },
      { attempt: 3, jobs: [preservedAttempt2InSnapshot3] },
    ],
    selectors: [{ artifactBase, producerJobId: 'backend', producerJobName }],
    artifacts: [rerunArtifact(runIdentity, {
      id: 16902000001, base: artifactBase, attempt: 2,
      createdAt: '2026-12-15T16:25:00Z', digest: `sha256:${'c'.repeat(64)}`,
    })],
  });

  assert.equal(selected.producerAttempt, 2);
  assert.equal(selected.artifactId, '16902000001');
  assert.equal(selected.producerJobRunId, '152690000001');
});

test('skipped-only histories and artifacts cannot authorize a producer', () => {
  const runIdentity = rerunIdentity(2);
  const workflowAttempts = rerunWorkflowAttempts(runIdentity,
    ['2026-12-15T15:00:00Z', '2026-12-15T16:01:00Z'],
    ['2026-12-15T16:00:00Z', '2026-12-15T16:30:00Z']);
  const producer = 'FDP-39 Release Governance Gate';
  const skips = [
    skippedWithoutExecution(runIdentity, {
      id: 152664553960, attempt: 1, name: producer,
      startedAt: '2026-12-15T15:40:08Z', completedAt: '2026-12-15T15:40:07Z',
    }),
    skippedWithoutExecution(runIdentity, {
      id: 152693433944, attempt: 2, name: producer,
      startedAt: '2026-12-15T16:10:06Z', completedAt: '2026-12-15T16:10:08Z',
    }),
  ];
  const options = {
    identity: runIdentity, workflowAttempts,
    jobsByAttempt: skips.map((job, index) => ({ attempt: index + 1, jobs: [job] })),
    selectors: [{ artifactBase: 'fdp39-release-image-security', producerJobId: 'fdp39-release-governance', producerJobName: producer }],
  };
  assert.throws(() => selectEffectiveWorkflowArtifacts({
    ...options,
    artifacts: [rerunArtifact(runIdentity, {
      id: 16903440870, base: 'fdp39-release-image-security', attempt: 2,
      createdAt: '2026-12-15T16:10:07Z', digest: `sha256:${'a'.repeat(64)}`,
    })],
  }), /status completed, conclusion skipped.*older evidence is rejected/);

  const successThenSkip = [
    rerunExecutedJob(runIdentity, {
      id: 152660000001, attempt: 1, name: producer,
      startedAt: '2026-12-15T15:20:00Z', completedAt: '2026-12-15T15:30:00Z',
    }), skips[1],
  ];
  assert.throws(() => selectEffectiveWorkflowArtifacts({
    ...options,
    jobsByAttempt: successThenSkip.map((job, index) => ({ attempt: index + 1, jobs: [job] })),
    artifacts: [rerunArtifact(runIdentity, {
      id: 16900000001, base: 'fdp39-release-image-security', attempt: 1,
      createdAt: '2026-12-15T15:25:00Z', digest: `sha256:${'b'.repeat(64)}`,
    })],
  }), /status completed, conclusion skipped.*older evidence is rejected/);
});

test('rejects malformed empty-step success, skipped identity, and contradictory preserved skip metadata', () => {
  const runIdentity = rerunIdentity(2);
  const workflowAttempts = rerunWorkflowAttempts(runIdentity,
    ['2026-12-15T15:00:00Z', '2026-12-15T16:01:00Z'],
    ['2026-12-15T16:00:00Z', '2026-12-15T16:30:00Z']);
  const producer = 'FDP-39 Release Governance Gate';
  const successWithoutSteps = rerunExecutedJob(runIdentity, {
    id: 152693433944, attempt: 1, name: producer,
    startedAt: '2026-12-15T15:20:00Z', completedAt: '2026-12-15T15:30:00Z', steps: [],
  });
  assert.throws(() => selectEffectiveWorkflowArtifacts({
    identity: { ...runIdentity, aggregationAttempt: 1 }, workflowAttempts: [workflowAttempts[0]],
    jobsByAttempt: [{ attempt: 1, jobs: [successWithoutSteps] }],
    selectors: [{ artifactBase: 'fdp39-release-image-security', producerJobId: 'fdp39-release-governance', producerJobName: producer }],
    artifacts: [],
  }), /invalid steps/);

  const malformedIdentitySkip = {
    ...skippedWithoutExecution(runIdentity, {
      id: 152664553960, attempt: 1, name: producer,
      startedAt: '2026-12-15T15:40:08Z', completedAt: '2026-12-15T15:40:07Z',
    }),
    head_sha: 'e'.repeat(40),
  };
  assert.throws(() => selectEffectiveWorkflowArtifacts({
    identity: runIdentity, workflowAttempts, jobsByAttempt: [{ attempt: 1, jobs: [malformedIdentitySkip] }, { attempt: 2, jobs: [] }],
    selectors: [{ artifactBase: 'fdp39-release-image-security', producerJobId: 'fdp39-release-governance', producerJobName: producer }],
    artifacts: [],
  }), /invalid workflow head SHA/);

  const historicalSkip = skippedWithoutExecution(runIdentity, {
    id: 152664553960, attempt: 1, name: producer,
    startedAt: '2026-12-15T15:40:08Z', completedAt: '2026-12-15T15:40:07Z',
  });
  const contradictoryPreservedSkip = {
    ...historicalSkip, id: 152693000001, run_attempt: 2, completed_at: '2026-12-15T15:40:09Z',
  };
  assert.throws(() => selectEffectiveWorkflowArtifacts({
    identity: runIdentity, workflowAttempts,
    jobsByAttempt: [{ attempt: 1, jobs: [historicalSkip] }, { attempt: 2, jobs: [contradictoryPreservedSkip] }],
    selectors: [{ artifactBase: 'fdp39-release-image-security', producerJobId: 'fdp39-release-governance', producerJobName: producer }],
    artifacts: [],
  }), /unambiguous authenticated historical execution/);
});

test('rejects reversed execution timestamps outside the exact skipped-record exception', () => {
  const actual = makeJob({
    id: 901, snapshotAttempt: 1, startedAt: '2026-12-04T10:06:00Z', completedAt: '2026-12-04T10:05:00Z',
  });
  assert.throws(() => select({
    attempts: [{ attempt: 1, jobs: [actual] }, { attempt: 2, jobs: [] }, { attempt: 3, jobs: [] }],
  }), /invalid execution timestamps/);

  const runIdentity = rerunIdentity(1);
  const skipWithWiderTimestampAnomaly = skippedWithoutExecution(runIdentity, {
    id: 152664553960, attempt: 1, name: 'FDP-39 Release Governance Gate',
    startedAt: '2026-12-15T15:40:08Z', completedAt: '2026-12-15T15:40:06Z',
  });
  assert.throws(() => selectEffectiveWorkflowArtifacts({
    identity: runIdentity,
    workflowAttempts: rerunWorkflowAttempts(runIdentity, ['2026-12-15T15:00:00Z'], ['2026-12-15T16:00:00Z']),
    jobsByAttempt: [{ attempt: 1, jobs: [skipWithWiderTimestampAnomaly] }],
    selectors: [{ artifactBase: 'fdp39-release-image-security', producerJobId: 'fdp39-release-governance', producerJobName: skipWithWiderTimestampAnomaly.name }],
    artifacts: [],
  }), /invalid execution timestamps/);
});

test('CI 952 preserved Kafka snapshots select the original authenticated attempt 1 artifact', () => {
  const ciIdentity = {
    repository: 'MiloszPodsiadly/fraud-detection-platform',
    repositoryId: '1216142682',
    runId: '47415976664',
    aggregationAttempt: 3,
    testedGitSha: '6dfa23bc372d5ac71380bf99648d98e657843ca4',
    workflowHeadSha: '6dfa23bc372d5ac71380bf99648d98e657843ca4',
    eventName: 'push', workflowRef: 'refs/heads/master', pullRequest: null,
  };
  const [attempt1Started, attempt2Started, attempt3Started] = [
    '2026-12-04T20:11:09Z', '2026-12-04T20:40:58Z', '2026-12-04T20:52:26Z',
  ];
  const workflowAttempts = [
    { attempt: 1, id: ciIdentity.runId, workflowId: '264065149', workflowName: 'CI', headBranch: 'master', headSha: ciIdentity.workflowHeadSha, event: 'push', startedAt: attempt1Started, updatedAt: '2026-12-04T20:40:25Z', status: 'completed', conclusion: 'failure' },
    { attempt: 2, id: ciIdentity.runId, workflowId: '264065149', workflowName: 'CI', headBranch: 'master', headSha: ciIdentity.workflowHeadSha, event: 'push', startedAt: attempt2Started, updatedAt: '2026-12-04T20:49:29Z', status: 'completed', conclusion: 'failure' },
    { attempt: 3, id: ciIdentity.runId, workflowId: '264065149', workflowName: 'CI', headBranch: 'master', headSha: ciIdentity.workflowHeadSha, event: 'push', startedAt: attempt3Started, updatedAt: '2026-12-04T20:57:41Z', status: 'completed', conclusion: 'failure' },
  ];
  const steps = [
    'Set up job', 'Checkout', 'Load central security policy for workflow preflight',
    'Set up pinned Node for workflow preflight', 'Set up pinned Python for workflow preflight',
    'Validate workflow YAML, actions, and CI contracts before image build',
    'Use the verified shared BuildKit', 'Build and preserve the verified Kafka OCI artifact',
    'Post Build and preserve the verified Kafka OCI artifact', 'Post Use the verified shared BuildKit',
    'Post Set up pinned Python for workflow preflight', 'Post Set up pinned Node for workflow preflight',
    'Post Checkout', 'Complete job',
  ];
  const jobIds = [145333442461, 145349418176, 145356062770];
  const jobsByAttempt = jobIds.map((id, index) => {
    const snapshotAttempt = index + 1;
    return {
      attempt: snapshotAttempt,
      jobs: [{
        id, run_id: Number(ciIdentity.runId), run_attempt: snapshotAttempt,
        workflow_name: 'CI', head_branch: 'master', head_sha: ciIdentity.workflowHeadSha,
        name: 'Build shared patched Kafka test image', labels: ['ubuntu-latest'],
        status: 'completed', conclusion: 'success',
        started_at: '2026-12-04T20:14:08Z', completed_at: '2026-12-04T20:15:03Z',
        steps: steps.map((name, stepIndex) => ({
          number: [1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 14, 15, 16, 17][stepIndex],
          name, status: 'completed', conclusion: 'success',
        })),
      }],
    };
  });
  const selected = selectEffectiveWorkflowArtifacts({
    selectors: [{ artifactBase: 'kafka-test-image', producerJobId: 'kafka-test-image', producerJobName: 'Build shared patched Kafka test image' }],
    jobsByAttempt, workflowAttempts, identity: ciIdentity,
    artifacts: [{
      id: 15885331991,
      name: buildWorkflowArtifactName('kafka-test-image', { runId: ciIdentity.runId, runAttempt: 1, testedGitSha: ciIdentity.testedGitSha }),
      expired: false, size_in_bytes: 217908116,
      digest: 'sha256:95747ff19e286f249437ff8b0882fb63e19557d4ab17c111863618feb5fe085c',
      created_at: '2026-12-04T20:15:00Z',
      workflow_run: { id: Number(ciIdentity.runId), head_sha: ciIdentity.workflowHeadSha, repository_id: 1216142682, head_repository_id: 1216142682 },
    }],
  });
  assert.deepEqual([selected[0].artifactId, selected[0].producerAttempt, selected[0].producerJobRunId],
    ['15885331991', 1, '145333442461']);
});

test('preserved snapshots with timestamp equality but inconsistent historical steps fail closed', () => {
  const attempts = snapshotsFromExecutions([execution(1)]);
  const preserved = attempts[1].jobs[0];
  attempts[1].jobs[0] = { ...preserved, steps: preserved.steps.map((step, index) => index === 1 ? { ...step, name: 'different step' } : step) };
  assert.throws(() => select({ attempts }), /does not have one unambiguous authenticated historical execution/);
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
  assert.throws(() => select({ artifacts: [artifact(1, { digest: 'sha256:not-a-valid-digest' })] }), /digest is missing or malformed/);
});

test('rejects artifact creation outside the authenticated job interval and ambiguous executions', () => {
  assert.throws(() => select({ artifacts: [artifact(1, { created_at: '2026-12-04T10:10:00Z' })] }), /cannot be bound/);
  const actual = makeJob({ id: 901, snapshotAttempt: 1 });
  const baseAttempts = [{ attempt: 1, jobs: [] }, { attempt: 2, jobs: [] }, { attempt: 3, jobs: [] }];
  assert.throws(() => select({ attempts: [
    { ...baseAttempts[0], jobs: [actual, { ...actual, id: 902 }] }, baseAttempts[1], baseAttempts[2],
  ] }), /ambiguous in workflow attempt 1/);
  assert.throws(() => select({ attempts: [
    { ...baseAttempts[0], jobs: [{ ...actual, run_attempt: 2 }] }, baseAttempts[1], baseAttempts[2],
  ] }), /invalid workflow attempt identity/);
  assert.throws(() => select({ attempts: [
    { ...baseAttempts[0], jobs: [{ ...actual, run_id: '999' }] }, baseAttempts[1], baseAttempts[2],
  ] }), /invalid workflow run ID/);
});
