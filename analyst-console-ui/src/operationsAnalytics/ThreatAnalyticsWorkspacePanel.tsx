import { useMemo } from "react";
import { ChartContainer } from "../design-system/primitives.js";
import { WorkspaceLiveUpdateControl } from "../workspace/WorkspaceLiveUpdateControl.js";
import type { WorkspaceRefreshCoordinatorState } from "../workspace/workspaceRefreshCoordinator.js";
import { OperationsEChart } from "./OperationsEChart.js";
import type { OperationsChartOptionFactory } from "./OperationsEChart.js";
import { OperationsSourceFreshness } from "./OperationsSourceFreshness.js";
import {
  OPERATIONS_OVERVIEW_RANGES,
  type OperationsAnalyticsPanel,
  type OperationsAnalyticsPanelStatus,
  type OperationsOverviewRange
} from "./useOperationsAnalytics.js";
import type {
  OperationsAlertAnalytics,
  OperationsSuspiciousSignalAnalytics
} from "./operationsAnalyticsContracts.js";
import "./operationsOverview.css";

type ThreatAnalytics = OperationsAlertAnalytics | OperationsSuspiciousSignalAnalytics;
type ThreatPanel = OperationsAnalyticsPanel<ThreatAnalytics>;
type ThreatSource = "alerts" | "suspicious-signals";

interface ThreatAnalyticsWorkspacePanelProps {
  source: ThreatSource;
  panel: ThreatPanel;
  range: OperationsOverviewRange;
  onRangeChange: (range: OperationsOverviewRange) => void;
  refreshState: WorkspaceRefreshCoordinatorState;
  onPauseChange: (paused: boolean) => void;
}

const RISK_LABELS: Readonly<Record<string, string>> = Object.freeze({
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Critical",
  UNKNOWN: "Unknown"
});

export function ThreatAnalyticsWorkspacePanel({
  source,
  panel,
  range,
  onRangeChange,
  refreshState,
  onPauseChange
}: ThreatAnalyticsWorkspacePanelProps) {
  const data = panel.data;
  const count = data ? recordCount(data) : null;
  const sourceLabel = source === "alerts" ? "Alerts" : "Suspicious signals";
  const activityLabel = source === "alerts" ? "Created alert records" : "Detected suspicious signals";
  const windowLabel = OPERATIONS_OVERVIEW_RANGES[range].label;
  const activityOption = useMemo(() => activityChartOption(source, data), [source, data]);
  const riskOption = useMemo(() => riskDistributionChartOption(data), [data]);
  const activityRows = data?.activity.map((bucket) => [formatUtc(bucket.from), formatCount(bucket.count)]) ?? [];
  const riskRows = data?.riskDistribution.map((item) => [
    riskLabel(item.category),
    formatCount(item.count),
    count && count > 0 ? `${((item.count / count) * 100).toFixed(1)}%` : "Not applicable (no records)"
  ]) ?? [];

  return (
    <section className="operationsChartPanel operationsThreatAnalytics" aria-labelledby={`threat-analytics-${source}`}>
      <header className="operationsChartHeader">
        <div>
          <p className="eyebrow">Threat monitoring</p>
          <h2 id={`threat-analytics-${source}`}>{source === "alerts" ? "Alert activity" : "Suspicious signal activity"}</h2>
          <p>{source === "alerts"
            ? "Created alert records from the alert read model. An alert is not a unique threat count or a confirmed fraud outcome."
            : "System-detected suspicious signals from their own read model. A signal is not an alert, unique threat count or confirmed fraud outcome."}</p>
        </div>
        <span className={`operationsDataState operationsDataState-${panel.status}`}>{panelStatusLabel(panel.status)}</span>
      </header>

      <div className="operationsThreatControls">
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
        <WorkspaceLiveUpdateControl state={refreshState} onPauseChange={onPauseChange} />
      </div>

      <dl className="operationsThreatContext" aria-label={`${sourceLabel} reporting context`}>
        <div>
          <dt>{source === "alerts" ? "Alert records" : "Suspicious signal records"}</dt>
          <dd>{count === null ? panelStatusLabel(panel.status) : formatCount(count)}</dd>
        </div>
        <div>
          <dt>Window</dt>
          <dd>{windowLabel} · complete UTC buckets</dd>
        </div>
        <div>
          <dt>Source refresh</dt>
          <dd><OperationsSourceFreshness sources={[{ label: sourceLabel, panel }]} /></dd>
        </div>
      </dl>

      <details className="operationsChartSemantics">
        <summary>Source and population details</summary>
        <dl className="operationsThreatSourceDetails">
          <div><dt>Source</dt><dd>{source === "alerts"
            ? "Persisted alert records grouped by their recorded occurrence timestamp."
            : "Persisted suspicious-signal records grouped by their recorded detection timestamp."}</dd></div>
          {data?.populationSemantics && <div><dt>Population</dt><dd>{data.populationSemantics}</dd></div>}
          {data?.coverageSemantics && <div><dt>Coverage</dt><dd>{data.coverageSemantics}</dd></div>}
        </dl>
      </details>

      {panel.data === null ? (
        <ThreatAnalyticsState status={panel.status} sourceLabel={sourceLabel} />
      ) : (
        <div className="operationsThreatChartGrid">
          <ThreatChartPanel
            title={source === "alerts" ? "Alert occurrence activity" : "Signal detection activity"}
            description={`${activityLabel} per bucket. The horizontal axis is the UTC bucket start; the vertical axis is records per bucket.`}
            label={`${activityLabel} by UTC bucket over ${windowLabel}. ${formatCount(count ?? 0)} records total.`}
            headers={["Bucket start (UTC)", "Records"]}
            rows={activityRows}
            option={activityOption}
          />
          <ThreatChartPanel
            title="Recorded risk distribution"
            description={`Recorded risk classifications among ${formatCount(count ?? 0)} ${source === "alerts" ? "alert" : "signal"} records. Risk is separate from operational status.`}
            label={`Recorded risk distribution across ${formatCount(count ?? 0)} ${source === "alerts" ? "alert" : "suspicious signal"} records, including unknown classifications.`}
            headers={["Risk classification", "Records", "Share of source records"]}
            rows={riskRows}
            option={riskOption}
          />
        </div>
      )}
      {panel.data && panel.status === "error" && (
        <p className="operationsChartStale" role="status">Refresh failed. Showing the last successful {sourceLabel.toLowerCase()} analytics response.</p>
      )}
    </section>
  );
}

function ThreatChartPanel({
  title,
  description,
  label,
  headers,
  rows,
  option
}: {
  title: string;
  description: string;
  label: string;
  headers: string[];
  rows: string[][];
  option: OperationsChartOptionFactory;
}) {
  return (
    <section className="operationsThreatChart" aria-label={title}>
      <div className="operationsThreatChartHeading">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      <ChartContainer label={label} description="A structured data table is available below the chart.">
        <OperationsEChart label={label} optionFactory={option} />
      </ChartContainer>
      <details className="operationsChartDataTable">
        <summary>View chart data as a table</summary>
        <div className="operationsChartTableScroll">
          <table>
            <thead><tr>{headers.map((header) => <th scope="col" key={header}>{header}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => (
              <tr key={`${row[0] ?? "row"}-${index}`}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function ThreatAnalyticsState({ status, sourceLabel }: { status: OperationsAnalyticsPanelStatus; sourceLabel: string }) {
  const content = {
    restricted: ["Access restricted", "The current session cannot read this resource."],
    unavailable: ["Session required", "Sign in with an authorized account to load this source."],
    loading: ["Loading analytics", `Waiting for the authorized ${sourceLabel.toLowerCase()} read model.`],
    error: ["Analytics unavailable", "The read model could not be loaded. Use Refresh to try again."],
    ready: ["Analytics unavailable", "The source did not return a usable response."]
  }[status];
  return <div className="operationsChartState" role={status === "error" ? "alert" : "status"}><strong>{content[0]}</strong><span>{content[1]}</span></div>;
}

function activityChartOption(source: ThreatSource, data: ThreatAnalytics | null): OperationsChartOptionFactory {
  return (palette) => {
    const color = source === "alerts" ? palette.accent : palette.secondaryBlue;
    const seriesName = source === "alerts" ? "Alert records" : "Suspicious signals";
    return {
      animation: !prefersReducedMotion(),
      aria: { enabled: true },
      color: [color],
      grid: { left: 58, right: 20, top: 16, bottom: 42, containLabel: true },
      tooltip: { trigger: "axis", axisPointer: { type: "line" }, valueFormatter: (value) => formatCount(Number(value)) },
      xAxis: {
        type: "time",
        axisLabel: { color: palette.muted, hideOverlap: true, formatter: utcAxisLabel },
        name: "Bucket start (UTC)", nameLocation: "middle", nameGap: 28,
        axisLine: { lineStyle: { color: palette.border } }, splitLine: { show: false }
      },
      yAxis: {
        type: "value", name: "Records per bucket", minInterval: 1,
        axisLabel: { color: palette.muted }, nameTextStyle: { color: palette.muted },
        splitLine: { lineStyle: { color: palette.border, type: "dashed" } }
      },
      series: data ? [{
        id: seriesName,
        name: seriesName,
        type: "line",
        connectNulls: false,
        smooth: false,
        showSymbol: true,
        symbol: source === "alerts" ? "circle" : "diamond",
        symbolSize: 5,
        lineStyle: { color, width: 2, type: source === "alerts" ? "solid" : "dashed" },
        itemStyle: { color },
        data: data.activity.map((bucket) => [Date.parse(bucket.from), bucket.count])
      }] : []
    };
  };
}

function riskDistributionChartOption(data: ThreatAnalytics | null): OperationsChartOptionFactory {
  return (palette) => {
    const categories = data?.riskDistribution ?? [
      { category: "LOW", count: 0 }, { category: "MEDIUM", count: 0 },
      { category: "HIGH", count: 0 }, { category: "CRITICAL", count: 0 }, { category: "UNKNOWN", count: 0 }
    ];
    const colors: Record<string, string> = {
      LOW: palette.low,
      MEDIUM: palette.medium,
      HIGH: palette.high,
      CRITICAL: palette.critical,
      UNKNOWN: palette.neutral
    };
    return {
      animation: !prefersReducedMotion(),
      aria: { enabled: true },
      grid: { left: 76, right: 20, top: 12, bottom: 24, containLabel: true },
      tooltip: { trigger: "axis", valueFormatter: (value) => formatCount(Number(value)) },
      xAxis: {
        type: "value", name: "Records", minInterval: 1,
        axisLabel: { color: palette.muted },
        splitLine: { lineStyle: { color: palette.border, type: "dashed" } }
      },
      yAxis: {
        type: "category", inverse: true,
        data: categories.map((item) => riskLabel(item.category)),
        axisLabel: { color: palette.muted }
      },
      series: [{
        id: "recorded-risk-distribution",
        name: "Source records",
        type: "bar",
        barMaxWidth: 22,
        itemStyle: {
          borderRadius: [0, 4, 4, 0],
          color: (params: { dataIndex?: number }) => colors[categories[params.dataIndex ?? -1]?.category ?? "UNKNOWN"] ?? palette.neutral
        },
        data: categories.map((item) => item.count)
      }]
    };
  };
}

function recordCount(data: ThreatAnalytics): number {
  return "alertRecords" in data ? data.alertRecords : data.signalRecords;
}

function riskLabel(category: string): string {
  return RISK_LABELS[category] ?? `Unknown (${category})`;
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

function utcAxisLabel(value: string | number): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date(Number(value)));
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function isOperationsOverviewRange(value: string): value is OperationsOverviewRange {
  return Object.hasOwn(OPERATIONS_OVERVIEW_RANGES, value);
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
