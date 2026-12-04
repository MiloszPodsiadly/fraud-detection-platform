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
  const started = now();
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const requestHeaders = {
        Accept: '*/*',
        ...headers,
      };
      if (typeof token === 'string' && token.length > 0) requestHeaders.Authorization = `Bearer ${token}`;
      const response = await fetchImpl(url, {
        headers: requestHeaders,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return typeof consumeResponse === 'function' ? await consumeResponse(response) : response;
      if (!RETRYABLE_STATUSES.has(response.status) && !retryableForbidden(response)) {
        throw new Error(`${operation} failed with HTTP ${response.status}.`);
      }
      lastError = new Error(`HTTP ${response.status}`);
      if (attempt === 5) break;
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'), now());
      const delay = retryAfter ?? BACKOFF_MS[attempt - 1];
      const waitMs = Math.floor(delay + random() * Math.min(1_000, delay * 0.1));
      const remaining = totalBudgetMs - (now() - started);
      if (waitMs > remaining) throw new Error(`${operation} retry budget exhausted after HTTP ${response.status}.`);
      onRetry({ status: response.status, attempt, waitMs, remainingMs: remaining });
      await sleep(waitMs);
    } catch (error) {
      if (error?.message?.startsWith(`${operation} failed with HTTP `)
        || error?.message?.startsWith(`${operation} retry budget exhausted`)) throw error;
      if (!transientTransportError(error)) throw error;
      lastError = error;
      if (attempt === 5) break;
      const delay = BACKOFF_MS[attempt - 1];
      const waitMs = Math.floor(delay + random() * Math.min(1_000, delay * 0.1));
      const remaining = totalBudgetMs - (now() - started);
      if (waitMs > remaining) throw new Error(`${operation} retry budget exhausted during a transient transport failure.`);
      onRetry({ status: null, attempt, waitMs, remainingMs: remaining });
      await sleep(waitMs);
    }
  }
  throw new Error(`${operation} exhausted 5 bounded attempts (${lastError?.message ?? 'unknown transient failure'}).`);
}
