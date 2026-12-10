import { useMemo } from "react";
import { ChartContainer } from "../design-system/primitives.js";
import { WorkspaceLiveUpdateControl } from "../workspace/WorkspaceLiveUpdateControl.js";
import type { WorkspaceRefreshCoordinatorState } from "../workspace/workspaceRefreshCoordinator.js";
import { OperationsEChart } from "./OperationsEChart.js";
import type { OperationsChartOptionFactory } from "./OperationsEChart.js";
import type {
  OperationsAlertAnalytics,
  OperationsAnalyticsScoreBin,
  OperationsAnalyticsCategoryCount,
  OperationsAnalyticsQuery,
  OperationsFraudCaseLifecycleAnalytics,
  OperationsSuspiciousSignalAnalytics,
  OperationsTransactionAnalytics
} from "./operationsAnalyticsContracts.js";
import type { AlertSummary } from "../workspace/useAlertQueue.js";
import type { ScoredTransactionRow } from "../transactions/transactionDetailContract.js";
import { isScoringOccurrenceToken } from "../transactions/transactionOccurrence.js";
import {
  OPERATIONS_OVERVIEW_RANGES,
  type OperationsAnalyticsPanel,
  type OperationsAnalyticsPanelStatus,
  type OperationsOverviewRange,
  type OperationsAnalyticsSnapshot
} from "./useOperationsAnalytics.js";
import "./operationsOverview.css";

interface OperationsOverviewPageProps {
  range: OperationsOverviewRange;
  onRangeChange: (range: OperationsOverviewRange) => void;
  query: OperationsAnalyticsQuery;
  snapshot: OperationsAnalyticsSnapshot;
  transactionActivity: RecentActivitySource<ScoredTransactionRow>;
  alertActivity: RecentActivitySource<AlertSummary>;
  onOpenAlert: (alertId: string) => void;
  onOpenScoredTransaction: (transactionId: string, scoringOccurrenceToken: string) => void;
  refreshState: WorkspaceRefreshCoordinatorState;
  onPauseChange: (paused: boolean) => void;
  onRefresh: () => void;
}

type RecentActivityStatus = OperationsAnalyticsPanelStatus;

interface RecentActivitySource<T> {
  status: RecentActivityStatus;
  records: readonly T[];
  stale: boolean;
}

export function OperationsOverviewPage({
  range,
  onRangeChange,
  query,
  snapshot,
  transactionActivity,
  alertActivity,
  onOpenAlert,
  onOpenScoredTransaction,
  refreshState,
  onPauseChange,
  onRefresh
}: OperationsOverviewPageProps) {
  const generatedAt = latestGeneratedAt([
    snapshot.transactions.data?.generatedAt,
    snapshot.alerts.data?.generatedAt,
    snapshot.suspiciousSignals.data?.generatedAt,
    snapshot.fraudCases.data?.generatedAt
  ]);
  const hasWindowRead = [snapshot.transactions, snapshot.alerts, snapshot.suspiciousSignals]
    .some((panel) => panel.status !== "restricted");
  const activityOption = useMemo(
    () => activityChartOption(snapshot.transactions.data, snapshot.alerts.data, snapshot.suspiciousSignals.data),
    [snapshot.transactions.data, snapshot.alerts.data, snapshot.suspiciousSignals.data]
  );
  const riskOption = useMemo(() => riskChartOption(snapshot.transactions.data), [snapshot.transactions.data]);
  const scoreOption = useMemo(() => scoreChartOption(snapshot.transactions.data), [snapshot.transactions.data]);
  const caseOption = useMemo(() => caseChartOption(snapshot.fraudCases.data), [snapshot.fraudCases.data]);

  return (
    <main className="operationsOverviewPage" aria-labelledby="operations-overview-title">
      <header className="operationsOverviewHeader">
        <div>
          <p className="eyebrow">Operations</p>
          <h1 id="operations-overview-title">Operations overview</h1>
          <p className="operationsOverviewSubtitle">Authoritative activity and workload from the resources available to your session.</p>
        </div>
        <div className="operationsOverviewControls">
          {hasWindowRead && (
            <label className="ds-field operationsRangeField">
              <span className="ds-field-label">Reporting window</span>
              <select className="ds-input" value={range} onChange={(event) => {
                if (isOperationsOverviewRange(event.currentTarget.value)) onRangeChange(event.currentTarget.value);
              }}>
                {Object.entries(OPERATIONS_OVERVIEW_RANGES).map(([key, spec]) => (
                <option value={key} key={key}>{spec.label}</option>
                ))}
              </select>
            </label>
          )}
          <button className="ds-button ds-button-secondary" type="button" onClick={onRefresh} disabled={refreshState.requestCount > 0 && refreshState.lastCompletedAt === null}>
            Refresh
          </button>
        </div>
      </header>

      <div className="operationsOverviewMeta" aria-label="Reporting window and freshness">
        {hasWindowRead && <span>UTC · complete closed buckets</span>}
        {hasWindowRead && <span>{formatUtc(query.from)} – {formatUtc(query.to)}</span>}
        <span>
          Latest source snapshot: {generatedAt
            ? <time dateTime={generatedAt}>{formatUtc(generatedAt)}</time>
            : "Not yet available"}
        </span>
        {refreshState.suspensionReason && <span role="status">Updates paused while {refreshState.suspensionReason === "hidden" ? "this tab is hidden" : "offline"}.</span>}
      </div>

      <WorkspaceLiveUpdateControl state={refreshState} onPauseChange={onPauseChange} />

      <section className="operationsMetricGrid" aria-label="Key operating indicators">
        <MetricCard label="Scored transaction records" unit="in selected UTC window" panel={snapshot.transactions} value={(data) => data.scoreRecordsInWindow} />
        <MetricCard label="Alerts" unit="created in selected UTC window" panel={snapshot.alerts} value={(data) => data.alertRecords} />
        <MetricCard label="Suspicious signals" unit="detected in selected UTC window" panel={snapshot.suspiciousSignals} value={(data) => data.signalRecords} />
        <MetricCard label="Current fraud cases" unit="current lifecycle snapshot" panel={snapshot.fraudCases} value={(data) => data.currentCases} />
      </section>

      <RecentActivityPanel
        transactions={transactionActivity}
        alerts={alertActivity}
        onOpenAlert={onOpenAlert}
        onOpenScoredTransaction={onOpenScoredTransaction}
      />

      <section className="operationsChartGrid" aria-label="Operations analytics">
        <AnalyticsChart
          className="operationsChartWide"
          title="Activity over time"
          description="Current scored transaction records, created alerts and detected suspicious signals. Each series is independently authorized and uses its documented event timestamp; rescoring history is not included."
          source="Transactions, alerts and suspicious-signal read models"
          window={query}
          generatedAt={latestGeneratedAt([
            snapshot.transactions.data?.generatedAt,
            snapshot.alerts.data?.generatedAt,
            snapshot.suspiciousSignals.data?.generatedAt
          ])}
          status={combinedStatus([snapshot.transactions.status, snapshot.alerts.status, snapshot.suspiciousSignals.status])}
          empty={combinedEmpty([
            { status: snapshot.transactions.status, count: snapshot.transactions.data?.scoreRecordsInWindow ?? null },
            { status: snapshot.alerts.status, count: snapshot.alerts.data?.alertRecords ?? null },
            { status: snapshot.suspiciousSignals.status, count: snapshot.suspiciousSignals.data?.signalRecords ?? null }
          ])}
          tableHeaders={["Bucket start (UTC)", "Scored transaction records", "Alerts", "Suspicious signals"]}
          tableRows={activityRows(snapshot.transactions, snapshot.alerts, snapshot.suspiciousSignals)}
          optionFactory={activityOption}
          chartLabel={activityChartLabel(snapshot.transactions, snapshot.alerts, snapshot.suspiciousSignals)}
          populationSemantics={describePopulations([
            ["Transactions", snapshot.transactions.data?.populationSemantics],
            ["Alerts", snapshot.alerts.data?.populationSemantics],
            ["Suspicious signals", snapshot.suspiciousSignals.data?.populationSemantics]
          ])}
          coverageSemantics={describePopulations([
            ["Transactions", snapshot.transactions.data?.coverageSemantics],
            ["Alerts", snapshot.alerts.data?.coverageSemantics],
            ["Suspicious signals", snapshot.suspiciousSignals.data?.coverageSemantics]
          ])}
          emptyTitle="No records in the available populations"
          emptyDescription="Every authorized source returned a complete zero count for this UTC window. Restricted sources are excluded."
        />

        <AnalyticsChart
          title="Scored transaction risk distribution"
          description="Risk classifications for scored transaction records in the selected window; unknown risk remains visible in the denominator."
          source="Scored transaction projections"
          window={query}
          generatedAt={snapshot.transactions.data?.generatedAt ?? null}
          status={snapshot.transactions.status}
          empty={snapshot.transactions.data?.scoreRecordsInWindow === 0}
          tableHeaders={["Risk classification", "Records", "Share of scored records"]}
          tableRows={riskRows(snapshot.transactions.data)}
          optionFactory={riskOption}
          chartLabel={riskChartLabel(snapshot.transactions.data)}
          populationSemantics={snapshot.transactions.data?.populationSemantics ?? null}
          coverageSemantics={snapshot.transactions.data?.coverageSemantics ?? null}
          emptyTitle="No scored transaction records"
          emptyDescription="The selected UTC window returned a verified zero for the scored-transaction population."
        />

        <AnalyticsChart
          title="Score distribution"
          description="Valid model scores only. Bins are disjoint, cover [0, 1], and the final bin includes an exact score of 1."
          source="Valid scored transaction projection values"
          window={query}
          generatedAt={snapshot.transactions.data?.generatedAt ?? null}
          status={snapshot.transactions.status}
          empty={snapshot.transactions.data?.validScoreRecords === 0}
          tableHeaders={["Score interval", "Valid scores"]}
          tableRows={scoreRows(snapshot.transactions.data?.scoreHistogram ?? [])}
          optionFactory={scoreOption}
          chartLabel={scoreChartLabel(snapshot.transactions.data)}
          populationSemantics={snapshot.transactions.data?.populationSemantics ?? null}
          coverageSemantics={snapshot.transactions.data?.coverageSemantics ?? null}
          emptyTitle="No valid scores to chart"
          emptyDescription={scoreEmptyDescription(snapshot.transactions.data)}
        />

        <AnalyticsChart
          title="Current case workload"
          description="Current fraud-case lifecycle snapshot. This is not a historical series and is not filtered by the selected reporting window."
          source="Current fraud-case lifecycle state"
          window={null}
          generatedAt={snapshot.fraudCases.data?.generatedAt ?? null}
          status={snapshot.fraudCases.status}
          empty={snapshot.fraudCases.data?.currentCases === 0}
          tableHeaders={["Current lifecycle status", "Cases"]}
          tableRows={caseRows(snapshot.fraudCases.data)}
          optionFactory={caseOption}
          chartLabel={caseChartLabel(snapshot.fraudCases.data)}
          populationSemantics={snapshot.fraudCases.data?.populationSemantics ?? null}
          coverageSemantics={snapshot.fraudCases.data?.coverageSemantics ?? null}
          emptyTitle="No current fraud cases"
          emptyDescription="The verified current lifecycle snapshot contains no cases. This is not a historical status count."
        />
      </section>
    </main>
  );
}

type RecentActivityEntry =
  | { kind: "transaction"; key: string; timestamp: string | null; record: ScoredTransactionRow }
  | { kind: "alert"; key: string; timestamp: string | null; record: AlertSummary };

function RecentActivityPanel({
  transactions,
  alerts,
  onOpenAlert,
  onOpenScoredTransaction
}: {
  transactions: RecentActivitySource<ScoredTransactionRow>;
  alerts: RecentActivitySource<AlertSummary>;
  onOpenAlert: (alertId: string) => void;
  onOpenScoredTransaction: (transactionId: string, scoringOccurrenceToken: string) => void;
}) {
  const entries: RecentActivityEntry[] = [
    ...transactions.records.map((record) => ({
      kind: "transaction" as const,
      key: `transaction:${record.transactionId}:${record.scoringOccurrenceToken ?? "unknown-occurrence"}`,
      timestamp: validTimestamp(record.scoredAt),
      record
    })),
    ...alerts.records.map((record) => ({
      kind: "alert" as const,
      key: `alert:${record.alertId}`,
      timestamp: validTimestamp(record.alertTimestamp),
      record
    }))
  ].sort(compareActivity).slice(0, 12);
  const sources = [
    { label: "Transactions", ...transactions },
    { label: "Alerts", ...alerts }
  ];

  return (
    <section className="operationsActivityPanel" aria-labelledby="operations-latest-activity-title">
      <header className="operationsActivityHeader">
        <div>
          <p className="eyebrow">Live read models</p>
          <h2 id="operations-latest-activity-title">Latest activity</h2>
          <p>Most recent scored transaction records and alerts from the sources available to this session, independent of the selected analytics window.</p>
        </div>
        <div className="operationsActivitySources" aria-label="Latest activity source status">
          {sources.map((source) => (
            <span className={`operationsDataState operationsDataState-${source.status}`} key={source.label}>
              {source.label}: {panelStatusLabel(source.status)}{source.stale ? " · showing last successful page" : ""}
            </span>
          ))}
        </div>
      </header>
      {entries.length > 0 ? (
        <ol className="operationsActivityList">
          {entries.map((entry) => {
            const occurrenceToken = entry.kind === "transaction"
              && isScoringOccurrenceToken(entry.record.scoringOccurrenceToken)
              ? entry.record.scoringOccurrenceToken
              : null;
            return (
            <li className="operationsActivityItem" key={entry.key}>
              <div className="operationsActivityWhen">
                <time dateTime={entry.timestamp ?? undefined}>
                  {entry.timestamp ? formatActivityTime(entry.timestamp) : "Time unavailable"}
                </time>
                <span>UTC</span>
              </div>
              <div className="operationsActivitySummary">
                <span className={`operationsActivityKind operationsActivityKind-${entry.kind}`}>
                  {entry.kind === "transaction" ? "Scored transaction" : "Alert"}
                </span>
                {entry.kind === "transaction" ? (
                  <>
                    <strong>{entry.record.transactionId}</strong>
                    <span>{entry.record.riskLevel ?? "Unknown risk"} risk · score {formatScoreValue(entry.record.fraudScore)}</span>
                  </>
                ) : (
                  <>
                    <strong>{entry.record.alertId}</strong>
                    <span>{entry.record.alertStatus ?? "Status unavailable"} · {entry.record.riskLevel ?? "Unknown risk"} risk</span>
                  </>
                )}
              </div>
              {entry.kind === "transaction" ? (
                occurrenceToken ? (
                  <button
                    className="ds-button ds-button-secondary operationsActivityAction"
                    type="button"
                    onClick={() => onOpenScoredTransaction(entry.record.transactionId, occurrenceToken)}
                    aria-label={`Open scored occurrence ${entry.record.transactionId}`}
                  >Open transaction</button>
                ) : <span className="operationsActivityUnavailable">Occurrence reference unavailable</span>
              ) : (
                <button
                  className="ds-button ds-button-secondary operationsActivityAction"
                  type="button"
                  onClick={() => onOpenAlert(entry.record.alertId)}
                  aria-label={`Open alert ${entry.record.alertId}`}
                >Open alert</button>
              )}
            </li>
            );
          })}
        </ol>
      ) : (
        <div className="operationsActivityEmpty" role={activityEmptyRole(sources)}>
          <strong>{activityEmptyTitle(sources)}</strong>
          <span>{activityEmptyDescription(sources)}</span>
        </div>
      )}
    </section>
  );
}

function validTimestamp(value: string | null | undefined): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

function compareActivity(left: RecentActivityEntry, right: RecentActivityEntry): number {
  const leftTime = left.timestamp ? Date.parse(left.timestamp) : Number.NEGATIVE_INFINITY;
  const rightTime = right.timestamp ? Date.parse(right.timestamp) : Number.NEGATIVE_INFINITY;
  return rightTime - leftTime || left.key.localeCompare(right.key);
}

function activityEmptyTitle(sources: readonly { status: RecentActivityStatus }[]): string {
  if (sources.some((source) => source.status === "loading")) return "Loading latest activity";
  if (sources.some((source) => source.status === "ready")) return "No recent records returned";
  if (sources.some((source) => source.status === "error")) return "Latest activity unavailable";
  if (sources.every((source) => source.status === "restricted")) return "Access restricted";
  return "Session required";
}

function activityEmptyDescription(sources: readonly { status: RecentActivityStatus }[]): string {
  if (sources.some((source) => source.status === "loading")) return "Waiting for authorized transaction and alert read models.";
  if (sources.some((source) => source.status === "ready")) return "A successfully loaded source returned no records for its latest page.";
  if (sources.some((source) => source.status === "error")) return "One or more authorized read models could not be loaded. Use Refresh to try again.";
  if (sources.every((source) => source.status === "restricted")) return "The current session cannot read transaction or alert activity.";
  return "Sign in with an authorized account to load transaction and alert activity.";
}

function activityEmptyRole(sources: readonly { status: RecentActivityStatus }[]): "status" | "alert" {
  return sources.some((source) => source.status === "error") ? "alert" : "status";
}

function formatActivityTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date(value));
}

function formatScoreValue(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(value)
    : "Unavailable";
}

function MetricCard<T>({
  label,
  unit,
  panel,
  value
}: {
  label: string;
  unit: string;
  panel: OperationsAnalyticsPanel<T>;
  value: (data: T) => number;
}) {
  const hasValue = panel.data !== null;
  const displayValue = panel.data === null ? panelStatusLabel(panel.status) : formatCount(value(panel.data));
  return (
    <article className="operationsMetricCard" aria-label={`${label}: ${displayValue}`}>
      <p>{label}</p>
      <strong>{displayValue}</strong>
      <span>{panel.status === "error" && hasValue ? "Last successful value · refresh failed" : unit}</span>
      {panel.status === "loading" && hasValue && <span className="operationsRefreshing">Refreshing</span>}
    </article>
  );
}

interface AnalyticsChartProps {
  className?: string;
  title: string;
  description: string;
  source: string;
  window: OperationsAnalyticsQuery | null;
  generatedAt: string | null;
  populationSemantics?: string | null;
  coverageSemantics?: string | null;
  status: OperationsAnalyticsPanelStatus;
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  tableHeaders: string[];
  tableRows: string[][];
  optionFactory: OperationsChartOptionFactory;
  chartLabel: string;
}

function AnalyticsChart({
  className = "",
  title,
  description,
  source,
  window,
  generatedAt,
  populationSemantics = null,
  coverageSemantics = null,
  status,
  empty = false,
  emptyTitle = "No records in this population",
  emptyDescription = "A verified empty result is shown as zero; it is not inferred from missing data.",
  tableHeaders,
  tableRows,
  optionFactory,
  chartLabel
}: AnalyticsChartProps) {
  return (
    <section className={`operationsChartPanel ${className}`} aria-labelledby={idForTitle(title)}>
      <header className="operationsChartHeader">
        <div>
          <p className="eyebrow">Analytics</p>
          <h2 id={idForTitle(title)}>{title}</h2>
          <p>{description}</p>
        </div>
        <span className={`operationsDataState operationsDataState-${status}`}>{panelStatusLabel(status)}</span>
      </header>
      <dl className="operationsChartContext">
        <div><dt>Source</dt><dd>{source}</dd></div>
        {window && <div><dt>Window</dt><dd>{formatUtc(window.from)} – {formatUtc(window.to)} UTC</dd></div>}
        <div><dt>Freshness</dt><dd>{generatedAt ? <time dateTime={generatedAt}>{formatUtc(generatedAt)} UTC</time> : "Not yet available"}</dd></div>
        {populationSemantics && <div><dt>Population</dt><dd>{populationSemantics}</dd></div>}
        {coverageSemantics && <div><dt>Coverage</dt><dd>{coverageSemantics}</dd></div>}
      </dl>
      {status === "restricted" ? (
        <div className="operationsChartState" role="status"><strong>Access restricted</strong><span>This resource is not available to the current session.</span></div>
      ) : status === "unavailable" ? (
        <div className="operationsChartState" role="status"><strong>Session required</strong><span>Sign in with an authorized account to load this metric.</span></div>
      ) : status === "loading" && tableRows.length === 0 ? (
        <div className="operationsChartState" role="status" aria-live="polite"><strong>Loading analytics</strong><span>Waiting for the authorized read model.</span></div>
      ) : status === "error" && tableRows.length === 0 ? (
        <div className="operationsChartState" role="alert"><strong>Analytics unavailable</strong><span>The read model could not be loaded. Use Refresh to try again.</span></div>
      ) : empty ? (
        <div className="operationsChartState" role="status"><strong>{emptyTitle}</strong><span>{emptyDescription}</span></div>
      ) : (
        <>
          <ChartContainer label={chartLabel} description="A structured data table is available below the chart.">
            <OperationsEChart label={chartLabel} optionFactory={optionFactory} />
          </ChartContainer>
          <details className="operationsChartDataTable">
            <summary>View chart data as a table</summary>
            <div className="operationsChartTableScroll">
              <table>
                <thead><tr>{tableHeaders.map((header) => <th scope="col" key={header}>{header}</th>)}</tr></thead>
                <tbody>
                  {tableRows.length > 0
                    ? tableRows.map((row, index) => <tr key={`${row[0] ?? "row"}-${index}`}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)
                    : <tr><td colSpan={tableHeaders.length}>No authorized records available.</td></tr>}
                </tbody>
              </table>
            </div>
          </details>
          {status === "error" && <p className="operationsChartStale" role="status">Refresh failed. Showing the last successful response.</p>}
        </>
      )}
    </section>
  );
}

function combinedStatus(panels: readonly OperationsAnalyticsPanelStatus[]): OperationsAnalyticsPanelStatus {
  if (panels.every((status) => status === "restricted")) return "restricted";
  if (panels.some((status) => status === "error")) return "error";
  if (panels.some((status) => status === "loading")) return "loading";
  if (panels.some((status) => status === "ready")) return "ready";
  return "unavailable";
}

function combinedEmpty(panels: readonly { status: OperationsAnalyticsPanelStatus; count: number | null }[]): boolean {
  const authorized = panels.filter((panel) => panel.status !== "restricted" && panel.status !== "unavailable");
  return authorized.length > 0
    && authorized.every((panel) => panel.status === "ready" && panel.count === 0);
}

function activityRows(
  transactions: OperationsAnalyticsPanel<OperationsTransactionAnalytics>,
  alerts: OperationsAnalyticsPanel<OperationsAlertAnalytics>,
  signals: OperationsAnalyticsPanel<OperationsSuspiciousSignalAnalytics>
): string[][] {
  const buckets = transactions.data?.activity ?? alerts.data?.activity ?? signals.data?.activity ?? [];
  return buckets.map((bucket, index) => [
    formatUtc(bucket.from),
    activityBucketValue(transactions, index),
    activityBucketValue(alerts, index),
    activityBucketValue(signals, index)
  ]);
}

function activityBucketValue<T extends { activity: readonly { count: number }[] }>(
  panel: OperationsAnalyticsPanel<T>,
  index: number
): string {
  const bucket = panel.data?.activity[index];
  if (bucket) return formatCount(bucket.count);
  switch (panel.status) {
    case "restricted": return "Restricted";
    case "unavailable": return "Unavailable";
    case "loading": return "Loading";
    case "error": return "Unavailable after read error";
    case "ready": return "No bucket returned";
  }
}

function activityChartOption(
  transactions: OperationsTransactionAnalytics | null,
  alerts: OperationsAlertAnalytics | null,
  signals: OperationsSuspiciousSignalAnalytics | null
): OperationsChartOptionFactory {
  return (palette) => ({
    animation: !prefersReducedMotion(),
      aria: { enabled: true },
    color: [palette.accent, palette.high, palette.low],
    grid: { left: 52, right: 24, top: 42, bottom: 42, containLabel: true },
    legend: { top: 4, textStyle: { color: palette.muted } },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line" },
      valueFormatter: (value) => formatCount(Number(value))
    },
    xAxis: {
      type: "time",
      axisLabel: { color: palette.muted, hideOverlap: true, formatter: utcAxisLabel },
      axisLine: { lineStyle: { color: palette.border } },
      splitLine: { show: false }
    },
    yAxis: {
      type: "value",
      name: "Records",
      minInterval: 1,
      axisLabel: { color: palette.muted },
      nameTextStyle: { color: palette.muted },
      splitLine: { lineStyle: { color: palette.border, type: "dashed" } }
    },
    series: [
      ...(transactions ? [lineSeries("Scored transaction records", transactions.activity, palette.accent)] : []),
      ...(alerts ? [lineSeries("Alerts", alerts.activity, palette.high)] : []),
      ...(signals ? [lineSeries("Suspicious signals", signals.activity, palette.low)] : [])
    ]
  });
}

function lineSeries(name: string, buckets: readonly { from: string; count: number }[], color: string) {
  return {
    name,
    type: "line" as const,
    connectNulls: false,
    smooth: false,
    showSymbol: false,
    lineStyle: { color, width: 2 },
    itemStyle: { color },
    data: buckets.map((bucket) => [Date.parse(bucket.from), bucket.count])
  };
}

function riskRows(data: OperationsTransactionAnalytics | null): string[][] {
  if (!data) return [];
  const denominator = data.scoreRecordsInWindow;
  return data.riskDistribution.map((item) => [
    item.category,
    formatCount(item.count),
    denominator > 0 ? `${((item.count / denominator) * 100).toFixed(1)}%` : "Not applicable (no scored records)"
  ]);
}

function riskChartOption(data: OperationsTransactionAnalytics | null): OperationsChartOptionFactory {
  return (palette) => ({
    animation: !prefersReducedMotion(),
    aria: { enabled: true },
    color: [palette.low, palette.medium, palette.high, palette.critical, palette.neutral],
    legend: { orient: "vertical", right: 8, top: "middle", textStyle: { color: palette.muted } },
    tooltip: {
      trigger: "item",
      formatter: (item) => {
        const point = item as { name?: string; value?: number; percent?: number };
        return `${escapeTooltip(point.name ?? "Unknown")}: ${formatCount(Number(point.value))} (${Number(point.percent ?? 0).toFixed(1)}%)`;
      }
    },
    series: [{
      name: "Risk classification",
      type: "pie",
      radius: ["48%", "74%"],
      center: ["35%", "52%"],
      avoidLabelOverlap: true,
      itemStyle: { borderColor: palette.border, borderWidth: 2 },
      label: { show: false },
      emphasis: { label: { show: true, formatter: "{b}\n{c}", color: palette.ink, fontWeight: "bold" } },
      data: data?.riskDistribution.map(({ category, count }: OperationsAnalyticsCategoryCount) => ({ name: category, value: count })) ?? []
    }]
  });
}

function scoreRows(bins: readonly OperationsAnalyticsScoreBin[]): string[][] {
  return bins.map((bin) => [bin.label, formatCount(bin.count)]);
}

function scoreEmptyDescription(data: OperationsTransactionAnalytics | null): string {
  if (!data) return "The scored-transaction read model has not returned a valid population.";
  if (data.unknownOrInvalidScoreRecords > 0) {
    return `${formatCount(data.unknownOrInvalidScoreRecords)} scored records have unknown or invalid scores; no valid scores are available for this histogram.`;
  }
  return "The selected UTC window contains no scored transaction records.";
}

function scoreChartOption(data: OperationsTransactionAnalytics | null): OperationsChartOptionFactory {
  return (palette) => ({
    animation: !prefersReducedMotion(),
    aria: { enabled: true },
    color: [palette.accent],
    grid: { left: 48, right: 20, top: 24, bottom: 48, containLabel: true },
    tooltip: { trigger: "axis", valueFormatter: (value) => formatCount(Number(value)) },
    xAxis: { type: "category", data: data?.scoreHistogram.map((bin) => bin.label) ?? [], axisLabel: { color: palette.muted, interval: 0, rotate: 0 }, axisLine: { lineStyle: { color: palette.border } } },
    yAxis: { type: "value", name: "Valid scores", minInterval: 1, axisLabel: { color: palette.muted }, splitLine: { lineStyle: { color: palette.border, type: "dashed" } } },
    series: [{ type: "bar", name: "Valid scores", barMaxWidth: 42, itemStyle: { color: palette.accent, borderRadius: [4, 4, 0, 0] }, data: data?.scoreHistogram.map((bin) => bin.count) ?? [] }]
  });
}

function caseRows(data: OperationsFraudCaseLifecycleAnalytics | null): string[][] {
  return data?.statusDistribution.map((item) => [item.category, formatCount(item.count)]) ?? [];
}

function caseChartOption(data: OperationsFraudCaseLifecycleAnalytics | null): OperationsChartOptionFactory {
  return (palette) => ({
    animation: !prefersReducedMotion(),
    aria: { enabled: true },
    color: [palette.accent],
    grid: { left: 105, right: 22, top: 16, bottom: 22, containLabel: true },
    tooltip: { trigger: "axis", valueFormatter: (value) => formatCount(Number(value)) },
    xAxis: { type: "value", minInterval: 1, axisLabel: { color: palette.muted }, splitLine: { lineStyle: { color: palette.border, type: "dashed" } } },
    yAxis: { type: "category", inverse: true, data: data?.statusDistribution.map((item) => item.category) ?? [], axisLabel: { color: palette.muted } },
    series: [{ type: "bar", name: "Current cases", barMaxWidth: 24, itemStyle: { color: palette.accent, borderRadius: [0, 4, 4, 0] }, data: data?.statusDistribution.map((item) => item.count) ?? [] }]
  });
}

function activityChartLabel(
  transactions: OperationsAnalyticsPanel<OperationsTransactionAnalytics>,
  alerts: OperationsAnalyticsPanel<OperationsAlertAnalytics>,
  signals: OperationsAnalyticsPanel<OperationsSuspiciousSignalAnalytics>
): string {
  return `Complete UTC activity buckets. ${transactions.data ? `${formatCount(transactions.data.scoreRecordsInWindow)} scored transaction records. ` : `Transaction series ${analyticsStatusDescription(transactions.status)}. `}`
    + `${alerts.data ? `${formatCount(alerts.data.alertRecords)} alerts. ` : `Alert series ${analyticsStatusDescription(alerts.status)}. `}`
    + `${signals.data ? `${formatCount(signals.data.signalRecords)} suspicious signals.` : `Suspicious-signal series ${analyticsStatusDescription(signals.status)}.`}`;
}

function analyticsStatusDescription(status: OperationsAnalyticsPanelStatus): string {
  switch (status) {
    case "restricted": return "restricted";
    case "unavailable": return "unavailable";
    case "loading": return "loading";
    case "ready": return "has no returned data";
    case "error": return "unavailable after a read error";
  }
}

function describePopulations(values: readonly (readonly [string, string | undefined])[]): string | null {
  const available = values.filter(([, description]) => typeof description === "string" && description.length > 0);
  return available.length > 0
    ? available.map(([source, description]) => `${source}: ${description}`).join(" · ")
    : null;
}

function riskChartLabel(data: OperationsTransactionAnalytics | null): string {
  return data ? `Risk classifications for ${formatCount(data.scoreRecordsInWindow)} scored transaction records, including unknown risk.` : "Scored transaction risk distribution is not available.";
}

function scoreChartLabel(data: OperationsTransactionAnalytics | null): string {
  return data ? `Score histogram for ${formatCount(data.validScoreRecords)} valid scores. ${formatCount(data.unknownOrInvalidScoreRecords)} scores were unknown or invalid.` : "Score distribution is not available.";
}

function caseChartLabel(data: OperationsFraudCaseLifecycleAnalytics | null): string {
  return data ? `Current case lifecycle distribution for ${formatCount(data.currentCases)} cases.` : "Current case lifecycle is not available.";
}

function panelStatusLabel(status: OperationsAnalyticsPanelStatus): string {
  switch (status) {
    case "restricted": return "Restricted";
    case "unavailable": return "Unavailable";
    case "loading": return "Loading";
    case "ready": return "Current";
    case "error": return "Refresh error";
  }
}

function formatUtc(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date(value));
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function latestGeneratedAt(values: readonly (string | null | undefined)[]): string | null {
  const valid = values.filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)));
  return [...valid].sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null;
}

function idForTitle(title: string): string {
  return `operations-chart-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

function isOperationsOverviewRange(value: string): value is OperationsOverviewRange {
  return Object.hasOwn(OPERATIONS_OVERVIEW_RANGES, value);
}

function utcAxisLabel(value: string | number): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date(Number(value)));
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function escapeTooltip(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character] ?? character);
}
