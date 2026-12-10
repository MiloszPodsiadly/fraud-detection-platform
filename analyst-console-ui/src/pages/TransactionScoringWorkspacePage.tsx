import { useState } from "react";
import type { ChangeEvent, HTMLAttributes } from "react";
import type { ReactNode } from "react";
import { EmptyState } from "../components/EmptyState.jsx";
import { ErrorState } from "../components/ErrorState.jsx";
import { LoadingPanel } from "../components/LoadingPanel.jsx";
import { PaginationControls } from "../components/PaginationControls.jsx";
import { TransactionMonitorTable } from "../components/TransactionMonitorTable.jsx";
import type { ScoredTransactionPage, TransactionRequest } from "../workspace/useScoredTransactionStream.jsx";
import type { WorkspaceRefreshCoordinatorState } from "../workspace/workspaceRefreshCoordinator.js";
import { formatTimestamp } from "../utils/intlFormatting.js";

const INITIAL_FILTER_REQUEST: TransactionRequest = {
  page: 0, size: 25, query: "", riskLevel: "ALL", status: "ALL"
};
const ALERT_RECOMMENDATION_FILTERS = [
  ["ALL", "All"],
  ["LEGITIMATE", "No review recommendation"],
  ["SUSPICIOUS", "Review recommended"]
] as const;
const RISK_LEVEL_FILTERS = ["ALL", "LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;

type EditableTransactionRequest = Pick<TransactionRequest, "query" | "riskLevel" | "status">;
type EditableTransactionRequestInput = Partial<TransactionRequest> & { classification?: string | null };
type TransactionDisplayPage = Omit<ScoredTransactionPage, "totalElementsCapped"> & { totalElementsCapped?: boolean };

interface TransactionFilterDraftState {
  request: TransactionRequest;
  viewIdentity: unknown;
  draft: EditableTransactionRequest;
  error: string | null;
}

interface TransactionScoringWorkspacePageProps {
  transactionPage: TransactionDisplayPage;
  transactionPageRequest?: TransactionRequest;
  isLoading: boolean;
  isStale?: boolean;
  error: unknown;
  onRetry?: () => void;
  liveUpdateControl?: ReactNode;
  liveUpdateState?: WorkspaceRefreshCoordinatorState;
  lastSuccessfulAt?: string | null;
  onTransactionFiltersChange?: (request: TransactionRequest) => void;
  onOpenTransaction?: (transactionId: string, scoringOccurrenceToken: string) => void;
  onTransactionPageChange: (page: number) => void;
  onTransactionPageSizeChange: (size: number) => void;
  canReadTransactions?: boolean;
  viewIdentity?: unknown;
  workspaceHeadingProps?: HTMLAttributes<HTMLHeadingElement>;
}

export function TransactionScoringWorkspacePage({
  transactionPage,
  transactionPageRequest = INITIAL_FILTER_REQUEST,
  isLoading,
  isStale = false,
  error,
  onRetry,
  liveUpdateControl,
  liveUpdateState,
  lastSuccessfulAt,
  onTransactionFiltersChange = () => {},
  onOpenTransaction,
  onTransactionPageChange,
  onTransactionPageSizeChange,
  canReadTransactions,
  viewIdentity,
  workspaceHeadingProps = {}
}: TransactionScoringWorkspacePageProps) {
  const canRead = canReadTransactions === true;
  const transactions = canRead && Array.isArray(transactionPage?.content) ? transactionPage.content : [];

  return (
    <section className="panel" id="transaction-stream" aria-labelledby="transaction-stream-title">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Monitor</p>
          <h2 id="transaction-stream-title" tabIndex={-1} {...workspaceHeadingProps}>Transaction scoring stream</h2>
          <p className="sectionCopy">
            Recent scored transactions include both legitimate traffic and suspicious cases.
          </p>
        </div>
        <div className="liveUpdateActions">
          {canRead && liveUpdateControl}
          <button className="secondaryButton" type="button" onClick={canRead ? onRetry : undefined} disabled={!canRead || isLoading}>
            Refresh
          </button>
        </div>
      </div>

      {canRead && (
        <dl className="transactionStreamContext" aria-label="Transaction stream context">
          <div>
            <dt>Last successful refresh</dt>
            <dd>{lastSuccessfulAt
              ? formatTimestamp(lastSuccessfulAt) ?? "Unavailable"
              : isLoading ? "Loading" : error ? "No successful refresh" : "Not yet loaded"}</dd>
          </div>
          <div>
            <dt>Automatic updates</dt>
            <dd>{liveUpdateLabel(liveUpdateState)}</dd>
          </div>
        </dl>
      )}

      {!canRead && (
        <EmptyState title="Transaction reads unavailable" message="Transaction read access is not available in this runtime." />
      )}
      {canRead && (
        <>
          <TransactionMonitorFilters
            request={transactionPageRequest}
            viewIdentity={viewIdentity}
            onApply={onTransactionFiltersChange}
          />
          {isLoading && <LoadingPanel label={isStale ? "Refreshing scored transactions; showing the last loaded results." : "Loading scored transactions..."} />}
          {!isLoading && error && transactions.length === 0 && <ErrorState error={error} onRetry={onRetry} />}
          {!isLoading && error && transactions.length > 0 && (
            <div className="formError" role="alert">
              <p>Refresh failed. Previously loaded results are shown and may be out of date.</p>
              <button className="secondaryButton compactButton" type="button" onClick={onRetry}>Retry refresh</button>
            </div>
          )}
          {!isLoading && !error && transactions.length === 0 && (
            <EmptyState
              title="No scored transactions match this view"
              message="Adjust filters or generate synthetic traffic to populate transaction monitoring."
            />
          )}
          {transactions.length > 0 && (
            <TransactionMonitorTable
              transactions={transactions}
              onOpenTransaction={onOpenTransaction}
            />
          )}
          {!isLoading && !error && transactionPage.page < transactionPage.totalPages
            && (transactionPage.totalPages > 1 || transactionPage.totalElements > 0) && (
              <PaginationControls
                page={transactionPage.page}
                size={transactionPage.size}
                totalPages={transactionPage.totalPages}
                totalElements={transactionPage.totalElements}
                totalElementsCapped={transactionPage.totalElementsCapped === true}
                label={transactionPage.totalElementsCapped === true
                  ? "filtered matches"
                  : hasAppliedTransactionFilters(transactionPageRequest) ? "filtered scored transactions" : "scored transactions"}
                totalLabel="total"
                onPageChange={onTransactionPageChange}
                onSizeChange={onTransactionPageSizeChange}
              />
          )}
        </>
      )}
    </section>
  );
}

function liveUpdateLabel(state?: WorkspaceRefreshCoordinatorState): string {
  if (!state) return "Not configured";
  if (state.halted) return "Stopped after a permanent response";
  if (state.paused) return "Paused by analyst";
  if (state.suspensionReason === "hidden") return "Paused while this tab is hidden";
  if (state.suspensionReason === "offline") return "Paused while offline";
  return "Active";
}

interface TransactionMonitorFiltersProps {
  request: TransactionRequest;
  viewIdentity: unknown;
  onApply: (request: TransactionRequest) => void;
}

function TransactionMonitorFilters({ request, viewIdentity, onApply }: TransactionMonitorFiltersProps) {
  const [draftState, setDraftState] = useState<TransactionFilterDraftState>(() => ({
    request, viewIdentity, draft: editableTransactionRequest(request), error: null
  }));
  const ownsDraft = draftState.request === request && draftState.viewIdentity === viewIdentity;
  const draft = ownsDraft ? draftState.draft : editableTransactionRequest(request);
  const validationError = ownsDraft ? draftState.error : null;
  const draftChanged = !sameTransactionRequest(draft, editableTransactionRequest(request));

  function updateField(field: keyof EditableTransactionRequest, value: string) {
    setDraftState({ request, viewIdentity, draft: { ...draft, [field]: value }, error: null });
  }

  function applyFilters() {
    const query = draft.query.trim();
    if (query && query.length < 3) {
      setDraftState({ request, viewIdentity, draft, error: "Use at least 3 characters or clear search." });
      return;
    }
    if (query.length > 128) {
      setDraftState({ request, viewIdentity, draft, error: "Search query must be 128 characters or less." });
      return;
    }
    onApply({
      ...request,
      ...draft,
      query,
      page: 0
    });
  }

  function resetFilters() {
    const nextRequest: EditableTransactionRequest = {
      query: "",
      riskLevel: "ALL",
      status: "ALL"
    };
    setDraftState({ request, viewIdentity, draft: nextRequest, error: null });
    onApply({
      ...request,
      ...nextRequest,
      page: 0
    });
  }

  return (
    <>
      <div className="filterBar">
        <label>
          Search
          <input
            value={draft.query}
            onChange={(event: ChangeEvent<HTMLInputElement>) => updateField("query", event.target.value)}
            placeholder="Transaction, customer, merchant, currency"
            maxLength={128}
          />
        </label>
        <label>
          Risk
          <select value={draft.riskLevel} onChange={(event: ChangeEvent<HTMLSelectElement>) => updateField("riskLevel", event.target.value)}>
            {RISK_LEVEL_FILTERS.map((riskLevel) => (
              <option key={riskLevel} value={riskLevel}>{riskLevel}</option>
            ))}
          </select>
        </label>
        <label>
          Alert recommendation
          <select value={draft.status} onChange={(event: ChangeEvent<HTMLSelectElement>) => updateField("status", event.target.value)}>
            {ALERT_RECOMMENDATION_FILTERS.map(([status, label]) => (
              <option key={status} value={status}>{label}</option>
            ))}
          </select>
        </label>
      </div>
      {validationError && <p className="formError">{validationError}</p>}
      <div className="workQueueToolbar transactionFilterToolbar" aria-label="Transaction scoring stream filter actions">
        <div className="workQueueChips">
          <span className="tag">Backend-filtered stream</span>
          {request.query ? <span className="tag">Search filter set</span> : <span className="tag">No search query</span>}
          {request.riskLevel && request.riskLevel !== "ALL" && <span className="tag">Risk: {request.riskLevel}</span>}
          {request.status && request.status !== "ALL" && (
            <span className="tag">Alert recommendation: {alertRecommendationFilterLabel(request.status)}</span>
          )}
        </div>
        <div className="workQueueToolbarActions">
          <button className="secondaryButton compactButton" type="button" onClick={applyFilters} disabled={!draftChanged}>
            Apply filters
          </button>
          <button className="secondaryButton compactButton" type="button" onClick={resetFilters} disabled={!draftChanged && !hasAppliedTransactionFilters(request)}>
            Reset filters
          </button>
        </div>
      </div>
    </>
  );
}

function editableTransactionRequest(request: EditableTransactionRequestInput = {}): EditableTransactionRequest {
  return {
    query: request.query || "",
    riskLevel: request.riskLevel || "ALL",
    status: request.status || request.classification || "ALL"
  };
}

function alertRecommendationFilterLabel(status: string): string {
  return ALERT_RECOMMENDATION_FILTERS.find(([value]) => value === status)?.[1] || status;
}

function sameTransactionRequest(left: EditableTransactionRequestInput, right: EditableTransactionRequestInput): boolean {
  return JSON.stringify(editableTransactionRequest(left)) === JSON.stringify(editableTransactionRequest(right));
}

function hasAppliedTransactionFilters(request: EditableTransactionRequestInput): boolean {
  const editable = editableTransactionRequest(request);
  return Boolean(editable.query.trim()) || editable.riskLevel !== "ALL" || editable.status !== "ALL";
}
