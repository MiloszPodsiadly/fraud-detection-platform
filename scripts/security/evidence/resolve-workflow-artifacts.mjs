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
const METADATA_PAGE_SIZE = 30;
const MAX_INVENTORY_SNAPSHOT_PASSES = 3;

class PaginationCountChangedError extends Error {
  constructor(key, page, expectedCount, actualCount) {
    super(`GitHub Actions ${key} total_count changed during pagination at page ${page} (expected ${expectedCount}, observed ${actualCount}).`);
    this.name = 'PaginationCountChangedError';
  }
}

function safeRetryOptions(options = {}) {
  return Object.fromEntries(Object.entries(options).filter(([key]) => RETRY_OPTION_NAMES.has(key)));
}

async function getJson(url, { token, retryOptions = {}, operation }) {
  const body = await fetchWithBoundedRetry(url, {
    operation,
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    token,
    consumeResponse: (response) => response.text(),
    ...safeRetryOptions(retryOptions),
  });
  let value;
  try { value = JSON.parse(body); } catch { throw new Error('GitHub Actions metadata response was not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('GitHub Actions metadata response must be an object.');
  return value;
}

function cachedMetadataRequest({ token, retryOptions }) {
  const cache = new Map();
  return {
    getJson: (url, operation) => {
      if (!cache.has(url)) {
        cache.set(url, getJson(url, { token, retryOptions: safeRetryOptions(retryOptions), operation }));
      }
      return cache.get(url);
    },
  };
}

function metadataOperation({ kind, runId, workflowAttempt, page, pageSize }) {
  const fields = [`run=${runId}`];
  if (workflowAttempt !== undefined) fields.push(`workflowAttempt=${workflowAttempt}`);
  if (page !== undefined) fields.push(`page=${page}`, `pageSize=${pageSize}`);
  return `GitHub Actions ${kind}: ${fields.join(' ')}`;
}

async function listAll(url, key, options, { kind, runId, workflowAttempt } = {}) {
  const values = [];
  let expectedCount = null;
  const seenIds = new Set();
  const fetchJson = options.getJson ?? ((pageUrl, operation) => getJson(pageUrl, { ...options, operation }));
  for (let page = 1; ; page += 1) {
    const separator = url.includes('?') ? '&' : '?';
    const pageUrl = `${url}${separator}per_page=${METADATA_PAGE_SIZE}&page=${page}`;
    const operation = metadataOperation({ kind, runId, workflowAttempt, page, pageSize: METADATA_PAGE_SIZE });
    const response = await fetchJson(pageUrl, operation);
    if (!Array.isArray(response[key]) || !Number.isSafeInteger(response.total_count) || response.total_count < 0) {
      throw new Error(`GitHub Actions metadata has invalid ${key} pagination.`);
    }
    if (response[key].length > METADATA_PAGE_SIZE) throw new Error(`GitHub Actions ${key} page ${page} exceeded page size ${METADATA_PAGE_SIZE}.`);
    if (expectedCount !== null && response.total_count !== expectedCount) {
      throw new PaginationCountChangedError(key, page, expectedCount, response.total_count);
    }
    expectedCount = response.total_count;
    const expectedPageLength = Math.min(METADATA_PAGE_SIZE, expectedCount - values.length);
    if (response[key].length !== expectedPageLength) {
      throw new Error(`GitHub Actions ${key} pagination page ${page} is incomplete or exceeds total_count.`);
    }
    for (const item of response[key]) {
      if (!item || !Number.isSafeInteger(item.id) || item.id <= 0) throw new Error(`GitHub Actions ${key} page ${page} contains an invalid metadata identity.`);
      if (seenIds.has(String(item.id))) throw new Error(`GitHub Actions ${key} pagination contains duplicate metadata ID ${item.id}.`);
      seenIds.add(String(item.id));
    }
    values.push(...response[key]);
    if (values.length === expectedCount) break;
    if (values.length > expectedCount) throw new Error(`GitHub Actions ${key} count exceeds total_count.`);
  }
  if (values.length !== expectedCount) throw new Error(`GitHub Actions ${key} count does not match total_count.`);
  return values;
}

async function listAllWithSnapshotRestart(url, key, createFreshRequest, metadata, { onInventoryRetry } = {}) {
  let lastCountChange;
  for (let pass = 1; pass <= MAX_INVENTORY_SNAPSHOT_PASSES; pass += 1) {
    try {
      // Each pass gets a new page cache and starts again at page 1. Partial IDs
      // and pages from a moving snapshot are never mixed with the next pass.
      return await listAll(url, key, createFreshRequest(), metadata);
    } catch (error) {
      if (!(error instanceof PaginationCountChangedError)) throw error;
      lastCountChange = error;
      if (pass === MAX_INVENTORY_SNAPSHOT_PASSES) {
        throw new Error(
          `GitHub Actions ${key} inventory remained unstable after ${MAX_INVENTORY_SNAPSHOT_PASSES} complete scans; ${error.message}`,
          { cause: error },
        );
      }
      onInventoryRetry?.({
        inventory: key,
        completedPass: pass,
        nextPass: pass + 1,
        maxPasses: MAX_INVENTORY_SNAPSHOT_PASSES,
        error,
      });
    }
  }
  throw new Error(`GitHub Actions ${key} inventory could not be read: ${lastCountChange?.message ?? 'unknown pagination failure'}.`);
}

export async function fetchRunMetadata({ apiUrl, identity, token }, options = {}) {
  const root = `${apiUrl.replace(/\/$/, '')}/repos/${identity.repository}/actions/runs/${identity.runId}`;
  const createRequest = () => cachedMetadataRequest({ token, retryOptions: options });
  const request = createRequest();
  const run = await request.getJson(root, metadataOperation({ kind: 'workflow run identity', runId: identity.runId }));
  const authenticatedWorkflowRun = validateAuthenticatedWorkflowRun(run, identity);
  if (!Number.isSafeInteger(run.workflow_id) || run.workflow_id <= 0 || typeof run.name !== 'string' || run.name.length === 0
    || typeof run.head_branch !== 'string' || run.head_branch.length === 0) {
    throw new Error('Authenticated workflow run metadata is missing workflow ID, name, or branch.');
  }
  let mergeCommitParents = null;
  if (identity.pullRequest) {
    const commit = await request.getJson(`${apiUrl.replace(/\/$/, '')}/repos/${identity.repository}/commits/${identity.testedGitSha}`,
      metadataOperation({ kind: 'PR merge commit metadata', runId: identity.runId }));
    mergeCommitParents = verifyPullRequestMergeParents(commit, identity);
  }
  const attempts = [];
  for (let attempt = 1; attempt <= identity.aggregationAttempt; attempt += 1) {
    const attemptUrl = `${root}/attempts/${attempt}`;
    const metadata = await request.getJson(attemptUrl,
      metadataOperation({ kind: 'workflow attempt metadata', runId: identity.runId, workflowAttempt: attempt }));
    const startedAt = Date.parse(metadata.run_started_at ?? '');
    const updatedAt = Date.parse(metadata.updated_at ?? '');
    if (String(metadata.id) !== String(identity.runId) || metadata.run_attempt !== attempt
      || metadata.workflow_id !== run.workflow_id || metadata.name !== run.name || metadata.head_branch !== run.head_branch
      || metadata.event !== run.event || metadata.head_sha !== run.head_sha
      || metadata.repository?.full_name !== identity.repository
      || String(metadata.repository?.id ?? '') !== String(identity.repositoryId)
      || (identity.pullRequest
        && (metadata.head_repository?.full_name !== identity.pullRequest.headRepository
          || String(metadata.head_repository?.id ?? '') !== String(identity.pullRequest.headRepositoryId)))
      || (!identity.pullRequest && (metadata.head_repository?.full_name !== identity.repository
        || String(metadata.head_repository?.id ?? '') !== String(identity.repositoryId)))
      || !Number.isFinite(startedAt) || !Number.isFinite(updatedAt) || updatedAt < startedAt
      || !['queued', 'in_progress', 'completed', 'requested', 'waiting', 'pending'].includes(metadata.status)
      || (metadata.status === 'completed' && typeof metadata.conclusion !== 'string')) {
      throw new Error(`Authenticated workflow attempt metadata is invalid for attempt ${attempt}.`);
    }
    if (attempt === 1 && startedAt > Date.parse(run.run_started_at ?? '')) {
      throw new Error('Authenticated workflow attempt 1 starts after the current workflow run snapshot.');
    }
    if (attempt > 1 && startedAt <= attempts[attempt - 2].startedAtMs) {
      throw new Error(`Authenticated workflow attempt boundaries are not strictly increasing at attempt ${attempt}.`);
    }
    if (attempt < identity.aggregationAttempt && metadata.status !== 'completed') {
      throw new Error(`Historical workflow attempt ${attempt} is not completed in authenticated metadata.`);
    }
    if (attempt > 1 && attempts[attempt - 2].updatedAtMs > startedAt) {
      throw new Error(`Authenticated workflow attempt ${attempt - 1} overlaps attempt ${attempt}.`);
    }
    if (attempt === identity.aggregationAttempt && Date.parse(run.run_started_at ?? '') !== startedAt) {
      throw new Error('Authenticated current workflow attempt start does not match the workflow run identity.');
    }
    if (attempt === identity.aggregationAttempt
      && (metadata.status !== run.status || (metadata.conclusion ?? null) !== (run.conclusion ?? null))) {
      throw new Error('Authenticated current workflow attempt status does not match the workflow run identity.');
    }
    attempts.push({
      attempt,
      id: String(metadata.id),
      workflowId: String(metadata.workflow_id),
      workflowName: metadata.name,
      headBranch: metadata.head_branch,
      headSha: metadata.head_sha,
      event: metadata.event,
      startedAt: metadata.run_started_at,
      startedAtMs: startedAt,
      updatedAt: metadata.updated_at,
      updatedAtMs: updatedAt,
      status: metadata.status,
      conclusion: metadata.conclusion ?? null,
    });
  }
  const artifacts = await listAllWithSnapshotRestart(`${root}/artifacts`, 'artifacts', createRequest, {
    kind: 'artifact metadata', runId: identity.runId,
  }, options);
  const jobsByAttempt = [];
  for (let attempt = 1; attempt <= identity.aggregationAttempt; attempt += 1) {
    const jobs = await listAllWithSnapshotRestart(`${root}/attempts/${attempt}/jobs`, 'jobs', createRequest, {
      kind: 'job metadata', runId: identity.runId, workflowAttempt: attempt,
    }, options);
    jobsByAttempt.push({ attempt, jobs });
  }
  return { run, authenticatedWorkflowRun, workflowAttempts: attempts, mergeCommitParents, artifacts, jobsByAttempt };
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
  const { authenticatedWorkflowRun, workflowAttempts, mergeCommitParents, artifacts, jobsByAttempt } = await fetchRunMetadata({
    apiUrl: process.env.GITHUB_API_URL ?? 'https://api.github.com',
    identity,
    token: process.env.GITHUB_TOKEN,
  }, { onRetry: ({ operation, status, attempt, waitMs, remainingMs }) => {
    console.warn(`${operation} status=${status ?? 'transport'} retry=${attempt} waitMs=${waitMs} remainingMs=${remainingMs}.`);
  }, onInventoryRetry: ({ inventory, completedPass, nextPass, maxPasses, error }) => {
    console.warn(`${error.message} Restarting the complete ${inventory} inventory from page 1 (scan ${nextPass}/${maxPasses} after ${completedPass} failed scan).`);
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
      selectors: selectorsDocument.selectors, artifacts, jobsByAttempt, workflowAttempts,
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
