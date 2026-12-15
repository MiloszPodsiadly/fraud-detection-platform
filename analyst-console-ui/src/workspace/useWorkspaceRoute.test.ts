import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { readWorkspaceRoute, useWorkspaceRoute } from "./useWorkspaceRoute.js";

describe("useWorkspaceRoute", () => {
  it("parses initial workspace and detail ids from URL", () => {
    window.history.replaceState({}, "", "/?workspace=transaction-scoring&alertId=alert-1");

    expect(readWorkspaceRoute()).toEqual({
      workspacePage: "transactionScoring",
      invalidWorkspaceRoute: null,
      selectedAlertId: "alert-1",
      selectedFraudCaseId: null,
      selectedSuspiciousTransactionId: null,
      selectedScoredTransactionId: null,
      selectedScoringOccurrenceToken: null,
      invalidScoredTransactionSelection: false,
      selectedLinkedAlertContext: false
    });
  });

  it("falls back to analyst for unknown workspace", () => {
    window.history.replaceState({}, "", "/?workspace=unknown");

    expect(readWorkspaceRoute().workspacePage).toBe("analyst");
    expect(readWorkspaceRoute().invalidWorkspaceRoute).toBe("unknown");
  });

  it("navigates workspaces and clears stale detail selections", () => {
    window.history.replaceState({}, "", "/?alertId=alert-1");
    const { result } = renderHook(() => useWorkspaceRoute());

    act(() => result.current.navigateWorkspace("transactionScoring"));

    expect(result.current.workspacePage).toBe("transactionScoring");
    expect(result.current.invalidWorkspaceRoute).toBeNull();
    expect(result.current.selectedAlertId).toBeNull();
    expect(result.current.selectedSuspiciousTransactionId).toBeNull();
    expect(result.current.selectedScoredTransactionId).toBeNull();
    expect(result.current.invalidScoredTransactionSelection).toBe(false);
    expect(result.current.selectedLinkedAlertContext).toBe(false);
    expect(window.location.search).toBe("?workspace=transaction-scoring");
  });

  it("opens suspicious transaction detail on the dedicated workspace route", () => {
    window.history.replaceState({}, "", "/?workspace=transaction-scoring");
    const { result } = renderHook(() => useWorkspaceRoute());

    act(() => result.current.openSuspiciousTransaction("suspicious-1"));

    expect(result.current.workspacePage).toBe("suspiciousTransactions");
    expect(result.current.selectedSuspiciousTransactionId).toBe("suspicious-1");
    expect(result.current.selectedLinkedAlertContext).toBe(false);
    expect(window.location.search).toBe("?workspace=suspicious-transactions&suspiciousTransactionId=suspicious-1");
  });

  it("opens a transaction detail URL bound to the exact scoring occurrence and restores the list on history navigation", () => {
    const token = "a".repeat(64);
    window.history.replaceState({}, "", "/?workspace=transaction-scoring");
    const { result } = renderHook(() => useWorkspaceRoute());

    act(() => result.current.openScoredTransaction("txn-1", token));

    expect(result.current.workspacePage).toBe("transactionScoring");
    expect(result.current.selectedScoredTransactionId).toBe("txn-1");
    expect(result.current.selectedScoringOccurrenceToken).toBe(token);
    expect(result.current.invalidScoredTransactionSelection).toBe(false);
    expect(window.location.search).toBe(`?workspace=transaction-scoring&transactionId=txn-1&scoringOccurrenceToken=${token}`);

    act(() => {
      window.history.pushState({}, "", "/?workspace=transaction-scoring");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(result.current.selectedScoredTransactionId).toBeNull();
    expect(result.current.workspacePage).toBe("transactionScoring");
  });

  it("fails closed for a scored transaction URL without a valid occurrence token", () => {
    window.history.replaceState({}, "", "/?workspace=transaction-scoring&transactionId=txn-1&scoringOccurrenceToken=not-a-token");

    expect(readWorkspaceRoute()).toMatchObject({
      workspacePage: "transactionScoring",
      selectedScoredTransactionId: "txn-1",
      selectedScoringOccurrenceToken: "not-a-token",
      invalidScoredTransactionSelection: true
    });
  });

  it("clickingViewAlertContextUsesSuspiciousTransactionIdOnlyInRoute", () => {
    window.history.replaceState({}, "", "/?workspace=suspicious-transactions&suspiciousTransactionId=suspicious-1");
    const { result } = renderHook(() => useWorkspaceRoute());

    act(() => result.current.openSuspiciousLinkedAlertContext("suspicious-1"));

    expect(result.current.workspacePage).toBe("suspiciousTransactions");
    expect(result.current.selectedSuspiciousTransactionId).toBe("suspicious-1");
    expect(result.current.selectedLinkedAlertContext).toBe(true);
    expect(result.current.selectedAlertId).toBeNull();
    expect(window.location.search).toBe("?workspace=suspicious-transactions&suspiciousTransactionId=suspicious-1&linkedAlertContext=1");
  });

  it("opens fraud case detail and responds to popstate", () => {
    window.history.replaceState({}, "", "/");
    const { result } = renderHook(() => useWorkspaceRoute());

    act(() => result.current.openFraudCase("case-1"));
    expect(result.current.selectedFraudCaseId).toBe("case-1");

    act(() => {
      window.history.pushState({}, "", "/?workspace=compliance");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(result.current.workspacePage).toBe("compliance");
    expect(result.current.selectedFraudCaseId).toBeNull();
  });
});
