import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OperationsOverviewPage } from "./OperationsOverviewPage.js";

const refreshState = {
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

describe("OperationsOverviewPage hierarchy", () => {
  it("puts core activity first and groups business indicators below threat analytics", () => {
    const unavailable = { status: "unavailable" as const, data: null };
    const { container } = render(<OperationsOverviewPage
      range="24h"
      onRangeChange={vi.fn()}
      query={{ from: "2026-12-10T00:00:00.000Z", to: "2026-12-11T00:00:00.000Z", bucketSeconds: 3_600 }}
      snapshot={{
        scopeKey: "session",
        transactions: unavailable,
        alerts: unavailable,
        suspiciousSignals: unavailable,
        fraudCases: unavailable
      }}
      transactionActivity={{ status: "unavailable", records: [], stale: false }}
      alertActivity={{ status: "unavailable", records: [], stale: false }}
      onOpenAlert={vi.fn()}
      onOpenScoredTransaction={vi.fn()}
      refreshState={refreshState}
      onPauseChange={vi.fn()}
      onRefresh={vi.fn()}
    />);

    const main = screen.getByRole("main", { name: "Operations overview" });
    const primary = within(main).getByRole("region", { name: "Activity and risk" });
    const threat = within(main).getByRole("region", { name: "Threat activity and model signals" });
    const business = within(main).getByRole("region", { name: "Decision context and case health" });
    const primaryGrid = primary.querySelector(".operationsPrimaryChartGrid") as HTMLElement;
    const threatGrid = threat.querySelector(".operationsThreatOverviewGrid") as HTMLElement;
    const businessGrid = business.querySelector(".operationsBusinessOverviewGrid") as HTMLElement;
    const casesGrid = business.querySelector(".operationsCaseOverviewGrid") as HTMLElement;
    const latestActivity = within(main).getByRole("heading", { name: "Latest activity" });

    expect(within(primaryGrid).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Scored transaction activity",
      "Scored transaction risk distribution"
    ]);
    expect(within(threatGrid).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Threat activity",
      "Score distribution"
    ]);
    expect(within(businessGrid).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Review recommendation rate",
      "Transaction channels",
      "Transaction value by currency"
    ]);
    expect(within(casesGrid).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Active case aging",
      "Current case workload"
    ]);

    const directChildren = Array.from(main.children);
    const childIndex = (element: Element) => directChildren.findIndex((child) => child.contains(element));
    expect(childIndex(primary)).toBeLessThan(childIndex(threat));
    expect(childIndex(threat)).toBeLessThan(childIndex(business));
    expect(childIndex(business)).toBeLessThan(childIndex(latestActivity));
    expect(container.querySelectorAll(".operationsChartHeader .eyebrow")).toHaveLength(0);
  });

  it("keeps per-chart provenance available without repeating the reporting window in every card", () => {
    render(<OperationsOverviewPage
      range="24h"
      onRangeChange={vi.fn()}
      query={{ from: "2026-12-10T00:00:00.000Z", to: "2026-12-11T00:00:00.000Z", bucketSeconds: 3_600 }}
      snapshot={{
        scopeKey: "session",
        transactions: { status: "restricted", data: null },
        alerts: { status: "restricted", data: null },
        suspiciousSignals: { status: "restricted", data: null },
        fraudCases: { status: "restricted", data: null }
      }}
      transactionActivity={{ status: "restricted", records: [], stale: false }}
      alertActivity={{ status: "restricted", records: [], stale: false }}
      onOpenAlert={vi.fn()}
      onOpenScoredTransaction={vi.fn()}
      refreshState={refreshState}
      onPauseChange={vi.fn()}
      onRefresh={vi.fn()}
    />);

    const primary = screen.getByRole("region", { name: "Activity and risk" });
    const scopeDetails = within(primary).getAllByText("Data scope and source")[0]!.closest("details")!;
    fireEvent.click(within(scopeDetails).getByText("Data scope and source"));

    expect(scopeDetails).toHaveAttribute("open");
    expect(within(scopeDetails).getByText("Source")).toBeInTheDocument();
    expect(within(scopeDetails).getByText("Reporting window")).toBeInTheDocument();
    expect(within(scopeDetails).getByText("Source freshness")).toBeInTheDocument();
    expect(Array.from(scopeDetails.querySelectorAll("dd")).join(" ")).toContain("2026");
  });
});
