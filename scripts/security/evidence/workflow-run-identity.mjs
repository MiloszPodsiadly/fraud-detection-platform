import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SHA_PATTERN = /^[a-f0-9]{40}$/;
const ID_PATTERN = /^[1-9][0-9]*$/;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function identityError(field, expected, actual, context) {
  const safe = (value) => String(value ?? '<missing>').replace(/[\r\n\t]/g, ' ').slice(0, 160);
  return new Error(`Workflow identity mismatch for ${field}: expected ${safe(expected)}, received ${safe(actual)} (event=${safe(context.eventName)}, run=${safe(context.runId)}, attempt=${safe(context.runAttempt)}).`);
}

function requireEqual(field, actual, expected, context) {
  if (String(actual ?? '') !== String(expected ?? '')) throw identityError(field, expected, actual, context);
}

function requireSha(field, value, context) {
  if (!SHA_PATTERN.test(value ?? '')) throw identityError(field, '40 lowercase hexadecimal characters', value, context);
}

function requireRepository(field, value, context) {
  if (!REPOSITORY_PATTERN.test(value ?? '')) throw identityError(field, 'owner/repository', value, context);
}

function repositoryId(field, value, context) {
  const normalized = String(value ?? '');
  if (!ID_PATTERN.test(normalized) || !Number.isSafeInteger(Number(normalized))) {
    throw identityError(field, 'safe positive repository ID', value, context);
  }
  return normalized;
}

function readOriginalEvent(env) {
  const path = env.GITHUB_EVENT_PATH;
  if (typeof path !== 'string' || path.length === 0) throw new Error('Original GitHub event payload path is missing.');
  try {
    const event = JSON.parse(readFileSync(path, 'utf8'));
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('event payload must be an object');
    return event;
  } catch (error) {
    throw new Error(`Original GitHub event payload is unavailable or malformed: ${error.message}`);
  }
}

export function getWorkflowIdentityFromEnvironment({ env = process.env, eventPayload, checkoutSha } = {}) {
  const eventName = env.GITHUB_EVENT_NAME;
  const repository = env.GITHUB_REPOSITORY;
  const repositoryIdValue = String(env.GITHUB_REPOSITORY_ID ?? '');
  const runId = String(env.GITHUB_RUN_ID ?? '');
  const runAttempt = String(env.GITHUB_RUN_ATTEMPT ?? '');
  const testedGitSha = env.GITHUB_SHA;
  const workflowRef = env.GITHUB_REF;
  const context = { eventName, runId, runAttempt };
  requireRepository('GITHUB_REPOSITORY', repository, context);
  const normalizedRepositoryId = repositoryId('GITHUB_REPOSITORY_ID', repositoryIdValue, context);
  if (!ID_PATTERN.test(runId) || !Number.isSafeInteger(Number(runId))) throw identityError('GITHUB_RUN_ID', 'safe positive run ID', runId, context);
  if (!ID_PATTERN.test(runAttempt) || !Number.isSafeInteger(Number(runAttempt))) throw identityError('GITHUB_RUN_ATTEMPT', 'safe positive attempt', runAttempt, context);
  requireSha('GITHUB_SHA', testedGitSha, context);
  if (typeof workflowRef !== 'string' || workflowRef.length === 0) throw identityError('GITHUB_REF', 'a non-empty ref', workflowRef, context);
  const actualCheckoutSha = checkoutSha ?? execFileSync('git', [
    '-c', `safe.directory=${process.cwd().replaceAll('\\', '/')}`, 'rev-parse', 'HEAD',
  ], { encoding: 'utf8' }).trim();
  requireEqual('checkout HEAD', actualCheckoutSha, testedGitSha, context);
  const event = eventPayload ?? readOriginalEvent(env);
  const eventRepository = event.repository;
  requireEqual('event repository', eventRepository?.full_name, repository, context);
  requireEqual('event repository ID', eventRepository?.id, normalizedRepositoryId, context);

  if (eventName === 'pull_request') {
    const pullRequest = event.pull_request;
    const number = String(pullRequest?.number ?? event.number ?? '');
    if (!ID_PATTERN.test(number) || !Number.isSafeInteger(Number(number))) throw identityError('pull_request.number', 'safe positive pull request number', number, context);
    const headSha = pullRequest?.head?.sha;
    const baseSha = pullRequest?.base?.sha;
    requireSha('pull_request.head.sha', headSha, context);
    requireSha('pull_request.base.sha', baseSha, context);
    const headRepository = pullRequest?.head?.repo;
    const baseRepository = pullRequest?.base?.repo;
    const headRepositoryId = repositoryId('pull_request.head.repo.id', headRepository?.id, context);
    requireEqual('pull_request.base.repo.full_name', baseRepository?.full_name, repository, context);
    requireEqual('pull_request.base.repo.id', baseRepository?.id, normalizedRepositoryId, context);
    requireRepository('pull_request.head.repo.full_name', headRepository?.full_name, context);
    const actualRef = `refs/pull/${number}/merge`;
    requireEqual('GITHUB_REF', workflowRef, actualRef, context);
    return Object.freeze({
      repository, repositoryId: normalizedRepositoryId, runId, aggregationAttempt: Number(runAttempt), runAttempt,
      testedGitSha, workflowHeadSha: headSha, eventName, workflowRef,
      pullRequest: Object.freeze({
        number, headSha, headRef: pullRequest.head.ref, baseSha,
        headRepository: headRepository.full_name, headRepositoryId,
      baseRepository: baseRepository.full_name, baseRepositoryId: normalizedRepositoryId,
      }),
      event,
    });
  }

  if (eventName === 'push') {
    requireEqual('push.after', event.after, testedGitSha, context);
    requireEqual('push.ref', event.ref, workflowRef, context);
    if (event.deleted !== false) throw identityError('push.deleted', 'false', event.deleted, context);
    return Object.freeze({
      repository, repositoryId: normalizedRepositoryId, runId, aggregationAttempt: Number(runAttempt), runAttempt,
      testedGitSha, workflowHeadSha: testedGitSha, eventName, workflowRef,
      pullRequest: null, event,
    });
  }

  throw identityError('GITHUB_EVENT_NAME', 'pull_request or push', eventName, context);
}

export function validateAuthenticatedWorkflowRun(run, identity) {
  const context = { eventName: identity.eventName, runId: identity.runId, runAttempt: identity.runAttempt };
  const checks = [
    ['run.id', run?.id, identity.runId],
    ['run.run_attempt', run?.run_attempt, identity.runAttempt],
    ['run.event', run?.event, identity.eventName],
    ['run.repository.full_name', run?.repository?.full_name, identity.repository],
    ['run.repository.id', run?.repository?.id, identity.repositoryId],
    ['run.head_sha', run?.head_sha, identity.workflowHeadSha],
  ];
  for (const [field, actual, expected] of checks) requireEqual(field, actual, expected, context);
  if (identity.pullRequest) {
    const expectedHead = identity.pullRequest;
    const headRepository = run.head_repository;
    if (headRepository) {
      requireEqual('run.head_repository.full_name', headRepository.full_name, expectedHead.headRepository, context);
      requireEqual('run.head_repository.id', headRepository.id, expectedHead.headRepositoryId, context);
    }
    if (run.head_branch !== undefined) requireEqual('run.head_branch', run.head_branch, expectedHead.headRef, context);
    if (Array.isArray(run.pull_requests) && run.pull_requests.length > 0) {
      const matching = run.pull_requests.filter((item) => String(item?.number ?? '') === expectedHead.number);
      if (matching.length > 1) throw identityError('run.pull_requests', 'at most one matching pull request', matching.length, context);
      if (matching.length === 0) throw identityError('run.pull_requests', `pull request ${expectedHead.number}`, run.pull_requests.map((item) => item?.number).join(','), context);
      if (matching.length === 1) {
        const [record] = matching;
        requireEqual('run.pull_requests.head.sha', record?.head?.sha, expectedHead.headSha, context);
        requireEqual('run.pull_requests.base.sha', record?.base?.sha, expectedHead.baseSha, context);
        if (record?.head?.repo?.id !== undefined) requireEqual('run.pull_requests.head.repo.id', record.head.repo.id, expectedHead.headRepositoryId, context);
        if (record?.base?.repo?.id !== undefined) requireEqual('run.pull_requests.base.repo.id', record.base.repo.id, expectedHead.baseRepositoryId, context);
      }
    }
  } else if (run.head_repository?.id !== undefined) {
    requireEqual('run.head_repository.id', run.head_repository.id, identity.repositoryId, context);
  }
  return {
    id: String(run.id), runAttempt: Number(run.run_attempt), eventName: run.event,
    headSha: run.head_sha, repository: run.repository.full_name,
    repositoryId: String(run.repository.id),
    headRepository: run.head_repository?.full_name ?? identity.pullRequest?.headRepository ?? identity.repository,
    headRepositoryId: String(run.head_repository?.id ?? identity.pullRequest?.headRepositoryId ?? identity.repositoryId),
  };
}

export function verifyPullRequestMergeParents(commit, identity) {
  if (!identity.pullRequest) return null;
  const context = { eventName: identity.eventName, runId: identity.runId, runAttempt: identity.runAttempt };
  requireEqual('merge commit SHA', commit?.sha, identity.testedGitSha, context);
  if (!Array.isArray(commit.parents) || commit.parents.length !== 2) {
    throw identityError('merge commit parent count', '2', commit?.parents?.length, context);
  }
  requireEqual('merge commit base parent', commit.parents[0]?.sha, identity.pullRequest.baseSha, context);
  requireEqual('merge commit PR head parent', commit.parents[1]?.sha, identity.pullRequest.headSha, context);
  return commit.parents.map((parent) => parent.sha);
}
