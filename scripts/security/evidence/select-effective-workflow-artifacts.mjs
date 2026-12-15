import { buildWorkflowArtifactName, parseWorkflowArtifactName } from './workflow-artifact-name.mjs';

const SHA_PATTERN = /^[a-f0-9]{40}$/;
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const ID_PATTERN = /^[1-9][0-9]*$/;
const WORKFLOW_STATUSES = new Set(['queued', 'in_progress', 'completed', 'requested', 'waiting', 'pending']);

function parseTime(value) {
  const parsed = Date.parse(value ?? '');
  return Number.isFinite(parsed) ? parsed : null;
}

function validateWorkflowAttempts(workflowAttempts, identity) {
  const { runId, aggregationAttempt, workflowHeadSha, eventName } = identity;
  if (!Array.isArray(workflowAttempts) || workflowAttempts.length !== aggregationAttempt) {
    throw new Error('Authenticated workflow attempt metadata is incomplete.');
  }
  const normalized = [];
  for (let index = 0; index < workflowAttempts.length; index += 1) {
    const attempt = workflowAttempts[index];
    const expectedAttempt = index + 1;
    const startedAtMs = parseTime(attempt?.startedAt);
    const updatedAtMs = parseTime(attempt?.updatedAt);
    if (attempt?.attempt !== expectedAttempt || String(attempt.id) !== String(runId)
      || !ID_PATTERN.test(String(attempt.workflowId ?? ''))
      || typeof attempt.workflowName !== 'string' || attempt.workflowName.length === 0
      || typeof attempt.headBranch !== 'string' || attempt.headBranch.length === 0
      || attempt.headSha !== workflowHeadSha || attempt.event !== eventName
      || startedAtMs === null || updatedAtMs === null || updatedAtMs < startedAtMs
      || !WORKFLOW_STATUSES.has(attempt.status)
      || (attempt.status === 'completed' && (typeof attempt.conclusion !== 'string' || attempt.conclusion.length === 0))
      || (attempt.status !== 'completed' && attempt.conclusion !== null)) {
      throw new Error(`Authenticated workflow attempt metadata is invalid for attempt ${expectedAttempt}.`);
    }
    if (expectedAttempt > 1) {
      const previous = normalized[expectedAttempt - 2];
      if (startedAtMs <= previous.startedAtMs || previous.updatedAtMs > startedAtMs) {
        throw new Error(`Authenticated workflow attempt boundaries overlap or are unordered at attempt ${expectedAttempt}.`);
      }
      if (previous.status !== 'completed') {
        throw new Error(`Historical workflow attempt ${expectedAttempt - 1} is not completed.`);
      }
    }
    normalized.push({ ...attempt, startedAtMs, updatedAtMs });
  }
  return normalized;
}

function stepSignature(job) {
  if (!Array.isArray(job.steps) || job.steps.length === 0) return null;
  const steps = [];
  for (const step of job.steps) {
    if (!Number.isSafeInteger(step?.number) || step.number <= 0
      || typeof step.name !== 'string' || step.name.length === 0
      || typeof step.status !== 'string' || step.status.length === 0
      || typeof step.conclusion !== 'string' || step.conclusion.length === 0) return null;
    steps.push([step.number, step.name, step.status, step.conclusion]);
  }
  return steps;
}

function safeJobLabel(job, attempt) {
  const safeText = (value, fallback) => typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 100)
    : fallback;
  const name = safeText(job?.name, '<unknown job>');
  const id = Number.isSafeInteger(job?.id) && job.id > 0 ? job.id : '<invalid id>';
  const status = safeText(job?.status, '<missing>');
  const conclusion = safeText(job?.conclusion, '<missing>');
  return `${name} (job ${id}, attempt ${attempt}, status ${status}, conclusion ${conclusion})`;
}

function invalidJobMetadata(job, attempt, field) {
  return new Error(`Authenticated job ${safeJobLabel(job, attempt)} has invalid ${field}.`);
}

function normalizeJob(job, snapshot, attemptMetadata, { runId, workflowHeadSha }) {
  const startedAtMs = parseTime(job?.started_at);
  const completedAtMs = parseTime(job?.completed_at);
  if (!Number.isSafeInteger(job?.id) || job.id <= 0) throw invalidJobMetadata(job, snapshot.attempt, 'job ID');
  if (String(job.run_id ?? '') !== String(runId)) throw invalidJobMetadata(job, snapshot.attempt, 'workflow run ID');
  if (job.run_attempt !== snapshot.attempt) throw invalidJobMetadata(job, snapshot.attempt, 'workflow attempt identity');
  if (typeof job.name !== 'string' || job.name.length === 0) throw invalidJobMetadata(job, snapshot.attempt, 'job name');
  if (job.workflow_name !== attemptMetadata.workflowName) throw invalidJobMetadata(job, snapshot.attempt, 'workflow name');
  if (job.head_branch !== attemptMetadata.headBranch) throw invalidJobMetadata(job, snapshot.attempt, 'head branch');
  if (job.head_sha !== workflowHeadSha) throw invalidJobMetadata(job, snapshot.attempt, 'workflow head SHA');
  if (!Array.isArray(job.labels) || job.labels.some((label) => typeof label !== 'string' || label.length === 0)) {
    throw invalidJobMetadata(job, snapshot.attempt, 'runner labels');
  }
  if (typeof job.status !== 'string' || job.status.length === 0) throw invalidJobMetadata(job, snapshot.attempt, 'status');
  if (typeof job.conclusion !== 'string' || job.conclusion.length === 0) throw invalidJobMetadata(job, snapshot.attempt, 'conclusion');
  if (startedAtMs === null) throw invalidJobMetadata(job, snapshot.attempt, 'started_at');
  if (completedAtMs === null) throw invalidJobMetadata(job, snapshot.attempt, 'completed_at');

  // GitHub may retain a completed/skipped job with no steps and a one-second
  // inverted interval. It is authenticated metadata about a skip, never an execution.
  const skippedWithoutExecution = job.status === 'completed' && job.conclusion === 'skipped'
    && Array.isArray(job.steps) && job.steps.length === 0;
  const hasObservedSkippedTimestampAnomaly = skippedWithoutExecution
    && startedAtMs - completedAtMs === 1_000;
  if (completedAtMs < startedAtMs && !hasObservedSkippedTimestampAnomaly) {
    throw invalidJobMetadata(job, snapshot.attempt, 'execution timestamps');
  }
  const steps = skippedWithoutExecution ? [] : stepSignature(job);
  if (steps === null) throw invalidJobMetadata(job, snapshot.attempt, 'steps');

  const labels = [...job.labels].sort();
  const fingerprint = JSON.stringify({
    runId: String(job.run_id),
    workflowId: attemptMetadata.workflowId,
    workflowName: job.workflow_name,
    headBranch: job.head_branch,
    headSha: job.head_sha,
    name: job.name,
    startedAt: job.started_at,
    completedAt: job.completed_at,
    status: job.status,
    conclusion: job.conclusion,
    labels,
    steps,
    recordKind: skippedWithoutExecution ? 'skipped-without-execution' : 'execution',
  });
  return {
    ...job, startedAtMs, completedAtMs, fingerprint, snapshotAttempt: snapshot.attempt,
    recordKind: skippedWithoutExecution ? 'skipped-without-execution' : 'execution',
  };
}

function normalizeJobSnapshots(jobsByAttempt, workflowAttempts, identity, producerJobNames) {
  const { aggregationAttempt } = identity;
  if (!Array.isArray(jobsByAttempt) || jobsByAttempt.length !== aggregationAttempt) {
    throw new Error('Authenticated job metadata does not contain every workflow attempt snapshot.');
  }
  const snapshots = new Map();
  for (const snapshot of jobsByAttempt) {
    if (!Number.isSafeInteger(snapshot?.attempt) || snapshot.attempt < 1 || snapshot.attempt > aggregationAttempt
      || snapshots.has(snapshot.attempt) || !Array.isArray(snapshot.jobs)) {
      throw new Error('Authenticated job metadata has an invalid or duplicate workflow attempt snapshot.');
    }
    snapshots.set(snapshot.attempt, snapshot);
  }
  const ordered = [];
  for (let attempt = 1; attempt <= aggregationAttempt; attempt += 1) {
    const snapshot = snapshots.get(attempt);
    if (!snapshot) throw new Error(`Authenticated job metadata is missing workflow attempt ${attempt}.`);
    const metadata = workflowAttempts[attempt - 1];
    ordered.push({
      attempt,
      jobs: snapshot.jobs.filter((job) => producerJobNames.has(job?.name))
        .map((job) => normalizeJob(job, snapshot, metadata, identity)),
    });
  }
  return ordered;
}

function effectiveExecutions(producerJobName, snapshots, workflowAttempts, runId) {
  const authenticatedExecutions = [];
  let latestDecision = null;
  const allIds = new Set();
  for (const snapshot of snapshots) {
    const attemptMetadata = workflowAttempts[snapshot.attempt - 1];
    const matches = snapshot.jobs.filter((job) => job.name === producerJobName);
    if (matches.length > 1) throw new Error(`Producer ${producerJobName} is ambiguous in workflow attempt ${snapshot.attempt}.`);
    if (matches.length === 0) {
      if (latestDecision !== null) {
        throw new Error(`Authenticated metadata is missing preserved producer ${producerJobName} from workflow attempt ${snapshot.attempt}.`);
      }
      continue;
    }
    const job = matches[0];
    if (allIds.has(String(job.id))) throw new Error(`Producer ${producerJobName} has a duplicate authenticated job identity.`);
    allIds.add(String(job.id));

    if (job.startedAtMs >= attemptMetadata.startedAtMs) {
      const nextAttempt = workflowAttempts[snapshot.attempt];
      if (job.completedAtMs > attemptMetadata.updatedAtMs
        || (nextAttempt && job.completedAtMs > nextAttempt.startedAtMs)) {
        throw new Error(`Producer ${producerJobName} execution crosses authenticated workflow attempt boundaries.`);
      }
      const current = {
        ...job,
        attempt: snapshot.attempt,
        id: job.id,
        runId: String(runId),
      };
      authenticatedExecutions.push(current);
      latestDecision = current;
      continue;
    }

    if (job.completedAtMs > attemptMetadata.startedAtMs || job.status !== 'completed') {
      throw new Error(`Preserved producer ${producerJobName} has execution times inconsistent with workflow attempt ${snapshot.attempt}.`);
    }
    const priorMatches = authenticatedExecutions.filter((execution) => execution.attempt < snapshot.attempt
      && execution.fingerprint === job.fingerprint);
    if (priorMatches.length !== 1) {
      throw new Error(`Preserved producer ${producerJobName} does not have one unambiguous authenticated historical execution in workflow attempt ${snapshot.attempt}.`);
    }
  }
  if (latestDecision === null) throw new Error(`No authenticated job execution or skipped decision matches ${producerJobName}.`);
  return latestDecision;
}

export function selectEffectiveWorkflowArtifacts({ selectors, artifacts, jobsByAttempt, workflowAttempts, identity }) {
  if (!Array.isArray(selectors) || selectors.length === 0 || !Array.isArray(artifacts) || !Array.isArray(jobsByAttempt)) {
    throw new Error('Trusted selectors or authenticated GitHub metadata are missing.');
  }
  const { runId, aggregationAttempt, testedGitSha, workflowHeadSha, eventName, repositoryId, pullRequest } = identity ?? {};
  if (!ID_PATTERN.test(String(runId)) || !Number.isSafeInteger(aggregationAttempt) || aggregationAttempt <= 0
    || !SHA_PATTERN.test(testedGitSha ?? '') || !SHA_PATTERN.test(workflowHeadSha ?? '')
    || !['pull_request', 'push'].includes(eventName) || !ID_PATTERN.test(String(repositoryId))) {
    throw new Error('Current event-aware workflow run identity is malformed.');
  }
  const authenticatedAttempts = validateWorkflowAttempts(workflowAttempts, identity);
  const producerJobNames = new Set(selectors.map((selector) => selector?.producerJobName).filter((name) => typeof name === 'string'));
  const jobSnapshots = normalizeJobSnapshots(jobsByAttempt, authenticatedAttempts, identity, producerJobNames);
  const seenBases = new Set();
  const selected = [];
  for (const selector of selectors) {
    const { artifactBase, producerJobId, producerJobName, matrixCell = null } = selector ?? {};
    if (typeof artifactBase !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(artifactBase)
      || typeof producerJobId !== 'string' || !/^[a-z0-9-]+$/.test(producerJobId)
      || typeof producerJobName !== 'string' || !producerJobName) {
      throw new Error('Trusted artifact producer selector has an invalid shape.');
    }
    const downloadGroup = selector.downloadGroup ?? 'default';
    if (typeof downloadGroup !== 'string' || !/^[a-z][a-z0-9-]*$/.test(downloadGroup)
      || (selector.download !== undefined && typeof selector.download !== 'boolean')
      || (selector.producerOutput !== undefined && typeof selector.producerOutput !== 'boolean')) {
      throw new Error(`Trusted selector for ${artifactBase} has invalid download metadata.`);
    }
    if (seenBases.has(artifactBase)) throw new Error(`Trusted selector repeats artifact base ${artifactBase}.`);
    seenBases.add(artifactBase);

    const execution = effectiveExecutions(producerJobName, jobSnapshots, authenticatedAttempts, runId);
    const executionAttempt = execution.attempt;
    if (execution.recordKind === 'skipped-without-execution') {
      throw new Error(`Latest producer ${safeJobLabel(execution, executionAttempt)} was skipped without execution; older evidence is rejected.`);
    }
    if (execution.status !== 'completed' || execution.conclusion !== 'success') {
      throw new Error(`Latest actual execution ${safeJobLabel(execution, executionAttempt)} did not succeed; older evidence is rejected.`);
    }
    if (!Number.isSafeInteger(execution.id) || execution.id <= 0) {
      throw new Error(`Latest actual execution for ${producerJobId} has no authenticated job run ID.`);
    }
    const artifactName = buildWorkflowArtifactName(artifactBase, { runId, runAttempt: executionAttempt, testedGitSha });
    const candidates = artifacts.filter((artifact) => artifact?.name === artifactName);
    if (candidates.length !== 1) throw new Error(`${artifactName}: expected exactly one artifact from the latest successful producer execution; found ${candidates.length}.`);
    const artifact = candidates[0];
    if (artifact.expired !== false) throw new Error(`${artifactName}: artifact is expired or its expiration state is unknown.`);
    if (!Number.isSafeInteger(artifact.id) || artifact.id <= 0 || !Number.isSafeInteger(artifact.size_in_bytes) || artifact.size_in_bytes <= 0) {
      throw new Error(`${artifactName}: artifact ID or size is invalid.`);
    }
    if (!DIGEST_PATTERN.test(artifact.digest ?? '')) throw new Error(`${artifactName}: archive SHA-256 digest is missing or malformed.`);
    const workflowRun = artifact.workflow_run;
    if (!workflowRun || String(workflowRun.id) !== String(runId)) {
      throw new Error(`${artifactName}: GitHub artifact metadata does not match authenticated run ID ${runId}.`);
    }
    if (workflowRun.head_sha !== workflowHeadSha) {
      throw new Error(`${artifactName}: GitHub artifact workflow head SHA does not match authenticated ${eventName} head ${workflowHeadSha}.`);
    }
    if (String(workflowRun.repository_id ?? '') !== String(repositoryId)) {
      throw new Error(`${artifactName}: GitHub artifact repository ID does not match ${repositoryId}.`);
    }
    if (pullRequest && String(workflowRun.head_repository_id ?? '') !== String(pullRequest.headRepositoryId)) {
      throw new Error(`${artifactName}: GitHub artifact head repository ID does not match the original pull request.`);
    }
    if (!pullRequest && String(workflowRun.head_repository_id ?? '') !== String(repositoryId)) {
      throw new Error(`${artifactName}: GitHub artifact head repository ID does not match the push repository.`);
    }
    const created = Date.parse(artifact.created_at ?? '');
    const started = Date.parse(execution.started_at ?? '');
    const completed = Date.parse(execution.completed_at ?? '');
    if (![created, started, completed].every(Number.isFinite) || created < started || created > completed) {
      throw new Error(`${artifactName}: creation time cannot be bound to the authenticated producer execution.`);
    }
    const parsed = parseWorkflowArtifactName(artifact.name);
    if (!parsed || parsed.base !== artifactBase || parsed.runId !== String(runId)
      || parsed.runAttempt !== String(executionAttempt) || parsed.testedGitSha !== testedGitSha) {
      throw new Error(`${artifactName}: physical artifact identity is malformed.`);
    }
    selected.push({
      artifactBase, artifactName, artifactId: String(artifact.id), archiveDigest: artifact.digest,
      sizeInBytes: artifact.size_in_bytes, producerJobId, producerJobRunId: String(execution.id),
      producerJobName, matrixCell, producerAttempt: executionAttempt, conclusion: execution.conclusion,
      producerStatus: execution.status, producerConclusion: execution.conclusion,
      testedGitSha, workflowHeadSha, eventName, repositoryId: String(repositoryId),
      runId: String(runId), createdAt: artifact.created_at,
      downloadGroup, download: selector.download !== false, producerOutput: selector.producerOutput === true,
    });
  }
  return selected;
}
