import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TransactionMonitorTable } from "./TransactionMonitorTable.tsx";

describe("TransactionMonitorTable alert recommendation", () => {
  it.each([
    ["true", true, "Review recommended", "classificationReview", false],
    ["false", false, "No review recommendation", "classificationNeutral", false],
    ["null", null, "Unknown", "classificationNeutral", false],
    ["undefined", undefined, "Unknown", "classificationNeutral", false],
    ["absent", undefined, "Unknown", "classificationNeutral", true]
  ])("renders %s without claiming a final decision", (_state, value, label, style, omitRecommendation) => {
    const item = transaction();
    if (!omitRecommendation) item.alertRecommended = value;

    render(<TransactionMonitorTable transactions={[item]} />);

    expect(screen.getByRole("columnheader", { name: "Alert recommendation" })).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /txn-tristate/ });
    expect(within(row).getByText(label)).toHaveClass("classificationPill", style);
    expect(row).not.toHaveTextContent(/\bLegitimate\b|\bApproved\b|fraud decision|payment decision/i);
  });

  it("trims a safe merchant name for transaction list display", () => {
    const item = transaction();
    item.merchantInfo.merchantName = "  Northwind Books  ";

    render(<TransactionMonitorTable transactions={[item]} />);

    const row = screen.getByRole("row", { name: /txn-tristate/ });
    expect(within(row).getByText("Northwind Books")).toBeInTheDocument();
  });

  it("renders an invalid scored timestamp as unavailable without crashing", () => {
    const item = transaction();
    item.scoredAt = "2026-02-30T10:00:00Z";

    render(<TransactionMonitorTable transactions={[item]} />);

    const row = screen.getByRole("row", { name: /txn-tristate/ });
    expect(within(row).getByText("Not available")).toBeInTheDocument();
  });

  it("keeps the original scored timestamp available for timezone inspection", () => {
    const item = transaction();
    render(<TransactionMonitorTable transactions={[item]} />);

    const timestamp = screen.getByRole("row", { name: /txn-tristate/ }).querySelector("time");
    expect(timestamp).toHaveAttribute("dateTime", item.scoredAt);
    expect(timestamp).toHaveAttribute("title", item.scoredAt);
  });

  it("opens a repeated transaction id using the selected scoring occurrence token", () => {
    const onOpenTransaction = vi.fn();
    const firstToken = "a".repeat(64);
    const secondToken = "b".repeat(64);
    render(
      <TransactionMonitorTable
        transactions={[
          { ...transaction(), scoringOccurrenceToken: firstToken },
          { ...transaction(), scoringOccurrenceToken: secondToken }
        ]}
        onOpenTransaction={onOpenTransaction}
      />
    );

    const detailButtons = screen.getAllByRole("button", { name: "Details for transaction txn-tristate" });
    expect(detailButtons).toHaveLength(2);
    fireEvent.click(detailButtons[1]);

    expect(onOpenTransaction).toHaveBeenCalledWith("txn-tristate", secondToken);
  });

  it("keeps long transaction IDs compact and exposes the exact value on disclosure", () => {
    const item = transaction();
    item.transactionId = "1234567890abcdefghijklmnopqrstuvWXYZ12345678";
    render(<TransactionMonitorTable transactions={[item]} />);

    const shortId = "1234567890…12345678";
    const disclosure = screen.getByText(shortId);
    expect(disclosure).toHaveAttribute("aria-label", `Reveal full transaction ID ${item.transactionId}`);
    fireEvent.click(disclosure);
    expect(screen.getByText(item.transactionId)).toBeInTheDocument();
    const row = screen.getByRole("row", { name: new RegExp(item.transactionId) });
    expect(within(row).getAllByRole("cell")[3]).toHaveClass("numericCell");
  });

  it("keeps repeated transaction rows distinct when an occurrence reference is unavailable", () => {
    const item = transaction();
    render(<TransactionMonitorTable transactions={[item, { ...item }]} />);

    expect(screen.getAllByRole("row", { name: /txn-tristate/ })).toHaveLength(2);
    expect(screen.getAllByText("Occurrence reference unavailable")).toHaveLength(2);
  });
});

function transaction() {
  return {
    transactionId: "txn-tristate",
    customerId: "customer-1",
    merchantInfo: { merchantName: "Merchant", channel: "ECOMMERCE" },
    transactionAmount: { amount: 10, currency: "USD" },
    scoredAt: "2026-11-04T10:00:00Z",
    fraudScore: 0.91,
    riskLevel: "CRITICAL"
  };
}
