export type RefreshSuspensionReason = "hidden" | "offline";

export interface WorkspaceRefreshCoordinatorState {
  paused: boolean;
  suspensionReason: RefreshSuspensionReason | null;
  newDataAvailable: boolean;
  halted: boolean;
  consecutiveFailures: number;
  requestCount: number;
  lastLatencyMs: number | null;
  lastCompletedAt: number | null;
  nextRefreshAt: number | null;
}

export interface WorkspaceRefreshEnvironment {
  now: () => number;
  random: () => number;
  isVisible: () => boolean;
  isOnline: () => boolean;
  setTimeout: (callback: () => void, delayMs: number) => number;
  clearTimeout: (timerId: number) => void;
  addVisibilityListener: (listener: () => void) => void;
  removeVisibilityListener: (listener: () => void) => void;
  addOnlineListener: (listener: () => void) => void;
  removeOnlineListener: (listener: () => void) => void;
};

interface WorkspaceRefreshCoordinatorOptions {
  intervalMs: number;
  refresh: () => Promise<unknown> | unknown;
  onStateChange?: (state: WorkspaceRefreshCoordinatorState) => void;
  environment?: WorkspaceRefreshEnvironment;
}

const MAX_BACKOFF_MS = 5 * 60 * 1000;
const MAX_TIMEOUT_MS = 2_147_000_000;

export const LIVE_REFRESH_INTERVALS = Object.freeze({
  transactions: 5_000,
  alerts: 10_000,
  overview: 15_000,
  charts: 30_000,
  fraudCaseSnapshot: 60_000
});

export function retryAfterDelayMs(value: unknown, now = Date.now()): number | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }
  const normalized = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    const seconds = Number(normalized);
    return Number.isFinite(seconds) ? Math.min(Math.ceil(seconds * 1000), MAX_TIMEOUT_MS) : null;
  }
  const retryAt = Date.parse(normalized);
  return Number.isFinite(retryAt) ? Math.min(Math.max(0, retryAt - now), MAX_TIMEOUT_MS) : null;
}

export function classifyRefreshFailure(error: unknown): "transient" | "permanent" | "cancelled" {
  if (isAbortError(error)) {
    return "cancelled";
  }
  const details = asErrorRecord(error);
  if (typeof details?.message === "string" && /^(INVALID_|.*(?:malformed|invalid response))/i.test(details.message)) {
    return "permanent";
  }
  const status = details?.status;
  if (typeof status !== "number") {
    return "transient";
  }
  if (status === 408 || status === 429 || status >= 500) {
    return "transient";
  }
  return "permanent";
}

export function retryDelayMs(
  intervalMs: number,
  consecutiveFailures: number,
  retryAfter: unknown,
  now = Date.now(),
  random = Math.random
): number {
  const exponent = Math.max(1, Math.min(consecutiveFailures, 8));
  const base = Math.min(intervalMs * 2 ** exponent, MAX_BACKOFF_MS);
  const jitter = 0.9 + Math.max(0, Math.min(random(), 1)) * 0.2;
  const backoff = Math.round(base * jitter);
  return Math.min(Math.max(backoff, retryAfterDelayMs(retryAfter, now) ?? 0), MAX_TIMEOUT_MS);
}

export class WorkspaceRefreshCoordinator {
  private readonly intervalMs: number;
  private readonly refresh: () => Promise<unknown> | unknown;
  private readonly onStateChange: (state: WorkspaceRefreshCoordinatorState) => void;
  private readonly environment: WorkspaceRefreshEnvironment;
  private active = false;
  private userPaused = false;
  private timerId: number | null = null;
  private inFlight: Promise<void> | null = null;
  private consecutiveFailures = 0;
  private halted = false;
  private pauseStartedAt: number | null = null;
  private state: WorkspaceRefreshCoordinatorState = initialState();

  constructor({ intervalMs, refresh, onStateChange = () => {}, environment }: WorkspaceRefreshCoordinatorOptions) {
    this.intervalMs = Math.max(1_000, Math.trunc(intervalMs));
    this.refresh = refresh;
    this.onStateChange = onStateChange;
    this.environment = environment ?? browserEnvironment();
    this.state = { ...this.state, suspensionReason: this.currentSuspensionReason() };
  }

  start() {
    if (this.active) {
      return;
    }
    this.active = true;
    this.environment.addVisibilityListener(this.handleEnvironmentChange);
    this.environment.addOnlineListener(this.handleEnvironmentChange);
    this.publish();
    if (this.currentSuspensionReason()) {
      this.pauseStartedAt = this.environment.now();
      this.publish();
      return;
    }
    void this.run();
  }

  stop() {
    if (!this.active) {
      return;
    }
    this.active = false;
    this.clearTimer();
    this.environment.removeVisibilityListener(this.handleEnvironmentChange);
    this.environment.removeOnlineListener(this.handleEnvironmentChange);
  }

  refreshNow(): Promise<void> {
    if (!this.active) {
      return Promise.resolve();
    }
    if (this.inFlight) {
      return this.inFlight;
    }
    this.clearTimer();
    this.consecutiveFailures = 0;
    this.halted = false;
    this.state = { ...this.state, newDataAvailable: false, halted: false, consecutiveFailures: 0 };
    this.publish();
    return this.run();
  }

  setPaused(paused: boolean) {
    if (!this.active || this.userPaused === paused) {
      return;
    }
    this.userPaused = paused;
    if (paused) {
      this.pauseStartedAt = this.environment.now();
      this.clearTimer();
    } else {
      this.markNewDataIfElapsed();
      this.schedule(this.intervalMs);
    }
    this.publish();
  }

  private readonly handleEnvironmentChange = () => {
    if (!this.active) {
      return;
    }
    const reason = this.currentSuspensionReason();
    if (reason) {
      if (this.pauseStartedAt === null) {
        this.pauseStartedAt = this.environment.now();
      }
      this.clearTimer();
    } else if (this.pauseStartedAt !== null) {
      this.markNewDataIfElapsed();
      if (!this.userPaused) {
        this.schedule(this.intervalMs);
      }
    }
    this.state = { ...this.state, suspensionReason: reason };
    this.publish();
  };

  private async run(): Promise<void> {
    if (!this.active || this.inFlight || this.userPaused || this.currentSuspensionReason() || this.halted) {
      return this.inFlight ?? Promise.resolve();
    }
    const startedAt = this.environment.now();
    this.state = { ...this.state, requestCount: this.state.requestCount + 1, nextRefreshAt: null };
    this.publish();
    const operation = (async () => {
      let nextDelay = this.intervalMs;
      try {
        await this.refresh();
        if (!this.active) {
          return;
        }
        this.consecutiveFailures = 0;
        this.state = {
          ...this.state,
          consecutiveFailures: 0,
          halted: false,
          newDataAvailable: false,
          lastLatencyMs: Math.max(0, this.environment.now() - startedAt),
          lastCompletedAt: this.environment.now()
        };
      } catch (error) {
        if (!this.active) {
          return;
        }
        const classification = classifyRefreshFailure(error);
        if (classification === "cancelled") {
          nextDelay = this.intervalMs;
        } else if (classification === "transient") {
          this.consecutiveFailures += 1;
          nextDelay = retryDelayMs(
            this.intervalMs,
            this.consecutiveFailures,
            asErrorRecord(error)?.retryAfter,
            this.environment.now(),
            this.environment.random
          );
          this.state = { ...this.state, consecutiveFailures: this.consecutiveFailures };
        } else {
          this.halted = true;
          this.state = { ...this.state, halted: true };
        }
        this.state = {
          ...this.state,
          lastLatencyMs: Math.max(0, this.environment.now() - startedAt),
          lastCompletedAt: this.environment.now()
        };
      } finally {
        this.inFlight = null;
        this.publish();
        if (this.active && !this.halted && !this.userPaused && !this.currentSuspensionReason()) {
          this.schedule(nextDelay);
        }
      }
    })();
    this.inFlight = operation;
    return operation;
  }

  private schedule(delayMs: number) {
    this.clearTimer();
    if (!this.active || this.halted || this.userPaused || this.currentSuspensionReason()) {
      return;
    }
    const boundedDelay = Math.min(Math.max(0, Math.trunc(delayMs)), MAX_TIMEOUT_MS);
    this.state = { ...this.state, nextRefreshAt: this.environment.now() + boundedDelay };
    this.timerId = this.environment.setTimeout(() => {
      this.timerId = null;
      void this.run();
    }, boundedDelay);
    this.publish();
  }

  private clearTimer() {
    if (this.timerId !== null) {
      this.environment.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.state = { ...this.state, nextRefreshAt: null };
  }

  private currentSuspensionReason(): RefreshSuspensionReason | null {
    if (!this.environment.isVisible()) {
      return "hidden";
    }
    if (!this.environment.isOnline()) {
      return "offline";
    }
    return null;
  }

  private markNewDataIfElapsed() {
    if (this.pauseStartedAt !== null && this.environment.now() - this.pauseStartedAt >= this.intervalMs) {
      this.state = { ...this.state, newDataAvailable: true };
    }
    if (!this.userPaused && !this.currentSuspensionReason()) {
      this.pauseStartedAt = null;
    }
  }

  private publish() {
    this.state = {
      ...this.state,
      paused: this.userPaused,
      suspensionReason: this.currentSuspensionReason(),
      halted: this.halted,
      consecutiveFailures: this.consecutiveFailures
    };
    this.onStateChange({ ...this.state });
  }
}

function initialState(): WorkspaceRefreshCoordinatorState {
  return {
    paused: false,
    suspensionReason: null,
    newDataAvailable: false,
    halted: false,
    consecutiveFailures: 0,
    requestCount: 0,
    lastLatencyMs: null,
    lastCompletedAt: null,
    nextRefreshAt: null
  };
}

function asErrorRecord(error: unknown): Record<string, unknown> | null {
  return typeof error === "object" && error !== null ? error as Record<string, unknown> : null;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error
    && (error as { name?: unknown }).name === "AbortError";
}

function browserEnvironment(): WorkspaceRefreshEnvironment {
  return {
    now: () => Date.now(),
    random: () => Math.random(),
    isVisible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
    isOnline: () => typeof navigator === "undefined" || navigator.onLine,
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (timerId) => window.clearTimeout(timerId),
    addVisibilityListener: (listener) => document.addEventListener("visibilitychange", listener),
    removeVisibilityListener: (listener) => document.removeEventListener("visibilitychange", listener),
    addOnlineListener: (listener) => {
      window.addEventListener("online", listener);
      window.addEventListener("offline", listener);
    },
    removeOnlineListener: (listener) => {
      window.removeEventListener("online", listener);
      window.removeEventListener("offline", listener);
    }
  };
}
