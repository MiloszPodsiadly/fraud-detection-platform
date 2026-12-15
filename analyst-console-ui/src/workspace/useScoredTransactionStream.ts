import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { isValidMoneyResponse } from "../transactions/moneyResponse.js";
import { isValidScoredTransactionTimestamp } from "../transactions/scoredTransactionTimestamp.js";
import { isScoringOccurrenceToken } from "../transactions/transactionOccurrence.js";
import type { ScoredTransactionRow, TransactionMerchantInfo, TransactionRiskLevel } from "../transactions/transactionDetailContract.js";
import { useOptionalWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";

type PageClient = Pick<NonNullable<WorkspaceRuntime["apiClient"]>, "listScoredTransactions">;
type RequestInput = NonNullable<Parameters<PageClient["listScoredTransactions"]>[0]>;
export type TransactionRequest = ReturnType<typeof normalizeRequest>;
type RequestUpdate = RequestInput | ((previous: TransactionRequest) => RequestInput);
const RISK_LEVELS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
const MERCHANT_KEYS = [
  "merchantId", "merchantName", "merchantCategoryCode", "merchantCategory", "channel", "acquiringCountryCode"
] as const;
type MerchantInfo = TransactionMerchantInfo;

interface StreamOptions {
  enabled?: boolean;
  autoLoad?: boolean;
  session?: WorkspaceRuntime["session"];
  authProvider?: WorkspaceRuntime["authProvider"];
  apiClient?: PageClient | null;
}

export interface ScoredTransactionPage {
  content: ScoredTransactionRow[];
  totalElements: number;
  totalPages: number;
  page: number;
  size: number;
  totalElementsCapped: boolean;
}

interface StreamError extends Error {
  status?: number;
  error?: "session_expired" | "auth_provider_error";
}

type StreamState<Identity> = {
  identity: Identity | null;
  page: ScoredTransactionPage;
  lastSuccessfulAt: string | null;
  isStale?: boolean;
} & (
  | { status: "idle" | "loading" | "ready"; error: null }
  | { status: "failed"; error: StreamError }
);

const INITIAL_TRANSACTION_PAGE: ScoredTransactionPage = {
  content: [], totalElements: 0, totalPages: 0, page: 0, size: 25, totalElementsCapped: false
};
const INITIAL_TRANSACTION_REQUEST: TransactionRequest = {
  page: 0, size: 25, query: "", riskLevel: "ALL", status: "ALL"
};

export function useScoredTransactionStream({ enabled = true, autoLoad = true, session, authProvider, apiClient }: StreamOptions = {}) {
  const runtime = useOptionalWorkspaceRuntime();
  const effectiveApiClient = apiClient !== undefined ? apiClient : runtime?.apiClient;
  const effectiveSession = session !== undefined ? session : runtime?.session;
  const effectiveAuthProvider = authProvider !== undefined ? authProvider : runtime?.authProvider;
  const resetKey = runtime?.workspaceSessionResetKey;
  const owner = useMemo(() => ({
    enabled: Boolean(enabled),
    apiClient: effectiveApiClient,
    session: effectiveSession,
    authProvider: effectiveAuthProvider,
    resetKey
  }), [enabled, effectiveApiClient, effectiveSession, effectiveAuthProvider, resetKey]);
  // This token resets local controls without exposing session/auth objects to the page.
  const viewIdentity = useMemo(() => ({}), [owner]);
  const [requestState, setRequestState] = useState(() => ({ owner, request: INITIAL_TRANSACTION_REQUEST }));
  const request = requestState.owner === owner ? requestState.request : INITIAL_TRANSACTION_REQUEST;
  const identity = useMemo(() => ({ owner, request }), [owner, request]);
  type Identity = typeof identity;
  const [state, setState] = useState<StreamState<Identity>>({
    identity: null, page: INITIAL_TRANSACTION_PAGE, lastSuccessfulAt: null, status: "idle", error: null
  });
  const stateRef = useRef(state);
  const currentIdentityRef = useRef<Identity | null>(null);
  const activeRequestRef = useRef<{ identity: Identity; controller: AbortController; sequence: number } | null>(null);
  const requestSeqRef = useRef(0);
  const canRequest = Boolean(owner.enabled && owner.apiClient);

  const cancel = useCallback(() => {
    requestSeqRef.current += 1;
    activeRequestRef.current?.controller.abort();
    activeRequestRef.current = null;
  }, []);

  useLayoutEffect(() => {
    currentIdentityRef.current = identity;
    return () => {
      currentIdentityRef.current = null;
      cancel();
    };
  }, [cancel, identity]);

  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);

  const setRequest = useCallback((update: RequestUpdate) => {
    if (currentIdentityRef.current?.owner !== owner || !owner.enabled || !owner.apiClient) {
      return;
    }
    setRequestState((current) => {
      const previous = current.owner === owner ? current.request : INITIAL_TRANSACTION_REQUEST;
      const next = normalizeRequest(typeof update === "function" ? update(previous) : update);
      return current.owner === owner && sameRequest(previous, next) ? current : { owner, request: next };
    });
  }, [owner]);

  const refresh = useCallback(async ({ preserveCurrentPage = false, propagateError = false } = {}) => {
    const current = currentIdentityRef.current;
    const client = owner.apiClient;
    if (current?.owner !== owner || !owner.enabled || !client) {
      return null;
    }
    activeRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const sequence = ++requestSeqRef.current;
    activeRequestRef.current = { identity: current, controller, sequence };
    const previousState = stateRef.current;
    const canPreservePage = preserveCurrentPage && previousState.identity === current;
    const previousPage = canPreservePage ? previousState.page : INITIAL_TRANSACTION_PAGE;
    const isCurrent = () => currentIdentityRef.current === current
      && requestSeqRef.current === sequence && !controller.signal.aborted;
    setState({
      identity: current,
      page: previousPage,
      lastSuccessfulAt: canPreservePage ? previousState.lastSuccessfulAt : null,
      status: "loading",
      error: null,
      isStale: canPreservePage
    });
    try {
      const nextPage = await client.listScoredTransactions(current.request, { signal: controller.signal });
      if (!isCurrent()) {
        return null;
      }
      if (!validPage(nextPage, current.request)) {
        throw new Error("INVALID_SCORED_TRANSACTION_PAGE");
      }
      if (isOutOfRangePage(nextPage, current.request)) {
        setRequest({ ...current.request, page: 0 });
        return null;
      }
      setState({
        identity: current,
        page: nextPage,
        lastSuccessfulAt: new Date().toISOString(),
        status: "ready",
        error: null,
        isStale: false
      });
      return nextPage;
    } catch (apiError) {
      if (!isCurrent() || isAbortError(apiError)) {
        return null;
      }
      const fields = isRecord(apiError) ? apiError : undefined;
      const status = fields?.status;
      const transientFailure = status == null || status === 408 || status === 429
        || (typeof status === "number" && status >= 500);
      const retainValidatedPage = canPreservePage && transientFailure
        && fields?.message !== "INVALID_SCORED_TRANSACTION_PAGE";
      setState({
        identity: current,
        page: retainValidatedPage ? previousPage : INITIAL_TRANSACTION_PAGE,
        lastSuccessfulAt: retainValidatedPage ? previousState.lastSuccessfulAt : null,
        status: "failed",
        error: safeReadError(fields),
        isStale: retainValidatedPage
      });
      if (propagateError) {
        throw apiError;
      }
      return null;
    } finally {
      if (isCurrent()) {
        setState((previous) => previous.identity === current && previous.status === "loading"
          ? { ...previous, status: "idle" } : previous);
        if (activeRequestRef.current?.sequence === sequence) {
          activeRequestRef.current = null;
        }
      }
    }
  }, [owner, setRequest]);

  useEffect(() => {
    if (!canRequest) {
      setState({ identity, page: INITIAL_TRANSACTION_PAGE, lastSuccessfulAt: null, status: "idle", error: null });
    } else if (autoLoad && activeRequestRef.current?.identity !== identity) {
      void refresh();
    }
    return () => {
      if (activeRequestRef.current?.identity === identity) {
        cancel();
      }
    };
  }, [autoLoad, canRequest, cancel, identity, refresh]);

  const ownsState = state.identity === identity;
  return {
    page: ownsState && canRequest ? state.page : INITIAL_TRANSACTION_PAGE,
    lastSuccessfulAt: ownsState && canRequest ? state.lastSuccessfulAt : null,
    request,
    isLoading: canRequest && (!ownsState || state.status === "loading"),
    error: ownsState && canRequest ? state.error : null,
    isStale: ownsState && canRequest ? state.isStale === true : false,
    viewIdentity,
    setRequest,
    refresh,
    refreshForPolling: () => refresh({ preserveCurrentPage: true, propagateError: true })
  };
}

function normalizeRequest(value: RequestInput = {}) {
  return {
    page: Math.min(Math.max(Math.trunc(Number(value.page) || 0), 0), 1000),
    size: Math.min(Math.max(Math.trunc(Number(value.size) || 25), 1), 100),
    query: typeof value.query === "string" ? value.query.trim() : "",
    riskLevel: value.riskLevel || "ALL",
    status: value.status || value.classification || "ALL"
  };
}

function sameRequest(left: TransactionRequest, right: TransactionRequest): boolean {
  return left.page === right.page && left.size === right.size && left.query === right.query
    && left.riskLevel === right.riskLevel && left.status === right.status;
}

function validPage(value: unknown, request: TransactionRequest): value is ScoredTransactionPage {
  if (!isRecord(value)) {
    return false;
  }
  const offset = request.page * request.size;
  const filtered = Boolean(request.query)
    || request.riskLevel !== "ALL"
    || request.status !== "ALL";
  const capped = value.totalElementsCapped === true;
  if (!Array.isArray(value.content)
    || !Number.isSafeInteger(offset)
    || value.content.length > request.size
    || !Number.isSafeInteger(value.page) || value.page !== request.page
    || !Number.isSafeInteger(value.size) || value.size !== request.size
    || typeof value.totalElements !== "number" || !Number.isSafeInteger(value.totalElements) || value.totalElements < 0
    || typeof value.totalPages !== "number" || !Number.isSafeInteger(value.totalPages) || value.totalPages < 0
    || typeof value.totalElementsCapped !== "boolean"
    || (filtered && value.totalElements > 10_000)
    || (capped && (!filtered || value.totalElements !== 10_000))
    || (filtered && offset >= 10_000 && value.content.length > 0)
    || value.totalPages !== Math.ceil(value.totalElements / request.size)
    || (value.content.length > 0 && value.totalElements < offset + value.content.length)
    || !value.content.every(validRow)) {
    return false;
  }
  return true;
}

function isOutOfRangePage(value: ScoredTransactionPage, request: TransactionRequest): boolean {
  return request.page > 0
    && value.content.length === 0
    && request.page >= value.totalPages;
}

function validRow(row: unknown): row is ScoredTransactionRow {
  return isRecord(row)
    && typeof row.transactionId === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(row.transactionId)
    && optionalText(row.customerId)
    && validMerchantInfo(row.merchantInfo)
    && (row.riskLevel == null || RISK_LEVELS.some((level) => level === row.riskLevel))
    && (row.fraudScore == null || (
      typeof row.fraudScore === "number"
      && Number.isFinite(row.fraudScore)
      && row.fraudScore >= 0
      && row.fraudScore <= 1
    ))
    && (row.alertRecommended == null || typeof row.alertRecommended === "boolean")
    && (row.scoringOccurrenceToken == null
      || isScoringOccurrenceToken(row.scoringOccurrenceToken))
    && (row.scoredAt == null || isValidScoredTransactionTimestamp(row.scoredAt))
    && isValidMoneyResponse(row.transactionAmount);
}

function validMerchantInfo(value: unknown): value is MerchantInfo | null | undefined {
  if (value === undefined || value === null) {
    return true;
  }
  if (!isRecord(value)) {
    return false;
  }
  return Object.keys(value).every((key) => MERCHANT_KEYS.some((allowedKey) => key === allowedKey))
    && MERCHANT_KEYS.every((key) => optionalText(value[key]));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalText(value: unknown): value is string | null | undefined {
  return value == null || (typeof value === "string" && value.length <= 128
    && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(value));
}

function safeReadError(error?: Record<string, unknown>): StreamError {
  const result: StreamError = new Error(error?.message === "INVALID_SCORED_TRANSACTION_PAGE"
    ? "The scored transaction response is malformed."
    : "Scored transactions are temporarily unavailable.");
  if (typeof error?.status === "number" && Number.isInteger(error.status) && error.status >= 400 && error.status <= 599) {
    result.status = error.status;
  }
  if (error?.error === "session_expired" || error?.error === "auth_provider_error") {
    result.error = error.error;
  }
  return result;
}
