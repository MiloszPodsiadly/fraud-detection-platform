import type { ReactNode } from "react";
import { TransactionScoringWorkspaceContainer } from "./TransactionScoringWorkspaceContainer.jsx";
import { useScoredTransactionStream } from "./useScoredTransactionStream.js";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { LIVE_REFRESH_INTERVALS } from "./workspaceRefreshCoordinator.js";
import { useWorkspaceRefreshCoordinator } from "./useWorkspaceRefreshCoordinator.js";
import { createWorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import type { WorkspaceRoute } from "./WorkspaceRouteRegistry.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import type { TransactionRequest } from "./useScoredTransactionStream.js";

interface TransactionScoringWorkspaceRuntimeProps {
  route: WorkspaceRoute;
  sharedWorkspaceReadsEnabled: boolean;
  onOpenScoredTransaction: (transactionId: string, scoringOccurrenceToken: string) => void;
  children: (result: WorkspaceRuntimeResult) => ReactNode;
}

export function TransactionScoringWorkspaceRuntime({
  route,
  sharedWorkspaceReadsEnabled,
  onOpenScoredTransaction,
  children
}: TransactionScoringWorkspaceRuntimeProps) {
  const { apiClient, canReadTransactions, workspaceSessionResetKey } = useWorkspaceRuntime();
  const transactionStreamState = useScoredTransactionStream({
    enabled: sharedWorkspaceReadsEnabled && canReadTransactions === true,
    autoLoad: false
  });
  const liveRefresh = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && canReadTransactions === true,
    scopeKey: JSON.stringify([workspaceSessionResetKey, transactionStreamState.request]),
    intervalMs: LIVE_REFRESH_INTERVALS.transactions,
    refresh: transactionStreamState.refreshForPolling
  });

  function changeTransactionPage(page: number) {
    transactionStreamState.setRequest((current) => ({ ...current, page: Math.min(Math.max(Number(page) || 0, 0), 1000) }));
  }

  function changeTransactionPageSize(size: number) {
    transactionStreamState.setRequest((current) => ({ ...current, page: 0, size: Math.min(Math.max(Number(size) || 25, 1), 100) }));
  }

  function changeTransactionFilters(filters: TransactionRequest) {
    transactionStreamState.setRequest((current) => ({
      ...current,
      ...filters,
      page: 0
    }));
  }

  function refreshWorkspace() {
    void liveRefresh.refreshNow();
  }

  return children(createWorkspaceRuntimeResult({
    workspaceContent: (
      <TransactionScoringWorkspaceContainer
        headingLabel={route.heading.label}
        transactionStreamState={transactionStreamState}
        liveRefreshState={liveRefresh}
        onLiveUpdatePauseChange={liveRefresh.setPaused}
        onRetryWorkspace={refreshWorkspace}
        onFiltersChange={changeTransactionFilters}
        onOpenTransaction={onOpenScoredTransaction}
        onPageChange={changeTransactionPage}
        onPageSizeChange={changeTransactionPageSize}
        canReadTransactions={sharedWorkspaceReadsEnabled && apiClient ? canReadTransactions : undefined}
      />
    ),
    navigationState: {
      transactionPage: transactionStreamState.isLoading || transactionStreamState.error
        ? null
        : transactionStreamState.page
    },
    error: transactionStreamState.error,
    refreshWorkspace
  }));
}
