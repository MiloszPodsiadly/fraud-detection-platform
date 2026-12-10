import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WORKSPACE_ROUTE_ENTRIES, WORKSPACE_ROUTE_REGISTRY } from "./WorkspaceRouteRegistry.js";
import { authorizedWorkspaceRoutes } from "./WorkspaceDashboardShell.js";
import { WorkspaceNavigation } from "./WorkspaceNavigation.js";

describe("WorkspaceNavigation", () => {
  it("groups only supplied routes and exposes the current route semantically", () => {
    render(
      <WorkspaceNavigation
        workspacePage="transactionScoring"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.transactionScoring, WORKSPACE_ROUTE_REGISTRY.policySecurity]}
        onWorkspaceChange={vi.fn()}
      />
    );

    const navigation = screen.getByRole("navigation", { name: "Primary workspace sections" });
    expect(within(navigation).getByRole("heading", { name: "Operations" })).toBeInTheDocument();
    expect(within(navigation).getByRole("heading", { name: "Platform" })).toBeInTheDocument();
    expect(within(navigation).queryByRole("heading", { name: "Intelligence" })).not.toBeInTheDocument();
    expect(within(navigation).getByRole("link", { name: "Transactions" })).toHaveAttribute("aria-current", "page");
    expect(within(navigation).getByRole("link", { name: "Security settings" })).toHaveAttribute("href", "?workspace=policy-security");
    expect(within(navigation).queryByRole("link", { name: "Global fraud cases" })).not.toBeInTheDocument();
  });

  it("uses route registry identity when a workspace is selected", () => {
    const onWorkspaceChange = vi.fn();
    render(
      <WorkspaceNavigation
        workspacePage="transactionScoring"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.transactionScoring, WORKSPACE_ROUTE_REGISTRY.analyst]}
        onWorkspaceChange={onWorkspaceChange}
      />
    );

    fireEvent.click(screen.getByRole("link", { name: "Global fraud cases" }));
    expect(onWorkspaceChange).toHaveBeenCalledOnce();
    expect(onWorkspaceChange).toHaveBeenCalledWith("analyst");
  });

  it("hides every route whose exact read capability is not true", () => {
    const authorized = authorizedWorkspaceRoutes(WORKSPACE_ROUTE_ENTRIES, {
      canReadFraudCases: true,
      canReadAlerts: false,
      canReadTransactions: undefined,
      canReadSuspiciousTransactions: true,
      canReadGovernanceAdvisories: false,
      canReadModelGovernance: undefined,
      canReadPolicyGovernance: true,
      canReadPolicySecurity: false
    });

    expect(authorized.map((route) => route.key)).toEqual([
      "suspiciousTransactions",
      "analyst",
      "policyGovernance"
    ]);
  });

  it("keeps collapsed links keyboard-accessible with their full names", () => {
    render(
      <WorkspaceNavigation
        workspacePage="fraudTransaction"
        workspaceRoutes={[WORKSPACE_ROUTE_REGISTRY.fraudTransaction]}
        collapsed
        onWorkspaceChange={vi.fn()}
      />
    );

    expect(screen.getByRole("link", { name: "Alerts" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("heading", { name: "Operations" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Alerts" }).querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("uses decorative route-specific icons rather than route-label initials", () => {
    render(
      <WorkspaceNavigation
        workspacePage="transactionScoring"
        onWorkspaceChange={vi.fn()}
      />
    );

    const navigation = screen.getByRole("navigation", { name: "Primary workspace sections" });
    const links = within(navigation).getAllByRole("link");
    expect(links).toHaveLength(WORKSPACE_ROUTE_ENTRIES.length);
    for (const link of links) {
      expect(link.querySelector("svg.workspaceNavigationIcon")).toHaveAttribute("aria-hidden", "true");
      expect(link.querySelector("svg.workspaceNavigationIcon path")).toBeTruthy();
      expect(link.querySelector(".workspaceNavigationMark")).toBeNull();
    }
  });
});
