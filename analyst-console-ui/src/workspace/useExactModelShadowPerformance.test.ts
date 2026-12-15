import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useExactModelShadowPerformance } from "./useExactModelShadowPerformance.js";

describe("useExactModelShadowPerformance", () => {
  it("aborts and ignores a stale exact-artifact request", async () => {
    const first = deferred();
    const current = { schemaVersion: "current" };
    const apiClient = { getExactModelShadowPerformance: vi.fn()
      .mockReturnValueOnce(first.promise).mockResolvedValueOnce(current) };
    const { result } = renderHook(() => useExactModelShadowPerformance({ enabled: true, apiClient }));

    act(() => { result.current.load(selector("a")); });
    await waitFor(() => expect(apiClient.getExactModelShadowPerformance).toHaveBeenCalledTimes(1));
    const firstSignal = apiClient.getExactModelShadowPerformance.mock.calls[0][1].signal;
    act(() => { result.current.load(selector("b")); });
    await waitFor(() => expect(result.current.summary).toBe(current));

    expect(firstSignal.aborted).toBe(true);
    await act(async () => { first.resolve({ schemaVersion: "stale" }); });
    expect(result.current.summary).toBe(current);
  });

  it("clears selected evidence when authority is removed", async () => {
    const apiClient = { getExactModelShadowPerformance: vi.fn().mockResolvedValue({ schemaVersion: "current" }) };
    const { result, rerender } = renderHook(
      ({ enabled }) => useExactModelShadowPerformance({ enabled, apiClient }),
      { initialProps: { enabled: true } }
    );
    act(() => { result.current.load(selector("a")); });
    await waitFor(() => expect(result.current.summary).not.toBeNull());

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.summary).toBeNull());
    expect(result.current.selector).toBeNull();
  });

  it("aborts an in-flight request and rejects its late result when cleared", async () => {
    const pending = deferred();
    const apiClient = { getExactModelShadowPerformance: vi.fn().mockReturnValue(pending.promise) };
    const { result } = renderHook(() => useExactModelShadowPerformance({ enabled: true, apiClient }));
    act(() => { result.current.load(selector("a")); });
    await waitFor(() => expect(apiClient.getExactModelShadowPerformance).toHaveBeenCalledOnce());
    const signal = apiClient.getExactModelShadowPerformance.mock.calls[0][1].signal;
    const previousRefresh = result.current.refresh;

    act(() => { result.current.clear(); });

    expect(signal.aborted).toBe(true);
    expect(result.current.isLoading).toBe(false);
    await act(async () => { pending.resolve({ schemaVersion: "stale" }); });
    expect(result.current.summary).toBeNull();
    expect(result.current.selector).toBeNull();
    await act(async () => expect(await previousRefresh()).toBeNull());
    expect(apiClient.getExactModelShadowPerformance).toHaveBeenCalledOnce();
  });

  it("aborts an in-flight request when authority is removed", async () => {
    const pending = deferred();
    const apiClient = { getExactModelShadowPerformance: vi.fn().mockReturnValue(pending.promise) };
    const { result, rerender } = renderHook(
      ({ enabled }) => useExactModelShadowPerformance({ enabled, apiClient }),
      { initialProps: { enabled: true } }
    );
    act(() => { result.current.load(selector("a")); });
    await waitFor(() => expect(apiClient.getExactModelShadowPerformance).toHaveBeenCalledOnce());
    const signal = apiClient.getExactModelShadowPerformance.mock.calls[0][1].signal;

    rerender({ enabled: false });

    await waitFor(() => expect(signal.aborted).toBe(true));
    await act(async () => { pending.resolve({ schemaVersion: "stale" }); });
    expect(result.current.summary).toBeNull();
    expect(result.current.selector).toBeNull();
  });

  it("discards the previous actor's selection even when the API client stays the same", async () => {
    const pending = deferred();
    const apiClient = { getExactModelShadowPerformance: vi.fn().mockReturnValue(pending.promise) };
    const { result, rerender } = renderHook(({ actorId }) => useExactModelShadowPerformance({
      apiClient,
      session: { userId: "same-username", actorId }
    }), { initialProps: { actorId: "actor-a" } });
    const oldLoad = result.current.load;
    act(() => { void oldLoad(selector("a")); });
    const signal = apiClient.getExactModelShadowPerformance.mock.calls[0][1].signal;

    rerender({ actorId: "actor-b" });
    expect(signal.aborted).toBe(true);
    expect(result.current.selector).toBeNull();
    expect(result.current.isLoading).toBe(false);
    await act(async () => {
      expect(await oldLoad(selector("b"))).toBeNull();
      pending.resolve({ schemaVersion: "stale" });
    });
    expect(result.current.summary).toBeNull();
    expect(apiClient.getExactModelShadowPerformance).toHaveBeenCalledOnce();
  });
});

function selector(suffix) {
  return {
    modelName: "model", modelVersion: "version", featureContractVersion: "feature-v2",
    modelArtifactSha256: suffix.repeat(64), fromInclusive: "", toInclusive: ""
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}
