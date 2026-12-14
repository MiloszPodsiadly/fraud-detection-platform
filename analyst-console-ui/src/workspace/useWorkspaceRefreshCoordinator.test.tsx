import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceRefreshCoordinator } from "./useWorkspaceRefreshCoordinator.js";

describe("useWorkspaceRefreshCoordinator", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts one authorized read per identity and cancels polling on disable or scope change", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn().mockResolvedValue(undefined);
    const { rerender, unmount } = renderHook(({ enabled, scopeKey }) => useWorkspaceRefreshCoordinator({
      enabled,
      scopeKey,
      intervalMs: 1_000,
      refresh
    }), { initialProps: { enabled: true, scopeKey: "principal-a:alerts:page-0" } });

    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await Promise.resolve(); });
    rerender({ enabled: true, scopeKey: "principal-b:alerts:page-0" });
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(async () => { await Promise.resolve(); });
    rerender({ enabled: false, scopeKey: "principal-b:alerts:page-0" });

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(refresh).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("does not start any request when the current view is unauthorized", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    renderHook(() => useWorkspaceRefreshCoordinator({
      enabled: false,
      scopeKey: "unauthorized-route",
      intervalMs: 5_000,
      refresh
    }));

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("starts one initial read after Strict Mode effect cleanup settles", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn().mockResolvedValue(undefined);
    const wrapper = ({ children }) => <StrictMode>{children}</StrictMode>;
    renderHook(() => useWorkspaceRefreshCoordinator({
      enabled: true,
      scopeKey: "overview",
      intervalMs: 1_000,
      refresh,
      deferStart: true
    }), { wrapper });

    expect(refresh).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
