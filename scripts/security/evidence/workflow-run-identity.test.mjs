import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getWorkflowIdentityFromEnvironment,
  validateAuthenticatedWorkflowRun,
  verifyPullRequestMergeParents,
} from './workflow-run-identity.mjs';

const repository = 'MiloszPodsiadly/fraud-detection-platform';
const repositoryId = '1216142682';
const runId = '47338674257';
const runAttempt = '1';
const workflowHeadSha = '45e210d8068000237b9a68958ad2f419f2de49d6';
const testedGitSha = 'f2cc701623f62fded90d3bc9713ea831d31a003f';
const baseSha = '622cbd8af06a40448e0d62761faf4a3d333bd798';

function pullRequestEvent(overrides = {}) {
  return {
    number: 250,
    repository: { id: Number(repositoryId), full_name: repository },
    pull_request: {
      number: 250,
      head: { sha: workflowHeadSha, ref: 'FDP-157', repo: { id: Number(repositoryId), full_name: repository } },
      base: { sha: baseSha, ref: 'master', repo: { id: Number(repositoryId), full_name: repository } },
    },
    ...overrides,
  };
}

function pullRequestEnv(overrides = {}) {
  return {
    GITHUB_REPOSITORY: repository,
    GITHUB_REPOSITORY_ID: repositoryId,
    GITHUB_RUN_ID: runId,
    GITHUB_RUN_ATTEMPT: runAttempt,
    GITHUB_SHA: testedGitSha,
    GITHUB_REF: 'refs/pull/250/merge',
    GITHUB_EVENT_NAME: 'pull_request',
    ...overrides,
  };
}

function authenticatedRun(overrides = {}) {
  return {
    id: Number(runId), run_attempt: 1, event: 'pull_request',
    head_sha: workflowHeadSha, head_branch: 'FDP-157',
    repository: { id: Number(repositoryId), full_name: repository },
    head_repository: { id: Number(repositoryId), full_name: repository },
    pull_requests: [{
      number: 250, head: { sha: workflowHeadSha, repo: { id: Number(repositoryId) } },
      base: { sha: baseSha, repo: { id: Number(repositoryId) } },
    }],
    ...overrides,
  };
}

test('binds the observed pull-request head and tested merge revision independently', () => {
  const identity = getWorkflowIdentityFromEnvironment({
    env: pullRequestEnv(), eventPayload: pullRequestEvent(), checkoutSha: testedGitSha,
  });
  assert.equal(identity.workflowHeadSha, workflowHeadSha);
  assert.equal(identity.testedGitSha, testedGitSha);
  assert.notEqual(identity.workflowHeadSha, identity.testedGitSha);
  assert.equal(identity.pullRequest.number, '250');
  const authenticated = validateAuthenticatedWorkflowRun(authenticatedRun({ pull_requests: [
    { number: 17, head: { sha: 'a'.repeat(40) }, base: { sha: 'b'.repeat(40) } },
    ...authenticatedRun().pull_requests,
  ] }), identity);
  assert.equal(authenticated.headSha, workflowHeadSha);
  assert.equal(authenticated.repositoryId, repositoryId);
  assert.deepEqual(verifyPullRequestMergeParents({
    sha: testedGitSha, parents: [{ sha: baseSha }, { sha: workflowHeadSha }],
  }, identity), [baseSha, workflowHeadSha]);
});

test('validates PR runs when optional pull_requests metadata is absent and rejects contradictions', () => {
  const identity = getWorkflowIdentityFromEnvironment({
    env: pullRequestEnv(), eventPayload: pullRequestEvent(), checkoutSha: testedGitSha,
  });
  assert.doesNotThrow(() => validateAuthenticatedWorkflowRun(authenticatedRun({ pull_requests: [] }), identity));
  assert.throws(() => validateAuthenticatedWorkflowRun(authenticatedRun({ head_sha: 'a'.repeat(40) }), identity), /run.head_sha/);
  assert.throws(() => validateAuthenticatedWorkflowRun(authenticatedRun({ run_attempt: 2 }), identity), /run.run_attempt/);
  assert.throws(() => validateAuthenticatedWorkflowRun(authenticatedRun({ head_repository: { id: 99, full_name: 'fork/repo' } }), identity), /head_repository/);
  assert.throws(() => validateAuthenticatedWorkflowRun(authenticatedRun({ pull_requests: [
    ...authenticatedRun().pull_requests,
    ...authenticatedRun().pull_requests,
  ] }), identity), /at most one matching/);
  assert.throws(() => validateAuthenticatedWorkflowRun(authenticatedRun({ pull_requests: [{
    number: 250, head: { sha: 'a'.repeat(40) }, base: { sha: baseSha },
  }] }), identity), /pull_requests.head.sha/);
});

test('rejects PR context whose checkout, ref, repository, head, base, or immutable merge parents disagree', () => {
  const valid = { env: pullRequestEnv(), eventPayload: pullRequestEvent(), checkoutSha: testedGitSha };
  assert.throws(() => getWorkflowIdentityFromEnvironment({ ...valid, checkoutSha: workflowHeadSha }), /checkout HEAD/);
  assert.throws(() => getWorkflowIdentityFromEnvironment({ ...valid, env: pullRequestEnv({ GITHUB_REF: 'refs/pull/251/merge' }) }), /GITHUB_REF/);
  assert.throws(() => getWorkflowIdentityFromEnvironment({ ...valid, eventPayload: pullRequestEvent({ repository: { id: 99, full_name: repository } }) }), /event repository ID/);
  const movedHead = getWorkflowIdentityFromEnvironment({ ...valid, eventPayload: pullRequestEvent({
    pull_request: { ...pullRequestEvent().pull_request, head: { ...pullRequestEvent().pull_request.head, sha: 'a'.repeat(40) } },
  }) });
  assert.throws(() => validateAuthenticatedWorkflowRun(authenticatedRun(), movedHead), /run.head_sha/);
  const movedBase = getWorkflowIdentityFromEnvironment({ ...valid, eventPayload: pullRequestEvent({
    pull_request: { ...pullRequestEvent().pull_request, base: { ...pullRequestEvent().pull_request.base, sha: 'a'.repeat(40) } },
  }) });
  assert.throws(() => verifyPullRequestMergeParents({
    sha: testedGitSha, parents: [{ sha: baseSha }, { sha: workflowHeadSha }],
  }, movedBase), /base parent/);
  const identity = getWorkflowIdentityFromEnvironment(valid);
  assert.throws(() => verifyPullRequestMergeParents({
    sha: testedGitSha, parents: [{ sha: 'a'.repeat(40) }, { sha: workflowHeadSha }],
  }, identity), /base parent/);
  assert.throws(() => verifyPullRequestMergeParents({
    sha: testedGitSha, parents: [{ sha: baseSha }, { sha: 'a'.repeat(40) }],
  }, identity), /PR head parent/);
  assert.throws(() => verifyPullRequestMergeParents({
    sha: testedGitSha, parents: [{ sha: baseSha }],
  }, identity), /parent count/);
});

test('push identity requires the exact event revision and authenticated run head', () => {
  const pushSha = 'd'.repeat(40);
  const identity = getWorkflowIdentityFromEnvironment({
    env: {
      GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: repositoryId,
      GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: pushSha,
      GITHUB_REF: 'refs/heads/master', GITHUB_EVENT_NAME: 'push',
    },
    eventPayload: { repository: { id: Number(repositoryId), full_name: repository }, after: pushSha, ref: 'refs/heads/master', deleted: false },
    checkoutSha: pushSha,
  });
  assert.equal(identity.workflowHeadSha, pushSha);
  assert.equal(identity.pullRequest, null);
  assert.doesNotThrow(() => validateAuthenticatedWorkflowRun({
    id: Number(runId), run_attempt: 2, event: 'push', head_sha: pushSha,
    repository: { id: Number(repositoryId), full_name: repository },
    head_repository: { id: Number(repositoryId), full_name: repository },
  }, identity));
  assert.throws(() => validateAuthenticatedWorkflowRun({
    id: Number(runId), run_attempt: 2, event: 'push', head_sha: 'e'.repeat(40),
    repository: { id: Number(repositoryId), full_name: repository },
  }, identity), /run.head_sha/);
  assert.throws(() => getWorkflowIdentityFromEnvironment({
    env: { GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: repositoryId, GITHUB_RUN_ID: runId,
      GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: pushSha, GITHUB_REF: 'refs/heads/master', GITHUB_EVENT_NAME: 'push' },
    eventPayload: { repository: { id: Number(repositoryId), full_name: repository }, after: 'e'.repeat(40), ref: 'refs/heads/master' },
    checkoutSha: pushSha,
  }), /push.after/);
});

test('rejects unsupported events and incomplete original context instead of accepting ambiguous identity', () => {
  assert.throws(() => getWorkflowIdentityFromEnvironment({
    env: pullRequestEnv({ GITHUB_EVENT_NAME: 'pull_request_target' }), eventPayload: pullRequestEvent(), checkoutSha: testedGitSha,
  }), /GITHUB_EVENT_NAME/);
  assert.throws(() => getWorkflowIdentityFromEnvironment({
    env: pullRequestEnv(), eventPayload: pullRequestEvent({ pull_request: { number: 250 } }), checkoutSha: testedGitSha,
  }), /pull_request.head.sha/);
  assert.throws(() => getWorkflowIdentityFromEnvironment({
    env: pullRequestEnv({ GITHUB_REPOSITORY_ID: '' }), eventPayload: pullRequestEvent(), checkoutSha: testedGitSha,
  }), /GITHUB_REPOSITORY_ID/);
  assert.throws(() => getWorkflowIdentityFromEnvironment({
    env: pullRequestEnv({ GITHUB_REPOSITORY_ID: '9007199254740993' }), eventPayload: pullRequestEvent(), checkoutSha: testedGitSha,
  }), /safe positive repository ID/);
});
