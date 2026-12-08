import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFraudCaseWorkQueue } from "./useFraudCaseWorkQueue.js";

const listFraudCaseWorkQueue = vi.fn();

describe("useFraudCaseWorkQueue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listFraudCaseWorkQueue.mockResolvedValue(slice([{ caseId: "case-1" }], { nextCursor: "cursor-2", hasNext: true }));
  });

  it("loads the first slice when enabled", async () => {
    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, session: { userId: "u1" }, authProvider: { kind: "demo" }, apiClient: workQueueApiClient }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(listFraudCaseWorkQueue).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: null, size: 20 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(result.current.queue.content).toEqual([{ caseId: "case-1" }]);
    expect(result.current.lastRefreshedAt).toBeTruthy();
  });

  it("does not fetch without an explicit apiClient", () => {
    renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: null }));

    expect(listFraudCaseWorkQueue).not.toHaveBeenCalled();
  });

  it("load more appends the next slice", async () => {
    listFraudCaseWorkQueue
      .mockResolvedValueOnce(slice([{ caseId: "case-1" }], { nextCursor: "cursor-2", hasNext: true }))
      .mockResolvedValueOnce(slice([{ caseId: "case-2" }], { nextCursor: null, hasNext: false }));
    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));
    await waitFor(() => expect(result.current.queue.content).toHaveLength(1));

    act(() => result.current.loadMore());

    await waitFor(() => expect(result.current.queue.content).toHaveLength(2));
    expect(result.current.queue.content.map((item) => item.caseId)).toEqual(["case-1", "case-2"]);
  });

  it("apply filters resets cursor and content", async () => {
    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    listFraudCaseWorkQueue.mockResolvedValueOnce(slice([{ caseId: "case-filtered" }]));

    act(() => result.current.updateDraftFilter("status", "OPEN"));
    act(() => result.current.applyFilters());

    await waitFor(() => expect(result.current.queue.content).toEqual([{ caseId: "case-filtered" }]));
    expect(listFraudCaseWorkQueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "OPEN", cursor: null }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("reset filters clears filters and cursor", async () => {
    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    listFraudCaseWorkQueue.mockResolvedValueOnce(slice([]));

    act(() => result.current.updateDraftFilter("riskLevel", "CRITICAL"));
    act(() => result.current.resetFilters());

    await waitFor(() => expect(result.current.committedFilters.riskLevel).toBe("ALL"));
    expect(result.current.committedFilters.cursor).toBeNull();
  });

  it("handles invalid cursor by clearing cursor and exposing the error", async () => {
    const invalidCursor = { status: 400, error: "INVALID_CURSOR" };
    listFraudCaseWorkQueue
      .mockResolvedValueOnce(slice([{ caseId: "case-1" }], { nextCursor: "bad-cursor", hasNext: true }))
      .mockRejectedValueOnce(invalidCursor);
    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));
    await waitFor(() => expect(result.current.queue.nextCursor).toBe("bad-cursor"));

    act(() => result.current.loadMore());

    await waitFor(() => expect(result.current.error).toBe(invalidCursor));
    expect(result.current.committedFilters.cursor).toBeNull();
  });

  it("ignores stale responses", async () => {
    let resolveFirst;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    listFraudCaseWorkQueue
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(slice([{ caseId: "new" }]));
    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));

    act(() => result.current.refreshFirstSlice());
    resolveFirst(slice([{ caseId: "old" }]));

    await waitFor(() => expect(result.current.queue.content).toEqual([{ caseId: "new" }]));
  });

  it("aborts the previous request when filters are applied", async () => {
    const first = deferred();
    listFraudCaseWorkQueue
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(slice([{ caseId: "filtered" }]));
    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));
    await waitFor(() => expect(listFraudCaseWorkQueue).toHaveBeenCalledTimes(1));
    const firstSignal = listFraudCaseWorkQueue.mock.calls[0][1].signal;

    act(() => result.current.updateDraftFilter("status", "OPEN"));
    act(() => result.current.applyFilters());

    expect(firstSignal.aborted).toBe(true);
    await waitFor(() => expect(result.current.queue.content).toEqual([{ caseId: "filtered" }]));
  });

  it("aborts in-flight request on unmount and ignores AbortError", async () => {
    const pending = deferred();
    listFraudCaseWorkQueue.mockReturnValue(pending.promise);

    const { result, unmount } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));
    await waitFor(() => expect(listFraudCaseWorkQueue).toHaveBeenCalledTimes(1));
    const signal = listFraudCaseWorkQueue.mock.calls[0][1].signal;

    unmount();

    expect(signal.aborted).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("ignores AbortError without exposing a network error", async () => {
    listFraudCaseWorkQueue.mockRejectedValue(new DOMException("aborted", "AbortError"));

    const { result } = renderHook(() => useFraudCaseWorkQueue({ enabled: true, apiClient: workQueueApiClient }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
  });

  it("clears loaded queue state when disabled", async () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useFraudCaseWorkQueue({ enabled, session: { userId: "u1" }, authProvider: { kind: "bff" }, apiClient: workQueueApiClient }),
      { initialProps: { enabled: true } }
    );
    await waitFor(() => expect(result.current.queue.content).toEqual([{ caseId: "case-1" }]));

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.queue.content).toEqual([]));
    expect(result.current.error).toBeNull();
    expect(result.current.warning).toBeNull();
    expect(result.current.lastRefreshedAt).toBeNull();
  });

  it("does not allow an old apiClient response to overwrite a switched session", async () => {
    const first = deferred();
    const second = deferred();
    const apiClientA = { listFraudCaseWorkQueue: vi.fn().mockReturnValue(first.promise) };
    const apiClientB = { listFraudCaseWorkQueue: vi.fn().mockReturnValue(second.promise) };
    const { result, rerender } = renderHook(
      ({ session, apiClient }) => useFraudCaseWorkQueue({ enabled: true, session, authProvider: { kind: "demo" }, apiClient }),
      { initialProps: { session: { userId: "user-a" }, apiClient: apiClientA } }
    );
    await waitFor(() => expect(apiClientA.listFraudCaseWorkQueue).toHaveBeenCalledTimes(1));

    rerender({ session: { userId: "user-b" }, apiClient: apiClientB });
    await waitFor(() => expect(apiClientB.listFraudCaseWorkQueue).toHaveBeenCalledTimes(1));

    await act(async () => {
      second.resolve(slice([{ caseId: "case-b" }]));
    });
    await waitFor(() => expect(result.current.queue.content).toEqual([{ caseId: "case-b" }]));

    await act(async () => {
      first.resolve(slice([{ caseId: "case-a" }]));
    });

    expect(result.current.queue.content).toEqual([{ caseId: "case-b" }]);
  });

  it("clears the previous rows and cursor when the actor changes on the same client", async () => {
    const previousPage = deferred();
    const nextActorPage = deferred();
    listFraudCaseWorkQueue
      .mockResolvedValueOnce(slice([{ caseId: "case-a" }], { hasNext: true, nextCursor: "cursor-a" }))
      .mockReturnValueOnce(previousPage.promise)
      .mockReturnValueOnce(nextActorPage.promise);
    const { result, rerender } = renderHook(
      ({ actorId }) => useFraudCaseWorkQueue({
        session: { userId: "same-user", actorId },
        authProvider: { kind: "bff" },
        apiClient: workQueueApiClient
      }),
      { initialProps: { actorId: "actor-a" } }
    );
    await waitFor(() => expect(result.current.queue.content).toEqual([{ caseId: "case-a" }]));
    act(() => result.current.loadMore());
    const [previousRequest, { signal }] = listFraudCaseWorkQueue.mock.calls[1];
    expect(previousRequest.cursor).toBe("cursor-a");

    rerender({ actorId: "actor-b" });
    expect(result.current.queue.content).toEqual([]);
    expect(result.current.lastRefreshedAt).toBeNull();
    expect(listFraudCaseWorkQueue.mock.calls[2][0].cursor).toBeNull();
    expect(signal.aborted).toBe(true);

    await act(async () => nextActorPage.resolve(slice([{ caseId: "case-b" }])));
    await act(async () => previousPage.resolve(slice([{ caseId: "case-a-page-2" }])));
    expect(result.current.queue.content).toEqual([{ caseId: "case-b" }]);
  });

  it.each([
    ["oversized page", slice([{ caseId: "case-1" }, { caseId: "case-2" }], { size: 1 })],
    ["invalid row", slice([{ caseId: "case-1", caseAgeSeconds: "unknown" }])]
  ])("exposes a queue error for a malformed response (%s)", async (_description, response) => {
    listFraudCaseWorkQueue.mockResolvedValueOnce(response);
    const { result } = renderHook(() => useFraudCaseWorkQueue({ apiClient: workQueueApiClient }));

    await waitFor(() => expect(result.current.error?.message).toBe("The fraud case work queue response is malformed."));
    expect(result.current.queue.content).toEqual([]);
    expect(result.current.lastRefreshedAt).toBeNull();
  });
});

function slice(content, overrides = {}) {
  return {
    content,
    size: 20,
    hasNext: false,
    nextCursor: null,
    sort: "createdAt,desc",
    ...overrides
  };
}

const workQueueApiClient = {
  listFraudCaseWorkQueue
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

