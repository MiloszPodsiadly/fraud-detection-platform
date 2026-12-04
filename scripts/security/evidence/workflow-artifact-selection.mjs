import { readFileSync } from 'node:fs';
import { parseWorkflowArtifactName } from './workflow-artifact-name.mjs';

const SHA_PATTERN = /^[a-f0-9]{40}$/;
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

export function validateWorkflowArtifactSelection(manifest, { repository, runId, aggregationAttempt, testedGitSha }) {
  if (!manifest || manifest.schemaVersion !== 1 || manifest.repository !== repository
    || String(manifest.runId) !== String(runId) || String(manifest.aggregationAttempt) !== String(aggregationAttempt)
    || manifest.testedGitSha !== testedGitSha || !SHA_PATTERN.test(testedGitSha ?? '')) {
    throw new Error('Artifact selection manifest does not match the current repository, run, attempt, and tested SHA.');
  }
  if (String(manifest.workflowRun?.id) !== String(runId)
    || manifest.workflowRun?.repository !== repository || manifest.workflowRun?.headSha !== testedGitSha) {
    throw new Error('Artifact selection manifest is not bound to authenticated workflow run metadata.');
  }
  if (!Array.isArray(manifest.selectedArtifacts) || manifest.selectedArtifacts.length === 0) {
    throw new Error('Artifact selection manifest has no selected producer artifacts.');
  }
  const byBase = new Map();
  const ids = new Set();
  for (const artifact of manifest.selectedArtifacts) {
    const parsed = parseWorkflowArtifactName(artifact?.artifactName);
    if (!artifact || typeof artifact.artifactBase !== 'string' || byBase.has(artifact.artifactBase)
      || !parsed || parsed.base !== artifact.artifactBase || parsed.runId !== String(runId)
      || parsed.runAttempt !== String(artifact.producerAttempt) || parsed.testedGitSha !== testedGitSha
      || !/^[1-9][0-9]*$/.test(String(artifact.artifactId)) || ids.has(String(artifact.artifactId))
      || !DIGEST_PATTERN.test(artifact.archiveDigest ?? '')
      || !Number.isSafeInteger(artifact.sizeInBytes) || artifact.sizeInBytes <= 0
      || !/^[1-9][0-9]*$/.test(String(artifact.producerJobRunId))
      || artifact.producerStatus !== 'completed' || artifact.producerConclusion !== 'success'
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
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Artifact selection manifest could not be read: ${error.message}`);
  }
  return { manifest, byBase: validateWorkflowArtifactSelection(manifest, identity) };
}

export function effectiveArtifactName(byBase, artifactBase) {
  const entry = byBase.get(artifactBase);
  if (!entry) throw new Error(`No authenticated effective producer selection exists for ${artifactBase}.`);
  return entry.artifactName;
}
