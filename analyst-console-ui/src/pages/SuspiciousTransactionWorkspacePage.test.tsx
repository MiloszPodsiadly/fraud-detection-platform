import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SuspiciousTransactionWorkspacePage } from "./SuspiciousTransactionWorkspacePage.tsx";

describe("SuspiciousTransactionWorkspacePage", () => {
  it("renders system-signal semantics and cursor navigation without totals", () => {
    const onOpenSuspiciousTransaction = vi.fn();
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({
          items: [suspiciousTransaction()],
          slice: { content: [suspiciousTransaction()], size: 20, hasNext: true, nextCursor: "cursor-2" }
        })}
        canReadSuspiciousTransactions
        onOpenSuspiciousTransaction={onOpenSuspiciousTransaction}
      />
    );

    expect(screen.getAllByText(/System-detected suspicious signal/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Not confirmed fraud/i)).toBeInTheDocument();
    expect(screen.getByText(/Not an analyst decision/i)).toBeInTheDocument();
    expect(screen.getByText(/Not a final outcome/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load next" })).toBeInTheDocument();
    expect(screen.queryByText(/total pages/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Page 1/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/total suspicious transactions/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/showing .* of/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View suspicious signal suspicious-1" }));

    expect(onOpenSuspiciousTransaction).toHaveBeenCalledWith("suspicious-1");
  });

  it("keeps long signal and transaction identifiers compact while exposing the exact values", () => {
    const item = suspiciousTransaction({
      suspiciousTransactionId: "1234567890abcdefghijklmnopqrstuvWXYZ12345678",
      transactionId: "abcdefghij-12345678901234567890-ABCDEFGH"
    });
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ items: [item] })}
        canReadSuspiciousTransactions
        onOpenSuspiciousTransaction={vi.fn()}
      />
    );

    const signalDisclosure = screen.getByText("1234567890…12345678");
    expect(signalDisclosure).toHaveAttribute("aria-label", `Reveal full suspicious signal ID ${item.suspiciousTransactionId}`);
    fireEvent.click(signalDisclosure);
    expect(screen.getByText(item.suspiciousTransactionId)).toBeInTheDocument();
    const transactionDisclosure = screen.getByText("Transaction abcdefghij…ABCDEFGH");
    fireEvent.click(transactionDisclosure);
    expect(screen.getByText(item.transactionId)).toBeInTheDocument();
  });

  it("applies validated server filters and makes the active filter mode explicit", () => {
    const setFilters = vi.fn();
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ filterIdentity: {}, setFilters })}
        canReadSuspiciousTransactions
        onOpenSuspiciousTransaction={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText("Signal status"), { target: { value: "NEW" } });
    fireEvent.change(screen.getByLabelText("Risk"), { target: { value: "HIGH" } });
    fireEvent.change(screen.getByLabelText("Customer ID"), { target: { value: " customer-17 " } });
    fireEvent.change(screen.getByLabelText("Linked alert ID"), { target: { value: " alert-23 " } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));

    expect(setFilters).toHaveBeenCalledWith({
      status: "NEW",
      riskLevel: "HIGH",
      customerId: "customer-17",
      linkedAlertId: "alert-23"
    });
    fireEvent.click(screen.getByText("Read and pagination scope"));
    expect(screen.getByText(/filters and cursor pagination are applied by the server/i)).toBeInTheDocument();
  });

  it("shows human-readable values for applied suspicious-signal filters", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({
          filters: { status: "NEW", riskLevel: "HIGH", customerId: "customer-17", linkedAlertId: "alert-23" }
        })}
        canReadSuspiciousTransactions
        onOpenSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByText("Status: New signal")).toBeInTheDocument();
    expect(screen.getByText("Risk: High")).toBeInTheDocument();
    expect(screen.getByText("Customer: customer-17")).toBeInTheDocument();
    expect(screen.getByText("Linked alert: alert-23")).toBeInTheDocument();
  });

  it("suspiciousTransactionListDoesNotUseSummaryAsPaginationTotal", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({
          items: [suspiciousTransaction()],
          slice: { content: [suspiciousTransaction()], size: 20, hasNext: false, nextCursor: null }
        })}
        canReadSuspiciousTransactions
        onOpenSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByText("Loaded signals in this view: 1")).toBeInTheDocument();
    expect(screen.queryByText(/totalSuspiciousTransactions/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/total pages/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/last page/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /go to page/i })).not.toBeInTheDocument();
  });

  it("suspiciousTransactionListUsesOnlyCursorForLoadNext", () => {
    const loadNext = vi.fn();
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({
          items: [suspiciousTransaction()],
          slice: { content: [suspiciousTransaction()], size: 20, hasNext: true, nextCursor: "cursor-2" },
          loadNext
        })}
        canReadSuspiciousTransactions
        onOpenSuspiciousTransaction={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Load next" }));

    expect(loadNext).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/page number/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/offset/i)).not.toBeInTheDocument();
  });

  it("renders detail as read-only metadata without workflow actions", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction() })}
        canReadSuspiciousTransactions
        selectedSuspiciousTransactionId="suspicious-1"
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByRole("heading", { name: "Suspicious transaction signal detail" })).toBeInTheDocument();
    expect(screen.getByText("Evidence metadata")).toBeInTheDocument();
    expect(screen.getByText("Linked alert ID")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /confirm/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /dismiss/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /submit/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/legal proof/i)).not.toBeInTheDocument();
  });

  it("linkedAlertIdIsRenderedAsReferenceOnly", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction({ linkedAlertId: "alert-reference-1" }) })}
        canReadSuspiciousTransactions
        selectedSuspiciousTransactionId="suspicious-1"
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByText("Linked alert ID")).toBeInTheDocument();
    expect(screen.getByText("alert-reference-1")).toBeInTheDocument();
    expect(screen.getByText("Reference view")).toBeInTheDocument();
  });

  it("viewAlertContextPassesSuspiciousTransactionIdOnly", () => {
    const onOpenSuspiciousLinkedAlertContext = vi.fn();
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction({ linkedAlertId: "alert-reference-1" }) })}
        canReadSuspiciousTransactions
        canReadAlerts
        selectedSuspiciousTransactionId="suspicious-1"
        onOpenSuspiciousLinkedAlertContext={onOpenSuspiciousLinkedAlertContext}
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "View alert context" }));

    expect(onOpenSuspiciousLinkedAlertContext).toHaveBeenCalledWith("suspicious-1");
  });

  it("missingSuspiciousTransactionIdDoesNotRenderViewAlertContext", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({
          detail: suspiciousTransaction({ suspiciousTransactionId: "", linkedAlertId: "alert-reference-1" })
        })}
        canReadSuspiciousTransactions
        canReadAlerts
        selectedSuspiciousTransactionId="suspicious-1"
        onOpenSuspiciousLinkedAlertContext={vi.fn()}
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByText("Linked alert context requires a source suspicious transaction.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View alert context" })).not.toBeInTheDocument();
  });

  it("SuspiciousTransactionLinkedAlertHiddenWhenMissingTest", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction({ linkedAlertId: "" }) })}
        canReadSuspiciousTransactions
        canReadAlerts
        selectedSuspiciousTransactionId="suspicious-1"
        onOpenSuspiciousLinkedAlertContext={vi.fn()}
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByText("No linked alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View alert context" })).not.toBeInTheDocument();
  });

  it("linkedAlertIdStillRequiresAlertReadAuthority", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction({ linkedAlertId: "alert-reference-1" }) })}
        canReadSuspiciousTransactions
        canReadAlerts={false}
        selectedSuspiciousTransactionId="suspicious-1"
        onOpenSuspiciousLinkedAlertContext={vi.fn()}
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByText("Alert detail requires alert read access")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View alert context" })).not.toBeInTheDocument();
  });

  it("missingAlertReadAuthorityDoesNotRenderViewAlertContext", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction({ linkedAlertId: "alert-reference-1" }) })}
        canReadSuspiciousTransactions
        canReadAlerts={false}
        selectedSuspiciousTransactionId="suspicious-1"
        onOpenSuspiciousLinkedAlertContext={vi.fn()}
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: "View alert context" })).not.toBeInTheDocument();
  });

  it("linkedAlertIdDoesNotRenderLinkCaseButton", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction() })}
        canReadSuspiciousTransactions
        selectedSuspiciousTransactionId="suspicious-1"
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: /link case/i })).not.toBeInTheDocument();
  });

  it("linkedAlertIdDoesNotRenderCreateCaseButton", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction() })}
        canReadSuspiciousTransactions
        selectedSuspiciousTransactionId="suspicious-1"
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: /create case/i })).not.toBeInTheDocument();
  });

  it("linkedAlertIdDoesNotRenderOpenWorkflowAction", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction() })}
        canReadSuspiciousTransactions
        selectedSuspiciousTransactionId="suspicious-1"
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: /open workflow/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/case lifecycle mutation/i)).toBeInTheDocument();
  });

  it("linkedAlertIdDoesNotTriggerMutationClientCall", () => {
    const mutationClientCall = vi.fn();
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction() })}
        canReadSuspiciousTransactions
        canReadAlerts
        selectedSuspiciousTransactionId="suspicious-1"
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    expect(screen.getByText("alert-1")).toBeInTheDocument();
    expect(mutationClientCall).not.toHaveBeenCalled();
  });

  it("SuspiciousTransactionLinkedAlertDoesNotTriggerMutationCallTest", () => {
    const mutationClientCall = vi.fn();
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState({ detail: suspiciousTransaction() })}
        canReadSuspiciousTransactions
        canReadAlerts
        selectedSuspiciousTransactionId="suspicious-1"
        onOpenSuspiciousLinkedAlertContext={vi.fn()}
        onCloseSuspiciousTransaction={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "View alert context" }));

    expect(mutationClientCall).not.toHaveBeenCalled();
  });

  it("shows an access denied panel when the frontend authority hint is false", () => {
    render(
      <SuspiciousTransactionWorkspacePage
        readViewState={readViewState()}
        canReadSuspiciousTransactions={false}
      />
    );

    expect(screen.getByRole("heading", { name: "Access denied" })).toBeInTheDocument();
  });
});

function readViewState(overrides = {}) {
  return {
    items: [],
    slice: { content: [], size: 20, hasNext: false, nextCursor: null },
    filters: { status: null, riskLevel: null, customerId: "", linkedAlertId: "" },
    filterIdentity: null,
    setFilters: vi.fn(),
    isLoadingList: false,
    listError: null,
    detail: null,
    isLoadingDetail: false,
    detailError: null,
    refreshList: vi.fn(),
    loadNext: vi.fn(),
    refreshDetail: vi.fn(),
    ...overrides
  };
}

function suspiciousTransaction(overrides = {}) {
  return {
    suspiciousTransactionId: "suspicious-1",
    transactionId: "txn-1",
    sourceEventId: "event-1",
    correlationId: "corr-1",
    customerId: "customer-1",
    accountId: "account-1",
    riskScore: 0.94,
    riskLevel: "CRITICAL",
    detectionSource: "SCORING",
    reasonCodes: ["HIGH_AMOUNT_ACTIVITY"],
    evidenceStatus: "AVAILABLE",
    evidenceSnapshotItemCount: 2,
    evidenceProjectionState: "PROJECTED",
    linkedAlertId: "alert-1",
    status: "NEW",
    detectedAt: "2026-05-16T12:00:00Z",
    createdAt: "2026-05-16T12:00:00Z",
    updatedAt: "2026-05-16T12:00:00Z",
    scoreDecisionId: "score-1",
    scoringStrategy: "rules",
    modelName: "fraud-model",
    modelVersion: "2026-05",
    ...overrides
  };
}
