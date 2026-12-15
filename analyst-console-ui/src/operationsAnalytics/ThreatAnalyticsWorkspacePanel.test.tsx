import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThreatAnalyticsWorkspacePanel } from "./ThreatAnalyticsWorkspacePanel.js";
import type { OperationsChartPalette } from "./OperationsEChart.js";
import type { OperationsAlertAnalytics, OperationsSuspiciousSignalAnalytics } from "./operationsAnalyticsContracts.js";

const chart = vi.hoisted(() => ({
  labels: [] as string[],
  series: [] as unknown[]
}));

vi.mock("./OperationsEChart.js", () => ({
  OperationsEChart: ({ label, optionFactory }: { label: string; optionFactory: (palette: OperationsChartPalette) => { series?: unknown[] } }) => {
    chart.labels.push(label);
    chart.series.push(optionFactory({
      ink: "#172332", muted: "#526274", border: "#dce3ea", accent: "#2459be",
      low: "#3f7b55", medium: "#d9a441", high: "#b75f3b", critical: "#b42330",
      neutral: "#59625e", secondaryBlue: "#5276e8"
    }).series);
    return <div role="img" aria-label={label} />;
  }
}));

const refreshState = {
  paused: false,
  suspensionReason: null,
  newDataAvailable: false,
  halted: false,
  consecutiveFailures: 0,
  requestCount: 0,
  lastLatencyMs: null,
  lastCompletedAt: null,
  nextRefreshAt: null,
  refreshNow: vi.fn(),
  setPaused: vi.fn()
};

describe("ThreatAnalyticsWorkspacePanel", () => {
  it("shows independently sourced alert activity and risk shares with an explicit denominator", () => {
    chart.labels.length = 0;
    chart.series.length = 0;
    const data = alertAnalytics();
    render(<ThreatAnalyticsWorkspacePanel
      source="alerts"
      panel={{ status: "ready", data }}
      range="1h"
      onRangeChange={vi.fn()}
      refreshState={refreshState}
      onPauseChange={vi.fn()}
    />);

    expect(screen.getByRole("heading", { name: "Alert activity" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Alert occurrence activity" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recorded risk distribution" })).toBeInTheDocument();
    expect(screen.getByText("2", { selector: ".operationsThreatContext dd" })).toBeInTheDocument();
    expect(screen.getByText(/not a unique threat count or a confirmed fraud outcome/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Source and population details"));
    expect(screen.getByText("Persisted alert records grouped by alertTimestamp.")).toBeInTheDocument();
    expect(chart.labels).toHaveLength(2);

    fireEvent.click(screen.getAllByText("View chart data as a table")[1]!);
    const table = screen.getAllByRole("table")[1]!;
    expect(within(table).getByRole("row", { name: "Critical 1 50.0%" })).toBeInTheDocument();
    expect(within(table).getByRole("row", { name: "Unknown 1 50.0%" })).toBeInTheDocument();
  });

  it("keeps suspicious-signal source and denominator separate from alerts", () => {
    const onRangeChange = vi.fn();
    render(<ThreatAnalyticsWorkspacePanel
      source="suspicious-signals"
      panel={{ status: "ready", data: suspiciousAnalytics() }}
      range="24h"
      onRangeChange={onRangeChange}
      refreshState={refreshState}
      onPauseChange={vi.fn()}
    />);

    expect(screen.getByRole("heading", { name: "Suspicious signal activity" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Signal detection activity" })).toBeInTheDocument();
    expect(screen.getByText(/not an alert, unique threat count or confirmed fraud outcome/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Source and population details"));
    expect(screen.getByText("Persisted suspicious-signal records grouped by their recorded detection timestamp.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Reporting window"), { target: { value: "7d" } });
    expect(onRangeChange).toHaveBeenCalledWith("7d");
  });

  it("does not render chart data for a restricted source", () => {
    render(<ThreatAnalyticsWorkspacePanel
      source="suspicious-signals"
      panel={{ status: "restricted", data: null }}
      range="24h"
      onRangeChange={vi.fn()}
      refreshState={refreshState}
      onPauseChange={vi.fn()}
    />);

    expect(screen.getByText("Access restricted")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});

function alertAnalytics(): OperationsAlertAnalytics {
  return {
    generatedAt: "2026-12-10T12:00:00Z",
    window: {
      from: "2026-12-10T11:00:00Z", to: "2026-12-10T12:00:00Z", bucketSeconds: 300,
      intervalSemantics: "UTC_HALF_OPEN", timezone: "UTC", completenessSemantics: "COMPLETE_CLOSED_BUCKETS_ONLY"
    },
    populationSemantics: "Persisted alert records grouped by alertTimestamp.",
    coverageSemantics: "Alert records without occurrence time are excluded.",
    alertRecords: 2,
    activity: Array.from({ length: 12 }, (_, index) => ({
      from: new Date(Date.parse("2026-12-10T11:00:00Z") + index * 300_000).toISOString(),
      to: new Date(Date.parse("2026-12-10T11:00:00Z") + (index + 1) * 300_000).toISOString(),
      count: index === 11 ? 2 : 0
    })),
    riskDistribution: [
      { category: "LOW", count: 0 }, { category: "MEDIUM", count: 0 },
      { category: "HIGH", count: 0 }, { category: "CRITICAL", count: 1 }, { category: "UNKNOWN", count: 1 }
    ]
  };
}

function suspiciousAnalytics(): OperationsSuspiciousSignalAnalytics {
  return {
    generatedAt: "2026-12-10T12:00:00Z",
    window: {
      from: "2026-12-09T12:00:00Z", to: "2026-12-10T12:00:00Z", bucketSeconds: 3_600,
      intervalSemantics: "UTC_HALF_OPEN", timezone: "UTC", completenessSemantics: "COMPLETE_CLOSED_BUCKETS_ONLY"
    },
    populationSemantics: "Persisted suspicious signal detections grouped by detectedAt.",
    coverageSemantics: "Signal records without detection time are excluded.",
    signalRecords: 1,
    activity: Array.from({ length: 24 }, (_, index) => ({
      from: new Date(Date.parse("2026-12-09T12:00:00Z") + index * 3_600_000).toISOString(),
      to: new Date(Date.parse("2026-12-09T12:00:00Z") + (index + 1) * 3_600_000).toISOString(),
      count: index === 23 ? 1 : 0
    })),
    riskDistribution: [
      { category: "LOW", count: 0 }, { category: "MEDIUM", count: 0 },
      { category: "HIGH", count: 1 }, { category: "CRITICAL", count: 0 }, { category: "UNKNOWN", count: 0 }
    ]
  };
}
