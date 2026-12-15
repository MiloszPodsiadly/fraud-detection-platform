import { useDeferredValue, useMemo, useState } from "react";
import { AlertTable } from "../components/AlertTable.jsx";
import { EmptyState } from "../components/EmptyState.jsx";
import { ErrorState } from "../components/ErrorState.jsx";
import { FilterBar } from "../components/FilterBar.jsx";
import { LoadingPanel } from "../components/LoadingPanel.jsx";
import { PaginationControls } from "../components/PaginationControls.jsx";
import type { AlertRow } from "../components/AlertTable.jsx";
import type { FilterValues } from "../components/FilterBar.jsx";
import type { HTMLAttributes } from "react";
import type { ReactNode } from "react";

const INITIAL_FILTERS: FilterValues = { query: "", riskLevel: "ALL", status: "ALL" };

interface AlertPage {
  content?: AlertRow[];
  page: number;
  size: number;
  totalPages: number;
  totalElements: number;
}

interface FraudTransactionWorkspacePageProps {
  alertPage: AlertPage;
  viewIdentity: unknown;
  canReadAlerts?: boolean;
  hasLoaded?: boolean;
  isLoading: boolean;
  error: unknown;
  onRetry?: () => void;
  liveUpdateControl?: ReactNode;
  onAlertPageChange: (page: number) => void;
  onAlertPageSizeChange: (size: number) => void;
  onOpenAlert: (alertId: string) => void;
  workspaceHeadingProps?: HTMLAttributes<HTMLHeadingElement>;
}

export function FraudTransactionWorkspacePage({
  alertPage,
  viewIdentity,
  canReadAlerts,
  hasLoaded = false,
  isLoading,
  error,
  onRetry,
  liveUpdateControl,
  onAlertPageChange,
  onAlertPageSizeChange,
  onOpenAlert,
  workspaceHeadingProps = {}
}: FraudTransactionWorkspacePageProps) {
  const canRead = canReadAlerts === true;
  const hasLoadedPage = canRead && hasLoaded === true;
  const showFilters = canRead && (hasLoadedPage || isLoading || Boolean(error));
  const [filterState, setFilterState] = useState<{ viewIdentity: unknown; filters: FilterValues }>(
    () => ({ viewIdentity, filters: INITIAL_FILTERS })
  );
  const filters = filterState.viewIdentity === viewIdentity ? filterState.filters : INITIAL_FILTERS;
  const deferredSearch = useMemo(
    () => ({ viewIdentity, query: filters.query }),
    [filters.query, viewIdentity]
  );
  const deferredSearchState = useDeferredValue(deferredSearch);
  const deferredQuery = deferredSearchState.viewIdentity === viewIdentity
    ? deferredSearchState.query
    : filters.query;
  const updateFilters = (nextFilters: FilterValues) => setFilterState({ viewIdentity, filters: nextFilters });
  const filteredAlerts = useMemo(() => {
    const query = deferredQuery.trim().toLowerCase();
    return (alertPage.content || []).filter((alert) => {
      const matchesRisk = filters.riskLevel === "ALL" || alert.riskLevel === filters.riskLevel;
      const matchesStatus = filters.status === "ALL" || alert.alertStatus === filters.status;
      const searchable = [
        alert.alertId,
        alert.transactionId,
        alert.customerId,
        alert.alertReason
      ].join(" ").toLowerCase();
      return matchesRisk && matchesStatus && (!query || searchable.includes(query));
    });
  }, [alertPage.content, deferredQuery, filters.riskLevel, filters.status]);

  return (
    <section className="panel" id="alert-queue" aria-labelledby="alert-review-queue-title">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Queue</p>
          <h2 id="alert-review-queue-title" tabIndex={-1} {...workspaceHeadingProps}>Alert review queue</h2>
        </div>
        <div className="liveUpdateActions">
          {canRead && liveUpdateControl}
          {canRead && <button className="secondaryButton" type="button" onClick={onRetry} disabled={isLoading}>Refresh</button>}
        </div>
      </div>

      {showFilters && (
        <>
          <FilterBar filters={filters} onChange={updateFilters} />
          <p className="sectionCopy" role="note">
            These filters apply to the currently loaded server page. Use pagination to inspect other alerts; the total remains the unfiltered server count.
          </p>
        </>
      )}

      {canReadAlerts === false && (
        <EmptyState title="No access" message="Alert read access is unavailable." />
      )}
      {canReadAlerts !== true && canReadAlerts !== false && (
        <EmptyState title="Alerts unavailable" message="Alert read capability has not been established for this session." />
      )}
      {canRead && isLoading && <LoadingPanel label="Loading fraud alerts..." />}
      {canRead && !isLoading && Boolean(error) && <ErrorState error={error} onRetry={onRetry} />}
      {canRead && !isLoading && !Boolean(error) && !hasLoadedPage && (
        <EmptyState title="Alert queue not loaded" message="The alert queue has not been loaded in this runtime." />
      )}
      {hasLoadedPage && !isLoading && !Boolean(error) && filteredAlerts.length === 0 && (
        <EmptyState
          title="No alerts on this loaded page match the local filters."
          message={alertPage.totalPages > 1 ? "Change filters or load another page to continue reviewing." : "Change filters to continue reviewing the loaded page."}
        />
      )}
      {hasLoadedPage && !isLoading && !Boolean(error) && filteredAlerts.length > 0 && (
        <AlertTable alerts={filteredAlerts} onOpenAlert={onOpenAlert} />
      )}
      {hasLoadedPage && !isLoading && !Boolean(error) && (alertPage.totalPages > 1 || alertPage.totalElements > 0) && (
        <PaginationControls
          label="alerts"
          page={alertPage.page}
          size={alertPage.size}
          totalPages={alertPage.totalPages}
          totalElements={alertPage.totalElements}
          onPageChange={onAlertPageChange}
          onSizeChange={onAlertPageSizeChange}
        />
      )}
    </section>
  );
}
