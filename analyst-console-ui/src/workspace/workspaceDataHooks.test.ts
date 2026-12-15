import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAlertQueue } from "./useAlertQueue.js";
import { useGovernanceAnalytics } from "./useGovernanceAnalytics.js";
import { useGovernanceQueue } from "./useGovernanceQueue.js";
import { useScoredTransactionStream } from "./useScoredTransactionStream.js";
import { useSuspiciousTransactionReadView } from "./useSuspiciousTransactionReadView.js";

const getGovernanceAdvisoryAnalytics = vi.fn();
const getGovernanceAdvisoryAudit = vi.fn();
const listAlerts = vi.fn();
const listGovernanceAdvisories = vi.fn();
const listScoredTransactions = vi.fn();
const listSuspiciousTransactions = vi.fn();
const getSuspiciousTransaction = vi.fn();

describe("workspace data hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listAlerts.mockResolvedValue(page([], { size: 10 }));
    listScoredTransactions.mockResolvedValue(page([]));
    listSuspiciousTransactions.mockResolvedValue(suspiciousSlice([]));
    getSuspiciousTransaction.mockResolvedValue(suspiciousTransaction({ suspiciousTransactionId: "suspicious-1" }));
    listGovernanceAdvisories.mockResolvedValue({ status: "AVAILABLE", count: 0, advisory_events: [] });
    getGovernanceAdvisoryAudit.mockImplementation(async (eventId) => ({
      advisory_event_id: eventId, status: "AVAILABLE", audit_events: []
    }));
    getGovernanceAdvisoryAnalytics.mockResolvedValue({
      status: "AVAILABLE",
      window: { days: 7 },
      totals: { advisories: 1, reviewed: 1, open: 0 },
      decision_distribution: {},
      lifecycle_distribution: {},
      reporting_metadata: analyticsReportingMetadata(1),
      review_timeliness: { status: "LOW_CONFIDENCE" }
    });
  });

  it("does not fetch alert queue while disabled", () => {
    renderHook(() => useAlertQueue({ enabled: false, apiClient: workspaceApiClient }));

    expect(listAlerts).not.toHaveBeenCalled();
  });

  it("loads alert queue when enabled", async () => {
    listAlerts.mockResolvedValue(page([{ alertId: "alert-1" }], { totalElements: 1, size: 10 }));

    const { result } = renderHook(() => useAlertQueue({ enabled: true, apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.page.content).toEqual([{ alertId: "alert-1" }]));
    expect(result.current.page.totalElements).toBe(1);
  });

  it("accepts a coherent final page where the returned rows end at the declared total", async () => {
    const firstPageRows = Array.from({ length: 10 }, (_, index) => ({ alertId: `alert-${index}` }));
    const finalPageRows = Array.from({ length: 5 }, (_, index) => ({ alertId: `alert-${index + 10}` }));
    const apiClient = {
      listAlerts: vi.fn()
        .mockResolvedValueOnce({ content: firstPageRows, totalElements: 15, totalPages: 2, page: 0, size: 10 })
        .mockResolvedValueOnce({ content: finalPageRows, totalElements: 15, totalPages: 2, page: 1, size: 10 })
    };
    const { result } = renderHook(() => useAlertQueue({ enabled: true, apiClient }));

    await waitFor(() => expect(result.current.hasLoaded).toBe(true));
    act(() => result.current.setRequest({ page: 1, size: 10 }));
    await waitFor(() => expect(result.current.page.page).toBe(1));

    expect(result.current.page.content).toEqual(finalPageRows);
    expect(result.current.page.totalElements).toBe(15);
    expect(result.current.error).toBeNull();
  });

  it("accepts an empty page zero for a genuinely empty alert queue", async () => {
    const apiClient = {
      listAlerts: vi.fn().mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 10 })
    };
    const { result } = renderHook(() => useAlertQueue({ enabled: true, apiClient }));

    await waitFor(() => expect(result.current.hasLoaded).toBe(true));
    expect(result.current.page).toEqual({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 10 });
    expect(result.current.error).toBeNull();
  });

  it("preserves only the allowed session metadata on alert errors", async () => {
    listAlerts.mockRejectedValueOnce({
      message: "private diagnostic",
      status: 401,
      error: "session_expired",
      details: ["reason:missing_credentials", "reason:private-diagnostic"]
    });
    const { result } = renderHook(() => useAlertQueue({ apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.error).toMatchObject({
      status: 401,
      error: "session_expired",
      details: ["reason:missing_credentials"]
    }));
    expect(result.current.error.message).toBe("Alerts are temporarily unavailable. Please retry.");
    expect(result.current.hasLoaded).toBe(false);
  });

  it("does not let a saved alert refresh cross an owner transition", async () => {
    const ownerAClient = { listAlerts: vi.fn().mockResolvedValue(page([{ alertId: "alert-a" }], { size: 10 })) };
    const ownerBClient = { listAlerts: vi.fn().mockResolvedValue(page([{ alertId: "alert-b" }], { size: 10 })) };
    const ownerA = {
      enabled: true,
      apiClient: ownerAClient,
      session: { userId: "same-analyst", issuer: "issuer-a", subject: "subject-a", authorities: ["ALERT_READ"] },
      authProvider: { kind: "oidc", issuer: "issuer-a" }
    };
    const ownerB = {
      ...ownerA,
      apiClient: ownerBClient,
      session: { userId: "same-analyst", issuer: "issuer-b", subject: "subject-b", authorities: [] },
      authProvider: { kind: "oidc", issuer: "issuer-b" }
    };
    const { result, rerender } = renderHook((props) => useAlertQueue(props), { initialProps: ownerA });
    await waitFor(() => expect(result.current.page.content[0]?.alertId).toBe("alert-a"));
    const savedRefreshA = result.current.refresh;

    rerender(ownerB);
    await waitFor(() => expect(result.current.page.content[0]?.alertId).toBe("alert-b"));
    const savedRefreshB = result.current.refresh;

    let staleBResult;
    await act(async () => { staleBResult = await savedRefreshA(); });
    expect(staleBResult).toBeNull();
    expect(ownerBClient.listAlerts).toHaveBeenCalledTimes(1);

    let freshBResult;
    await act(async () => { freshBResult = await savedRefreshB(); });
    expect(freshBResult.content[0].alertId).toBe("alert-b");
    expect(ownerBClient.listAlerts).toHaveBeenCalledTimes(2);

    rerender(ownerA);
    await waitFor(() => expect(result.current.page.content[0]?.alertId).toBe("alert-a"));
    const freshRefreshA = result.current.refresh;
    let staleAResult;
    await act(async () => { staleAResult = await savedRefreshA(); });
    expect(staleAResult).toBeNull();
    expect(ownerAClient.listAlerts).toHaveBeenCalledTimes(2);

    let currentAResult;
    await act(async () => { currentAResult = await freshRefreshA(); });
    expect(currentAResult.content[0].alertId).toBe("alert-a");
    expect(ownerAClient.listAlerts).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["null response", null],
    ["missing page envelope", {}],
    ["null content", { content: null, totalElements: 0, totalPages: 0, page: 0, size: 10 }],
    ["non-array content", { content: {}, totalElements: 0, totalPages: 0, page: 0, size: 10 }],
    ["null alert row", { content: [null], totalElements: 1, totalPages: 1, page: 0, size: 10 }],
    ["negative total", { content: [], totalElements: -1, totalPages: 0, page: 0, size: 10 }],
    ["fractional page index", { content: [], totalElements: 0, totalPages: 0, page: 0.5, size: 10 }],
    ["unexpected response page", { content: [], totalElements: 0, totalPages: 0, page: 1, size: 10 }],
    ["unexpected response size", { content: [], totalElements: 0, totalPages: 0, page: 0, size: 25 }],
    ["page total mismatch", { content: [], totalElements: 11, totalPages: 1, page: 0, size: 10 }],
    ["more rows than declared total", { content: [{ alertId: "alert-1" }, { alertId: "alert-2" }], totalElements: 1, totalPages: 1, page: 0, size: 10 }],
    ["rows with zero total", { content: [{ alertId: "alert-1" }], totalElements: 0, totalPages: 0, page: 0, size: 10 }],
    ["page offset plus rows exceeds total", { content: Array.from({ length: 6 }, (_, index) => ({ alertId: `alert-${index}` })), totalElements: 15, totalPages: 2, page: 1, size: 10 }],
    ["content exceeds requested size", { content: Array.from({ length: 11 }, (_, index) => ({ alertId: `alert-${index}` })), totalElements: 11, totalPages: 2, page: 0, size: 10 }],
    ["array alert row", { content: [[]], totalElements: 1, totalPages: 1, page: 0, size: 10 }],
    ["object alert reason", page([{ alertId: "alert-1", alertReason: { private: true } }], { size: 10 })],
    ["object customer ID", page([{ alertId: "alert-1", customerId: { private: true } }], { size: 10 })],
    ["invalid alert ID", page([{ alertId: " " }], { size: 10 })],
    ["nonfinite fraud score", page([{ alertId: "alert-1", fraudScore: Infinity }], { size: 10 })],
    ["out of range fraud score", page([{ alertId: "alert-1", fraudScore: 1.1 }], { size: 10 })],
    ["invalid alert timestamp", page([{ alertId: "alert-1", alertTimestamp: "not-a-date" }], { size: 10 })],
    ["impossible alert calendar date", page([{ alertId: "alert-1", alertTimestamp: "2026-02-30T12:00:00Z" }], { size: 10 })],
    ["malformed risk enum", page([{ alertId: "alert-1", riskLevel: {} }], { size: 10 })],
    ["unknown status enum", page([{ alertId: "alert-1", alertStatus: "PENDING" }], { size: 10 })]
  ])("rejects malformed alert page before publication: %s", async (_caseName, response) => {
    const apiClient = { listAlerts: vi.fn().mockResolvedValue(response) };
    const { result } = renderHook(() => useAlertQueue({ enabled: true, apiClient }));

    await waitFor(() => expect(result.current.error).not.toBeNull());

    expect(result.current.hasLoaded).toBe(false);
    expect(result.current.page).toMatchObject({
      content: [],
      totalElements: 0,
      totalPages: 0,
      page: 0,
      size: 10
    });
    expect(result.current.error.message).toBe("Alerts are temporarily unavailable. Please retry.");
  });

  it("accepts nullable historical alert summary fields", async () => {
    const historicalRow = {
      alertId: "alert-historical",
      transactionId: null,
      customerId: null,
      riskLevel: null,
      fraudScore: null,
      alertStatus: null,
      alertReason: null,
      alertTimestamp: null
    };
    listAlerts.mockResolvedValue(page([historicalRow], { totalElements: 1, size: 10 }));

    const { result } = renderHook(() => useAlertQueue({ enabled: true, apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.hasLoaded).toBe(true));
    expect(result.current.page.content).toEqual([historicalRow]);
    expect(result.current.error).toBeNull();
  });

  it("does not fetch workspace data without an explicit apiClient", async () => {
    renderHook(() => useAlertQueue({ enabled: true, apiClient: null }));
    renderHook(() => useScoredTransactionStream({ enabled: true, apiClient: null }));
    renderHook(() => useSuspiciousTransactionReadView({ enabled: true, apiClient: null }));
    renderHook(() => useGovernanceQueue({ enabled: true, apiClient: null }));
    renderHook(() => useGovernanceAnalytics({ enabled: true, apiClient: null }));

    expect(listAlerts).not.toHaveBeenCalled();
    expect(listScoredTransactions).not.toHaveBeenCalled();
    expect(listSuspiciousTransactions).not.toHaveBeenCalled();
    expect(getSuspiciousTransaction).not.toHaveBeenCalled();
    expect(listGovernanceAdvisories).not.toHaveBeenCalled();
    expect(getGovernanceAdvisoryAnalytics).not.toHaveBeenCalled();
  });

  it("aborts scored transaction request on unmount", async () => {
    listScoredTransactions.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderHook(() => useScoredTransactionStream({ enabled: true, apiClient: workspaceApiClient }));
    await waitFor(() => expect(listScoredTransactions).toHaveBeenCalledTimes(1));
    const signal = listScoredTransactions.mock.calls[0][1].signal;

    unmount();

    expect(signal.aborted).toBe(true);
  });

  it("ignores scored transaction AbortError", async () => {
    listScoredTransactions.mockRejectedValue(new DOMException("aborted", "AbortError"));
    const { result } = renderHook(() => useScoredTransactionStream({ enabled: true, apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
  });

  it("clears alert queue state when disabled after data was loaded", async () => {
    listAlerts.mockResolvedValue(page([{ alertId: "alert-1" }], { totalElements: 1, size: 10 }));
    const apiClient = workspaceApiClient;
    const { result, rerender } = renderHook(({ enabled }) => useAlertQueue({ enabled, apiClient }), {
      initialProps: { enabled: true }
    });
    await waitFor(() => expect(result.current.page.content).toEqual([{ alertId: "alert-1" }]));

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.page.content).toEqual([]));
    expect(result.current.error).toBeNull();
  });

  it("clears scored transaction state when disabled after data was loaded", async () => {
    listScoredTransactions.mockResolvedValue(page([{ transactionId: "txn-1" }], { totalElements: 1 }));
    const apiClient = workspaceApiClient;
    const { result, rerender } = renderHook(({ enabled }) => useScoredTransactionStream({ enabled, apiClient }), {
      initialProps: { enabled: true }
    });
    await waitFor(() => expect(result.current.page.content).toEqual([{ transactionId: "txn-1" }]));

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.page.content).toEqual([]));
    expect(result.current.error).toBeNull();
  });

  it("loads suspicious transaction cursor slices and appends the next slice", async () => {
    listSuspiciousTransactions
      .mockResolvedValueOnce(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "suspicious-1" })], {
        hasNext: true,
        nextCursor: "cursor-2"
      }))
      .mockResolvedValueOnce(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "suspicious-2" })]));

    const { result } = renderHook(() => useSuspiciousTransactionReadView({ enabled: true, apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.items.map((item) => item.suspiciousTransactionId)).toEqual(["suspicious-1"]));
    await act(async () => {
      await result.current.loadNext();
    });

    expect(listSuspiciousTransactions).toHaveBeenNthCalledWith(1, { size: 20, cursor: null }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(listSuspiciousTransactions).toHaveBeenNthCalledWith(2, { size: 20, cursor: "cursor-2" }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(result.current.items.map((item) => item.suspiciousTransactionId)).toEqual(["suspicious-1", "suspicious-2"]);
  });

  it("applies bounded server filters, resets the cursor and replaces prior filtered rows", async () => {
    listSuspiciousTransactions
      .mockResolvedValueOnce(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "unfiltered-row" })], {
        hasNext: true, nextCursor: "unfiltered-next"
      }))
      .mockResolvedValueOnce(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "filtered-row-1" })], {
        hasNext: true, nextCursor: "filtered-next"
      }))
      .mockResolvedValueOnce(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "filtered-row-2" })]))
      .mockResolvedValueOnce(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "new-filter-row" })]));
    const { result } = renderHook(() => useSuspiciousTransactionReadView({ apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.items.map((item) => item.suspiciousTransactionId)).toEqual(["unfiltered-row"]));
    act(() => result.current.setFilters({
      status: "NEW", riskLevel: "HIGH", customerId: " customer-7 ", linkedAlertId: " alert-9 "
    }));
    await waitFor(() => expect(result.current.items.map((item) => item.suspiciousTransactionId)).toEqual(["filtered-row-1"]));

    await act(async () => { await result.current.loadNext(); });
    expect(result.current.items.map((item) => item.suspiciousTransactionId)).toEqual(["filtered-row-1", "filtered-row-2"]);
    act(() => result.current.setFilters({ riskLevel: "CRITICAL" }));
    await waitFor(() => expect(result.current.items.map((item) => item.suspiciousTransactionId)).toEqual(["new-filter-row"]));

    expect(listSuspiciousTransactions).toHaveBeenNthCalledWith(2, {
      size: 20, cursor: null, status: "NEW", riskLevel: "HIGH", customerId: "customer-7", linkedAlertId: "alert-9"
    }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(listSuspiciousTransactions).toHaveBeenNthCalledWith(3, {
      size: 20, cursor: "filtered-next", status: "NEW", riskLevel: "HIGH", customerId: "customer-7", linkedAlertId: "alert-9"
    }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(listSuspiciousTransactions).toHaveBeenNthCalledWith(4, {
      size: 20, cursor: null, status: "NEW", riskLevel: "CRITICAL", customerId: "customer-7", linkedAlertId: "alert-9"
    }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("suspiciousTransactionListDoesNotUseSummaryAsPaginationTotal", async () => {
    listSuspiciousTransactions.mockResolvedValueOnce(suspiciousSlice([
      suspiciousTransaction({ suspiciousTransactionId: "suspicious-1" })
    ], {
      hasNext: false,
      nextCursor: null
    }));
    const apiClient = {
      ...workspaceApiClient,
      getSuspiciousTransactionSummary: vi.fn().mockRejectedValue(new Error("summary unavailable"))
    };

    const { result } = renderHook(() => useSuspiciousTransactionReadView({ enabled: true, apiClient }));

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(apiClient.getSuspiciousTransactionSummary).not.toHaveBeenCalled();
    expect(result.current.slice).toEqual({
      content: [expect.objectContaining({ suspiciousTransactionId: "suspicious-1" })],
      size: 20,
      hasNext: false,
      nextCursor: null
    });
  });

  it("loads suspicious transaction detail only when an id is selected", async () => {
    const { result, rerender } = renderHook(
      ({ selectedSuspiciousTransactionId }) => useSuspiciousTransactionReadView({
        enabled: true,
        apiClient: workspaceApiClient,
        selectedSuspiciousTransactionId
      }),
      { initialProps: { selectedSuspiciousTransactionId: null } }
    );
    await waitFor(() => expect(listSuspiciousTransactions).toHaveBeenCalledTimes(1));
    expect(getSuspiciousTransaction).not.toHaveBeenCalled();

    rerender({ selectedSuspiciousTransactionId: "suspicious-1" });

    await waitFor(() => expect(result.current.detail?.suspiciousTransactionId).toBe("suspicious-1"));
    expect(getSuspiciousTransaction).toHaveBeenCalledWith("suspicious-1", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("clears suspicious transaction state when disabled after data was loaded", async () => {
    listSuspiciousTransactions.mockResolvedValue(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "suspicious-1" })]));
    const { result, rerender } = renderHook(({ enabled }) => useSuspiciousTransactionReadView({ enabled, apiClient: workspaceApiClient }), {
      initialProps: { enabled: true }
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.items).toEqual([]));
    expect(result.current.listError).toBeNull();
  });

  it("releases the previous actor's list, cursor and detail on the same client", async () => {
    const previousPage = deferred();
    const previousDetail = deferred();
    const nextPage = deferred();
    const nextDetail = deferred();
    listSuspiciousTransactions
      .mockResolvedValueOnce(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "old-list-row" })], {
        hasNext: true, nextCursor: "old-cursor"
      }))
      .mockReturnValueOnce(previousPage.promise)
      .mockReturnValueOnce(nextPage.promise);
    getSuspiciousTransaction.mockResolvedValueOnce(suspiciousTransaction({ customerId: "old-detail" }))
      .mockReturnValueOnce(previousDetail.promise)
      .mockReturnValueOnce(nextDetail.promise);
    const { result, rerender } = renderHook(
      ({ actorId }) => useSuspiciousTransactionReadView({
        apiClient: workspaceApiClient,
        session: { userId: "same-user", actorId },
        selectedSuspiciousTransactionId: "suspicious-1"
      }),
      { initialProps: { actorId: "previous-actor" } }
    );
    await waitFor(() => {
      expect(result.current.items).toHaveLength(1);
      expect(result.current.detail?.customerId).toBe("old-detail");
    });
    const previousLoadNext = result.current.loadNext;
    const previousRefreshDetail = result.current.refreshDetail;
    act(() => {
      void previousLoadNext();
      void previousRefreshDetail();
    });
    const [pageRequest, pageOptions] = listSuspiciousTransactions.mock.calls[1];
    const detailOptions = getSuspiciousTransaction.mock.calls[1][1];
    expect(pageRequest.cursor).toBe("old-cursor");

    rerender({ actorId: "next-actor" });
    expect(result.current.items).toEqual([]);
    expect(result.current.slice.nextCursor).toBeNull();
    expect(result.current.detail).toBeNull();
    expect(pageOptions.signal.aborted).toBe(true);
    expect(detailOptions.signal.aborted).toBe(true);
    expect(listSuspiciousTransactions.mock.calls[2][0].cursor).toBeNull();

    await act(async () => {
      expect(await previousLoadNext()).toBeNull();
      expect(await previousRefreshDetail()).toBeNull();
      nextPage.resolve(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "new-list-row" })]));
      nextDetail.resolve(suspiciousTransaction({ customerId: "new-detail" }));
    });
    await act(async () => {
      previousPage.resolve(suspiciousSlice([suspiciousTransaction({ suspiciousTransactionId: "old-list-row-2" })]));
      previousDetail.resolve(suspiciousTransaction({ customerId: "old-detail" }));
    });
    expect(result.current.items.map((row) => row.suspiciousTransactionId)).toEqual(["new-list-row"]);
    expect(result.current.detail?.customerId).toBe("new-detail");
    expect(listSuspiciousTransactions).toHaveBeenCalledTimes(3);
    expect(getSuspiciousTransaction).toHaveBeenCalledTimes(3);
  });

  it("clears a selected signal immediately when navigating to a different detail", async () => {
    const nextDetail = deferred();
    getSuspiciousTransaction.mockResolvedValueOnce(suspiciousTransaction()).mockReturnValueOnce(nextDetail.promise);
    const { result, rerender } = renderHook(
      ({ selectedSuspiciousTransactionId }) => useSuspiciousTransactionReadView({
        apiClient: workspaceApiClient, selectedSuspiciousTransactionId
      }),
      { initialProps: { selectedSuspiciousTransactionId: "suspicious-1" } }
    );
    await waitFor(() => expect(result.current.detail?.suspiciousTransactionId).toBe("suspicious-1"));

    rerender({ selectedSuspiciousTransactionId: "suspicious-2" });
    expect(result.current.detail).toBeNull();
    expect(result.current.isLoadingDetail).toBe(true);
    expect(listSuspiciousTransactions).toHaveBeenCalledTimes(1);

    await act(async () => nextDetail.resolve(suspiciousTransaction()));
    expect(result.current.detail).toBeNull();
    expect(result.current.detailError?.message).toBe("The suspicious transaction detail response does not match the selected signal.");
  });

  it.each([
    ["missing cursor", suspiciousSlice([suspiciousTransaction()], { hasNext: true })],
    ["invalid metadata", suspiciousSlice([suspiciousTransaction({ reasonCodes: [{ kind: "malformed" }] })])],
    ["invalid timestamp", suspiciousSlice([suspiciousTransaction({ detectedAt: "2026-02-30T12:00:00Z" })])]
  ])("exposes malformed suspicious transaction list data (%s)", async (_description, response) => {
    listSuspiciousTransactions.mockResolvedValueOnce(response);
    const { result } = renderHook(() => useSuspiciousTransactionReadView({ apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.listError?.message).toBe("The suspicious transaction list response is malformed."));
    expect(result.current.items).toEqual([]);
    expect(result.current.slice.nextCursor).toBeNull();
  });

  it("keeps scored transaction data isolated across apiClient session switch", async () => {
    const authProvider = { kind: "demo" };
    const first = deferred();
    const second = deferred();
    const apiClientA = { ...workspaceApiClient, listScoredTransactions: vi.fn().mockReturnValue(first.promise) };
    const apiClientB = { ...workspaceApiClient, listScoredTransactions: vi.fn().mockReturnValue(second.promise) };
    const { result, rerender } = renderHook(
      ({ session, apiClient }) => useScoredTransactionStream({ enabled: true, session, authProvider, apiClient }),
      { initialProps: { session: { userId: "user-a" }, apiClient: apiClientA } }
    );
    await waitFor(() => expect(apiClientA.listScoredTransactions).toHaveBeenCalledTimes(1));

    rerender({ session: { userId: "user-b" }, apiClient: apiClientB });
    await waitFor(() => expect(apiClientB.listScoredTransactions).toHaveBeenCalledTimes(1));

    await act(async () => {
      second.resolve(page([{ transactionId: "txn-b" }]));
    });
    await waitFor(() => expect(result.current.page.content).toEqual([{ transactionId: "txn-b" }]));

    await act(async () => {
      first.resolve(page([{ transactionId: "txn-a" }]));
    });

    expect(result.current.page.content).toEqual([{ transactionId: "txn-b" }]);
  });

  it("clears governance queue state when disabled after data was loaded", async () => {
    listGovernanceAdvisories.mockResolvedValue({
      status: "AVAILABLE",
      count: 1,
      advisory_events: [{ event_id: "event-1" }]
    });
    const apiClient = workspaceApiClient;
    const { result, rerender } = renderHook(({ enabled }) => useGovernanceQueue({ enabled, apiClient }), {
      initialProps: { enabled: true }
    });
    await waitFor(() => expect(result.current.queue.count).toBe(1));

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.queue.count).toBe(0));
    expect(result.current.auditHistories).toEqual({});
    expect(result.current.error).toBeNull();
  });

  it("clears governance queue state when apiClient is removed", async () => {
    listGovernanceAdvisories.mockResolvedValue({
      status: "AVAILABLE",
      count: 1,
      advisory_events: [{ event_id: "event-1" }]
    });
    const { result, rerender } = renderHook(({ apiClient }) => useGovernanceQueue({ enabled: true, apiClient }), {
      initialProps: { apiClient: workspaceApiClient }
    });
    await waitFor(() => expect(result.current.queue.count).toBe(1));

    rerender({ apiClient: null });

    await waitFor(() => expect(result.current.queue.count).toBe(0));
    expect(result.current.auditHistories).toEqual({});
  });

  it("clears governance analytics state when disabled after data was loaded", async () => {
    const apiClient = workspaceApiClient;
    const { result, rerender } = renderHook(({ enabled }) => useGovernanceAnalytics({ enabled, apiClient }), {
      initialProps: { enabled: true }
    });
    await waitFor(() => expect(result.current.analytics.totals.advisories).toBe(1));

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.analytics.totals.advisories).toBe(0));
    expect(result.current.error).toBeNull();
  });

  it("aborts governance queue requests on unmount", async () => {
    listGovernanceAdvisories.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderHook(() => useGovernanceQueue({ enabled: true, apiClient: workspaceApiClient }));
    await waitFor(() => expect(listGovernanceAdvisories).toHaveBeenCalledTimes(1));
    const signal = listGovernanceAdvisories.mock.calls[0][1].signal;

    expect(signal).toBeInstanceOf(AbortSignal);
    unmount();

    expect(signal.aborted).toBe(true);
  });

  it("aborts previous governance queue request on refresh", async () => {
    listGovernanceAdvisories.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useGovernanceQueue({ enabled: true, apiClient: workspaceApiClient }));
    await waitFor(() => expect(listGovernanceAdvisories).toHaveBeenCalledTimes(1));
    const firstSignal = listGovernanceAdvisories.mock.calls[0][1].signal;

    act(() => {
      result.current.refresh();
    });
    await waitFor(() => expect(listGovernanceAdvisories).toHaveBeenCalledTimes(2));

    expect(firstSignal.aborted).toBe(true);
    expect(listGovernanceAdvisories.mock.calls[1][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("ignores governance queue AbortError", async () => {
    listGovernanceAdvisories.mockRejectedValue(new DOMException("aborted", "AbortError"));
    const { result } = renderHook(() => useGovernanceQueue({ enabled: true, apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.queue.count).toBe(0);
  });

  it("prevents stale governance queue responses from overwriting latest state", async () => {
    const first = deferred();
    const second = deferred();
    listGovernanceAdvisories
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useGovernanceQueue({ enabled: true, apiClient: workspaceApiClient }));
    await waitFor(() => expect(listGovernanceAdvisories).toHaveBeenCalledTimes(1));

    act(() => result.current.setRequest((current) => ({ ...current, severity: "HIGH" })));
    await waitFor(() => expect(listGovernanceAdvisories).toHaveBeenCalledTimes(2));
    await act(async () => {
      second.resolve({ status: "AVAILABLE", count: 2, advisory_events: [{ event_id: "event-2" }, { event_id: "event-3" }] });
    });
    await waitFor(() => expect(result.current.queue.count).toBe(2));
    await act(async () => {
      first.resolve({ status: "AVAILABLE", count: 1, advisory_events: [{ event_id: "event-1" }] });
    });

    expect(result.current.queue.count).toBe(2);
    expect(result.current.queue.advisory_events).toEqual([{ event_id: "event-2" }, { event_id: "event-3" }]);
    expect(getGovernanceAdvisoryAudit).not.toHaveBeenCalledWith("event-1", expect.anything());
  });

  it("passes governance queue abort signal to advisory audit history requests", async () => {
    listGovernanceAdvisories.mockResolvedValue({
      status: "AVAILABLE",
      count: 1,
      advisory_events: [{ event_id: "event-1" }]
    });
    getGovernanceAdvisoryAudit.mockResolvedValue({ advisory_event_id: "event-1", status: "AVAILABLE", audit_events: [] });

    renderHook(() => useGovernanceQueue({ enabled: true, apiClient: workspaceApiClient }));

    await waitFor(() => expect(getGovernanceAdvisoryAudit).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    ));
  });

  it("drops the previous actor's queue filters and cancels in-flight audit history", async () => {
    const previousHistory = deferred();
    const nextQueue = deferred();
    listGovernanceAdvisories
      .mockResolvedValueOnce({ status: "AVAILABLE", count: 1, advisory_events: [{ event_id: "event-a" }] })
      .mockResolvedValueOnce({ status: "AVAILABLE", count: 1, advisory_events: [{ event_id: "event-a-pending" }] })
      .mockReturnValueOnce(nextQueue.promise);
    getGovernanceAdvisoryAudit
      .mockResolvedValueOnce({
        advisory_event_id: "event-a",
        status: "AVAILABLE",
        audit_events: [{ audit_id: "review-a", decision: "ACKNOWLEDGED" }]
      })
      .mockReturnValueOnce(previousHistory.promise);
    const { result, rerender } = renderHook(({ actorId }) => useGovernanceQueue({
      apiClient: workspaceApiClient,
      session: { userId: "same-user", actorId }
    }), { initialProps: { actorId: "actor-a" } });
    await waitFor(() => expect(result.current.auditHistories["event-a"]?.audit_events[0]?.audit_id).toBe("review-a"));

    act(() => result.current.setRequest((current) => ({ ...current, severity: "HIGH" })));
    await waitFor(() => expect(getGovernanceAdvisoryAudit).toHaveBeenCalledTimes(2));
    const oldSignal = getGovernanceAdvisoryAudit.mock.calls[1][1].signal;
    const previousRefresh = result.current.refresh;
    const previousSetAuditHistories = result.current.setAuditHistories;
    rerender({ actorId: "actor-b" });
    expect(oldSignal.aborted).toBe(true);
    expect(result.current.queue.advisory_events).toEqual([]);
    expect(result.current.auditHistories).toEqual({});
    expect(result.current.request.severity).toBe("ALL");
    expect(listGovernanceAdvisories.mock.calls[2][0].severity).toBe("ALL");

    await act(async () => {
      expect(await previousRefresh()).toBeNull();
      nextQueue.resolve({ status: "AVAILABLE", count: 1, advisory_events: [{ event_id: "event-b" }] });
    });
    await act(async () => {
      previousSetAuditHistories({
        "event-a": { advisory_event_id: "event-a", status: "AVAILABLE", audit_events: [] }
      });
      previousHistory.resolve({ advisory_event_id: "event-a-pending", status: "AVAILABLE", audit_events: [] });
    });
    expect(result.current.queue.advisory_events).toEqual([{ event_id: "event-b" }]);
    expect(Object.keys(result.current.auditHistories)).toEqual(["event-b"]);
    expect(listGovernanceAdvisories).toHaveBeenCalledTimes(3);
  });

  it("does not start audit history reads for an invalid governance queue", async () => {
    listGovernanceAdvisories.mockResolvedValueOnce({
      status: "AVAILABLE",
      count: 2,
      advisory_events: [{ event_id: "duplicate" }, { event_id: "duplicate" }]
    });
    const { result } = renderHook(() => useGovernanceQueue({ apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.error?.message).toBe("The governance advisory queue response is malformed."));
    expect(result.current.queue.advisory_events).toEqual([]);
    expect(getGovernanceAdvisoryAudit).not.toHaveBeenCalled();
  });

  it("isolates a mismatched audit history while keeping validated advisories available", async () => {
    listGovernanceAdvisories.mockResolvedValueOnce({
      status: "PARTIAL", count: 2, retention_limit: 200,
      advisory_events: [
        { event_id: "event-1", created_at: "2026-05-16T12:00:00+00:00", lifecycle_status: "UNKNOWN" },
        { event_id: "event-2", created_at: "2026-05-16T12:00:00Z", lifecycle_status: "OPEN" }
      ]
    });
    getGovernanceAdvisoryAudit.mockResolvedValueOnce({
      advisory_event_id: "different-event", status: "AVAILABLE",
      audit_events: [{ audit_id: "wrong-audit", decision: "ACKNOWLEDGED" }]
    });
    const { result } = renderHook(() => useGovernanceQueue({ apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.queue.count).toBe(2));
    expect(result.current.error).toBeNull();
    expect(result.current.queue.status).toBe("PARTIAL");
    expect(result.current.auditHistories).toEqual({
      "event-1": { advisory_event_id: "event-1", status: "UNAVAILABLE", audit_events: [] },
      "event-2": { advisory_event_id: "event-2", status: "AVAILABLE", audit_events: [] }
    });
  });

  it("aborts governance analytics requests on unmount", async () => {
    getGovernanceAdvisoryAnalytics.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderHook(() => useGovernanceAnalytics({ enabled: true, apiClient: workspaceApiClient }));
    await waitFor(() => expect(getGovernanceAdvisoryAnalytics).toHaveBeenCalledTimes(1));
    const signal = getGovernanceAdvisoryAnalytics.mock.calls[0][1].signal;

    expect(signal).toBeInstanceOf(AbortSignal);
    unmount();

    expect(signal.aborted).toBe(true);
  });

  it("aborts governance analytics on disable", async () => {
    getGovernanceAdvisoryAnalytics.mockReturnValue(new Promise(() => {}));
    const apiClient = workspaceApiClient;
    const { rerender } = renderHook(({ enabled }) => useGovernanceAnalytics({ enabled, apiClient }), {
      initialProps: { enabled: true }
    });
    await waitFor(() => expect(getGovernanceAdvisoryAnalytics).toHaveBeenCalledTimes(1));
    const signal = getGovernanceAdvisoryAnalytics.mock.calls[0][1].signal;

    rerender({ enabled: false });

    expect(signal.aborted).toBe(true);
  });

  it("ignores governance analytics AbortError", async () => {
    getGovernanceAdvisoryAnalytics.mockRejectedValue(new DOMException("aborted", "AbortError"));
    const { result } = renderHook(() => useGovernanceAnalytics({ enabled: true, apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.analytics.totals.advisories).toBe(0);
  });

  it("prevents stale governance analytics responses from overwriting latest state", async () => {
    const first = deferred();
    const second = deferred();
    getGovernanceAdvisoryAnalytics
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useGovernanceAnalytics({ enabled: true, apiClient: workspaceApiClient }));
    await waitFor(() => expect(getGovernanceAdvisoryAnalytics).toHaveBeenCalledTimes(1));

    act(() => result.current.setWindowDays(14));
    await waitFor(() => expect(getGovernanceAdvisoryAnalytics).toHaveBeenCalledTimes(2));
    await act(async () => {
      second.resolve(analyticsWithTotal(2, 14));
    });
    await waitFor(() => expect(result.current.analytics.totals.advisories).toBe(2));
    await act(async () => {
      first.resolve(analyticsWithTotal(1));
    });

    expect(result.current.analytics.totals.advisories).toBe(2);
  });

  it("does not show a previous window while another analytics selection is loading or fails", async () => {
    const nextWindow = deferred();
    getGovernanceAdvisoryAnalytics.mockResolvedValueOnce(analyticsWithTotal(7));
    getGovernanceAdvisoryAnalytics.mockReturnValueOnce(nextWindow.promise);
    const { result } = renderHook(() => useGovernanceAnalytics({ apiClient: workspaceApiClient }));
    await waitFor(() => expect(result.current.analytics.totals.advisories).toBe(7));

    act(() => result.current.setWindowDays(14));
    expect(result.current.analytics.status).toBe("UNAVAILABLE");
    expect(result.current.analytics.totals.advisories).toBe(0);
    nextWindow.reject({ status: 503, message: "temporarily unavailable" });
    await waitFor(() => expect(result.current.error).toMatchObject({ status: 503 }));

    expect(result.current.analytics.window.days).toBe(14);
    expect(result.current.analytics.totals.advisories).toBe(0);
  });

  it("clears governance analytics and restores the default window for a changed actor", async () => {
    const oldResponse = deferred();
    const newResponse = deferred();
    getGovernanceAdvisoryAnalytics.mockResolvedValueOnce(analyticsWithTotal(3))
      .mockReturnValueOnce(oldResponse.promise).mockReturnValueOnce(newResponse.promise);
    const { result, rerender } = renderHook(({ actorId }) => useGovernanceAnalytics({
      apiClient: workspaceApiClient,
      session: { userId: "same-user", actorId }
    }), { initialProps: { actorId: "actor-a" } });
    await waitFor(() => expect(result.current.analytics.totals.advisories).toBe(3));
    act(() => result.current.setWindowDays(14));
    const oldSignal = getGovernanceAdvisoryAnalytics.mock.calls[1][1].signal;
    const previousRefresh = result.current.refresh;

    rerender({ actorId: "actor-b" });
    expect(oldSignal.aborted).toBe(true);
    expect(result.current.analytics.status).toBe("UNAVAILABLE");
    expect(result.current.windowDays).toBe(7);
    expect(getGovernanceAdvisoryAnalytics.mock.calls[2][0]).toEqual({ windowDays: 7 });

    await act(async () => {
      expect(await previousRefresh()).toBeNull();
      newResponse.resolve(analyticsWithTotal(1));
    });
    await act(async () => oldResponse.resolve(analyticsWithTotal(4, 14)));
    expect(result.current.analytics.totals.advisories).toBe(1);
    expect(getGovernanceAdvisoryAnalytics).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["wrong reporting window", analyticsWithTotal(2, 14)],
    ["invalid distribution", { ...analyticsWithTotal(2), decision_distribution: { ACKNOWLEDGED: "2" } }]
  ])("exposes invalid governance analytics (%s)", async (_description, response) => {
    getGovernanceAdvisoryAnalytics.mockResolvedValueOnce(response);
    const { result } = renderHook(() => useGovernanceAnalytics({ apiClient: workspaceApiClient }));

    await waitFor(() => expect(result.current.error?.message)
      .toBe("The governance analytics response is malformed or has an unexpected reporting window."));
    expect(result.current.analytics.status).toBe("UNAVAILABLE");
    expect(result.current.analytics.totals.advisories).toBe(0);
  });
});

function page(content, overrides = {}) {
  return {
    content,
    totalElements: content.length,
    totalPages: 1,
    page: 0,
    size: 25,
    totalElementsCapped: false,
    ...overrides
  };
}

function analyticsWithTotal(advisories, days = 7) {
  return {
    status: "AVAILABLE",
    window: { days },
    totals: { advisories, reviewed: advisories, open: 0 },
    decision_distribution: {},
    lifecycle_distribution: {},
    reporting_metadata: analyticsReportingMetadata(advisories),
    review_timeliness: { status: "LOW_CONFIDENCE" }
  };
}

function analyticsReportingMetadata(advisorySampleCount) {
  return {
    generated_at: "2026-04-26T12:00:00Z",
    advisory_sample_count: advisorySampleCount,
    audit_sample_count: 0,
    review_timeliness_sample_count: 0,
    interval_semantics: "UTC_HALF_OPEN",
    display_timezone: "UTC",
    source_freshness: "UNKNOWN",
    freshness_reason_code: "SOURCE_WATERMARK_NOT_REPORTED"
  };
}

const workspaceApiClient = {
  getGovernanceAdvisoryAnalytics,
  getGovernanceAdvisoryAudit,
  listAlerts,
  listGovernanceAdvisories,
  listScoredTransactions,
  listSuspiciousTransactions,
  getSuspiciousTransaction
};

function suspiciousSlice(content, overrides = {}) {
  return {
    content,
    size: 20,
    hasNext: false,
    nextCursor: null,
    ...overrides
  };
}

function suspiciousTransaction(overrides = {}) {
  return {
    suspiciousTransactionId: "suspicious-1",
    transactionId: "txn-1",
    riskScore: 0.94,
    riskLevel: "CRITICAL",
    detectionSource: "SCORING",
    status: "NEW",
    detectedAt: "2026-05-16T12:00:00Z",
    reasonCodes: ["HIGH_AMOUNT_ACTIVITY"],
    evidenceStatus: "AVAILABLE",
    evidenceSnapshotItemCount: 1,
    evidenceProjectionState: "PROJECTED",
    ...overrides
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
