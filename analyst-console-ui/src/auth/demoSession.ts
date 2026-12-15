import { isAuthenticated, normalizeSession } from "./session.js";
import type { AnalystSession } from "./session.js";
import type { AuthHeaders } from "./authHeaders.js";

const STORAGE_KEY = "analyst-console.demo-session";
const DEFAULT_USER_ID = import.meta.env.VITE_DEMO_USER_ID || "analyst.local";
const DEFAULT_ROLES = splitCsv(import.meta.env.VITE_DEMO_ROLES || "REVIEWER");

export function getInitialDemoSession(): AnalystSession {
  const stored = readStoredSession();
  if (stored) {
    return normalizeSession(stored);
  }
  return normalizeSession({ userId: DEFAULT_USER_ID, roles: DEFAULT_ROLES });
}

export function saveDemoSession(session: AnalystSession): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
    userId: session.userId,
    roles: session.roles,
    extraAuthorities: session.extraAuthorities
  }));
}

export function demoAuthHeaders(session: AnalystSession): AuthHeaders {
  if (!isAuthenticated(session)) {
    return {};
  }
  const headers: AuthHeaders = {
    "X-Demo-User-Id": session.userId,
    "X-Demo-Roles": session.roles.join(",")
  };
  if (session.extraAuthorities.length > 0) {
    headers["X-Demo-Authorities"] = session.extraAuthorities.join(",");
  }
  return headers;
}

function readStoredSession(): Record<string, unknown> | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const stored: unknown = JSON.parse(raw);
    return isRecord(stored) ? stored : null;
  } catch {
    return null;
  }
}

function splitCsv(value: unknown): string[] {
  return String(value).split(",").map((item) => item.trim()).filter(Boolean);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
