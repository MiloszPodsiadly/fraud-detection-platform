import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { artifactSelectorOutputLines, fetchRunMetadata, fetchWithBoundedRetry, parseRetryAfter } from './resolve-workflow-artifacts.mjs';
import { selectEffectiveWorkflowArtifacts } from './select-effective-workflow-artifacts.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';

function pushIdentity({ runId = '77', runAttempt = '2', testedGitSha = 'a'.repeat(40) } = {}) {
  return {
    repository: 'owner/repo', repositoryId: '5', runId, runAttempt,
    aggregationAttempt: Number(runAttempt), testedGitSha, workflowHeadSha: testedGitSha,
    eventName: 'push', workflowRef: 'refs/heads/master', pullRequest: null,
  };
}

function pushRun(identity, overrides = {}) {
  return {
    id: Number(identity.runId), run_attempt: Number(identity.runAttempt), event: 'push',
    head_sha: identity.workflowHeadSha,
    workflow_id: 44, name: 'CI', head_branch: 'master',
    run_started_at: '2026-12-01T11:00:00Z', updated_at: '2026-12-01T11:20:00Z',
    status: 'in_progress', conclusion: null,
    repository: { full_name: identity.repository, id: Number(identity.repositoryId) },
    head_repository: { full_name: identity.repository, id: Number(identity.repositoryId) },
    ...overrides,
  };
}

function pushAttempt(identity, attempt, overrides = {}) {
  const starts = ['2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z'];
  const isCurrent = attempt === identity.aggregationAttempt;
  return {
    id: Number(identity.runId), workflow_id: 44, run_attempt: attempt,
    event: 'push', name: 'CI', head_branch: 'master', head_sha: identity.workflowHeadSha,
    run_started_at: starts[attempt - 1],
    updated_at: isCurrent ? '2026-12-01T11:20:00Z' : '2026-12-01T10:30:00Z',
    status: isCurrent ? 'in_progress' : 'completed',
    conclusion: isCurrent ? null : 'failure',
    repository: { full_name: identity.repository, id: Number(identity.repositoryId) },
    head_repository: { full_name: identity.repository, id: Number(identity.repositoryId) },
    ...overrides,
  };
}

async function withServer(handler, callback) {
  const server = createServer(handler);
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  try {
    const address = server.address();
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  }
}

function respondWithWorkflowIdentity(pathname, response, identity) {
  if (pathname === `/repos/owner/repo/actions/runs/${identity.runId}`) {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(pushRun(identity)));
    return true;
  }
  const attempt = pathname.match(new RegExp(`/runs/${identity.runId}/attempts/(\\d+)$`))?.[1];
  if (attempt) {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(pushAttempt(identity, Number(attempt))));
    return true;
  }
  return false;
}

function spawnProcess(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

async function runResolverCli({ artifact, selectors }) {
  const repositoryRoot = process.cwd();
  const testedGitSha = execFileSync('git', [
    '-c', `safe.directory=${repositoryRoot.replaceAll('\\', '/')}`, 'rev-parse', 'HEAD',
  ], { encoding: 'utf8' }).trim();
  const identity = pushIdentity({ testedGitSha });
  const selectedArtifact = typeof artifact === 'function' ? artifact(identity) : artifact;
  const fixtureDirectory = mkdtempSync(join(tmpdir(), 'workflow-artifact-resolver-'));
  const selectorPath = join(fixtureDirectory, 'selectors.json');
  const eventPath = join(fixtureDirectory, 'event.json');
  const manifestPath = join(fixtureDirectory, 'manifest.json');
  const outputPath = join(fixtureDirectory, 'github-output.txt');
  writeFileSync(selectorPath, JSON.stringify({ schemaVersion: 1, selectors }));
  writeFileSync(eventPath, JSON.stringify({
    repository: { full_name: 'owner/repo', id: 5 },
    after: testedGitSha, ref: 'refs/heads/master', deleted: false,
  }));
  writeFileSync(outputPath, '');

  try {
    return await withServer((request, response) => {
      const url = new URL(request.url, 'http://fixture');
      if (respondWithWorkflowIdentity(url.pathname, response, identity)) return;
      if (url.pathname.endsWith('/artifacts')) {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ total_count: selectedArtifact ? 1 : 0, artifacts: selectedArtifact ? [selectedArtifact] : [] }));
        return;
      }
      const attempt = url.pathname.match(/\/attempts\/(\d+)\/jobs$/)?.[1];
      if (attempt) {
        const job = Number(attempt) === 2 ? [{
          id: 501, run_id: Number(identity.runId), run_attempt: 2,
          workflow_name: 'CI', head_branch: 'master', head_sha: testedGitSha,
          name: 'Required Producer', labels: ['ubuntu-latest'],
          status: 'completed', conclusion: 'success',
          started_at: '2026-12-01T11:01:00Z', completed_at: '2026-12-01T11:02:00Z',
          steps: [{ number: 1, name: 'Run producer', status: 'completed', conclusion: 'success' }],
        }] : [];
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ total_count: job.length, jobs: job }));
        return;
      }
      response.writeHead(404);
      response.end('{}');
    }, async (apiUrl) => {
      const environment = {
        ...process.env,
        GITHUB_API_URL: apiUrl,
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'owner/repo',
        GITHUB_REPOSITORY_ID: '5',
        GITHUB_RUN_ID: identity.runId,
        GITHUB_RUN_ATTEMPT: identity.runAttempt,
        GITHUB_SHA: testedGitSha,
        GITHUB_REF: 'refs/heads/master',
        GITHUB_TOKEN: 'fixture-token',
        GITHUB_OUTPUT: outputPath,
      };
      const scriptPath = fileURLToPath(new URL('./resolve-workflow-artifacts.mjs', import.meta.url));
      const child = await spawnProcess(process.execPath, [scriptPath, selectorPath, manifestPath], {
        cwd: repositoryRoot, env: environment, stdio: ['ignore', 'pipe', 'pipe'],
      });
      return {
        ...child,
        manifestExists: existsSync(manifestPath),
        manifest: existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null,
        output: readFileSync(outputPath, 'utf8'),
      };
    });
  } finally {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  }
}

function completeSelectionFixture(identity) {
  const selectors = Array.from({ length: 26 }, (_, index) => {
    const suffix = String(index + 1).padStart(2, '0');
    return {
      artifactBase: `required-evidence-${suffix}`,
      producerJobId: `required-producer-${suffix}`,
      producerJobName: `Required Producer ${suffix}`,
      downloadGroup: 'required-evidence',
    };
  });
  const artifacts = selectors.map((selector, index) => ({
    id: 1001 + index,
    name: buildWorkflowArtifactName(selector.artifactBase, {
      runId: identity.runId, runAttempt: 2, testedGitSha: identity.testedGitSha,
    }),
    expired: false,
    size_in_bytes: 4096,
    digest: `sha256:${String(index + 1).padStart(64, '0')}`,
    created_at: '2026-12-01T11:01:30Z',
    workflow_run: {
      id: Number(identity.runId), head_sha: identity.workflowHeadSha,
      repository_id: Number(identity.repositoryId), head_repository_id: Number(identity.repositoryId),
    },
  }));
  artifacts.push(...Array.from({ length: 6 }, (_, index) => ({ id: 2001 + index, name: `unrelated-${index}` })));
  const jobs = selectors.map((selector, index) => ({
    id: 3001 + index,
    run_id: Number(identity.runId),
    run_attempt: 2,
    workflow_name: 'CI',
    head_branch: 'master',
    head_sha: identity.workflowHeadSha,
    name: selector.producerJobName,
    labels: ['ubuntu-latest'],
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-01T11:01:00Z',
    completed_at: '2026-12-01T11:02:00Z',
    steps: [{ number: 1, name: 'Run producer', status: 'completed', conclusion: 'success' }],
  }));
  return { selectors, artifacts, jobs };
}

test('fixture HTTP 429 with Retry-After seconds succeeds on the next bounded request', async () => {
  let requests = 0;
  const waits = [];
  await withServer((_request, response) => {
    requests += 1;
    if (requests === 1) {
      response.writeHead(429, { 'Retry-After': '0' });
      response.end('rate limited');
    } else {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{}');
    }
  }, async (url) => {
    const response = await fetchWithBoundedRetry(url, {
      token: 'fixture-token', sleep: async (ms) => waits.push(ms), random: () => 0,
    });
    assert.equal(response.status, 200);
  });
  assert.equal(requests, 2);
  assert.deepEqual(waits, [0]);
});

test('Retry-After HTTP dates are parsed and honored', async () => {
  const now = Date.now();
  const wait = parseRetryAfter(new Date(now + 4_000).toUTCString(), now);
  assert.ok(wait >= 3_000 && wait <= 4_000);
});

test('fixture HTTP 503 is retried but repeated transient failures remain bounded', async () => {
  let requests = 0;
  await withServer((_request, response) => {
    requests += 1;
    response.writeHead(503);
    response.end('temporarily unavailable');
  }, async (url) => {
    await assert.rejects(fetchWithBoundedRetry(url, {
      token: 'fixture-token', sleep: async () => {}, random: () => 0,
    }), /exhausted 5 bounded attempts/);
  });
  assert.equal(requests, 5);
});

test('fixture HTTP 502 retries with operation-specific bounded diagnostics and recovers', async () => {
  let requests = 0;
  const retries = [];
  await withServer((_request, response) => {
    requests += 1;
    if (requests === 1) {
      response.writeHead(502);
      response.end('upstream unavailable');
    } else {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{"jobs":[]}');
    }
  }, async (url) => {
    const body = await fetchWithBoundedRetry(url, {
      token: 'fixture-token',
      operation: 'GitHub Actions job metadata: run=77 workflowAttempt=2 page=1 pageSize=30',
      consumeResponse: (response) => response.text(),
      sleep: async () => {}, random: () => 0, onRetry: (retry) => retries.push(retry),
    });
    assert.equal(body, '{"jobs":[]}');
  });
  assert.equal(requests, 2);
  assert.deepEqual(retries.map(({ operation, status, attempt }) => [operation, status, attempt]), [[
    'GitHub Actions job metadata: run=77 workflowAttempt=2 page=1 pageSize=30', 502, 1,
  ]]);
});

test('transient response-body transport failure retries within the same bounded contract', async () => {
  let requests = 0;
  const body = await fetchWithBoundedRetry('https://fixture.invalid/jobs', {
    operation: 'GitHub Actions job metadata: run=77 workflowAttempt=1 page=1 pageSize=30',
    fetchImpl: async () => {
      requests += 1;
      return new Response(`body-${requests}`, { status: 200 });
    },
    consumeResponse: async (response) => {
      if (requests === 1) {
        const cause = Object.assign(new Error('socket reset'), { code: 'ECONNRESET' });
        throw new TypeError('fetch failed', { cause });
      }
      return response.text();
    },
    sleep: async () => {}, random: () => 0,
  });
  assert.equal(body, 'body-2');
  assert.equal(requests, 2);
});

test('JSON syntax failures are not retried and retry budget is rechecked before sleeping', async () => {
  let requests = 0;
  await assert.rejects(fetchWithBoundedRetry('https://fixture.invalid/metadata', {
    fetchImpl: async () => { requests += 1; return new Response('{bad json', { status: 200 }); },
    consumeResponse: async (response) => JSON.parse(await response.text()),
    sleep: async () => {},
  }), SyntaxError);
  assert.equal(requests, 1);

  let clock = 0;
  let sleeps = 0;
  requests = 0;
  await assert.rejects(fetchWithBoundedRetry('https://fixture.invalid/rate-limit', {
    fetchImpl: async () => {
      requests += 1;
      return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } });
    },
    now: () => clock,
    totalBudgetMs: 1_000,
    sleep: async () => { sleeps += 1; },
    onRetry: () => { clock = 1_000; },
    random: () => 0,
  }), /retry budget exhausted before waiting/);
  assert.equal(requests, 1);
  assert.equal(sleeps, 0);

  clock = 0;
  requests = 0;
  sleeps = 0;
  await assert.rejects(fetchWithBoundedRetry('https://fixture.invalid/rate-limit', {
    fetchImpl: async () => {
      requests += 1;
      return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } });
    },
    now: () => clock,
    totalBudgetMs: 1_000,
    sleep: async () => { sleeps += 1; clock = 1_000; },
    random: () => 0,
  }), /retry budget exhausted before request 2/);
  assert.equal(requests, 1);
  assert.equal(sleeps, 1);
});

test('bounds each request timeout by the remaining total retry budget', async () => {
  let timedOut = false;
  await assert.rejects(fetchWithBoundedRetry('https://fixture.invalid/slow', {
    timeoutMs: 1_000,
    totalBudgetMs: 40,
    fetchImpl: async (_url, { signal }) => new Promise((resolveResponse) => {
      signal.addEventListener('abort', () => {
        timedOut = signal.reason?.name === 'TimeoutError';
        resolveResponse(new Response('{}', { status: 200 }));
      }, { once: true });
    }),
    consumeResponse: (response) => response.text(),
  }), /retry budget exhausted while consuming/);
  assert.equal(timedOut, true);
});

test('authentication failures are not retried and excessive Retry-After fails without hammering', async () => {
  let authRequests = 0;
  await withServer((_request, response) => {
    authRequests += 1;
    response.writeHead(401);
    response.end('unauthorized');
  }, async (url) => {
    await assert.rejects(fetchWithBoundedRetry(url, { token: 'fixture-token', sleep: async () => {} }), /HTTP 401/);
  });
  assert.equal(authRequests, 1);

  let throttledRequests = 0;
  await withServer((_request, response) => {
    throttledRequests += 1;
    response.writeHead(429, { 'Retry-After': '3600' });
    response.end('rate limited');
  }, async (url) => {
    await assert.rejects(fetchWithBoundedRetry(url, { token: 'fixture-token', sleep: async () => {} }), /retry budget exhausted/);
  });
  assert.equal(throttledRequests, 1);
});

test('retries HTTP 403 only when GitHub provides rate-limit evidence', async () => {
  let forbiddenRequests = 0;
  let rateLimitedRequests = 0;
  await withServer((request, response) => {
    if (request.url === '/forbidden') {
      forbiddenRequests += 1;
      response.writeHead(403, { 'X-RateLimit-Remaining': '8' });
      response.end('forbidden');
      return;
    }
    rateLimitedRequests += 1;
    if (rateLimitedRequests === 1) {
      response.writeHead(403, { 'X-RateLimit-Remaining': '0', 'Retry-After': '0' });
      response.end('rate limited');
      return;
    }
    response.writeHead(200);
    response.end('{}');
  }, async (url) => {
    await assert.rejects(fetchWithBoundedRetry(`${url}/forbidden`, {
      token: 'fixture-token', sleep: async () => {},
    }), /HTTP 403/);
    const response = await fetchWithBoundedRetry(`${url}/limited`, {
      token: 'fixture-token', sleep: async () => {}, random: () => 0,
    });
    assert.equal(response.status, 200);
  });
  assert.equal(forbiddenRequests, 1);
  assert.equal(rateLimitedRequests, 2);
});

test('resolves run identity and all run-attempt job lists through the Actions read API', async () => {
  const identity = pushIdentity();
  const { runId } = identity;
  const paths = [];
  const job = (id) => ({
    id, name: `producer-${id}`, status: 'completed', conclusion: 'success',
    started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:01:00Z',
  });
  await withServer((request, response) => {
    paths.push(request.url);
    assert.equal(request.headers.authorization, 'Bearer fixture-token');
    const pathname = new URL(request.url, 'http://fixture').pathname;
    if (pathname === `/repos/owner/repo/actions/runs/${runId}`) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(pushRun(identity)));
      return;
    }
    const attemptMetadata = pathname.match(new RegExp(`/runs/${runId}/attempts/(\\d+)$`))?.[1];
    if (attemptMetadata) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(pushAttempt(identity, Number(attemptMetadata))));
      return;
    }
    if (pathname.endsWith('/artifacts')) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ total_count: 0, artifacts: [] }));
      return;
    }
    const attempt = pathname.match(/\/attempts\/(\d+)\/jobs$/)?.[1];
    if (attempt) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ total_count: 1, jobs: [job(Number(attempt))] }));
      return;
    }
    response.writeHead(404);
    response.end('{}');
  }, async (url) => {
    const metadata = await fetchRunMetadata({
      apiUrl: url, identity, token: 'fixture-token',
    }, { sleep: async () => {}, random: () => 0 });
    assert.equal(metadata.run.run_attempt, 2);
    assert.equal(metadata.authenticatedWorkflowRun.headSha, identity.testedGitSha);
    assert.deepEqual(metadata.jobsByAttempt.map(({ attempt, jobs }) => [attempt, jobs[0].id]), [[1, 1], [2, 2]]);
  });
  assert.equal(paths.length, 6);
  assert.ok(paths.some((path) => path.includes(`/runs/${runId}/attempts/1/jobs?`)));
  assert.ok(paths.some((path) => path.includes(`/runs/${runId}/attempts/2/jobs?`)));
  assert.ok(paths.includes(`/repos/owner/repo/actions/runs/${runId}/attempts/1`));
  assert.ok(paths.includes(`/repos/owner/repo/actions/runs/${runId}/attempts/2`));
  assert.ok(paths.every((path) => !path.includes('per_page=100')));
  assert.ok(paths.some((path) => path.includes(`/runs/${runId}/attempts/1/jobs`)));
  assert.ok(paths.some((path) => path.includes(`/runs/${runId}/attempts/2/jobs`)));
});

test('paginates complete artifact and job inventories with bounded 30-record pages', async () => {
  const identity = pushIdentity();
  const artifactItems = Array.from({ length: 65 }, (_, index) => ({ id: index + 1 }));
  const jobItems = Array.from({ length: 31 }, (_, index) => ({ id: index + 1_000 }));
  const requests = [];
  await withServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    requests.push(url);
    const pathname = url.pathname;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (pathname === `/repos/owner/repo/actions/runs/${identity.runId}`) {
      response.end(JSON.stringify(pushRun(identity)));
    } else if (/\/attempts\/\d+$/.test(pathname)) {
      response.end(JSON.stringify(pushAttempt(identity, Number(pathname.match(/\/attempts\/(\d+)$/)[1]))));
    } else if (pathname.endsWith('/artifacts')) {
      const page = Number(url.searchParams.get('page'));
      const start = (page - 1) * 30;
      response.end(JSON.stringify({ total_count: artifactItems.length, artifacts: artifactItems.slice(start, start + 30) }));
    } else if (/\/attempts\/\d+\/jobs$/.test(pathname)) {
      const attempt = Number(pathname.match(/\/attempts\/(\d+)\/jobs$/)[1]);
      const items = attempt === 1 ? jobItems : [];
      const page = Number(url.searchParams.get('page'));
      const start = (page - 1) * 30;
      response.end(JSON.stringify({ total_count: items.length, jobs: items.slice(start, start + 30) }));
    } else {
      response.writeHead(404);
      response.end('{}');
    }
  }, async (url) => {
    const metadata = await fetchRunMetadata({ apiUrl: url, identity, token: 'fixture-token' }, { sleep: async () => {} });
    assert.equal(metadata.artifacts.length, 65);
    assert.deepEqual(metadata.jobsByAttempt.map(({ jobs }) => jobs.length), [31, 0]);
  });
  assert.equal(requests.filter((url) => url.pathname.endsWith('/artifacts')).length, 3);
  assert.equal(requests.filter((url) => /\/attempts\/1\/jobs$/.test(url.pathname)).length, 2);
  assert.ok(requests.filter((url) => url.searchParams.has('per_page')).every((url) => url.searchParams.get('per_page') === '30'));
});

test('restarts from page 1 after artifact inventory growth and selects all 26 required producer artifacts', async () => {
  const identity = pushIdentity();
  const fixture = completeSelectionFixture(identity);
  const artifactPageCalls = new Map();
  const inventoryRetries = [];
  await withServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    if (respondWithWorkflowIdentity(url.pathname, response, identity)) return;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname.endsWith('/artifacts')) {
      const page = Number(url.searchParams.get('page'));
      artifactPageCalls.set(page, (artifactPageCalls.get(page) ?? 0) + 1);
      const pass = artifactPageCalls.get(1);
      const totalCount = page === 1 ? (pass === 1 ? 31 : 32) : (pass === 1 ? 32 : 32);
      response.end(JSON.stringify({ total_count: totalCount, artifacts: fixture.artifacts.slice((page - 1) * 30, page * 30) }));
      return;
    }
    const attempt = url.pathname.match(/\/attempts\/(\d+)\/jobs$/)?.[1];
    if (attempt) {
      const jobs = Number(attempt) === 2 ? fixture.jobs : [];
      response.end(JSON.stringify({ total_count: jobs.length, jobs }));
      return;
    }
    response.writeHead(404);
    response.end('{}');
  }, async (apiUrl) => {
    const metadata = await fetchRunMetadata({ apiUrl, identity, token: 'fixture-token' }, {
      sleep: async () => {},
      onInventoryRetry: (retry) => inventoryRetries.push(retry),
    });
    assert.deepEqual(metadata.artifacts.map(({ id }) => id), [
      ...Array.from({ length: 26 }, (_, index) => 1001 + index),
      ...Array.from({ length: 6 }, (_, index) => 2001 + index),
    ]);
    const selected = selectEffectiveWorkflowArtifacts({
      selectors: fixture.selectors,
      artifacts: metadata.artifacts,
      jobsByAttempt: metadata.jobsByAttempt,
      workflowAttempts: metadata.workflowAttempts,
      identity,
    });
    assert.equal(selected.length, 26);
    assert.deepEqual(selected.map(({ artifactId }) => artifactId), Array.from({ length: 26 }, (_, index) => String(1001 + index)));
    assert.deepEqual(selected.map(({ producerAttempt }) => producerAttempt), Array(26).fill(2));
  });
  assert.equal(artifactPageCalls.get(1), 2, 'page 1 is fetched again with a fresh pass cache');
  assert.equal(artifactPageCalls.get(2), 2);
  assert.deepEqual(inventoryRetries.map(({ inventory, completedPass, nextPass, maxPasses }) => [
    inventory, completedPass, nextPass, maxPasses,
  ]), [['artifacts', 1, 2, 3]]);
  assert.match(inventoryRetries[0].error.message, /expected 31, observed 32/);
});

test('restarts the complete job inventory from page 1 when a producer becomes visible between pages', async () => {
  const identity = pushIdentity();
  const fixture = completeSelectionFixture(identity);
  const jobs = [...fixture.jobs, ...Array.from({ length: 6 }, (_, index) => ({ id: 4001 + index, name: `new-job-${index}` }))];
  const jobPageCalls = new Map();
  const inventoryRetries = [];
  await withServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    if (respondWithWorkflowIdentity(url.pathname, response, identity)) return;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname.endsWith('/artifacts')) {
      const page = Number(url.searchParams.get('page'));
      response.end(JSON.stringify({
        total_count: fixture.artifacts.length,
        artifacts: fixture.artifacts.slice((page - 1) * 30, page * 30),
      }));
      return;
    }
    const attempt = url.pathname.match(new RegExp('/attempts/([0-9]+)/jobs$'))?.[1];
    if (attempt) {
      const page = Number(url.searchParams.get('page'));
      const key = `${attempt}-${page}`;
      jobPageCalls.set(key, (jobPageCalls.get(key) ?? 0) + 1);
      if (Number(attempt) !== 2) {
        response.end(JSON.stringify({ total_count: 0, jobs: [] }));
        return;
      }
      const pass = jobPageCalls.get('2-1');
      const totalCount = page === 1 && pass === 1 ? 31 : 32;
      response.end(JSON.stringify({ total_count: totalCount, jobs: jobs.slice((page - 1) * 30, page * 30) }));
      return;
    }
    response.writeHead(404);
    response.end('{}');
  }, async (apiUrl) => {
    const metadata = await fetchRunMetadata({ apiUrl, identity, token: 'fixture-token' }, {
      sleep: async () => {},
      onInventoryRetry: (retry) => inventoryRetries.push(retry),
    });
    const currentAttemptJobs = metadata.jobsByAttempt.find(({ attempt }) => attempt === 2).jobs;
    assert.deepEqual(currentAttemptJobs.map(({ id }) => id), [
      ...Array.from({ length: 26 }, (_, index) => 3001 + index),
      ...Array.from({ length: 6 }, (_, index) => 4001 + index),
    ]);
  });
  assert.equal(jobPageCalls.get('2-1'), 2, 'page 1 is fetched again in a fresh complete inventory pass');
  assert.equal(jobPageCalls.get('2-2'), 2);
  assert.equal(inventoryRetries.length, 1);
  assert.equal(inventoryRetries[0].inventory, 'jobs');
  assert.match(inventoryRetries[0].error.message, /expected 31, observed 32/);
});

test('restarts from page 1 after artifact inventory shrink and accepts only the complete stable pass', async () => {
  const identity = pushIdentity();
  const artifacts = Array.from({ length: 31 }, (_, index) => ({ id: index + 1 }));
  const artifactPageCalls = new Map();
  const inventoryRetries = [];
  await withServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    if (respondWithWorkflowIdentity(url.pathname, response, identity)) return;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname.endsWith('/artifacts')) {
      const page = Number(url.searchParams.get('page'));
      artifactPageCalls.set(page, (artifactPageCalls.get(page) ?? 0) + 1);
      const totalCount = page === 1 && artifactPageCalls.get(1) === 1 ? 32 : 31;
      response.end(JSON.stringify({ total_count: totalCount, artifacts: artifacts.slice((page - 1) * 30, page * 30) }));
      return;
    }
    if (/\/attempts\/\d+\/jobs$/.test(url.pathname)) {
      response.end(JSON.stringify({ total_count: 0, jobs: [] }));
      return;
    }
    response.writeHead(404);
    response.end('{}');
  }, async (apiUrl) => {
    const metadata = await fetchRunMetadata({ apiUrl, identity, token: 'fixture-token' }, {
      sleep: async () => {},
      onInventoryRetry: (retry) => inventoryRetries.push(retry),
    });
    assert.deepEqual(metadata.artifacts.map(({ id }) => id), Array.from({ length: 31 }, (_, index) => index + 1));
  });
  assert.equal(artifactPageCalls.get(1), 2);
  assert.equal(artifactPageCalls.get(2), 2);
  assert.equal(inventoryRetries.length, 1);
  assert.match(inventoryRetries[0].error.message, /expected 32, observed 31/);
});

test('fails closed after three complete artifact scans observe repeated count changes', async () => {
  const identity = pushIdentity();
  const artifactPageCalls = new Map();
  const inventoryRetries = [];
  await withServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    if (respondWithWorkflowIdentity(url.pathname, response, identity)) return;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname.endsWith('/artifacts')) {
      const page = Number(url.searchParams.get('page'));
      artifactPageCalls.set(page, (artifactPageCalls.get(page) ?? 0) + 1);
      const pass = artifactPageCalls.get(1);
      const totalCount = page === 1 ? 30 + pass : 31 + pass;
      const artifacts = page === 1 ? Array.from({ length: 30 }, (_, index) => ({ id: 100 * pass + index + 1 })) : [];
      response.end(JSON.stringify({ total_count: totalCount, artifacts }));
      return;
    }
    response.end(JSON.stringify({ total_count: 0, jobs: [] }));
  }, async (apiUrl) => {
    await assert.rejects(fetchRunMetadata({ apiUrl, identity, token: 'fixture-token' }, {
      sleep: async () => {},
      onInventoryRetry: (retry) => inventoryRetries.push(retry),
    }), /artifacts inventory remained unstable after 3 complete scans; GitHub Actions artifacts total_count changed during pagination at page 2 \(expected 33, observed 34\)/);
  });
  assert.equal(artifactPageCalls.get(1), 3);
  assert.equal(artifactPageCalls.get(2), 3);
  assert.deepEqual(inventoryRetries.map(({ nextPass }) => nextPass), [2, 3]);
});

test('writes the artifact selection manifest only after a valid producer and artifact selection', async () => {
  const selectors = [{
    artifactBase: 'required-evidence', producerJobId: 'required-producer',
    producerJobName: 'Required Producer', downloadGroup: 'test-group',
  }];
  const validArtifact = (identity) => ({
    id: 501,
    name: buildWorkflowArtifactName('required-evidence', {
      runId: identity.runId, runAttempt: 2, testedGitSha: identity.testedGitSha,
    }),
    expired: false,
    size_in_bytes: 4096,
    digest: `sha256:${'d'.repeat(64)}`,
    created_at: '2026-12-01T11:01:30Z',
    workflow_run: {
      id: Number(identity.runId), head_sha: identity.workflowHeadSha,
      repository_id: Number(identity.repositoryId), head_repository_id: Number(identity.repositoryId),
    },
  });
  const valid = await runResolverCli({ artifact: validArtifact, selectors });
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(valid.manifestExists, true);
  assert.deepEqual(valid.manifest.selectedArtifacts.map(({ artifactId }) => artifactId), ['501']);
  assert.match(valid.output, /^artifact_ids_test_group=501$/m);
  assert.match(valid.output, /^manifest_sha256=[a-f0-9]{64}$/m);

  const invalid = await runResolverCli({ artifact: null, selectors });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /expected exactly one artifact from the latest successful producer execution; found 0/);
  assert.equal(invalid.manifestExists, false);
  assert.equal(invalid.output, '');
});

test('rejects incomplete pagination and duplicate metadata identities', async () => {
  for (const mode of ['incomplete', 'duplicate']) {
    const identity = pushIdentity();
    await withServer((request, response) => {
      const url = new URL(request.url, 'http://fixture');
      const pathname = url.pathname;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      if (pathname === `/repos/owner/repo/actions/runs/${identity.runId}`) {
        response.end(JSON.stringify(pushRun(identity)));
      } else if (/\/attempts\/\d+$/.test(pathname)) {
        response.end(JSON.stringify(pushAttempt(identity, Number(pathname.match(/\/attempts\/(\d+)$/)[1]))));
      } else if (pathname.endsWith('/artifacts')) {
        const page = Number(url.searchParams.get('page'));
        const artifacts = page === 1
          ? Array.from({ length: 30 }, (_, index) => ({ id: index + 1 }))
          : mode === 'duplicate' ? [{ id: 1 }] : [];
        response.end(JSON.stringify({ total_count: 31, artifacts }));
      } else {
        response.end(JSON.stringify({ total_count: 0, jobs: [] }));
      }
    }, async (url) => {
      await assert.rejects(fetchRunMetadata({ apiUrl: url, identity, token: 'fixture-token' }, { sleep: async () => {} }),
        mode === 'duplicate' ? /duplicate metadata ID/ : /pagination page 2 is incomplete/);
    });
  }
});

test('exhausted metadata retries identify the exact workflow attempt and page', async () => {
  const identity = pushIdentity();
  const retries = [];
  await withServer((request, response) => {
    const pathname = new URL(request.url, 'http://fixture').pathname;
    if (/\/attempts\/2\/jobs$/.test(pathname)) {
      response.writeHead(502);
      response.end('upstream unavailable');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (pathname === `/repos/owner/repo/actions/runs/${identity.runId}`) response.end(JSON.stringify(pushRun(identity)));
    else if (/\/attempts\/\d+$/.test(pathname)) response.end(JSON.stringify(pushAttempt(identity, Number(pathname.match(/\/attempts\/(\d+)$/)[1]))));
    else if (pathname.endsWith('/artifacts')) response.end(JSON.stringify({ total_count: 0, artifacts: [] }));
    else response.end(JSON.stringify({ total_count: 0, jobs: [] }));
  }, async (url) => {
    await assert.rejects(fetchRunMetadata({ apiUrl: url, identity, token: 'fixture-token' }, {
      sleep: async () => {}, random: () => 0, onRetry: (retry) => retries.push(retry),
    }), /GitHub Actions job metadata: run=77 workflowAttempt=2 page=1 pageSize=30 exhausted 5 bounded attempts \(HTTP 502\)/);
  });
  assert.equal(retries.length, 4);
  assert.ok(retries.every(({ operation }) => operation === 'GitHub Actions job metadata: run=77 workflowAttempt=2 page=1 pageSize=30'));
});

test('rejects authenticated workflow metadata for another repository, run, attempt, event, or head SHA', async () => {
  const identity = pushIdentity();
  const badRuns = [
    pushRun(identity, { id: 78 }),
    pushRun(identity, { run_attempt: 1 }),
    pushRun(identity, { head_sha: 'b'.repeat(40) }),
    pushRun(identity, { event: 'pull_request' }),
    pushRun(identity, { repository: { full_name: 'other/repo', id: 5 } }),
    pushRun(identity, { repository: { full_name: 'owner/repo', id: 6 } }),
  ];
  for (const badRun of badRuns) {
    let requests = 0;
    await withServer((_request, response) => {
      requests += 1;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(badRun));
    }, async (url) => {
      await assert.rejects(fetchRunMetadata({
        apiUrl: url, identity, token: 'fixture-token',
      }, { sleep: async () => {} }), /Workflow identity mismatch/);
    });
    assert.equal(requests, 1);
  }
});

test('validates the observed pull-request head/merge split and immutable merge parents', async () => {
  const identity = {
    repository: 'MiloszPodsiadly/fraud-detection-platform', repositoryId: '1216142682',
    runId: '47338674257', runAttempt: '1', aggregationAttempt: 1,
    eventName: 'pull_request', workflowRef: 'refs/pull/250/merge',
    workflowHeadSha: '45e210d8068000237b9a68958ad2f419f2de49d6',
    testedGitSha: 'f2cc701623f62fded90d3bc9713ea831d31a003f',
    pullRequest: {
      number: '250', headSha: '45e210d8068000237b9a68958ad2f419f2de49d6',
      headRef: 'FDP-157',
      baseSha: '622cbd8af06a40448e0d62761faf4a3d333bd798',
      headRepository: 'MiloszPodsiadly/fraud-detection-platform', headRepositoryId: '1216142682',
      baseRepository: 'MiloszPodsiadly/fraud-detection-platform', baseRepositoryId: '1216142682',
    },
  };
  const run = {
    id: Number(identity.runId), run_attempt: 1, event: 'pull_request', head_sha: identity.workflowHeadSha,
    workflow_id: 54, name: 'CI', head_branch: 'FDP-157',
    run_started_at: '2026-12-04T20:11:09Z', updated_at: '2026-12-04T20:40:25Z',
    status: 'in_progress', conclusion: null,
    repository: { id: 1216142682, full_name: identity.repository },
    head_repository: { id: 1216142682, full_name: identity.repository },
    pull_requests: [{ number: 250,
      head: { sha: identity.workflowHeadSha, repo: { id: 1216142682 } },
      base: { sha: identity.pullRequest.baseSha, repo: { id: 1216142682 } } }],
  };
  const paths = [];
  await withServer((request, response) => {
    paths.push(request.url);
    const pathname = new URL(request.url, 'http://fixture').pathname;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (pathname.endsWith(`/actions/runs/${identity.runId}`)) {
      response.end(JSON.stringify(run));
    } else if (pathname.endsWith(`/actions/runs/${identity.runId}/attempts/1`)) {
      response.end(JSON.stringify(run));
    } else if (pathname.endsWith(`/commits/${identity.testedGitSha}`)) {
      response.end(JSON.stringify({ sha: identity.testedGitSha, parents: [
        { sha: identity.pullRequest.baseSha }, { sha: identity.pullRequest.headSha },
      ] }));
    } else if (pathname.endsWith('/artifacts')) {
      response.end(JSON.stringify({ total_count: 0, artifacts: [] }));
    } else if (pathname.endsWith('/attempts/1/jobs')) {
      response.end(JSON.stringify({ total_count: 0, jobs: [] }));
    } else {
      response.writeHead(404);
      response.end('{}');
    }
  }, async (url) => {
    const metadata = await fetchRunMetadata({ apiUrl: url, identity, token: 'fixture-token' }, { sleep: async () => {} });
    assert.equal(metadata.authenticatedWorkflowRun.headSha, identity.workflowHeadSha);
    assert.equal(metadata.mergeCommitParents[0], identity.pullRequest.baseSha);
    assert.equal(metadata.mergeCommitParents[1], identity.workflowHeadSha);
  });
  assert.ok(paths.some((path) => path.includes(`/commits/${identity.testedGitSha}`)));
});

test('does not let retry options override authenticated credentials or headers', async () => {
  const identity = pushIdentity();
  let authorization;
  let accept;
  await withServer((request, response) => {
    authorization = request.headers.authorization;
    accept = request.headers.accept;
    const pathname = new URL(request.url, 'http://fixture').pathname;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (pathname.endsWith('/artifacts')) response.end(JSON.stringify({ total_count: 0, artifacts: [] }));
    else if (/\/attempts\/\d+$/.test(pathname)) response.end(JSON.stringify(pushAttempt(identity, Number(pathname.match(/\/attempts\/(\d+)$/)[1]))));
    else if (/\/attempts\/\d+\/jobs$/.test(pathname)) response.end(JSON.stringify({ total_count: 0, jobs: [] }));
    else response.end(JSON.stringify(pushRun(identity)));
  }, async (url) => {
    const metadata = await fetchRunMetadata({ apiUrl: url, identity, token: 'trusted-token' }, {
      token: 'untrusted-token', headers: { Authorization: 'Bearer untrusted', Accept: 'text/plain' }, sleep: async () => {},
    });
    assert.equal(metadata.run.id, Number(identity.runId));
  });
  assert.equal(authorization, 'Bearer trusted-token');
  assert.equal(accept, 'application/vnd.github+json');
});

test('emits exact ID groups and independently selected shared producer identity', () => {
  const lines = artifactSelectorOutputLines([
    { artifactId: '4', download: true, downloadGroup: 'platform', producerOutput: false },
    { artifactId: '5', download: true, downloadGroup: 'runtime', producerOutput: false },
    { artifactId: '6', download: true, downloadGroup: 'consumers', producerOutput: false },
    { artifactId: '7', download: true, downloadGroup: 'producer', producerOutput: true,
      producerAttempt: 1, archiveDigest: `sha256:${'a'.repeat(64)}`, artifactName: 'kafka-test-image-44-1-' + 'b'.repeat(40) },
    { artifactId: '8', download: false, downloadGroup: 'default', producerOutput: false },
  ], 'c'.repeat(64));
  assert.deepEqual(lines, [
    'artifact_ids_consumers=6',
    'artifact_ids_platform=4',
    'artifact_ids_producer=7',
    'artifact_ids_runtime=5',
    'kafka_producer_artifact_id=7',
    'kafka_producer_attempt=1',
    `kafka_producer_digest=sha256:${'a'.repeat(64)}`,
    'kafka_producer_name=kafka-test-image-44-1-' + 'b'.repeat(40),
    `manifest_sha256=${'c'.repeat(64)}`,
  ]);
});

test('rejects malformed or duplicate producer outputs', () => {
  assert.throws(() => artifactSelectorOutputLines([
    { artifactId: 'bad', download: true, downloadGroup: 'platform', producerOutput: false },
  ], 'c'.repeat(64)), /invalid artifact ID/);
  assert.throws(() => artifactSelectorOutputLines([
    { artifactId: '1', download: true, downloadGroup: 'producer', producerOutput: true },
    { artifactId: '2', download: true, downloadGroup: 'producer', producerOutput: true },
  ], 'c'.repeat(64)), /multiple shared producer outputs/);
});
