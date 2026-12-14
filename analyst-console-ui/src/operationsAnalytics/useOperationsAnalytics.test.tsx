import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.js";
import { useOperationsAnalytics } from "./useOperationsAnalytics.js";

describe("useOperationsAnalytics", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T11:59:59.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("advances only to a complete UTC bucket and recomputes when a refresh crosses a boundary", async () => {
    const apiClient = analyticsClient();
    const { result } = renderHook(() => useOperationsAnalytics(options(apiClient)));

    expect(result.current.query.to).toBe("2026-12-10T11:00:00.000Z");
    await act(async () => result.current.refresh());
    expect(apiClient.getOperationsTransactionAnalytics).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-12-10T12:00:01.000Z"));
    await act(async () => result.current.refresh());

    expect(result.current.query.to).toBe("2026-12-10T12:00:00.000Z");
    expect(apiClient.getOperationsTransactionAnalytics).toHaveBeenCalledTimes(1);
    expect(result.current.snapshot.transactions.data).toBeNull();

    await act(async () => result.current.refresh());
    expect(apiClient.getOperationsTransactionAnalytics).toHaveBeenCalledTimes(2);
    expect(apiClient.getOperationsTransactionAnalytics.mock.calls[1][0].to).toBe("2026-12-10T12:00:00.000Z");
  });

  it("re-aligns after a hidden interval without replaying every missed bucket", async () => {
    const apiClient = analyticsClient();
    const { result } = renderHook(() => useOperationsAnalytics(options(apiClient)));
    const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    vi.setSystemTime(new Date("2026-12-10T15:00:01.000Z"));
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current.query.to).toBe("2026-12-10T11:00:00.000Z");

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current.query.to).toBe("2026-12-10T15:00:00.000Z");

    if (visibilityDescriptor) Object.defineProperty(document, "visibilityState", visibilityDescriptor);
    else Reflect.deleteProperty(document, "visibilityState");
  });

  it("keeps the current fraud-case snapshot independent of the historical range", async () => {
    const apiClient = analyticsClient();
    const { result } = renderHook(() => useOperationsAnalytics(options(apiClient)));

    await act(async () => result.current.refreshFraudCases());
    const fraudCases = result.current.snapshot.fraudCases.data;
    expect(fraudCases).toEqual({ currentCases: 7 });
    expect(apiClient.getOperationsFraudCaseLifecycleAnalytics).toHaveBeenCalledTimes(1);

    act(() => result.current.setRange("1h"));
    expect(result.current.query.bucketSeconds).toBe(300);
    expect(result.current.snapshot.fraudCases.data).toBe(fraudCases);
    expect(result.current.fraudCaseScopeKey).toBe(JSON.stringify(["session-1", true, true]));
  });

  it("aborts an old window read and rejects its late response after the range changes", async () => {
    const apiClient = analyticsClient();
    let resolveRead!: (value: unknown) => void;
    apiClient.getOperationsTransactionAnalytics.mockReturnValueOnce(new Promise((resolve) => {
      resolveRead = resolve;
    }));
    const { result } = renderHook(() => useOperationsAnalytics(options(apiClient)));

    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.refresh();
      await Promise.resolve();
    });
    const oldSignal = apiClient.getOperationsTransactionAnalytics.mock.calls[0][1]?.signal;

    act(() => result.current.setRange("1h"));
    expect(oldSignal?.aborted).toBe(true);
    resolveRead({ transactionRecords: 99 });
    await act(async () => pending);

    expect(result.current.snapshot.transactions.data).toBeNull();
    expect(result.current.query.bucketSeconds).toBe(300);
  });

  it.each([
    [401, "unavailable"],
    [403, "restricted"]
  ] as const)("clears previously loaded protected data after HTTP %s", async (status, expectedStatus) => {
    const apiClient = analyticsClient();
    const { result } = renderHook(() => useOperationsAnalytics(options(apiClient)));

    await act(async () => result.current.refresh());
    expect(result.current.snapshot.transactions.data).toEqual({ transactionRecords: 3 });
    apiClient.getOperationsTransactionAnalytics.mockRejectedValueOnce(Object.assign(new Error("denied"), { status }));
    await act(async () => {
      await expect(result.current.refresh()).rejects.toThrow("denied");
    });

    expect(result.current.snapshot.transactions).toEqual({ status: expectedStatus, data: null });
  });
});

function options(apiClient: ReturnType<typeof analyticsClient>) {
  return {
    enabled: true,
    apiClient: apiClient as unknown as NonNullable<WorkspaceRuntime["apiClient"]>,
    sessionKey: "session-1",
    canReadTransactions: true,
    canReadAlerts: true,
    canReadSuspiciousTransactions: true,
    canReadFraudCases: true
  };
}

function analyticsClient() {
  return {
    getOperationsTransactionAnalytics: vi.fn().mockResolvedValue({ transactionRecords: 3 }),
    getOperationsAlertAnalytics: vi.fn().mockResolvedValue({ alertRecords: 2 }),
    getOperationsSuspiciousSignalAnalytics: vi.fn().mockResolvedValue({ signalRecords: 1 }),
    getOperationsFraudCaseLifecycleAnalytics: vi.fn().mockResolvedValue({ currentCases: 7 })
  };
}
