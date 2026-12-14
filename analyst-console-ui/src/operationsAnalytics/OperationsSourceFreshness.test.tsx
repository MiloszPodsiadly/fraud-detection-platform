import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OperationsSourceFreshness } from "./OperationsSourceFreshness.js";

describe("OperationsSourceFreshness", () => {
  it("keeps independent source timestamps and labels a retained result after refresh failure", () => {
    const transactionTime = "2026-12-10T12:00:00Z";
    const alertTime = "2026-12-10T12:01:00Z";
    const { container } = render(
      <OperationsSourceFreshness sources={[
        { label: "Transactions", panel: { status: "ready", data: { generatedAt: transactionTime } } },
        { label: "Alerts", panel: { status: "error", data: { generatedAt: alertTime } } },
        { label: "Fraud cases", panel: { status: "restricted", data: null } }
      ]} />
    );

    expect(screen.getByLabelText("Source refresh timestamps")).toBeInTheDocument();
    expect(container.querySelectorAll("time")).toHaveLength(2);
    expect(container.querySelector('time[datetime="2026-12-10T12:00:00Z"]')).toBeInTheDocument();
    expect(screen.getByText(/Refresh failed · last successful/)).toContainHTML("<time");
    expect(screen.getByText("Restricted")).toBeInTheDocument();
  });

  it("distinguishes loading, unavailable and missing timestamp states", () => {
    render(
      <OperationsSourceFreshness sources={[
        { label: "Transactions", panel: { status: "loading", data: null } },
        { label: "Alerts", panel: { status: "unavailable", data: null } },
        { label: "Signals", panel: { status: "ready", data: null } }
      ]} />
    );

    expect(screen.getByText("Loading")).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByText("Timestamp not reported")).toBeInTheDocument();
  });
});
