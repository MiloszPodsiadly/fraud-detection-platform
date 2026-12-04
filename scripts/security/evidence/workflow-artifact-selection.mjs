import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseWorkflowArtifactName } from './workflow-artifact-name.mjs';

const SHA_PATTERN = /^[a-f0-9]{40}$/;
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

function identityMismatch(field, expected, actual) {
  return new Error(`Artifact selection manifest ${field} does not match trusted workflow context (expected ${String(expected ?? '<missing>')}, received ${String(actual ?? '<missing>')}).`);
}

export function validateWorkflowArtifactSelection(manifest, identity) {
  const { repository, repositoryId, runId, aggregationAttempt, testedGitSha, workflowHeadSha, eventName, workflowRef, pullRequest } = identity ?? {};
  if (!manifest || manifest.schemaVersion !== 2) throw new Error('Artifact selection manifest schema is unsupported; event-aware schema version 2 is required.');
  for (const [field, expected, actual] of [
    ['repository', repository, manifest.repository],
    ['repositoryId', repositoryId, manifest.repositoryId],
    ['runId', String(runId), String(manifest.runId)],
    ['aggregationAttempt', String(aggregationAttempt), String(manifest.aggregationAttempt)],
    ['testedGitSha', testedGitSha, manifest.testedGitSha],
    ['workflowHeadSha', workflowHeadSha, manifest.workflowHeadSha],
    ['eventName', eventName, manifest.eventName],
    ['workflowRef', workflowRef, manifest.workflowRef],
  ]) {
    if (String(actual ?? '') !== String(expected ?? '')) throw identityMismatch(field, expected, actual);
  }
  if (!SHA_PATTERN.test(testedGitSha ?? '') || !SHA_PATTERN.test(workflowHeadSha ?? '')
    || !/^[1-9][0-9]*$/.test(String(aggregationAttempt)) || !['pull_request', 'push'].includes(eventName)) {
    throw new Error('Trusted event-aware workflow identity is malformed.');
  }
  if (JSON.stringify(manifest.pullRequest ?? null) !== JSON.stringify(pullRequest ?? null)) {
    throw identityMismatch('pullRequest', JSON.stringify(pullRequest ?? null), JSON.stringify(manifest.pullRequest ?? null));
  }
  const expectedMergeParents = pullRequest ? [pullRequest.baseSha, pullRequest.headSha] : null;
  if (JSON.stringify(manifest.workflowRun?.mergeCommitParents ?? null) !== JSON.stringify(expectedMergeParents)) {
    throw identityMismatch('verified merge commit parents', JSON.stringify(expectedMergeParents), JSON.stringify(manifest.workflowRun?.mergeCommitParents ?? null));
  }
  const expectedHeadRepository = pullRequest?.headRepository ?? repository;
  const expectedHeadRepositoryId = String(pullRequest?.headRepositoryId ?? repositoryId);
  for (const [field, expected, actual] of [
    ['workflowRun.id', String(runId), String(manifest.workflowRun?.id ?? '')],
    ['workflowRun.runAttempt', String(aggregationAttempt), String(manifest.workflowRun?.runAttempt ?? '')],
    ['workflowRun.eventName', eventName, manifest.workflowRun?.eventName],
    ['workflowRun.headSha', workflowHeadSha, manifest.workflowRun?.headSha],
    ['workflowRun.repository', repository, manifest.workflowRun?.repository],
    ['workflowRun.repositoryId', String(repositoryId), String(manifest.workflowRun?.repositoryId ?? '')],
    ['workflowRun.headRepository', expectedHeadRepository, manifest.workflowRun?.headRepository],
    ['workflowRun.headRepositoryId', expectedHeadRepositoryId, String(manifest.workflowRun?.headRepositoryId ?? '')],
  ]) {
    if (String(actual ?? '') !== String(expected ?? '')) throw identityMismatch(field, expected, actual);
  }
  if (!Array.isArray(manifest.selectedArtifacts) || manifest.selectedArtifacts.length === 0) {
    throw new Error('Artifact selection manifest has no selected producer artifacts.');
  }
  const byBase = new Map();
  const ids = new Set();
  for (const artifact of manifest.selectedArtifacts) {
    const parsed = parseWorkflowArtifactName(artifact?.artifactName);
    const producerAttempt = Number(artifact?.producerAttempt);
    if (!artifact || typeof artifact.artifactBase !== 'string' || byBase.has(artifact.artifactBase)
      || !parsed || parsed.base !== artifact.artifactBase || parsed.runId !== String(runId)
      || parsed.runAttempt !== String(artifact.producerAttempt) || parsed.testedGitSha !== testedGitSha
      || !Number.isSafeInteger(producerAttempt) || producerAttempt <= 0 || producerAttempt > aggregationAttempt
      || !/^[1-9][0-9]*$/.test(String(artifact.artifactId)) || ids.has(String(artifact.artifactId))
      || !DIGEST_PATTERN.test(artifact.archiveDigest ?? '')
      || !Number.isSafeInteger(artifact.sizeInBytes) || artifact.sizeInBytes <= 0
      || !/^[1-9][0-9]*$/.test(String(artifact.producerJobRunId))
      || artifact.producerStatus !== 'completed' || artifact.producerConclusion !== 'success'
      || artifact.testedGitSha !== testedGitSha || artifact.workflowHeadSha !== workflowHeadSha
      || artifact.eventName !== eventName || String(artifact.repositoryId) !== String(repositoryId)
      || String(artifact.runId) !== String(runId)
      || !/^[a-z][a-z0-9-]*$/.test(artifact.downloadGroup ?? '')
      || typeof artifact.download !== 'boolean' || typeof artifact.producerOutput !== 'boolean') {
      throw new Error('Artifact selection manifest contains an invalid, ambiguous, or unsuccessful producer entry.');
    }
    byBase.set(artifact.artifactBase, artifact);
    ids.add(String(artifact.artifactId));
  }
  return byBase;
}

export function readWorkflowArtifactSelection(path, identity) {
  let manifest;
  let bytes;
  try {
    bytes = readFileSync(path);
    manifest = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`Artifact selection manifest could not be read: ${error.message}`);
  }
  const actualHash = createHash('sha256').update(bytes).digest('hex');
  if (!/^[a-f0-9]{64}$/.test(identity?.manifestSha256 ?? '') || actualHash !== identity.manifestSha256) {
    throw new Error('Artifact selection manifest SHA-256 does not match the resolver step output.');
  }
  return { manifest, byBase: validateWorkflowArtifactSelection(manifest, identity) };
}

export function effectiveArtifactName(byBase, artifactBase) {
  const entry = byBase.get(artifactBase);
  if (!entry) throw new Error(`No authenticated effective producer selection exists for ${artifactBase}.`);
  return entry.artifactName;
}
