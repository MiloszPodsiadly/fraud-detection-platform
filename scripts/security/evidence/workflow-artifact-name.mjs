import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ARTIFACT_BASE_PATTERN = /^[a-z0-9][a-z0-9.-]*$/;
const SHA_PATTERN = /^[a-f0-9]{40}$/;

export function buildWorkflowArtifactSuffix({ runId, runAttempt, testedGitSha }) {
  const run = String(runId ?? '');
  const attempt = String(runAttempt ?? '');
  if (!/^[1-9][0-9]*$/.test(run) || !/^[1-9][0-9]*$/.test(attempt)) {
    throw new Error('Workflow run ID or attempt is missing or malformed.');
  }
  if (!SHA_PATTERN.test(testedGitSha ?? '')) {
    throw new Error('Tested Git SHA is missing or malformed.');
  }
  return [run, attempt, testedGitSha].join('-');
}

export function buildWorkflowArtifactName(base, identity) {
  if (typeof base !== 'string' || !ARTIFACT_BASE_PATTERN.test(base)) {
    throw new Error('Artifact base name is missing or malformed.');
  }
  return base + '-' + buildWorkflowArtifactSuffix(identity);
}

export function parseWorkflowArtifactName(name) {
  if (typeof name !== 'string') return null;
  const match = /^(?<base>[a-z0-9][a-z0-9.-]*)-(?<runId>[1-9][0-9]*)-(?<runAttempt>[1-9][0-9]*)-(?<testedGitSha>[a-f0-9]{40})$/.exec(name);
  return match?.groups ?? null;
}

export function resolveTestedGitShaExpression(value, testedGitSha) {
  if (typeof value !== 'string' || !SHA_PATTERN.test(testedGitSha ?? '')) {
    throw new Error('Image reference or tested Git SHA is missing or malformed.');
  }
  const knownExpression = '$' + '{{ github.sha }}';
  const resolved = value.replaceAll(knownExpression, testedGitSha);
  if (resolved.includes('$')) {
    throw new Error('Image reference contains an unsupported or unresolved workflow expression.');
  }
  return resolved;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const identity = {
      runId: process.env.GITHUB_RUN_ID,
      runAttempt: process.env.GITHUB_RUN_ATTEMPT,
      testedGitSha: process.env.TESTED_GIT_SHA,
    };
    const artifactSuffix = buildWorkflowArtifactSuffix(identity);
    const artifactBase = process.env.ARTIFACT_BASE ?? '';
    const artifactName = artifactBase ? buildWorkflowArtifactName(artifactBase, identity) : null;
    if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required.');
    const outputs = ['artifact_suffix=' + artifactSuffix];
    if (artifactName) outputs.push('artifact_name=' + artifactName);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, outputs.join('\n') + '\n', 'utf8');
    console.log(artifactName
      ? 'Validated artifact identity for ' + artifactBase + '.'
      : 'Validated the current workflow artifact suffix.');
  } catch (error) {
    console.error('Workflow artifact identity validation failed: ' + error.message);
    process.exitCode = 1;
  }
}
