import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { useOptionalWorkspaceRuntime } from "../workspace/useWorkspaceRuntime.js";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.js";
import { validateTransactionRiskIntelligenceDetail } from "./transactionRiskIntelligenceValidation.js";
import type { ScoredTransactionDetail, TransactionDetailValidation } from "./transactionDetailContract.js";

type DetailClient = Pick<NonNullable<WorkspaceRuntime["apiClient"]>, "getScoredTransactionDetail">;

interface DetailOptions {
  transactionId?: string | null;
  expectedScoringOccurrenceToken?: string | null;
  enabled?: boolean;
  session?: WorkspaceRuntime["session"];
  authProvider?: WorkspaceRuntime["authProvider"];
  apiClient?: DetailClient | null;
}

type DetailState<Identity> = { identity: Identity | null } & (
  | { status: "idle" | "loading"; detail: null; error: null }
  | { status: "loaded"; detail: ScoredTransactionDetail; error: null }
  | { status: "failed"; detail: null; error: unknown }
);

class ScoredDetailValidationError extends Error {
  readonly code: string;

  constructor(code: string) {
    super("INVALID_TRANSACTION_RISK_INTELLIGENCE_RESPONSE");
    this.code = code;
  }
}

export function useScoredTransactionDetail({
  transactionId,
  expectedScoringOccurrenceToken,
  enabled = true,
  session,
  authProvider,
  apiClient
}: DetailOptions = {}) {
  const runtime = useOptionalWorkspaceRuntime();
  const effectiveApiClient = apiClient !== undefined ? apiClient : runtime?.apiClient;
  const effectiveSession = session !== undefined ? session : runtime?.session;
  const effectiveAuthProvider = authProvider !== undefined ? authProvider : runtime?.authProvider;
  const normalizedTransactionId = normalizeTransactionId(transactionId);
  const expectedToken = typeof expectedScoringOccurrenceToken === "string" ? expectedScoringOccurrenceToken : null;
  const requestIdentity = useMemo(() => ({
    transactionId: normalizedTransactionId,
    expectedScoringOccurrenceToken: expectedToken,
    enabled: Boolean(enabled),
    apiClient: effectiveApiClient,
    session: effectiveSession,
    authProvider: effectiveAuthProvider
  }), [
    effectiveApiClient,
    effectiveAuthProvider,
    effectiveSession,
    enabled,
    expectedToken,
    normalizedTransactionId
  ]);
  type RequestIdentity = typeof requestIdentity;
  const [requestState, setRequestState] = useState<DetailState<RequestIdentity>>({
    identity: null,
    detail: null,
    status: "idle",
    error: null
  });
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestIdentityRef = useRef(requestIdentity);

  useLayoutEffect(() => {
    requestIdentityRef.current = requestIdentity;
  }, [requestIdentity]);

  const clear = useCallback((identity: RequestIdentity) => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    requestSeqRef.current += 1;
    setRequestState({ identity, detail: null, status: "idle", error: null });
  }, []);

  const canRequest = Boolean(
    requestIdentity.enabled
    && requestIdentity.apiClient
    && requestIdentity.transactionId
  );

  const load = useCallback(async () => {
    const identity = requestIdentity;
    if (requestIdentityRef.current !== identity) {
      return null;
    }
    const client = identity.apiClient;
    if (!canRequest || !client) {
      clear(identity);
      return null;
    }

    abortControllerRef.current?.abort();
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setRequestState({ identity, detail: null, status: "loading", error: null });

    try {
      const nextDetail = await client.getScoredTransactionDetail(identity.transactionId, {
        signal: abortController.signal
      });
      if (requestSeqRef.current !== requestSeq || requestIdentityRef.current !== identity) {
        return null;
      }
      const validation = validateDetailForRequest(nextDetail, identity);
      if (!validation.valid) {
        const error = new ScoredDetailValidationError(validation.reason);
        setRequestState({ identity, detail: null, status: "failed", error });
        return null;
      }
      setRequestState({ identity, detail: validation.detail, status: "loaded", error: null });
      return validation.detail;
    } catch (apiError) {
      if (
        requestSeqRef.current !== requestSeq
        || requestIdentityRef.current !== identity
        || isAbortError(apiError)
      ) {
        return null;
      }
      setRequestState({ identity, detail: null, status: "failed", error: apiError });
      return null;
    } finally {
      if (requestSeqRef.current === requestSeq && requestIdentityRef.current === identity) {
        setRequestState((current) => current.identity === identity && current.status === "loading"
          ? { ...current, status: "idle" }
          : current);
        if (abortControllerRef.current === abortController) {
          abortControllerRef.current = null;
        }
      }
    }
  }, [canRequest, clear, requestIdentity]);

  useEffect(() => {
    if (!canRequest) {
      clear(requestIdentity);
      return;
    }
    void load();
  }, [canRequest, clear, load, requestIdentity]);

  useEffect(() => () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    requestSeqRef.current += 1;
  }, []);

  const ownsCurrentRequest = requestState.identity === requestIdentity;
  return {
    detail: ownsCurrentRequest ? requestState.detail : null,
    isLoading: canRequest && (!ownsCurrentRequest || requestState.status === "loading"),
    error: ownsCurrentRequest ? requestState.error : null,
    refresh: load
  };
}

function validateDetailForRequest(
  value: unknown,
  { transactionId, expectedScoringOccurrenceToken }: {
    transactionId: string;
    expectedScoringOccurrenceToken: string | null;
  }
): TransactionDetailValidation {
  const validation = validateTransactionRiskIntelligenceDetail(value);
  if (!validation.valid) {
    return validation;
  }
  if (normalizeTransactionId(validation.detail.transactionId) !== transactionId) {
    return { valid: false, reason: "TRANSACTION_ID_MISMATCH" };
  }
  if (expectedScoringOccurrenceToken !== null && validation.detail.scoringOccurrenceToken !== expectedScoringOccurrenceToken) {
    return { valid: false, reason: "SCORING_OCCURRENCE_CHANGED" };
  }
  return validation;
}

function normalizeTransactionId(transactionId: unknown): string {
  return transactionId === null || transactionId === undefined ? "" : String(transactionId).trim();
}
