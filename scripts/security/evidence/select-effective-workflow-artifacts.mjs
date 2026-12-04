import { buildWorkflowArtifactName, parseWorkflowArtifactName } from './workflow-artifact-name.mjs';

const SHA_PATTERN = /^[a-f0-9]{40}$/;
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

export function selectEffectiveWorkflowArtifacts({ selectors, artifacts, jobsByAttempt, runId, currentAttempt, testedGitSha }) {
  if (!Array.isArray(selectors) || selectors.length === 0 || !Array.isArray(artifacts) || !Array.isArray(jobsByAttempt)) {
    throw new Error('Trusted selectors or authenticated GitHub metadata are missing.');
  }
  if (!/^[1-9][0-9]*$/.test(String(runId)) || !/^[1-9][0-9]*$/.test(String(currentAttempt))
    || !SHA_PATTERN.test(testedGitSha ?? '')) throw new Error('Current workflow run identity is malformed.');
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
    const executions = jobsByAttempt.flatMap(({ attempt, jobs }) => (jobs ?? [])
      .filter((job) => job?.name === producerJobName)
      .map((job) => ({ ...job, attempt })));
    if (executions.length === 0) throw new Error(`No authenticated job execution matches ${producerJobId} (${producerJobName}).`);
    const latestAttempt = Math.max(...executions.map((job) => Number(job.attempt)));
    if (!Number.isSafeInteger(latestAttempt) || latestAttempt > Number(currentAttempt)) {
      throw new Error(`Latest execution for ${producerJobId} has an impossible workflow attempt.`);
    }
    const latest = executions.filter((job) => Number(job.attempt) === latestAttempt);
    if (latest.length !== 1) throw new Error(`Latest execution for ${producerJobId} is ambiguous in attempt ${latestAttempt}.`);
    const execution = latest[0];
    if (execution.status !== 'completed' || execution.conclusion !== 'success') {
      throw new Error(`Latest execution for ${producerJobId} in attempt ${latestAttempt} concluded ${execution.conclusion ?? execution.status ?? 'unknown'}; older evidence is rejected.`);
    }
    if (!Number.isSafeInteger(execution.id) || execution.id <= 0) {
      throw new Error(`Latest execution for ${producerJobId} has no authenticated job run ID.`);
    }
    const artifactName = buildWorkflowArtifactName(artifactBase, { runId, runAttempt: latestAttempt, testedGitSha });
    const candidates = artifacts.filter((artifact) => artifact?.name === artifactName);
    if (candidates.length !== 1) throw new Error(`${artifactName}: expected exactly one artifact from the latest successful producer execution; found ${candidates.length}.`);
    const artifact = candidates[0];
    if (artifact.expired !== false) throw new Error(`${artifactName}: artifact is expired or its expiration state is unknown.`);
    if (!Number.isSafeInteger(artifact.id) || artifact.id <= 0 || !Number.isSafeInteger(artifact.size_in_bytes) || artifact.size_in_bytes <= 0) {
      throw new Error(`${artifactName}: artifact ID or size is invalid.`);
    }
    if (!DIGEST_PATTERN.test(artifact.digest ?? '')) throw new Error(`${artifactName}: archive SHA-256 digest is missing or malformed.`);
    if (!artifact.workflow_run || String(artifact.workflow_run.id) !== String(runId)
      || artifact.workflow_run.head_sha !== testedGitSha) {
      throw new Error(`${artifactName}: GitHub metadata does not match the current run and tested SHA.`);
    }
    const created = Date.parse(artifact.created_at ?? '');
    const started = Date.parse(execution.started_at ?? '');
    const completed = Date.parse(execution.completed_at ?? '');
    if (![created, started, completed].every(Number.isFinite) || created < started || created > completed) {
      throw new Error(`${artifactName}: creation time cannot be bound to the authenticated producer execution.`);
    }
    const parsed = parseWorkflowArtifactName(artifact.name);
    if (!parsed || parsed.base !== artifactBase || parsed.runId !== String(runId)
      || parsed.runAttempt !== String(latestAttempt) || parsed.testedGitSha !== testedGitSha) {
      throw new Error(`${artifactName}: physical artifact identity is malformed.`);
    }
    selected.push({
      artifactBase, artifactName, artifactId: String(artifact.id), archiveDigest: artifact.digest,
      sizeInBytes: artifact.size_in_bytes, producerJobId, producerJobRunId: String(execution.id ?? ''),
      producerJobName, matrixCell, producerAttempt: latestAttempt, conclusion: execution.conclusion,
      producerStatus: execution.status, producerConclusion: execution.conclusion,
      testedGitSha, runId: String(runId), createdAt: artifact.created_at,
      downloadGroup, download: selector.download !== false, producerOutput: selector.producerOutput === true,
    });
  }
  return selected;
}
