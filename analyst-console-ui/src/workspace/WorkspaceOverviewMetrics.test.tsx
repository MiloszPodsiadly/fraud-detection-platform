import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WorkspaceOverviewMetrics } from "./WorkspaceOverviewMetrics.js";
import { WORKSPACE_ROUTE_REGISTRY } from "./WorkspaceRouteRegistry.js";

const emptyCounters = { alerts: null, fraudCases: null, suspiciousTransactions: null, transactions: null };

describe("WorkspaceOverviewMetrics", () => {
  it("keeps navigation links out of the metrics summary and labels signal totals precisely", () => {
    render(
      <WorkspaceOverviewMetrics
        workspacePage="suspiciousTransactions"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.suspiciousTransactions]}
        workspaceCounters={{ ...emptyCounters, suspiciousTransactions: 98 }}
        canReadSuspiciousTransactions
      />
    );

    const overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Suspicious signals");
    expect(overview).toHaveTextContent("98");
    expect(overview).toHaveTextContent("Workspace signal total. Not page count, fraud count, case count, or analyst workload.");
    expect(within(overview).queryByRole("link")).not.toBeInTheDocument();
    expect(overview).not.toHaveTextContent(/confirmed fraud|page total|total pages|pagination total/i);
  });

  it("shows unavailable instead of zero when the signal summary read fails", () => {
    render(
      <WorkspaceOverviewMetrics
        workspacePage="suspiciousTransactions"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.suspiciousTransactions]}
        workspaceCounters={emptyCounters}
        workspaceCountersStatus={{
          degraded: true,
          failedCounters: ["suspiciousTransactions"],
          errorByCounter: { suspiciousTransactions: "MongoTimeoutException customer-1 cursor-secret" },
          stale: false
        }}
        canReadSuspiciousTransactions
      />
    );

    const overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Unavailable");
    expect(overview).toHaveTextContent("Signal total unavailable");
    expect(overview).not.toHaveTextContent(/\b0\b|MongoTimeoutException|cursor-secret/);
  });

  it("does not leak supplied values while a counter authority is unknown", () => {
    render(
      <WorkspaceOverviewMetrics
        workspacePage="transactionScoring"
        workspaceRoutes={[
          WORKSPACE_ROUTE_REGISTRY.transactionScoring,
          WORKSPACE_ROUTE_REGISTRY.fraudTransaction,
          WORKSPACE_ROUTE_REGISTRY.suspiciousTransactions,
          WORKSPACE_ROUTE_REGISTRY.analyst
        ]}
        workspaceCounters={{ alerts: 9101, fraudCases: 9202, suspiciousTransactions: 9303, transactions: 9404 }}
        alertPage={{ totalElements: 9101 }}
        transactionPage={{ totalElements: 9404 }}
        fraudCaseSummary={{ totalFraudCases: 9202 }}
        fraudCaseTotalElements={9202}
      />
    );

    const overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Unavailable");
    for (const ownerCount of ["9101", "9202", "9303", "9404"]) {
      expect(overview).not.toHaveTextContent(ownerCount);
    }
  });

  it("labels retained authorized counts as last known and ignores filtered page totals", () => {
    render(
      <WorkspaceOverviewMetrics
        workspacePage="transactionScoring"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.transactionScoring]}
        workspaceCounters={{ ...emptyCounters, transactions: 5 }}
        transactionPage={{ totalElements: 72 }}
        workspaceCountersStatus={{
          degraded: true,
          failedCounters: ["transactions"],
          errorByCounter: { transactions: "Counter unavailable" },
          stale: true
        }}
        canReadTransactions
      />
    );

    const overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Transactions");
    expect(overview).toHaveTextContent("5");
    expect(overview).toHaveTextContent("Last known value");
    expect(overview).not.toHaveTextContent("72");
  });

  it("keeps malformed values unavailable and shows explicit authorized zeroes", () => {
    const { rerender } = render(
      <WorkspaceOverviewMetrics
        workspacePage="transactionScoring"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.transactionScoring]}
        workspaceCounters={{ ...emptyCounters, transactions: { value: 42 } as never }}
        canReadTransactions
      />
    );

    let overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Unavailable");
    expect(overview).not.toHaveTextContent("42");

    rerender(
      <WorkspaceOverviewMetrics
        workspacePage="transactionScoring"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.transactionScoring, WORKSPACE_ROUTE_REGISTRY.reports]}
        workspaceCounters={{ ...emptyCounters, transactions: 0 }}
        governanceAnalytics={{ totals: { advisories: 0 } }}
        canReadTransactions
        canReadGovernanceAdvisories
      />
    );
    overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Transactions");
    expect(overview).toHaveTextContent("0");
    expect(overview).toHaveTextContent("Audit analytics");
  });

  it("does not claim evidence is current based only on read authority", () => {
    render(
      <WorkspaceOverviewMetrics
        workspacePage="shadowPerformance"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.shadowPerformance]}
        workspaceCounters={emptyCounters}
        canReadModelGovernance
      />
    );

    const overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Model evidence");
    expect(overview).toHaveTextContent("Not verified");
    expect(overview).toHaveTextContent("Evidence freshness is not checked by the workspace summary.");
    expect(overview).not.toHaveTextContent(/fraud count/i);
  });

  it("does not retain governance totals after authority becomes unknown or denied", () => {
    const { rerender } = render(governanceMetrics({
      authority: true,
      analytics: { totals: { advisories: 91 } },
      queue: { count: 92 }
    }));

    expect(screen.getByRole("region", { name: "Workspace overview metrics" })).toHaveTextContent("91");
    expect(screen.getByRole("region", { name: "Workspace overview metrics" })).toHaveTextContent("92");

    rerender(governanceMetrics({
      authority: undefined,
      analytics: { totals: { advisories: 91 } },
      queue: { count: 92 }
    }));
    let overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Unavailable");
    expect(overview).not.toHaveTextContent("91");
    expect(overview).not.toHaveTextContent("92");

    rerender(governanceMetrics({
      authority: false,
      analytics: { totals: { advisories: 91 } },
      queue: { count: 92 }
    }));
    overview = screen.getByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("No access");
    expect(overview).toHaveTextContent("Access unavailable");
    expect(overview).not.toHaveTextContent("91");
    expect(overview).not.toHaveTextContent("92");
  });
});

function governanceMetrics({ authority, analytics, queue }: {
  authority: boolean | undefined;
  analytics?: { totals?: { advisories?: unknown } };
  queue?: { count?: unknown };
}) {
  return (
    <WorkspaceOverviewMetrics
      workspacePage="reports"
      workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.reports, WORKSPACE_ROUTE_REGISTRY.compliance]}
      canReadGovernanceAdvisories={authority}
      governanceAnalytics={analytics}
      advisoryQueue={queue}
    />
  );
}
