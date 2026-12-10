import { useEffect, useMemo, useRef, useState } from "react";
import {
  dedupeByCaseId,
  DEFAULT_FRAUD_CASE_WORK_QUEUE_SORT,
  FRAUD_CASE_WORK_QUEUE_SORT_OPTIONS,
  initialFraudCaseWorkQueueRequest,
  isInvalidWorkQueueCursorError
} from "../fraudCases/workQueueState.js";
import type { WorkQueue, WorkQueueRequest } from "../fraudCases/workQueueState.js";
import type { WorkQueueSummary } from "../fraudCases/workQueueContracts.js";
import type { HTMLAttributes } from "react";
import { formatCount, formatTimestamp } from "../utils/intlFormatting.js";
import { WorkQueueActiveChips } from "./fraudCaseWorkQueue/WorkQueueActiveChips.jsx";
import { WorkQueueCards } from "./fraudCaseWorkQueue/WorkQueueCards.jsx";
import { WorkQueueErrorPanel } from "./fraudCaseWorkQueue/WorkQueueErrorPanel.jsx";
import { WorkQueueFilters } from "./fraudCaseWorkQueue/WorkQueueFilters.jsx";
import { WorkQueueFooter } from "./fraudCaseWorkQueue/WorkQueueFooter.jsx";
import { WorkQueueStatusStats } from "./fraudCaseWorkQueue/WorkQueueStatusStats.jsx";
import { WorkQueueTable } from "./fraudCaseWorkQueue/WorkQueueTable.jsx";

interface FraudCaseWorkQueuePanelProps {
  summary: WorkQueueSummary;
  hasSummary: boolean;
  summaryLoading: boolean;
  summaryError: unknown;
  onRetrySummary: () => void;
  queue: WorkQueue;
  request: WorkQueueRequest;
  draftRequest: WorkQueueRequest;
  isLoading: boolean;
  error: unknown;
  warning: { type: string } | null;
  validationError: string | null;
  lastRefreshedAt: string | null;
  onDraftChange: <K extends Exclude<keyof WorkQueueRequest, "cursor">>(name: K, value: WorkQueueRequest[K]) => void;
  onApplyFilters: () => void;
  onResetFilters: () => void;
  onLoadMore: () => void;
  onRetry: () => void;
  onRefreshFirstSlice: () => void;
  onOpenCase: (caseId: string) => void;
  headingProps?: HTMLAttributes<HTMLHeadingElement>;
}

export function FraudCaseWorkQueuePanel({
  summary,
  hasSummary,
  summaryLoading,
  summaryError,
  onRetrySummary,
  queue,
  request,
  draftRequest,
  isLoading,
  error,
  warning,
  validationError,
  lastRefreshedAt,
  onDraftChange,
  onApplyFilters,
  onResetFilters,
  onLoadMore,
  onRetry,
  onRefreshFirstSlice,
  onOpenCase,
  headingProps = {}
}: FraudCaseWorkQueuePanelProps) {
  const items = dedupeByCaseId(queue.content || []);
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  const [loadedCaseSearch, setLoadedCaseSearch] = useState("");
  const alertPanelRef = useRef<HTMLDivElement>(null);
  const invalidCursor = isInvalidWorkQueueCursorError(error);
  const activeFilters = activeFilterLabels(request);
  const appliedSortLabel = sortLabelFor(request.sort);
  const effectiveDraft = draftRequest || initialFraudCaseWorkQueueRequest();
  const draftChanged = useMemo(
    () => !sameEditableRequest(effectiveDraft, editableWorkQueueRequest(request)),
    [effectiveDraft, request]
  );
  const normalizedLoadedCaseSearch = loadedCaseSearch.trim().toLocaleLowerCase();
  const visibleItems = normalizedLoadedCaseSearch
    ? items.filter((item) => `${item.caseNumber ?? ""} ${item.caseId}`.toLocaleLowerCase().includes(normalizedLoadedCaseSearch))
    : items;
  const hasInvalidFilters = Boolean(validationError);
  const hasDuplicateWarning = warning?.type === "DUPLICATE_SLICE" || (queue.duplicateCaseIds || []).length > 0;
  const globalSummaryValue = hasSummary
    ? formatCount(summary.totalFraudCases)
    : summaryLoading ? "Loading" : summaryError ? "Unavailable" : "Not requested";
  const generatedAt = formatTimestamp(summary.generatedAt);
  const snapshotConsistency = !hasSummary
    ? null
    : summary.snapshotConsistentWithWorkQueue === true
      ? "Snapshot is consistent with the queue."
      : summary.snapshotConsistentWithWorkQueue === false
        ? "Snapshot is not consistent with the queue."
        : "Snapshot consistency was not provided.";

  useEffect(() => {
    const status = readErrorStatus(error);
    if ((status === 403 || status === 503 || invalidCursor) && alertPanelRef.current) {
      alertPanelRef.current.focus();
    }
  }, [error, invalidCursor]);

  return (
    <section className="panel workQueuePanel" id="work-queue" aria-labelledby="fraud-case-work-queue-title">
      <div className="panelHeader workQueuePanelHeader">
        <div>
          <p className="eyebrow">Fraud cases</p>
          <h2 id="fraud-case-work-queue-title" {...headingProps}>Fraud Case Work Queue</h2>
          <p className="sectionCopy">Read-only investigator queue. Counts reflect loaded cases only.</p>
          <div className="workQueueGlobalSummary" aria-label="Global fraud case snapshot">
            <strong>{globalSummaryValue}</strong>
            <span>{hasSummary && summaryError ? "Last successful global snapshot" : "Global point-in-time cases"}</span>
            <small>
              Distinct from the loaded work queue.
              {snapshotConsistency ? ` ${snapshotConsistency}` : " Snapshot consistency is not available yet."}
              {generatedAt ? ` Generated ${generatedAt}.` : ""}
            </small>
            {Boolean(summaryError) && !summaryLoading && (
              <button className="secondaryButton compactButton" type="button" onClick={onRetrySummary}>
                Retry global count
              </button>
            )}
          </div>
        </div>
        <div className="workQueueHeaderActions">
          <button
            className="secondaryButton"
            type="button"
            onClick={onRetry}
            disabled={isLoading}
            aria-label="Refresh fraud case work queue from first slice"
          >
            Refresh
          </button>
          <div className="workQueueCounter">
            <strong>{items.length}</strong>
            <span>Loaded cases</span>
          </div>
        </div>
      </div>

      <WorkQueueStatusStats items={items} />

      <div className="workQueueLocalSearch">
        <label>
          Search loaded cases
          <input
            type="search"
            value={loadedCaseSearch}
            onChange={(event) => setLoadedCaseSearch(event.currentTarget.value)}
            placeholder="Case number or case ID"
            autoComplete="off"
          />
        </label>
        {normalizedLoadedCaseSearch && (
          <p role="status" aria-live="polite">
            Showing {visibleItems.length} of {items.length} loaded cases. Search covers only cases already loaded in this queue view.
          </p>
        )}
      </div>

      <div className="workQueueFilterShell">
        <div className="workQueueToolbar workQueueFilterHeader">
          <div>
            <h3>Filters</h3>
            <p className="sectionCopy">Date filters use your local time and are sent as UTC instants.</p>
          </div>
          <div className="workQueueToolbarActions">
            <button
              className="secondaryButton compactButton"
              type="button"
              onClick={() => setFiltersExpanded((current) => !current)}
              aria-expanded={filtersExpanded}
            >
              {filtersExpanded ? "Hide filters" : "Show filters"}
            </button>
            <button
              className="secondaryButton compactButton"
              type="button"
              onClick={onApplyFilters}
              disabled={isLoading || !draftChanged || hasInvalidFilters}
              aria-label="Apply fraud case work queue filters"
            >
              Apply filters
            </button>
            <button
              className="secondaryButton compactButton"
              type="button"
              onClick={onResetFilters}
              disabled={isLoading || (!draftChanged && activeFilters.length === 0)}
              aria-label="Reset fraud case work queue filters"
            >
              Reset filters
            </button>
          </div>
        </div>

        {filtersExpanded && (
          <WorkQueueFilters draftRequest={effectiveDraft} onDraftChange={onDraftChange} />
        )}
        {validationError && <p className="formError">{validationError}</p>}

        <WorkQueueActiveChips activeFilters={activeFilters} appliedSortLabel={appliedSortLabel} />
      </div>

      <div className="srOnly" aria-live="polite">
        {isLoading ? "Loading fraud case work queue" : lastRefreshedAt ? "Work queue refreshed" : ""}
      </div>

      {hasDuplicateWarning && (
        <div className="statePanel warningPanel" role="alert">
          <h3>Queue changed while loading.</h3>
          <p>Some duplicate rows were skipped. Refresh from the first slice for a clean view.</p>
          <button className="secondaryButton" type="button" onClick={onRefreshFirstSlice} aria-label="Refresh fraud case work queue from first slice">
            Refresh from first slice
          </button>
        </div>
      )}

      {!isLoading && Boolean(error) && (
        <WorkQueueErrorPanel
          refTarget={alertPanelRef}
          error={error}
          invalidCursor={invalidCursor}
          onRetry={invalidCursor ? onRefreshFirstSlice : onRetry}
        />
      )}

      {!Boolean(error) && (
        <>
          <WorkQueueTable items={visibleItems} isLoading={isLoading} onOpenCase={onOpenCase} />
          <WorkQueueCards items={visibleItems} isLoading={isLoading} onOpenCase={onOpenCase} />
          <WorkQueueFooter
            hasNext={queue.hasNext}
            isLoading={isLoading}
            appliedSortLabel={appliedSortLabel}
            onLoadMore={onLoadMore}
          />
        </>
      )}
    </section>
  );
}

function readErrorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}

function activeFilterLabels(request: WorkQueueRequest): string[] {
  const filters: string[] = [];
  addFilter(filters, "Status", request.status);
  addFilter(filters, "Priority", request.priority);
  addFilter(filters, "Risk", request.riskLevel);
  addFilter(filters, "Assignee", request.assignee, "set");
  addFilter(filters, "Created from", request.createdFrom, "set");
  addFilter(filters, "Created to", request.createdTo, "set");
  addFilter(filters, "Updated from", request.updatedFrom, "set");
  addFilter(filters, "Updated to", request.updatedTo, "set");
  addFilter(filters, "Linked alert", request.linkedAlertId, "set");
  return filters;
}

function addFilter(filters: string[], label: string, value: string, displayValue: string = value): void {
  if (value && value !== "ALL") {
    filters.push(`${label}: ${displayValue}`);
  }
}

function sortLabelFor(sort: string): string {
  return FRAUD_CASE_WORK_QUEUE_SORT_OPTIONS.find((option) => option.value === sort)?.label || sort || DEFAULT_FRAUD_CASE_WORK_QUEUE_SORT;
}

type EditableWorkQueueRequest = Omit<WorkQueueRequest, "cursor">;

function editableWorkQueueRequest(request: Partial<WorkQueueRequest> = {}): EditableWorkQueueRequest {
  return {
    size: request.size ?? 20,
    status: request.status || "ALL",
    priority: request.priority || "ALL",
    riskLevel: request.riskLevel || "ALL",
    assignee: request.assignee || "",
    createdFrom: request.createdFrom || "",
    createdTo: request.createdTo || "",
    updatedFrom: request.updatedFrom || "",
    updatedTo: request.updatedTo || "",
    linkedAlertId: request.linkedAlertId || "",
    sort: request.sort || DEFAULT_FRAUD_CASE_WORK_QUEUE_SORT
  };
}

function sameEditableRequest(left: Partial<WorkQueueRequest>, right: Partial<WorkQueueRequest>): boolean {
  return JSON.stringify(editableWorkQueueRequest(left)) === JSON.stringify(editableWorkQueueRequest(right));
}
