import type { ComponentProps } from "react";
import { TransactionScoringWorkspacePage } from "../pages/TransactionScoringWorkspacePage.jsx";
import type { useScoredTransactionStream } from "./useScoredTransactionStream.js";
import { WorkspaceLiveUpdateControl } from "./WorkspaceLiveUpdateControl.js";
import type { WorkspaceRefreshCoordinatorState } from "./workspaceRefreshCoordinator.js";

type ScoringPageProps = ComponentProps<typeof TransactionScoringWorkspacePage>;

interface TransactionScoringWorkspaceContainerProps {
  headingLabel?: string;
  transactionStreamState: ReturnType<typeof useScoredTransactionStream>;
  liveRefreshState?: WorkspaceRefreshCoordinatorState;
  onLiveUpdatePauseChange?: (paused: boolean) => void;
  onRetryWorkspace?: ScoringPageProps["onRetry"];
  onFiltersChange?: ScoringPageProps["onTransactionFiltersChange"];
  onOpenTransaction?: ScoringPageProps["onOpenTransaction"];
  onPageChange: ScoringPageProps["onTransactionPageChange"];
  onPageSizeChange: ScoringPageProps["onTransactionPageSizeChange"];
  canReadTransactions?: boolean;
}

export function TransactionScoringWorkspaceContainer({
  headingLabel = "Transaction scoring stream",
  transactionStreamState,
  liveRefreshState,
  onLiveUpdatePauseChange,
  onRetryWorkspace,
  onFiltersChange,
  onOpenTransaction,
  onPageChange,
  onPageSizeChange,
  canReadTransactions
}: TransactionScoringWorkspaceContainerProps) {
  return (
    <TransactionScoringWorkspacePage
      transactionPage={transactionStreamState.page}
      transactionPageRequest={transactionStreamState.request}
      isLoading={transactionStreamState.isLoading}
      isStale={transactionStreamState.isStale}
      lastSuccessfulAt={transactionStreamState.lastSuccessfulAt}
      error={transactionStreamState.error}
      onRetry={onRetryWorkspace}
      liveUpdateControl={liveRefreshState && onLiveUpdatePauseChange
        ? <WorkspaceLiveUpdateControl state={liveRefreshState} onPauseChange={onLiveUpdatePauseChange} />
        : null}
      liveUpdateState={liveRefreshState}
      onTransactionFiltersChange={onFiltersChange}
      onOpenTransaction={onOpenTransaction}
      onTransactionPageChange={onPageChange}
      onTransactionPageSizeChange={onPageSizeChange}
      canReadTransactions={canReadTransactions}
      viewIdentity={transactionStreamState.viewIdentity}
      workspaceHeadingProps={workspaceHeadingProps(headingLabel)}
    />
  );
}

function workspaceHeadingProps(label: string) {
  return {
    tabIndex: -1,
    "data-workspace-heading": "",
    "data-workspace-label": label
  };
}
