const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const BACKOFF_MS = [15_000, 30_000, 60_000, 120_000];

export function parseRetryAfter(value, now = Date.now()) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.floor(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

function retryableForbidden(response) {
  return response.status === 403
    && (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'));
}

function transientTransportError(error) {
  const diagnostics = [];
  let current = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    diagnostics.push(`${current.name ?? ''} ${current.code ?? ''} ${current.message ?? ''}`);
    current = current.cause;
  }
  const diagnostic = diagnostics.join(' ');
  return error?.name === 'TimeoutError'
    || /(?:^|\s)(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)(?:\s|$)/.test(diagnostic)
    || (error?.name === 'TypeError' && /fetch failed|network|socket|terminated/i.test(error?.message ?? ''));
}

async function releaseResponseBody(response) {
  try { await response?.body?.cancel?.(); } catch { /* The body may already be consumed or locked. */ }
}

function safeTransientSummary(error) {
  if (/^HTTP \d+$/.test(error?.message ?? '')) return error.message;
  if (error?.name === 'TimeoutError') return 'request timed out';
  if (typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)) return error.code;
  if (['TypeError', 'AbortError'].includes(error?.name)) return error.name;
  return 'transient transport failure';
}

async function sleepWithinBudget({ waitMs, totalBudgetMs, started, now, sleep, onRetry, details, operation }) {
  const remainingMs = Math.floor(totalBudgetMs - (now() - started));
  if (remainingMs <= 0 || waitMs >= remainingMs) {
    const status = details.status === null ? 'transport' : `HTTP ${details.status}`;
    throw new Error(`${operation} retry budget exhausted before waiting (${status}, retry=${details.attempt}, waitMs=${waitMs}, remainingMs=${remainingMs}).`);
  }
  onRetry({ operation, ...details, waitMs, remainingMs });
  const remainingBeforeSleepMs = Math.floor(totalBudgetMs - (now() - started));
  if (remainingBeforeSleepMs <= 0 || waitMs >= remainingBeforeSleepMs) {
    const status = details.status === null ? 'transport' : `HTTP ${details.status}`;
    throw new Error(`${operation} retry budget exhausted before waiting (${status}, retry=${details.attempt}, waitMs=${waitMs}, remainingMs=${remainingBeforeSleepMs}).`);
  }
  await sleep(waitMs);
}

export async function fetchWithBoundedRetry(url, {
  token,
  headers = {},
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
  random = Math.random,
  now = Date.now,
  onRetry = () => {},
  consumeResponse,
  operation = 'HTTP request',
  timeoutMs = 20_000,
  totalBudgetMs = 300_000,
} = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('HTTP request timeout must be a positive finite number.');
  if (!Number.isFinite(totalBudgetMs) || totalBudgetMs < 0) throw new Error('HTTP retry budget must be a non-negative finite number.');
  const started = now();
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const requestBudgetMs = Math.floor(totalBudgetMs - (now() - started));
    if (requestBudgetMs <= 0) {
      throw new Error(`${operation} retry budget exhausted before request ${attempt}.`);
    }
    const requestTimeoutMs = Math.max(1, Math.floor(Math.min(timeoutMs, requestBudgetMs)));
    let response;
    try {
      const requestHeaders = {
        Accept: '*/*',
        ...headers,
      };
      if (typeof token === 'string' && token.length > 0) requestHeaders.Authorization = `Bearer ${token}`;
      response = await fetchImpl(url, {
        headers: requestHeaders,
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      if (!response.ok) {
        const status = response.status;
        const retryable = RETRYABLE_STATUSES.has(status) || retryableForbidden(response);
        const retryAfter = retryable ? parseRetryAfter(response.headers.get('retry-after'), now()) : null;
        await releaseResponseBody(response);
        response = undefined;
        if (!retryable) throw new Error(`${operation} failed with HTTP ${status}.`);
        lastError = new Error(`HTTP ${status}`);
        if (attempt === 5) break;
        const delay = retryAfter ?? BACKOFF_MS[attempt - 1];
        const waitMs = Math.floor(delay + random() * Math.min(1_000, delay * 0.1));
        await sleepWithinBudget({
          waitMs, totalBudgetMs, started, now, sleep, onRetry,
          details: { status, attempt }, operation,
        });
        continue;
      }

      const result = typeof consumeResponse === 'function' ? await consumeResponse(response) : response;
      if (totalBudgetMs - (now() - started) <= 0) {
        await releaseResponseBody(response);
        response = undefined;
        throw new Error(`${operation} retry budget exhausted while consuming a response.`);
      }
      return result;
    } catch (error) {
      await releaseResponseBody(response);
      if (error?.message?.startsWith(`${operation} failed with HTTP `)
        || error?.message?.startsWith(`${operation} retry budget exhausted`)) throw error;
      if (!transientTransportError(error)) throw error;
      lastError = error;
      if (attempt === 5) break;
      const delay = BACKOFF_MS[attempt - 1];
      const waitMs = Math.floor(delay + random() * Math.min(1_000, delay * 0.1));
      await sleepWithinBudget({
        waitMs, totalBudgetMs, started, now, sleep, onRetry,
        details: { status: null, attempt }, operation,
      });
    }
  }
  throw new Error(`${operation} exhausted 5 bounded attempts (${safeTransientSummary(lastError)}).`);
}
