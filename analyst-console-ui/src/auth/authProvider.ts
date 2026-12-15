import { demoAuthHeaders, getInitialDemoSession, saveDemoSession } from "./demoSession.js";
import { createOidcClient } from "./oidcClient.js";
import type { OidcClient } from "./oidcClient.js";
import { createOidcSessionSource, oidcAuthHeaders, snapshotFromOidcUser } from "./oidcSessionSource.js";
import type { OidcSessionSource, OidcUserSnapshot } from "./oidcSessionSource.js";
import { normalizeSession } from "./session.js";
import type { AnalystSession } from "./session.js";
import { SESSION_STATES } from "./sessionState.js";
import type { SessionState } from "./sessionState.js";
import type { AuthHeaders, RequestAuthProvider } from "./authHeaders.js";

export type AuthProviderKind = "bff" | "oidc" | "demo";

export interface AuthProvider extends RequestAuthProvider<AnalystSession | null | undefined> {
  kind: AuthProviderKind;
  label: string;
  supportsSessionEditing: boolean;
  requiresSessionBootstrap?: boolean;
  authenticatedModeLabel: string;
  unauthenticatedModeLabel: string;
  unauthenticatedDescription: string;
  getInitialSession(): AnalystSession;
  getSessionState(session: AnalystSession | null | undefined): SessionState;
  refreshSession?: () => Promise<AnalystSession>;
  beginLogin?: () => Promise<void>;
  completeLoginCallback?: () => Promise<AnalystSession>;
  consumeLoginReturnPath?: () => string | null;
  beginLogout?: () => Promise<void>;
  getLogoutError?: () => Error | null;
  hasLoginConfiguration?: () => boolean;
  persistSession(session: AnalystSession): void;
  getRequestHeaders(session: AnalystSession | null | undefined): AuthHeaders;
}

interface CsrfToken {
  headerName: string;
  token: string;
}

interface BffSessionSnapshot {
  session: AnalystSession;
  csrf: CsrfToken | null;
  state: SessionState;
}

type SessionFetcher = () => Promise<unknown>;
type Navigate = (url: string) => void;

const AUTH_PROVIDER_KIND = resolveAuthProviderKind(import.meta.env);

export const DEMO_PROVIDER_FALLBACK = Object.freeze({
  kind: "demo" as const,
  label: "Local demo session",
  supportsSessionEditing: true,
  authenticatedModeLabel: "local/dev only",
  unauthenticatedModeLabel: "headers off",
  unauthenticatedDescription: "Demo auth headers are disabled"
});

export function getConfiguredAuthProvider(): AuthProvider {
  if (AUTH_PROVIDER_KIND === "bff") return createBffAuthProvider();
  if (AUTH_PROVIDER_KIND === "oidc") return createOidcAuthProvider();
  return createDemoAuthProvider();
}

export function resolveAuthProviderKind(env: ImportMetaEnv = import.meta.env): AuthProviderKind {
  const configured = typeof env.VITE_AUTH_PROVIDER === "string" ? env.VITE_AUTH_PROVIDER.trim().toLowerCase() : "";
  const allowDemo = env.VITE_ALLOW_DEMO_AUTH === "true";
  const productionLike = env.PROD === true || env.MODE === "production";
  if (configured === "bff" || configured === "oidc") return configured;
  if (configured === "demo") {
    if (productionLike && !allowDemo) {
      throw new Error("Demo auth provider is not allowed for production-like frontend builds.");
    }
    return "demo";
  }
  if (configured) {
    if (productionLike) throw new Error(`Unsupported production auth provider: ${configured}.`);
    return "demo";
  }
  return productionLike ? "bff" : "demo";
}

export function createBffAuthProvider(
  fetchSession: SessionFetcher = defaultFetchSession,
  navigate: Navigate = defaultNavigate
): AuthProvider {
  let snapshot = normalizeBffSessionSnapshot({});
  let logoutError: Error | null = null;

  return {
    kind: "bff",
    label: "BFF session",
    supportsSessionEditing: false,
    requiresSessionBootstrap: true,
    authenticatedModeLabel: "server session",
    unauthenticatedModeLabel: "sign-in required",
    unauthenticatedDescription: "Use the configured OIDC sign-in flow to start a server-backed analyst session.",
    getInitialSession: () => snapshot.session,
    getSessionState: () => snapshot.state,
    async refreshSession() {
      snapshot = normalizeBffSessionSnapshot(await fetchSession());
      return snapshot.session;
    },
    async beginLogin() {
      navigate("/oauth2/authorization/keycloak");
    },
    async beginLogout() {
      logoutError = null;
      if (snapshot.session.userId) snapshot = normalizeBffSessionSnapshot(await fetchSession());
      const headers = csrfHeaders(snapshot.csrf);
      if (snapshot.session.userId && Object.keys(headers).length === 0) {
        logoutError = new Error("Logout requires a current CSRF token.");
        throw logoutError;
      }
      const response = await fetch("/bff/logout", {
        method: "POST",
        credentials: "same-origin",
        headers
      });
      if (!response.ok) {
        logoutError = new Error(`Logout request failed with status ${response.status}.`);
        throw logoutError;
      }
      const payload: unknown = await response.json().catch(() => ({}));
      const logoutUrl = normalizeLogoutUrl(payload);
      snapshot = normalizeBffSessionSnapshot({});
      navigate(logoutUrl);
    },
    getLogoutError: () => logoutError,
    hasLoginConfiguration: () => true,
    persistSession(session) {
      snapshot = { ...snapshot, session: normalizeSession(session) };
    },
    getRequestHeaders: () => csrfHeaders(snapshot.csrf)
  };
}

export function createDemoAuthProvider(): AuthProvider {
  return {
    ...DEMO_PROVIDER_FALLBACK,
    getInitialSession: getInitialDemoSession,
    getSessionState(session) {
      return { status: session?.userId ? SESSION_STATES.AUTHENTICATED : SESSION_STATES.UNAUTHENTICATED };
    },
    persistSession: saveDemoSession,
    getRequestHeaders: (session) => demoAuthHeaders(session || normalizeSession({})),
    beginLogin: async () => undefined,
    hasLoginConfiguration: () => true
  };
}

export function createOidcAuthProvider(
  sessionSource?: OidcSessionSource | null,
  oidcClient: OidcClient = createOidcClient()
): AuthProvider {
  const source = sessionSource || createOidcSessionSource(oidcClient);
  return {
    kind: "oidc",
    label: "OIDC session",
    supportsSessionEditing: false,
    authenticatedModeLabel: "oidc",
    unauthenticatedModeLabel: "waiting for oidc",
    unauthenticatedDescription: "Use the configured OIDC sign-in flow to start a real provider session.",
    getInitialSession: () => source.getSession(),
    getSessionState: () => source.getState(),
    async refreshSession() {
      if (typeof source.refresh === "function") return source.refresh();
      replaceSourceFromOidcUser(source, await oidcClient.getUser());
      return source.getSession();
    },
    async beginLogin() {
      source.clear?.();
      await oidcClient.beginLogin();
    },
    async completeLoginCallback() {
      if (typeof source.completeLoginCallback === "function") return source.completeLoginCallback();
      replaceSourceFromOidcUser(source, await oidcClient.completeLoginCallback());
      return source.getSession();
    },
    consumeLoginReturnPath: () => oidcClient.consumeLoginReturnPath(),
    async beginLogout() {
      source.clear?.();
      await oidcClient.beginLogout();
    },
    hasLoginConfiguration: () => oidcClient.hasConfiguration(),
    persistSession: (session) => source.setSession(session),
    getRequestHeaders: () => oidcAuthHeaders(source.getAccessToken())
  };
}

function replaceSourceFromOidcUser(source: OidcSessionSource, user: OidcUserSnapshot | null): void {
  source.replace(snapshotFromOidcUser(user));
}

async function defaultFetchSession(): Promise<unknown> {
  const response = await fetch("/api/v1/session", {
    credentials: "same-origin",
    headers: { Accept: "application/json" }
  });
  if (!response.ok) throw new Error(`Session request failed with status ${response.status}.`);
  return response.json();
}

function normalizeBffSessionSnapshot(input: unknown = {}): BffSessionSnapshot {
  const source = asRecord(input);
  const hasSessionStatus = Object.hasOwn(source, "sessionStatus");
  const sessionStatus = hasSessionStatus
    ? String(source.sessionStatus || "").trim().toUpperCase()
    : Object.keys(source).length === 0 ? "ANONYMOUS" : "";
  let session = normalizeSession({});
  let status: SessionState["status"] = SESSION_STATES.AUTH_ERROR;

  if (sessionStatus === "AUTHENTICATED") {
    session = normalizeSession({
      userId: source.userId,
      actorId: source.actorId,
      roles: source.roles,
      extraAuthorities: source.authorities
    });
    status = session.userId ? SESSION_STATES.AUTHENTICATED : SESSION_STATES.AUTH_ERROR;
    if (!session.userId) session = normalizeSession({});
  } else if (sessionStatus === "ANONYMOUS") {
    status = SESSION_STATES.UNAUTHENTICATED;
  }

  return { session, csrf: normalizeCsrf(source.csrf), state: { status } };
}

function normalizeCsrf(value: unknown): CsrfToken | null {
  const csrf = asRecord(value);
  const headerName = typeof csrf.headerName === "string" ? csrf.headerName.trim() : "";
  const token = typeof csrf.token === "string" ? csrf.token.trim() : "";
  return headerName && token ? { headerName, token } : null;
}

function csrfHeaders(csrf: CsrfToken | null): AuthHeaders {
  if (!csrf) return {};
  return { [csrf.headerName]: csrf.token };
}

export function normalizeLogoutUrl(payload: unknown): string {
  const source = asRecord(payload);
  const logoutUrl = typeof source.logoutUrl === "string" ? source.logoutUrl.trim() : "";
  if (!logoutUrl || logoutUrl.startsWith("//")) throw new Error("Logout redirect URL is not trusted.");
  if (logoutUrl.startsWith("/")) return logoutUrl;
  const baseUrl = typeof window !== "undefined" ? window.location.origin : "http://localhost:4173";
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(logoutUrl);
  let parsed: URL;
  try {
    parsed = new URL(logoutUrl, baseUrl);
  } catch {
    throw new Error("Logout redirect URL is not trusted.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Logout redirect URL is not trusted.");
  }
  return hasScheme ? parsed.toString() : logoutUrl;
}

function defaultNavigate(url: string): void {
  window.location.assign(url);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
