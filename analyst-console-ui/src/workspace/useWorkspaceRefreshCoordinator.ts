import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  WorkspaceRefreshCoordinator,
  type WorkspaceRefreshCoordinatorState
} from "./workspaceRefreshCoordinator.js";

interface UseWorkspaceRefreshCoordinatorOptions {
  enabled: boolean;
  scopeKey: string;
  intervalMs: number;
  refresh: () => Promise<unknown> | unknown;
  deferStart?: boolean;
}

const INITIAL_STATE: WorkspaceRefreshCoordinatorState = {
  paused: false,
  suspensionReason: null,
  newDataAvailable: false,
  halted: false,
  consecutiveFailures: 0,
  requestCount: 0,
  lastLatencyMs: null,
  lastCompletedAt: null,
  nextRefreshAt: null
};

export function useWorkspaceRefreshCoordinator({
  enabled, scopeKey, intervalMs, refresh, deferStart = false
}: UseWorkspaceRefreshCoordinatorOptions) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const scopeIdentity = useMemo(() => ({ enabled, scopeKey, intervalMs }), [enabled, intervalMs, scopeKey]);
  const currentScopeRef = useRef(scopeIdentity);
  currentScopeRef.current = scopeIdentity;
  const coordinatorRef = useRef<WorkspaceRefreshCoordinator | null>(null);
  const [state, setState] = useState(INITIAL_STATE);

  useEffect(() => {
    if (!enabled) {
      coordinatorRef.current = null;
      setState(INITIAL_STATE);
      return;
    }
    const coordinator = new WorkspaceRefreshCoordinator({
      intervalMs,
      refresh: () => refreshRef.current(),
      onStateChange: setState
    });
    coordinatorRef.current = coordinator;
    let startTimer: number | null = null;
    if (deferStart) {
      startTimer = window.setTimeout(() => {
        startTimer = null;
        coordinator.start();
      }, 0);
    } else {
      coordinator.start();
    }
    return () => {
      if (startTimer !== null) window.clearTimeout(startTimer);
      if (coordinatorRef.current === coordinator) {
        coordinatorRef.current = null;
      }
      coordinator.stop();
    };
  }, [enabled, intervalMs, scopeKey, deferStart]);

  const refreshNow = useCallback(() => {
    if (currentScopeRef.current !== scopeIdentity) {
      return;
    }
    void coordinatorRef.current?.refreshNow();
  }, [scopeIdentity]);
  const setPaused = useCallback((paused: boolean) => {
    if (currentScopeRef.current === scopeIdentity) {
      coordinatorRef.current?.setPaused(paused);
    }
  }, [scopeIdentity]);

  return { ...state, refreshNow, setPaused };
}
