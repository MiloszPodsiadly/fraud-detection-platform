import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyRefreshFailure,
  retryAfterDelayMs,
  WorkspaceRefreshCoordinator,
  type WorkspaceRefreshCoordinatorState,
  type WorkspaceRefreshEnvironment
} from "./workspaceRefreshCoordinator.js";

describe("WorkspaceRefreshCoordinator", () => {
  afterEach(() => vi.useRealTimers());

  it("coalesces overlapping refreshes and records request count and latency", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
    const first = deferred();
    const states: WorkspaceRefreshCoordinatorState[] = [];
    const refresh = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    const coordinator = new WorkspaceRefreshCoordinator({
      intervalMs: 5_000,
      refresh,
      onStateChange: (state) => states.push(state),
      environment: environment()
    });

    coordinator.start();
    expect(refresh).toHaveBeenCalledTimes(1);
    const joined = coordinator.refreshNow();
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(37);
    first.resolve(undefined);
    await joined;

    expect(states.at(-1)).toMatchObject({ requestCount: 1, lastLatencyMs: 37 });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    coordinator.stop();
  });

  it("backs off after 429 and honors Retry-After in seconds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
    const refresh = vi.fn()
      .mockRejectedValueOnce({ status: 429, retryAfter: "3" })
      .mockResolvedValue(undefined);
    const states: WorkspaceRefreshCoordinatorState[] = [];
    const coordinator = new WorkspaceRefreshCoordinator({
      intervalMs: 1_000,
      refresh,
      onStateChange: (state) => states.push(state),
      environment: environment()
    });

    coordinator.start();
    await flushMicrotasks();
    expect(states.at(-1)).toMatchObject({ consecutiveFailures: 1, requestCount: 1 });
    expect(states.at(-1)?.nextRefreshAt).toBe(Date.now() + 3_000);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    coordinator.stop();
  });

  it("honors Retry-After HTTP dates and computes bounded exponential backoff", () => {
    const now = Date.parse("2026-12-07T10:00:00Z");
    expect(retryAfterDelayMs("3", now)).toBe(3_000);
    expect(retryAfterDelayMs(new Date(now + 4_000).toUTCString(), now)).toBe(4_000);
    expect(retryAfterDelayMs("not a date", now)).toBeNull();
    expect(retryAfterDelayMs(new Date(now - 4_000).toUTCString(), now)).toBe(0);
  });

  it("stops automatic retries for permanent and malformed responses but allows explicit refresh", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn()
      .mockRejectedValueOnce({ status: 400, message: "invalid filter" })
      .mockResolvedValue(undefined);
    const states: WorkspaceRefreshCoordinatorState[] = [];
    const coordinator = new WorkspaceRefreshCoordinator({
      intervalMs: 1_000,
      refresh,
      onStateChange: (state) => states.push(state),
      environment: environment()
    });

    coordinator.start();
    await flushMicrotasks();
    expect(states.at(-1)).toMatchObject({ halted: true, requestCount: 1, nextRefreshAt: null });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await coordinator.refreshNow();
    expect(refresh).toHaveBeenCalledTimes(2);
    coordinator.stop();
  });

  it("pauses while hidden or offline and schedules one bounded refresh on recovery", async () => {
    vi.useFakeTimers();
    const browser = environment();
    const refresh = vi.fn().mockResolvedValue(undefined);
    const states: WorkspaceRefreshCoordinatorState[] = [];
    const coordinator = new WorkspaceRefreshCoordinator({
      intervalMs: 1_000,
      refresh,
      onStateChange: (state) => states.push(state),
      environment: browser
    });

    coordinator.start();
    await flushMicrotasks();
    browser.setVisible(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(states.at(-1)?.suspensionReason).toBe("hidden");
    browser.setVisible(true);
    expect(states.at(-1)?.newDataAvailable).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(2);

    browser.setOnline(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(states.at(-1)?.suspensionReason).toBe("offline");
    browser.setOnline(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    coordinator.stop();
  });

  it("pauses on request, warns on resume after a missed interval and clears the notice after refresh", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn().mockResolvedValue(undefined);
    const states: WorkspaceRefreshCoordinatorState[] = [];
    const coordinator = new WorkspaceRefreshCoordinator({
      intervalMs: 1_000,
      refresh,
      onStateChange: (state) => states.push(state),
      environment: environment()
    });

    coordinator.start();
    await flushMicrotasks();
    coordinator.setPaused(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    coordinator.setPaused(false);
    expect(states.at(-1)).toMatchObject({ paused: false, newDataAvailable: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(states.at(-1)?.newDataAvailable).toBe(false);
    coordinator.stop();
  });

  it("classifies aborts, malformed payloads and transient HTTP failures distinctly", () => {
    expect(classifyRefreshFailure(new DOMException("aborted", "AbortError"))).toBe("cancelled");
    expect(classifyRefreshFailure(new Error("INVALID_ANALYTICS_RESPONSE"))).toBe("permanent");
    expect(classifyRefreshFailure({ status: 403 })).toBe("permanent");
    expect(classifyRefreshFailure({ status: 429 })).toBe("transient");
    expect(classifyRefreshFailure({ status: 503 })).toBe("transient");
    expect(classifyRefreshFailure(new TypeError("network unavailable"))).toBe("transient");
  });
});

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function environment(): WorkspaceRefreshEnvironment & {
  setVisible: (visible: boolean) => void;
  setOnline: (online: boolean) => void;
} {
  let visible = true;
  let online = true;
  const visibilityListeners = new Set<() => void>();
  const onlineListeners = new Set<() => void>();
  const notify = (listeners: Set<() => void>) => listeners.forEach((listener) => listener());
  return {
    now: () => Date.now(),
    random: () => 0.5,
    isVisible: () => visible,
    isOnline: () => online,
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (timerId) => window.clearTimeout(timerId),
    addVisibilityListener: (listener) => { visibilityListeners.add(listener); },
    removeVisibilityListener: (listener) => { visibilityListeners.delete(listener); },
    addOnlineListener: (listener) => { onlineListeners.add(listener); },
    removeOnlineListener: (listener) => { onlineListeners.delete(listener); },
    setVisible: (next) => { visible = next; notify(visibilityListeners); },
    setOnline: (next) => { online = next; notify(onlineListeners); }
  };
}
