#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectEffectiveWorkflowArtifacts } from './select-effective-workflow-artifacts.mjs';
import { fetchWithBoundedRetry, parseRetryAfter } from '../network/bounded-http-retry.mjs';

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

async function getJson(url, options) {
  const response = await fetchWithBoundedRetry(url, {
    operation: 'GitHub Actions metadata request',
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    ...options,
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

export async function fetchRunMetadata({ apiUrl, repository, runId, currentAttempt, testedGitSha, token }, options = {}) {
  const root = `${apiUrl.replace(/\/$/, '')}/repos/${repository}/actions/runs/${runId}`;
  const run = await getJson(root, { token, ...options });
  if (String(run.id) !== String(runId) || String(run.run_attempt) !== String(currentAttempt)
    || run.repository?.full_name !== repository || run.head_sha !== testedGitSha) {
    throw new Error('Authenticated workflow run metadata does not match the repository, run ID, and tested Git SHA.');
  }
  const artifacts = await listAll(`${root}/artifacts`, 'artifacts', { token, ...options });
  const jobsByAttempt = [];
  for (let attempt = 1; attempt <= Number(currentAttempt); attempt += 1) {
    const jobs = await listAll(`${root}/attempts/${attempt}/jobs`, 'jobs', { token, ...options });
    jobsByAttempt.push({ attempt, jobs });
  }
  return { run, artifacts, jobsByAttempt };
}

function atomicJsonWrite(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  renameSync(temporary, path);
}

async function main() {
  const [selectorFile, manifestFile] = process.argv.slice(2);
  if (!selectorFile || !manifestFile || process.argv.length !== 4) {
    throw new Error('Usage: node resolve-workflow-artifacts.mjs <trusted-selectors.json> <selection-manifest.json>');
  }
  const selectorsDocument = JSON.parse(readFileSync(resolve(selectorFile), 'utf8'));
  if (selectorsDocument.schemaVersion !== 1 || !Array.isArray(selectorsDocument.selectors)) {
    throw new Error('Trusted artifact selector document has an unsupported schema.');
  }
  const identity = {
    repository: process.env.GITHUB_REPOSITORY,
    runId: process.env.GITHUB_RUN_ID,
    currentAttempt: process.env.GITHUB_RUN_ATTEMPT,
    testedGitSha: process.env.GITHUB_SHA,
  };
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(identity.repository ?? '')
    || !/^[1-9][0-9]*$/.test(String(identity.runId ?? ''))
    || !/^[1-9][0-9]*$/.test(String(identity.currentAttempt ?? ''))
    || !/^[a-f0-9]{40}$/.test(identity.testedGitSha ?? '')
    || !process.env.GITHUB_TOKEN) {
    throw new Error('Authenticated GitHub repository, run, attempt, tested SHA, or token is missing or malformed.');
  }
  const { run, artifacts, jobsByAttempt } = await fetchRunMetadata({
    apiUrl: process.env.GITHUB_API_URL ?? 'https://api.github.com',
    repository: identity.repository,
    runId: identity.runId,
    currentAttempt: identity.currentAttempt,
    testedGitSha: identity.testedGitSha,
    token: process.env.GITHUB_TOKEN,
  }, { onRetry: ({ status, attempt, waitMs, remainingMs }) => {
    console.warn(`Transient Actions metadata response: status=${status ?? 'transport'}, attempt=${attempt}, waitMs=${waitMs}, remainingMs=${remainingMs}.`);
  } });
  const manifest = {
    schemaVersion: 1,
    repository: identity.repository,
    runId: String(identity.runId),
    aggregationAttempt: Number(identity.currentAttempt),
    testedGitSha: identity.testedGitSha,
    workflowRun: {
      id: String(run.id),
      headSha: run.head_sha,
      repository: run.repository.full_name,
    },
    selectedArtifacts: selectEffectiveWorkflowArtifacts({
      selectors: selectorsDocument.selectors, artifacts, jobsByAttempt,
      runId: identity.runId, currentAttempt: identity.currentAttempt, testedGitSha: identity.testedGitSha,
    }),
  };
  const destination = resolve(manifestFile);
  atomicJsonWrite(destination, manifest);
  if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required.');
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
