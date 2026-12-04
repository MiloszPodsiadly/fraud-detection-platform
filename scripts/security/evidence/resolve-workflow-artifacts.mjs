#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectEffectiveWorkflowArtifacts } from './select-effective-workflow-artifacts.mjs';
import { fetchWithBoundedRetry, parseRetryAfter } from '../network/bounded-http-retry.mjs';
import { getWorkflowIdentityFromEnvironment, validateAuthenticatedWorkflowRun, verifyPullRequestMergeParents } from './workflow-run-identity.mjs';

export { fetchWithBoundedRetry, parseRetryAfter };

export function artifactSelectorOutputLines(selectedArtifacts, manifestSha256) {
  if (!Array.isArray(selectedArtifacts) || !/^[a-f0-9]{64}$/.test(manifestSha256 ?? '')) {
    throw new Error('Artifact selection outputs are malformed.');
  }
  const lines = [];
  const groups = [...new Set(selectedArtifacts.filter((item) => item.download).map((item) => item.downloadGroup))].sort();
  for (const group of groups) {
    if (!/^[a-z][a-z0-9-]*$/.test(group ?? '')) throw new Error('Artifact selection contains an invalid download group.');
    const items = selectedArtifacts.filter((item) => item.download && item.downloadGroup === group);
    if (items.some((item) => !/^[1-9][0-9]*$/.test(String(item.artifactId)))) {
      throw new Error(`Artifact download group ${group} contains an invalid artifact ID.`);
    }
    lines.push(`artifact_ids_${group.replaceAll('-', '_')}=${items.map((item) => item.artifactId).join(',')}`);
  }
  const producerOutputs = selectedArtifacts.filter((item) => item.producerOutput);
  if (producerOutputs.length > 1) throw new Error('Trusted selectors declare multiple shared producer outputs.');
  if (producerOutputs.length === 1) {
    const producer = producerOutputs[0];
    lines.push(`kafka_producer_artifact_id=${producer.artifactId}`);
    lines.push(`kafka_producer_attempt=${producer.producerAttempt}`);
    lines.push(`kafka_producer_digest=${producer.archiveDigest}`);
    lines.push(`kafka_producer_name=${producer.artifactName}`);
  }
  lines.push(`manifest_sha256=${manifestSha256}`);
  return lines;
}

const RETRY_OPTION_NAMES = new Set(['sleep', 'random', 'now', 'onRetry', 'fetchImpl', 'timeoutMs', 'totalBudgetMs']);

function safeRetryOptions(options = {}) {
  return Object.fromEntries(Object.entries(options).filter(([key]) => RETRY_OPTION_NAMES.has(key)));
}

async function getJson(url, { token, retryOptions = {} }) {
  const response = await fetchWithBoundedRetry(url, {
    operation: 'GitHub Actions metadata request',
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    token,
    ...safeRetryOptions(retryOptions),
  });
  let value;
  try { value = await response.json(); } catch { throw new Error('GitHub Actions metadata response was not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('GitHub Actions metadata response must be an object.');
  return value;
}

async function listAll(url, key, options) {
  const values = [];
  let expectedCount = null;
  for (let page = 1; ; page += 1) {
    const separator = url.includes('?') ? '&' : '?';
    const response = await getJson(`${url}${separator}per_page=100&page=${page}`, options);
    if (!Array.isArray(response[key]) || !Number.isSafeInteger(response.total_count) || response.total_count < 0) {
      throw new Error(`GitHub Actions metadata has invalid ${key} pagination.`);
    }
    if (expectedCount !== null && response.total_count !== expectedCount) throw new Error(`GitHub Actions ${key} changed during pagination.`);
    expectedCount = response.total_count;
    values.push(...response[key]);
    if (values.length >= expectedCount) break;
    if (response[key].length === 0) throw new Error(`GitHub Actions ${key} pagination ended early.`);
  }
  if (values.length !== expectedCount) throw new Error(`GitHub Actions ${key} count does not match total_count.`);
  return values;
}

export async function fetchRunMetadata({ apiUrl, identity, token }, options = {}) {
  const root = `${apiUrl.replace(/\/$/, '')}/repos/${identity.repository}/actions/runs/${identity.runId}`;
  const request = { token, retryOptions: safeRetryOptions(options) };
  const run = await getJson(root, request);
  const authenticatedWorkflowRun = validateAuthenticatedWorkflowRun(run, identity);
  let mergeCommitParents = null;
  if (identity.pullRequest) {
    const commit = await getJson(`${apiUrl.replace(/\/$/, '')}/repos/${identity.repository}/commits/${identity.testedGitSha}`, request);
    mergeCommitParents = verifyPullRequestMergeParents(commit, identity);
  }
  const artifacts = await listAll(`${root}/artifacts`, 'artifacts', request);
  const jobsByAttempt = [];
  for (let attempt = 1; attempt <= identity.aggregationAttempt; attempt += 1) {
    const jobs = await listAll(`${root}/attempts/${attempt}/jobs`, 'jobs', request);
    jobsByAttempt.push({ attempt, jobs });
  }
  return { run, authenticatedWorkflowRun, mergeCommitParents, artifacts, jobsByAttempt };
}

function atomicJsonWrite(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function main() {
  const [selectorFile, manifestFile] = process.argv.slice(2);
  if (!selectorFile || !manifestFile || process.argv.length !== 4) {
    throw new Error('Usage: node resolve-workflow-artifacts.mjs <trusted-selectors.json> <selection-manifest.json>');
  }
  if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required.');
  const destination = resolve(manifestFile);
  rmSync(destination, { force: true });
  const selectorsDocument = JSON.parse(readFileSync(resolve(selectorFile), 'utf8'));
  if (selectorsDocument.schemaVersion !== 1 || !Array.isArray(selectorsDocument.selectors)) {
    throw new Error('Trusted artifact selector document has an unsupported schema.');
  }
  const identity = getWorkflowIdentityFromEnvironment();
  if (!process.env.GITHUB_TOKEN) throw new Error('Authenticated GitHub Actions token is missing.');
  const { authenticatedWorkflowRun, mergeCommitParents, artifacts, jobsByAttempt } = await fetchRunMetadata({
    apiUrl: process.env.GITHUB_API_URL ?? 'https://api.github.com',
    identity,
    token: process.env.GITHUB_TOKEN,
  }, { onRetry: ({ status, attempt, waitMs, remainingMs }) => {
    console.warn(`Transient Actions metadata response: status=${status ?? 'transport'}, attempt=${attempt}, waitMs=${waitMs}, remainingMs=${remainingMs}.`);
  } });
  const manifest = {
    schemaVersion: 2,
    repository: identity.repository,
    repositoryId: identity.repositoryId,
    runId: identity.runId,
    aggregationAttempt: identity.aggregationAttempt,
    eventName: identity.eventName,
    workflowRef: identity.workflowRef,
    workflowHeadSha: identity.workflowHeadSha,
    testedGitSha: identity.testedGitSha,
    pullRequest: identity.pullRequest,
    workflowRun: { ...authenticatedWorkflowRun, mergeCommitParents },
    selectedArtifacts: selectEffectiveWorkflowArtifacts({
      selectors: selectorsDocument.selectors, artifacts, jobsByAttempt,
      identity,
    }),
  };
  atomicJsonWrite(destination, manifest);
  const hash = createHash('sha256').update(readFileSync(destination)).digest('hex');
  const outputLines = artifactSelectorOutputLines(manifest.selectedArtifacts, hash);
  writeFileSync(process.env.GITHUB_OUTPUT, `${outputLines.join('\n')}\n`, { flag: 'a' });
  console.log(`Resolved ${manifest.selectedArtifacts.length} artifact IDs from authenticated same-run producer metadata.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(`Artifact selection failed: ${error.message}`);
    process.exitCode = 1;
  });
}
