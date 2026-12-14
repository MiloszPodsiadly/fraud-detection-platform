import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TransactionScoringWorkspacePage } from "./TransactionScoringWorkspacePage.tsx";

describe("TransactionScoringWorkspacePage", () => {
  it("shows the last successful refresh and a truthful paused update state", () => {
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [], page: 0, size: 25, totalPages: 0, totalElements: 0 }}
        isLoading={false}
        error={null}
        lastSuccessfulAt="2026-12-08T10:00:00Z"
        liveUpdateState={refreshState({ paused: true })}
        onRetry={vi.fn()}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    const context = screen.getByLabelText("Transaction stream context");
    expect(context).toHaveTextContent("Last successful refresh");
    expect(context).toHaveTextContent("2026");
    expect(context).toHaveTextContent("Automatic updates");
    expect(context).toHaveTextContent("Paused by analyst");
  });

  it("opens a full detail route using the row's exact scoring occurrence token", () => {
    const onOpenTransaction = vi.fn();
    const row = transaction("txn-1");
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [row], page: 0, size: 25, totalPages: 1, totalElements: 1 }}
        isLoading={false}
        error={null}
        onRetry={vi.fn()}
        onOpenTransaction={onOpenTransaction}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    const details = screen.getByRole("button", { name: "Details for transaction txn-1" });
    expect(details).toHaveAttribute("data-detail-origin", "transaction-txn-1");
    fireEvent.click(details);

    expect(onOpenTransaction).toHaveBeenCalledWith("txn-1", row.scoringOccurrenceToken);
  });

  it("keeps contextual analysis scoped to the currently loaded page", () => {
    const first = transaction("txn-1");
    const second = transaction("txn-2");
    second.riskLevel = "LOW";
    second.alertRecommended = false;

    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [first, second], page: 0, size: 25, totalPages: 1, totalElements: 2 }}
        isLoading={false}
        error={null}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    const analysis = screen.getByText("Loaded-page analysis").closest("details");
    expect(analysis).not.toHaveAttribute("open");
    fireEvent.click(screen.getByText("Loaded-page analysis"));
    expect(analysis).toHaveAttribute("open", "");
    expect(screen.getByRole("progressbar", { name: "CRITICAL risk: 1 of 2 loaded records" })).toHaveValue(1);
    expect(analysis).toHaveTextContent("1 of 2 eligible records (50.0%)");
    expect(analysis).toHaveTextContent("ECOMMERCE 2");
    expect(analysis).toHaveTextContent("currently loaded page, not the full filtered result set");
  });

  it("shows a page-scoped risk distribution including missing classifications", () => {
    const unknownRisk = transaction("txn-unknown-risk");
    unknownRisk.riskLevel = null;
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [transaction("txn-high"), unknownRisk], page: 0, size: 25, totalPages: 1, totalElements: 2 }}
        isLoading={false}
        error={null}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText("Loaded-page analysis"));
    expect(screen.getByRole("region", { name: "Loaded-page risk distribution" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "CRITICAL risk: 1 of 2 loaded records" })).toHaveValue(1);
    expect(screen.getByRole("progressbar", { name: "Unknown risk: 1 of 2 loaded records" })).toHaveValue(1);
  });

  it("shows actual applied values and removes one filter without clearing the others", () => {
    const onTransactionFiltersChange = vi.fn();
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [], page: 0, size: 25, totalPages: 0, totalElements: 0 }}
        transactionPageRequest={{ page: 2, size: 25, query: "merchant-7", riskLevel: "HIGH", status: "SUSPICIOUS" }}
        isLoading={false}
        error={null}
        onTransactionFiltersChange={onTransactionFiltersChange}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Remove search filter: merchant-7" })).toHaveTextContent("Search: merchant-7");
    expect(screen.getByRole("button", { name: "Remove risk filter: HIGH" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove alert recommendation filter: Review recommended" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove risk filter: HIGH" }));

    expect(onTransactionFiltersChange).toHaveBeenCalledWith(expect.objectContaining({
      page: 0,
      query: "merchant-7",
      riskLevel: "ALL",
      status: "SUSPICIOUS"
    }));
  });

  it("does not offer an unbound detail link when the occurrence token is missing", () => {
    const row = transaction("txn-1");
    delete row.scoringOccurrenceToken;
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [row], page: 0, size: 25, totalPages: 1, totalElements: 1 }}
        isLoading={false}
        error={null}
        onRetry={vi.fn()}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
        onOpenTransaction={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: "Details for transaction txn-1" })).not.toBeInTheDocument();
    expect(screen.getByText("Occurrence reference unavailable")).toBeInTheDocument();
  });

  it("uses recommendation wording while keeping the existing backend filter values", () => {
    const onTransactionFiltersChange = vi.fn();
    render(
      <TransactionScoringWorkspacePage
        transactionPage={{ content: [], page: 0, size: 25, totalPages: 0, totalElements: 0 }}
        isLoading={false}
        error={null}
        onRetry={vi.fn()}
        onTransactionFiltersChange={onTransactionFiltersChange}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
        canReadTransactions
      />
    );

    const filter = screen.getByLabelText("Alert recommendation");
    expect(screen.getByRole("option", { name: "No review recommendation" })).toHaveValue("LEGITIMATE");
    expect(screen.getByRole("option", { name: "Review recommended" })).toHaveValue("SUSPICIOUS");

    fireEvent.change(filter, { target: { value: "LEGITIMATE" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));

    expect(onTransactionFiltersChange).toHaveBeenCalledWith(expect.objectContaining({
      status: "LEGITIMATE",
      page: 0
    }));
  });

  it("keeps pagination controls available for an empty page with valid navigation metadata", () => {
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [], page: 1, size: 25, totalElements: 26, totalPages: 2 }}
        isLoading={false}
        error={null}
        onRetry={vi.fn()}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    expect(screen.getByText("No scored transactions match this view")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("labels capped filtered totals as a display limit", () => {
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [], page: 0, size: 25, totalElements: 10_000, totalPages: 400, totalElementsCapped: true }}
        transactionPageRequest={{ page: 0, size: 25, query: "merchant", riskLevel: "ALL", status: "ALL" }}
        isLoading={false}
        error={null}
        onRetry={vi.fn()}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    expect(screen.getByText("10,000+")).toBeInTheDocument();
    expect(screen.getByText("filtered matches (display limit)")).toBeInTheDocument();
  });

  it("labels exact filtered totals as exact", () => {
    render(
      <TransactionScoringWorkspacePage
        canReadTransactions
        transactionPage={{ content: [], page: 0, size: 25, totalElements: 82, totalPages: 4, totalElementsCapped: false }}
        transactionPageRequest={{ page: 0, size: 25, query: "merchant", riskLevel: "ALL", status: "ALL" }}
        isLoading={false}
        error={null}
        onRetry={vi.fn()}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
      />
    );

    expect(screen.getByText("82")).toBeInTheDocument();
    expect(screen.getByText("total filtered scored transactions")).toBeInTheDocument();
  });

  it.each([false, undefined])("closes the whole page when read capability is %s even with a stale page", (capability) => {
    const retry = vi.fn();
    render(
      <TransactionScoringWorkspacePage
        transactionPage={{
          content: [transaction("txn-1")],
          page: 0,
          size: 25,
          totalPages: 1,
          totalElements: 1
        }}
        isLoading={false}
        error={null}
        onRetry={retry}
        onTransactionPageChange={vi.fn()}
        onTransactionPageSizeChange={vi.fn()}
        canReadTransactions={capability}
      />
    );

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Details for transaction/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Search")).not.toBeInTheDocument();
    expect(screen.queryByText("txn-1")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Page size")).not.toBeInTheDocument();
    expect(screen.getByText("Transaction reads unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(retry).not.toHaveBeenCalled();
  });
});

function refreshState(overrides = {}) {
  return {
    paused: false,
    suspensionReason: null,
    newDataAvailable: false,
    halted: false,
    consecutiveFailures: 0,
    requestCount: 1,
    lastLatencyMs: 120,
    lastCompletedAt: Date.parse("2026-12-08T10:00:00Z"),
    nextRefreshAt: Date.parse("2026-12-08T10:00:05Z"),
    ...overrides
  };
}

function transaction(transactionId) {
  return {
    transactionId,
    customerId: "customer-1",
    merchantInfo: { merchantName: "Merchant", channel: "ECOMMERCE" },
    transactionAmount: { amount: 10, currency: "USD" },
    alertRecommended: true,
    scoredAt: "2026-06-18T10:00:00Z",
    fraudScore: 0.91,
    riskLevel: "CRITICAL",
    scoringOccurrenceToken: "a".repeat(64)
  };
}
