import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createOidcAuthProvider } from "../auth/authProvider.js";
import { createInMemoryOidcSessionSource } from "../auth/oidcSessionSource.js";
import { normalizeSession } from "../auth/session.js";
import { SESSION_STATES } from "../auth/sessionState.js";
import { WORKSPACE_ROUTE_REGISTRY } from "../workspace/WorkspaceRouteRegistry.js";
import { ApplicationShell } from "./ApplicationShell.js";

describe("ApplicationShell", () => {
  it("keeps breadcrumbs, page title, theme settings and session controls in the compact shell", () => {
    renderShell();

    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Fraud Detection Platform");
    expect(screen.getByRole("heading", { name: "Transaction Scoring" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByLabelText("Session settings")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fraud Detection Platform home" })).toHaveTextContent("Fraud DetectionPlatform");
  });

  it("uses an accessible collapsible sidebar without losing route labels", () => {
    renderShell();

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("link", { name: "Transactions" }).some((link) => link.getAttribute("aria-current") === "page")).toBe(true);
    expect(document.querySelectorAll('.workspaceNavigationIcon[aria-hidden="true"]')).toHaveLength(3);
  });

  it("opens the keyboard-managed mobile drawer and closes it after route selection", () => {
    const onWorkspaceChange = vi.fn();
    renderShell(onWorkspaceChange);

    fireEvent.click(screen.getByRole("button", { name: "Open workspace navigation" }));
    const drawer = screen.getByRole("dialog", { name: "Workspace navigation" });
    fireEvent.click(within(drawer).getByRole("link", { name: "Global fraud cases" }));

    expect(onWorkspaceChange).toHaveBeenCalledWith("analyst");
    expect(screen.queryByRole("dialog", { name: "Workspace navigation" })).not.toBeInTheDocument();
  });
});

function renderShell(onWorkspaceChange = vi.fn()) {
  return render(
    <ApplicationShell
      workspacePage="transactionScoring"
      workspaceRoutes={[
        WORKSPACE_ROUTE_REGISTRY.transactionScoring,
        WORKSPACE_ROUTE_REGISTRY.analyst,
        WORKSPACE_ROUTE_REGISTRY.policySecurity
      ]}
      onWorkspaceChange={onWorkspaceChange}
      session={normalizeSession({ userId: "analyst-with-a-long-profile-name", roles: ["FRAUD_OPS_ADMIN"] })}
      sessionState={{ status: SESSION_STATES.AUTHENTICATED }}
      authProvider={createOidcAuthProvider(createInMemoryOidcSessionSource())}
      onSessionChange={vi.fn()}
    >
      <section><h2>Scoring stream</h2></section>
    </ApplicationShell>
  );
}
