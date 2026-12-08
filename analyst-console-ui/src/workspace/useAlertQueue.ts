import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";
import { useOptionalWorkspaceRuntime } from "./useWorkspaceRuntime.js";

type AlertApi = Pick<NonNullable<WorkspaceRuntime["apiClient"]>, "listAlerts">;
type AlertRequest = { page: number; size: number };
type AlertFilterInput = NonNullable<Parameters<AlertApi["listAlerts"]>[0]>;
type AlertQueueOwner = {
  enabled: boolean;
  apiClient: AlertApi | null | undefined;
  session: WorkspaceRuntime["session"];
  authProvider: WorkspaceRuntime["authProvider"];
  resetKey: string | undefined;
};
type AlertQueueIdentity = { owner: AlertQueueOwner; request: AlertRequest };
type AlertQueueState = { identity: AlertQueueIdentity | null; page: AlertPage } & (
  | { status: "idle" | "loading" | "ready" | "refreshing"; error: null }
  | { status: "failed"; error: AlertQueueError }
);

interface AlertQueueOptions {
  enabled?: boolean;
  autoLoad?: boolean;
  session?: WorkspaceRuntime["session"];
  authProvider?: WorkspaceRuntime["authProvider"];
  apiClient?: AlertApi | null;
}

export interface AlertSummary {
  alertId: string;
  transactionId?: string | null;
  customerId?: string | null;
  alertReason?: string | null;
  riskLevel?: string | null;
  alertStatus?: string | null;
  fraudScore?: number | null;
  alertTimestamp?: string | null;
}

interface AlertPage extends AlertRequest {
  content: AlertSummary[];
  totalElements: number;
  totalPages: number;
}

const INITIAL_ALERT_PAGE: AlertPage = {
  content: [],
  totalElements: 0,
  totalPages: 0,
  page: 0,
  size: 10
};
const INITIAL_ALERT_REQUEST = { page: 0, size: 10 };
const INVALID_ALERT_PAGE = "INVALID_ALERT_PAGE";
const ALERT_PAGE_UNAVAILABLE_MESSAGE = "Alerts are temporarily unavailable. Please retry.";
const ALERT_RISK_LEVELS = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
const ALERT_STATUSES = new Set(["OPEN", "IN_REVIEW", "ESCALATED", "RESOLVED", "CLOSED"]);
const ALERT_SECURITY_ERROR_CODES = new Set(["session_expired", "auth_provider_error"]);
const ALERT_SECURITY_REASONS = new Set([
  "insufficient_authority",
  "missing_credentials",
  "invalid_demo_auth",
  "invalid_jwt"
]);

export function useAlertQueue({ enabled = true, autoLoad = true, session, authProvider, apiClient }: AlertQueueOptions = {}) {
  const runtime = useOptionalWorkspaceRuntime();
  const effectiveApiClient = apiClient !== undefined ? apiClient : runtime?.apiClient;
  const effectiveSession = session !== undefined ? session : runtime?.session;
  const effectiveAuthProvider = authProvider !== undefined ? authProvider : runtime?.authProvider;
  const resetKey = runtime?.workspaceSessionResetKey;
  const owner = useMemo<AlertQueueOwner>(() => ({
    enabled: Boolean(enabled),
    apiClient: effectiveApiClient,
    session: effectiveSession,
    authProvider: effectiveAuthProvider,
    resetKey
  }), [authProvider, effectiveApiClient, effectiveAuthProvider, effectiveSession, enabled, resetKey, session]);
  const viewIdentity = useMemo(() => ({}), [owner]);
  const [requestState, setRequestState] = useState(() => ({ owner, request: INITIAL_ALERT_REQUEST }));
  const request = requestState.owner === owner ? requestState.request : INITIAL_ALERT_REQUEST;
  const identity = useMemo(() => ({ owner, request }), [owner, request]);
  const [state, setState] = useState<AlertQueueState>({
    identity: null,
    page: INITIAL_ALERT_PAGE,
    status: "idle",
    error: null
  });
  const currentIdentityRef = useRef<AlertQueueIdentity | null>(null);
  const activeRequestRef = useRef<{ identity: AlertQueueIdentity; controller: AbortController; sequence: number } | null>(null);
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

  const setRequest = useCallback((update: AlertFilterInput | ((previous: AlertRequest) => AlertFilterInput)) => {
    if (currentIdentityRef.current?.owner !== owner || !owner.enabled || !owner.apiClient) {
      return;
    }
    setRequestState((current) => {
      const previous = current.owner === owner ? current.request : INITIAL_ALERT_REQUEST;
      const next = normalizeRequest(typeof update === "function" ? update(previous) : update);
      return current.owner === owner && sameRequest(previous, next) ? current : { owner, request: next };
    });
  }, [owner]);

  const refresh = useCallback(async ({ propagateError = false }: { propagateError?: boolean } = {}) => {
    const current = currentIdentityRef.current;
    if (current?.owner !== owner || !owner.enabled || !owner.apiClient) {
      return null;
    }

    activeRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const sequence = ++requestSeqRef.current;
    activeRequestRef.current = { identity: current, controller, sequence };
    const isCurrent = () => currentIdentityRef.current === current
      && requestSeqRef.current === sequence
      && !controller.signal.aborted;
    setState((previous) => ({
      identity: current,
      page: previous.identity === current ? previous.page : INITIAL_ALERT_PAGE,
      status: previous.identity === current && (previous.status === "ready" || previous.status === "refreshing")
        ? "refreshing"
        : "loading",
      error: null
    }));

    try {
      const nextPage = await owner.apiClient.listAlerts(current.request, { signal: controller.signal });
      if (!isCurrent()) {
        return null;
      }
      if (!isValidAlertPage(nextPage, current.request)) {
        throw new Error(INVALID_ALERT_PAGE);
      }
      if (isOutOfRangeAlertPage(nextPage, current.request)) {
        setRequest({ page: 0, size: current.request.size });
        return null;
      }
      setState({ identity: current, page: nextPage, status: "ready", error: null });
      return nextPage;
    } catch (apiError) {
      if (!isCurrent() || isAbortError(apiError)) {
        return null;
      }
      setState({
        identity: current,
        page: INITIAL_ALERT_PAGE,
        status: "failed",
        error: new AlertQueueError(apiError)
      });
      if (propagateError) {
        throw apiError;
      }
      return null;
    } finally {
      if (isCurrent()) {
        setState((previous) => {
          if (previous.identity !== current || (previous.status !== "refreshing" && previous.status !== "loading")) {
            return previous;
          }
          return { ...previous, status: previous.status === "refreshing" ? "ready" : "idle" };
        });
        if (activeRequestRef.current?.sequence === sequence) {
          activeRequestRef.current = null;
        }
      }
    }
  }, [owner, setRequest]);

  useEffect(() => {
    if (!canRequest) {
      setState({ identity, page: INITIAL_ALERT_PAGE, status: "idle", error: null });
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
    page: ownsState && canRequest ? state.page : INITIAL_ALERT_PAGE,
    viewIdentity,
    request,
    isLoading: canRequest && (!ownsState || state.status === "loading" || state.status === "refreshing"),
    error: ownsState && canRequest ? state.error : null,
    hasLoaded: ownsState && canRequest && (state.status === "ready" || state.status === "refreshing"),
    setRequest,
    refresh,
    refreshForPolling: () => refresh({ propagateError: true })
  };
}

function normalizeRequest(value: AlertFilterInput = {}): AlertRequest {
  return {
    page: Math.min(Math.max(Math.trunc(Number(value.page) || 0), 0), 1000),
    size: Math.min(Math.max(Math.trunc(Number(value.size) || 10), 1), 100)
  };
}

function sameRequest(left: AlertRequest, right: AlertRequest) {
  return left.page === right.page && left.size === right.size;
}

function isValidAlertPage(value: unknown, request: AlertRequest): value is AlertPage {
  if (!isRecord(value) || !Array.isArray(value.content)) {
    return false;
  }
  const contentLength = value.content.length;
  const pageOffset = request.page * request.size;
  const pageEnd = pageOffset + contentLength;
  return contentLength <= request.size
    && value.content.every(isValidAlertSummary)
    && typeof value.totalElements === "number" && Number.isSafeInteger(value.totalElements) && value.totalElements >= 0
    && typeof value.totalPages === "number" && Number.isSafeInteger(value.totalPages) && value.totalPages >= 0
    && value.page === request.page
    && value.size === request.size
    && Number.isSafeInteger(pageOffset)
    && Number.isSafeInteger(pageEnd)
    && (contentLength === 0 || pageEnd <= value.totalElements)
    && value.totalPages === Math.ceil(value.totalElements / request.size)
    && (value.page < value.totalPages || value.content.length === 0);
}

function isOutOfRangeAlertPage(value: AlertPage, request: AlertRequest) {
  return request.page > 0
    && value.content.length === 0
    && request.page >= value.totalPages;
}

function isValidAlertSummary(value: unknown): value is AlertSummary {
  if (!isRecord(value) || typeof value.alertId !== "string" || !value.alertId.trim()) {
    return false;
  }

  return isOptionalString(value.transactionId)
    && isOptionalString(value.customerId)
    && isOptionalString(value.alertReason)
    && isOptionalEnum(value.riskLevel, ALERT_RISK_LEVELS)
    && isOptionalEnum(value.alertStatus, ALERT_STATUSES)
    && isOptionalFraudScore(value.fraudScore)
    && isOptionalAlertTimestamp(value.alertTimestamp);
}

function isOptionalString(value: unknown) {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalEnum(value: unknown, validValues: ReadonlySet<string>) {
  return value === undefined || value === null || (typeof value === "string" && validValues.has(value));
}

function isOptionalFraudScore(value: unknown) {
  return value === undefined || value === null
    || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1);
}

function isOptionalAlertTimestamp(value: unknown) {
  if (value === undefined || value === null) {
    return true;
  }
  if (typeof value !== "string") {
    return false;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) {
    return false;
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = Number(offsetHourText || 0);
  const offsetMinute = Number(offsetMinuteText || 0);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  return month >= 1 && month <= 12
    && day >= 1 && day <= (daysInMonth[month - 1] ?? 0)
    && hour <= 23 && minute <= 59 && second <= 59
    && offsetHour <= 18 && offsetMinute <= 59 && (offsetHour < 18 || offsetMinute === 0)
    && Number.isFinite(new Date(value).getTime());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

class AlertQueueError extends Error {
  declare status?: number;
  declare error?: string;
  declare details?: string[];

  constructor(apiError: unknown) {
    super(ALERT_PAGE_UNAVAILABLE_MESSAGE);
    if (!isRecord(apiError)) {
      return;
    }
    const { status, error, details } = apiError;
    if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
      this.status = status;
    }
    if (typeof error === "string" && ALERT_SECURITY_ERROR_CODES.has(error)) {
      this.error = error;
    }
    const safeReasons = Array.isArray(details)
      ? details.slice(0, 16).filter((detail: unknown): detail is string => typeof detail === "string"
        && detail.startsWith("reason:")
        && ALERT_SECURITY_REASONS.has(detail.slice("reason:".length))).slice(0, 4)
      : [];
    if (safeReasons.length > 0) {
      this.details = safeReasons;
    }
  }
}
