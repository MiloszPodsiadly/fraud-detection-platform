import { isAuthenticated } from "./session.js";
import type { SessionIdentity } from "./session.js";
import { authHeadersForSession } from "./authHeaders.js";
import type { RequestAuthProvider } from "./authHeaders.js";

export const SESSION_STATES = {
  LOADING: "loading",
  AUTHENTICATED: "authenticated",
  UNAUTHENTICATED: "unauthenticated",
  EXPIRED: "expired",
  ACCESS_DENIED: "access_denied",
  AUTH_ERROR: "auth_error"
} as const;

type SessionStatus = (typeof SESSION_STATES)[keyof typeof SESSION_STATES];
export interface SessionState {
  status: SessionStatus;
  expiresAt?: string | null;
}

interface SessionStateProvider<Session> extends RequestAuthProvider<Session> {
  getSessionState?: (session: Session) => unknown;
  unauthenticatedDescription?: string;
}

export function getSessionStateForProvider<Session extends SessionIdentity>(
  session: Session,
  authProvider?: SessionStateProvider<Session> | null
): SessionState {
  const providerState = normalizeProviderState(authProvider?.getSessionState?.(session));
  const hasAuthorizationHeader = Boolean(authHeadersForSession(authProvider, session).Authorization);

  if (
    providerState?.status === SESSION_STATES.UNAUTHENTICATED &&
    isAuthenticated(session) &&
    hasAuthorizationHeader
  ) {
    return {
      status: SESSION_STATES.AUTHENTICATED,
      expiresAt: providerState.expiresAt || null
    };
  }

  if (providerState) {
    return providerState;
  }

  if (authProvider?.kind === "oidc" && !hasAuthorizationHeader) {
    return { status: SESSION_STATES.UNAUTHENTICATED };
  }

  return {
    status: isAuthenticated(session) ? SESSION_STATES.AUTHENTICATED : SESSION_STATES.UNAUTHENTICATED
  };
}

export function getSessionStateForApiError(session: SessionIdentity, error: unknown): SessionState | null {
  const status = typeof error === "object" && error !== null && "status" in error
    ? error.status : undefined;
  if (status === 401) {
    return {
      status: isAuthenticated(session) ? SESSION_STATES.EXPIRED : SESSION_STATES.UNAUTHENTICATED
    };
  }

  if (status === 403) {
    return { status: SESSION_STATES.ACCESS_DENIED };
  }

  return null;
}

export function getSessionStateDescription(
  sessionState?: SessionState | null,
  authProvider?: Pick<SessionStateProvider<SessionIdentity>, "kind" | "unauthenticatedDescription"> | null
): string {
  switch (sessionState?.status) {
    case SESSION_STATES.LOADING:
      return "Loading session state...";
    case SESSION_STATES.EXPIRED:
      return authProvider?.kind === "oidc"
        ? "The provider session expired or no longer has a usable access token."
        : "The current session is no longer accepted by the API.";
    case SESSION_STATES.ACCESS_DENIED:
      return "The current session is active, but this view requires more authority.";
    case SESSION_STATES.AUTH_ERROR:
      return "The configured auth provider could not supply a valid session.";
    default:
      return authProvider?.unauthenticatedDescription || "";
  }
}

function normalizeProviderState(sourceState: unknown): SessionState | null {
  if (typeof sourceState !== "object" || sourceState === null || !("status" in sourceState) || !sourceState.status) {
    return null;
  }

  const status = Object.values(SESSION_STATES).find((candidate) => candidate === sourceState.status);
  if (status) {
    const expiresAt = "expiresAt" in sourceState ? sourceState.expiresAt : null;
    return { status, expiresAt: typeof expiresAt === "string" && expiresAt ? expiresAt : null };
  }

  return { status: SESSION_STATES.AUTH_ERROR };
}
