import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SESSION_STATES } from "../auth/sessionState.js";
import { AlertsListPage } from "./AlertsListPage.jsx";

describe("AlertsListPage frame", () => {
  it("renders only its active workspace content for an authenticated session", () => {
    render(
      <AlertsListPage sessionState={{ status: SESSION_STATES.AUTHENTICATED }}>
        <section><h2>Alert review queue</h2></section>
      </AlertsListPage>
    );

    expect(screen.getByRole("heading", { name: "Alert review queue" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
  });

  it("renders a session-required panel instead of protected workspace content when unauthenticated", () => {
    render(
      <AlertsListPage
        sessionState={{ status: SESSION_STATES.UNAUTHENTICATED }}
        onRetry={vi.fn()}
      >
        <section><h2>Alert review queue</h2></section>
      </AlertsListPage>
    );

    expect(screen.getByRole("heading", { name: "Session required" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Alert review queue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
  });

  it("surfaces route normalization and controlled refresh notices", () => {
    render(
      <AlertsListPage
        routeFallbackNotice={'Unknown workspace route "bad"; showing Fraud Case workspace.'}
        refreshNotice={{ title: "Refresh could not start.", message: "Try again." }}
        sessionState={{ status: SESSION_STATES.AUTHENTICATED }}
      >
        <section><h2>Fraud Case Work Queue</h2></section>
      </AlertsListPage>
    );

    expect(screen.getByText("Workspace route normalized.")).toBeInTheDocument();
    expect(screen.getByText('Unknown workspace route "bad"; showing Fraud Case workspace.')).toBeInTheDocument();
    expect(screen.getByText("Refresh could not start.")).toBeInTheDocument();
    expect(screen.getByText("Try again.")).toBeInTheDocument();
    expect(screen.queryByText(/alert-/)).not.toBeInTheDocument();
  });

  it.each([401, 403])("keeps API access failures explicit for status %s", (status) => {
    render(
      <AlertsListPage
        error={{ status }}
        onRetry={vi.fn()}
        sessionState={{ status: SESSION_STATES.AUTHENTICATED }}
      >
        <section><h2>Alert review queue</h2></section>
      </AlertsListPage>
    );

    expect(screen.queryByRole("heading", { name: "Alert review queue" })).not.toBeInTheDocument();
  });
});
