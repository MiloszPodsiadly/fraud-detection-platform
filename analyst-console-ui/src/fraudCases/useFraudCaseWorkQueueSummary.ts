import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { useFraudCaseReadOwner } from "./useFraudCaseReadOwner.js";
import type { FraudCaseReadOptions } from "./useFraudCaseReadOwner.js";
import { EMPTY_WORK_QUEUE_SUMMARY, parseWorkQueueSummary } from "./workQueueContracts.js";
import type { WorkQueueSummary } from "./workQueueContracts.js";

type SummaryOwner = ReturnType<typeof useFraudCaseReadOwner<"getFraudCaseWorkQueueSummary">>;
type SummaryState = { summary: WorkQueueSummary; hasLoaded: boolean } & (
  | { status: "idle" | "loading" | "ready"; error: null }
  | { status: "failed"; error: unknown }
);
const INITIAL_READ = { summary: EMPTY_WORK_QUEUE_SUMMARY, hasLoaded: false, status: "idle", error: null } as const;

export function useFraudCaseWorkQueueSummary(options: FraudCaseReadOptions<"getFraudCaseWorkQueueSummary"> = {}) {
  const owner = useFraudCaseReadOwner("getFraudCaseWorkQueueSummary", options);
  const [state, setState] = useState<{ owner: SummaryOwner; read: SummaryState }>(
    () => ({ owner, read: INITIAL_READ })
  );
  const activeOwner = useRef<SummaryOwner | null>(null);
  const pendingRequest = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    activeOwner.current = owner;
    return () => {
      activeOwner.current = null;
      pendingRequest.current?.abort();
      pendingRequest.current = null;
    };
  }, [owner]);

  const loadSummary = useCallback(async () => {
    if (activeOwner.current !== owner || !owner.active || !owner.client) {
      return;
    }

    pendingRequest.current?.abort();
    const controller = new AbortController();
    pendingRequest.current = controller;
    const isCurrent = () => activeOwner.current === owner && pendingRequest.current === controller
      && !controller.signal.aborted;
    setState((current) => ({
      owner,
      read: { ...(current.owner === owner ? current.read : INITIAL_READ), status: "loading", error: null }
    }));

    try {
      const payload = await owner.client.getFraudCaseWorkQueueSummary({ signal: controller.signal });
      if (!isCurrent()) {
        return;
      }
      const summary = parseWorkQueueSummary(payload);
      if (!summary) {
        throw new Error("The fraud case summary response is malformed.");
      }
      setState({ owner, read: { summary, hasLoaded: true, status: "ready", error: null } });
    } catch (error) {
      if (!isCurrent() || isAbortError(error)) {
        return;
      }
      setState((current) => ({
        owner,
        read: { ...(current.owner === owner ? current.read : INITIAL_READ), status: "failed", error }
      }));
    } finally {
      if (isCurrent()) {
        pendingRequest.current = null;
        setState((current) => current.owner === owner && current.read.status === "loading"
          ? { owner, read: { ...current.read, status: "idle" } } : current);
      }
    }
  }, [owner]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const current = state.owner === owner ? state.read : INITIAL_READ;
  return {
    summary: current.summary,
    hasLoaded: current.hasLoaded,
    isLoading: owner.active && (state.owner !== owner || current.status === "loading"),
    error: current.error,
    retry: loadSummary
  };
}
