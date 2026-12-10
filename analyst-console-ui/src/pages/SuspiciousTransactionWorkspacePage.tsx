import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import type { HTMLAttributes, ReactNode } from "react";
import { EmptyState } from "../components/EmptyState.jsx";
import { ErrorState } from "../components/ErrorState.jsx";
import { LoadingPanel } from "../components/LoadingPanel.jsx";
import { RiskBadge } from "../components/RiskBadge.jsx";
import { AccessDeniedPanel } from "../components/SecurityStatePanels.jsx";
import { formatDateTime, formatScore } from "../utils/format.js";
import type { useSuspiciousTransactionReadView } from "../workspace/useSuspiciousTransactionReadView.js";
import type { SuspiciousTransactionReadFilters } from "../workspace/useSuspiciousTransactionReadView.js";
import type { SuspiciousTransaction } from "../workspace/suspiciousTransactionContracts.js";

type SuspiciousTransactionReadView = ReturnType<typeof useSuspiciousTransactionReadView>;
const SUSPICIOUS_STATUSES = [["NEW", "New signal"], ["ALERT_CREATED", "Alert created"]] as const;
const RISK_LEVELS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
const EMPTY_FILTERS: SuspiciousTransactionReadFilters = { status: null, riskLevel: null, customerId: "", linkedAlertId: "" };

interface SuspiciousTransactionWorkspacePageProps {
  readViewState: SuspiciousTransactionReadView;
  canReadSuspiciousTransactions?: boolean;
  canReadAlerts?: boolean;
  selectedSuspiciousTransactionId?: string | null;
  onOpenSuspiciousTransaction: (suspiciousTransactionId: string) => void;
  onOpenSuspiciousLinkedAlertContext?: (suspiciousTransactionId: string) => void;
  onCloseSuspiciousTransaction: () => void;
  workspaceHeadingProps?: HTMLAttributes<HTMLHeadingElement>;
}

export function SuspiciousTransactionWorkspacePage({
  readViewState,
  canReadSuspiciousTransactions,
  canReadAlerts,
  selectedSuspiciousTransactionId,
  onOpenSuspiciousTransaction,
  onOpenSuspiciousLinkedAlertContext,
  onCloseSuspiciousTransaction,
  workspaceHeadingProps = {}
}: SuspiciousTransactionWorkspacePageProps) {
  if (canReadSuspiciousTransactions === false) {
    return <AccessDeniedPanel />;
  }

  if (selectedSuspiciousTransactionId) {
    return (
      <SuspiciousTransactionDetailView
        readViewState={readViewState}
        canReadAlerts={canReadAlerts}
        onOpenSuspiciousLinkedAlertContext={onOpenSuspiciousLinkedAlertContext}
        onBack={onCloseSuspiciousTransaction}
      />
    );
  }

  return (
    <SuspiciousTransactionListView
      readViewState={readViewState}
      onOpenSuspiciousTransaction={onOpenSuspiciousTransaction}
      workspaceHeadingProps={workspaceHeadingProps}
    />
  );
}

interface SuspiciousTransactionListViewProps {
  readViewState: SuspiciousTransactionReadView;
  onOpenSuspiciousTransaction: (suspiciousTransactionId: string) => void;
  workspaceHeadingProps: HTMLAttributes<HTMLHeadingElement>;
}

function SuspiciousTransactionListView({
  readViewState,
  onOpenSuspiciousTransaction,
  workspaceHeadingProps
}: SuspiciousTransactionListViewProps) {
  const {
    items,
    slice,
    filters,
    filterIdentity,
    setFilters,
    isLoadingList,
    listError,
    refreshList,
    loadNext
  } = readViewState;
  const [draftState, setDraftState] = useState<{ identity: unknown; filters: SuspiciousTransactionReadFilters }>(
    () => ({ identity: filterIdentity, filters })
  );
  const ownsDraft = draftState.identity === filterIdentity;
  const draft = ownsDraft ? draftState.filters : filters;
  const hasFilterChanges = !sameFilters(draft, filters);
  const hasAppliedFilters = Boolean(filters.status || filters.riskLevel || filters.customerId || filters.linkedAlertId);

  function updateDraft(field: keyof SuspiciousTransactionReadFilters, value: string) {
    setDraftState({ identity: filterIdentity, filters: normalizeDraft({ ...draft, [field]: value }) });
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters(normalizeDraft(draft));
  }

  function resetFilters() {
    setFilters(EMPTY_FILTERS);
    setDraftState({ identity: filterIdentity, filters: EMPTY_FILTERS });
  }

  return (
    <section className="panel" id="suspicious-transaction-read-view" aria-labelledby="suspicious-transaction-title">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Internal read view</p>
          <h2 id="suspicious-transaction-title" tabIndex={-1} {...workspaceHeadingProps}>Suspicious transaction signals</h2>
          <p className="sectionCopy">
            System-detected suspicious signal. Not confirmed fraud. Not an analyst decision. Not a final outcome.
          </p>
        </div>
        <button className="secondaryButton" type="button" onClick={refreshList}>
          Refresh
        </button>
      </div>

      <form className="filterBar suspiciousTransactionFilters" onSubmit={applyFilters} aria-label="Filter suspicious transaction signals">
        <label>
          Signal status
          <select value={draft.status || "ALL"} onChange={(event: ChangeEvent<HTMLSelectElement>) => updateDraft("status", event.target.value)}>
            <option value="ALL">All statuses</option>
            {SUSPICIOUS_STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>
          Risk
          <select value={draft.riskLevel || "ALL"} onChange={(event: ChangeEvent<HTMLSelectElement>) => updateDraft("riskLevel", event.target.value)}>
            <option value="ALL">All risk levels</option>
            {RISK_LEVELS.map((riskLevel) => <option key={riskLevel} value={riskLevel}>{riskLevel}</option>)}
          </select>
        </label>
        <label>
          Customer ID
          <input
            value={draft.customerId}
            onChange={(event: ChangeEvent<HTMLInputElement>) => updateDraft("customerId", event.target.value)}
            maxLength={128}
            autoComplete="off"
          />
        </label>
        <label>
          Linked alert ID
          <input
            value={draft.linkedAlertId}
            onChange={(event: ChangeEvent<HTMLInputElement>) => updateDraft("linkedAlertId", event.target.value)}
            maxLength={128}
            autoComplete="off"
          />
        </label>
        <div className="workQueueToolbarActions">
          <button className="secondaryButton compactButton" type="submit" disabled={!hasFilterChanges || isLoadingList}>Apply filters</button>
          <button className="secondaryButton compactButton" type="button" onClick={resetFilters} disabled={!hasAppliedFilters && !hasFilterChanges}>Reset</button>
        </div>
      </form>

      <div className="workQueueToolbar suspiciousTransactionToolbar" aria-label="Suspicious transaction read semantics">
        <div className="workQueueChips">
          <span className="tag">Read-only</span>
          <span className="tag">Server-filtered cursor pagination</span>
          <span className="tag">Evidence metadata only</span>
          <span className="tag">Backend authorization authoritative</span>
          {filters.status && <span className="tag">Status: {filters.status}</span>}
          {filters.riskLevel && <span className="tag">Risk: {filters.riskLevel}</span>}
          {filters.customerId && <span className="tag">Customer filter active</span>}
          {filters.linkedAlertId && <span className="tag">Linked alert filter active</span>}
        </div>
      </div>

      {isLoadingList && items.length === 0 && <LoadingPanel label="Loading suspicious transaction signals..." />}
      {!isLoadingList && listError && <ErrorState error={listError} onRetry={refreshList} />}
      {!isLoadingList && !listError && items.length === 0 && (
        <EmptyState
          title="No suspicious transaction signals loaded"
          message={hasAppliedFilters
            ? "No system-detected suspicious signals match the current server filters."
            : "The current cursor slice contains no system-detected suspicious signals."}
        />
      )}
      {!listError && items.length > 0 && (
        <>
          <SuspiciousTransactionTable
            items={items}
            onOpenSuspiciousTransaction={onOpenSuspiciousTransaction}
          />
          <div className="workQueueFooter suspiciousTransactionFooter">
            <span>Loaded signals in this view: {items.length}</span>
            <button
              className="secondaryButton compactButton"
              type="button"
              onClick={loadNext}
              disabled={isLoadingList || !slice.hasNext}
            >
              {slice.hasNext ? "Load next" : "No more cursor slices"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

interface SuspiciousTransactionTableProps {
  items: readonly SuspiciousTransaction[];
  onOpenSuspiciousTransaction: (suspiciousTransactionId: string) => void;
}

function SuspiciousTransactionTable({ items, onOpenSuspiciousTransaction }: SuspiciousTransactionTableProps) {
  return (
    <div className="tableWrap">
      <table className="alertTable suspiciousTransactionTable">
        <thead>
          <tr>
            <th>Risk</th>
            <th>Suspicious signal</th>
            <th>Customer</th>
            <th>Evidence metadata</th>
            <th>Status</th>
            <th>Detected</th>
            <th className="numericCell">Score</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.suspiciousTransactionId}>
              <td><RiskBadge riskLevel={item.riskLevel} /></td>
              <td>
                <strong>{item.suspiciousTransactionId}</strong>
                <span>{item.transactionId || "Transaction not supplied"}</span>
              </td>
              <td>
                <strong>{item.customerId || "Not supplied"}</strong>
                <span>{item.accountId || "Account not supplied"}</span>
              </td>
              <td>
                <strong>{item.evidenceStatus || "Not supplied"}</strong>
                <span>{evidenceMetadataSummary(item)}</span>
              </td>
              <td><span className="statusPill">{item.status || "UNKNOWN"}</span></td>
              <td>{formatDateTime(item.detectedAt)}</td>
              <td className="numericCell">{formatScore(item.riskScore)}</td>
              <td>
                <button
                  className="secondaryButton compactButton"
                  type="button"
                  onClick={() => onOpenSuspiciousTransaction(item.suspiciousTransactionId)}
                >
                  View
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface SuspiciousTransactionDetailViewProps {
  readViewState: SuspiciousTransactionReadView;
  canReadAlerts?: boolean;
  onOpenSuspiciousLinkedAlertContext?: (suspiciousTransactionId: string) => void;
  onBack: () => void;
}

function SuspiciousTransactionDetailView({ readViewState, canReadAlerts, onOpenSuspiciousLinkedAlertContext, onBack }: SuspiciousTransactionDetailViewProps) {
  const {
    detail,
    isLoadingDetail,
    detailError,
    refreshDetail
  } = readViewState;

  return (
    <section className="panel suspiciousTransactionDetail" aria-labelledby="suspicious-transaction-detail-title">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Internal read view</p>
          <h2 id="suspicious-transaction-detail-title">Suspicious transaction signal detail</h2>
          <p className="sectionCopy">
            System-detected suspicious signal. Not confirmed fraud. Not an analyst decision. Not a final outcome.
          </p>
        </div>
        <div className="workQueueToolbarActions">
          <button className="secondaryButton compactButton" type="button" onClick={onBack}>
            Back
          </button>
          <button className="secondaryButton compactButton" type="button" onClick={refreshDetail}>
            Refresh
          </button>
        </div>
      </div>

      {isLoadingDetail && <LoadingPanel label="Loading suspicious transaction detail..." />}
      {!isLoadingDetail && detailError && <ErrorState error={detailError} onRetry={refreshDetail} />}
      {!isLoadingDetail && !detailError && detail && (
        <>
          <div className="workQueueToolbar suspiciousTransactionToolbar" aria-label="Suspicious transaction detail semantics">
            <div className="workQueueChips">
              <span className="tag">Read-only</span>
              <span className="tag">Reference view</span>
              <span className="tag">No analyst workflow</span>
              <span className="tag">No case lifecycle mutation</span>
            </div>
          </div>
          <div className="summaryGrid suspiciousTransactionSummary">
            <SummaryCard label="Risk" value={detail.riskLevel || "UNKNOWN"} helper={`Score ${formatScore(detail.riskScore)}`} />
            <SummaryCard label="Status" value={detail.status || "UNKNOWN"} helper="Read-model status only" />
            <SummaryCard label="Detected" value={formatDateTime(detail.detectedAt)} helper="System detection time" />
            <SummaryCard label="Evidence" value={detail.evidenceStatus || "Not supplied"} helper={evidenceMetadataSummary(detail)} />
          </div>
          <div className="detailGrid">
            <FieldGroup title="Identifiers">
              <Field label="Suspicious transaction ID" value={detail.suspiciousTransactionId} />
              <Field label="Transaction ID" value={detail.transactionId} />
              <Field label="Source event ID" value={detail.sourceEventId} />
              <Field label="Correlation ID" value={detail.correlationId} />
              <Field label="Customer ID" value={detail.customerId} />
              <Field label="Account ID" value={detail.accountId} />
              <Field label="Linked alert ID" value={detail.linkedAlertId || "None"} />
              <LinkedAlertContext
                linkedAlertId={detail.linkedAlertId}
                suspiciousTransactionId={detail.suspiciousTransactionId}
                canReadAlerts={canReadAlerts}
                onOpenSuspiciousLinkedAlertContext={onOpenSuspiciousLinkedAlertContext}
              />
            </FieldGroup>
            <FieldGroup title="Scoring metadata">
              <Field label="Detection source" value={detail.detectionSource} />
              <Field label="Score decision ID" value={detail.scoreDecisionId} />
              <Field label="Scoring strategy" value={detail.scoringStrategy} />
              <Field label="Model name" value={detail.modelName} />
              <Field label="Model version" value={detail.modelVersion} />
            </FieldGroup>
            <FieldGroup title="Evidence metadata">
              <Field label="Evidence status" value={detail.evidenceStatus} />
              <Field label="Evidence projection state" value={detail.evidenceProjectionState} />
              <Field label="Evidence item count" value={detail.evidenceSnapshotItemCount} />
              <Field label="Reason-code metadata" value={reasonCodes(detail.reasonCodes)} />
            </FieldGroup>
            <FieldGroup title="Read-model timestamps">
              <Field label="Created" value={formatDateTime(detail.createdAt)} />
              <Field label="Updated" value={formatDateTime(detail.updatedAt)} />
            </FieldGroup>
          </div>
        </>
      )}
    </section>
  );
}

interface LinkedAlertContextProps {
  linkedAlertId?: string | null;
  suspiciousTransactionId: string;
  canReadAlerts?: boolean;
  onOpenSuspiciousLinkedAlertContext?: (suspiciousTransactionId: string) => void;
}

function LinkedAlertContext({ linkedAlertId, suspiciousTransactionId, canReadAlerts, onOpenSuspiciousLinkedAlertContext }: LinkedAlertContextProps) {
  const normalizedLinkedAlertId = typeof linkedAlertId === "string" ? linkedAlertId.trim() : "";
  const normalizedSuspiciousTransactionId = typeof suspiciousTransactionId === "string" ? suspiciousTransactionId.trim() : "";
  if (!normalizedLinkedAlertId) {
    return (
      <>
        <dt>Alert context</dt>
        <dd>No linked alert</dd>
      </>
    );
  }
  if (!normalizedSuspiciousTransactionId) {
    return (
      <>
        <dt>Alert context</dt>
        <dd>Linked alert context requires a source suspicious transaction.</dd>
      </>
    );
  }
  if (canReadAlerts !== true) {
    return (
      <>
        <dt>Alert context</dt>
        <dd>Alert detail requires alert read access</dd>
      </>
    );
  }
  return (
    <>
      <dt>Alert context</dt>
      <dd>
        <button
          className="secondaryButton compactButton"
          type="button"
          onClick={() => onOpenSuspiciousLinkedAlertContext?.(normalizedSuspiciousTransactionId)}
        >
          View alert context
        </button>
      </dd>
    </>
  );
}

interface SummaryCardProps {
  label: string;
  value: ReactNode;
  helper: ReactNode;
}

function SummaryCard({ label, value, helper }: SummaryCardProps) {
  return (
    <div className="metricCard">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{helper}</small>
    </div>
  );
}

interface FieldGroupProps {
  title: string;
  children: ReactNode;
}

function FieldGroup({ title, children }: FieldGroupProps) {
  return (
    <section className="detailSection">
      <h3>{title}</h3>
      <dl>{children}</dl>
    </section>
  );
}

interface FieldProps {
  label: string;
  value: unknown;
}

function Field({ label, value }: FieldProps) {
  const displayValue = value === null || value === undefined || value === "" ? "Not supplied" : String(value);
  return (
    <>
      <dt>{label}</dt>
      <dd>{displayValue}</dd>
    </>
  );
}

function evidenceMetadataSummary(item: SuspiciousTransaction): string {
  const count = item.evidenceSnapshotItemCount;
  const projection = item.evidenceProjectionState || "projection state not supplied";
  return `${count ?? "No"} evidence metadata item${count === 1 ? "" : "s"}; ${projection}`;
}

function reasonCodes(codes: readonly string[] | null | undefined): string {
  return Array.isArray(codes) && codes.length > 0 ? codes.join(", ") : "None supplied";
}

function normalizeDraft(value: SuspiciousTransactionReadFilters): SuspiciousTransactionReadFilters {
  return {
    status: SUSPICIOUS_STATUSES.some(([status]) => status === value.status) ? value.status : null,
    riskLevel: RISK_LEVELS.some((riskLevel) => riskLevel === value.riskLevel) ? value.riskLevel : null,
    customerId: typeof value.customerId === "string" ? value.customerId.trim().slice(0, 128) : "",
    linkedAlertId: typeof value.linkedAlertId === "string" ? value.linkedAlertId.trim().slice(0, 128) : ""
  };
}

function sameFilters(left: SuspiciousTransactionReadFilters, right: SuspiciousTransactionReadFilters): boolean {
  const normalizedLeft = normalizeDraft(left);
  const normalizedRight = normalizeDraft(right);
  return normalizedLeft.status === normalizedRight.status
    && normalizedLeft.riskLevel === normalizedRight.riskLevel
    && normalizedLeft.customerId === normalizedRight.customerId
    && normalizedLeft.linkedAlertId === normalizedRight.linkedAlertId;
}
