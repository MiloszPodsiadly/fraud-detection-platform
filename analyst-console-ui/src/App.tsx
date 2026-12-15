import { useEffect, useMemo, useRef, useState } from "react";
import { getConfiguredAuthProvider } from "./auth/authProvider.js";
import type { AuthProvider } from "./auth/authProvider.js";
import { isOidcCallbackPath } from "./auth/oidcClient.js";
import {
  normalizeSession
} from "./auth/session.js";
import type { AnalystSession } from "./auth/session.js";
import { SESSION_STATES, getSessionStateForProvider } from "./auth/sessionState.js";
import type { SessionState } from "./auth/sessionState.js";
import { PublicAuthenticationPage } from "./components/PublicAuthenticationPage.js";
import { WorkspaceDashboardShell } from "./workspace/WorkspaceDashboardShell.jsx";
import { WorkspaceRuntimeProvider } from "./workspace/WorkspaceRuntimeProvider.jsx";
import { useWorkspaceRoute } from "./workspace/useWorkspaceRoute.js";
import { DesignSystemShowcase } from "./design-system/DesignSystemShowcase.js";

export default function App() {
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("designSystem")) {
    return <DesignSystemShowcase />;
  }
  return <OperationalApp />;
}

function OperationalApp() {
  const authProvider = useMemo(() => getConfiguredAuthProvider(), []);
  const {
    workspacePage,
    selectedAlertId,
    selectedFraudCaseId,
    selectedSuspiciousTransactionId,
    selectedScoredTransactionId,
    selectedScoringOccurrenceToken,
    invalidScoredTransactionSelection,
    selectedLinkedAlertContext,
    navigateWorkspace,
    openAlert,
    openSuspiciousLinkedAlertContext,
    openFraudCase,
    openSuspiciousTransaction,
    openScoredTransaction,
    clearSelection,
    invalidWorkspaceRoute
  } = useWorkspaceRoute();
  const [session, setSession] = useState<AnalystSession>(() => normalizeSession(authProvider.getInitialSession()));
  const [sessionState, setSessionState] = useState<SessionState>(() => getSessionStateForProvider(authProvider.getInitialSession(), authProvider));
  const [callbackError, setCallbackError] = useState<unknown>(null);
  const [providerActionError, setProviderActionError] = useState<string | null>(null);
  const [providerActionPending, setProviderActionPending] = useState(false);
  const handlingOidcCallback = authProvider.kind === "oidc" && isOidcCallbackPath();
  const [sessionBootstrapPending, setSessionBootstrapPending] = useState(Boolean(authProvider.requiresSessionBootstrap) || authProvider.kind === "oidc");
  const skipNextOidcBootstrapRef = useRef<boolean>(false);
  const uiSessionBoundaryKey = useMemo(() => sessionBoundaryKeyFor(session, authProvider), [authProvider, session]);
  const previousSessionBoundaryKeyRef = useRef<string>(uiSessionBoundaryKey);
  const detailSelectionPendingBoundaryReset = Boolean(
    selectedAlertId || selectedFraudCaseId || selectedSuspiciousTransactionId
      || selectedScoredTransactionId || invalidScoredTransactionSelection
  )
    && previousSessionBoundaryKeyRef.current !== uiSessionBoundaryKey;

  useEffect(() => {
    authProvider.persistSession(session);
    setSessionState(getSessionStateForProvider(session, authProvider));
  }, [authProvider, session]);

  useEffect(() => {
    if (previousSessionBoundaryKeyRef.current === uiSessionBoundaryKey) {
      return;
    }
    previousSessionBoundaryKeyRef.current = uiSessionBoundaryKey;
    if (selectedAlertId || selectedFraudCaseId || selectedSuspiciousTransactionId
      || selectedScoredTransactionId || invalidScoredTransactionSelection) {
      clearSelection();
    }
  }, [clearSelection, invalidScoredTransactionSelection, selectedAlertId, selectedFraudCaseId,
    selectedScoredTransactionId, selectedSuspiciousTransactionId, uiSessionBoundaryKey]);

  useEffect(() => {
    if ((!authProvider.requiresSessionBootstrap && authProvider.kind !== "oidc") || handlingOidcCallback || typeof authProvider.refreshSession !== "function") {
      setSessionBootstrapPending(false);
      return;
    }
    if (skipNextOidcBootstrapRef.current) {
      skipNextOidcBootstrapRef.current = false;
      setSessionBootstrapPending(false);
      return;
    }

    let cancelled = false;
    setSessionBootstrapPending(true);
    setSessionState({ status: SESSION_STATES.LOADING });

    authProvider.refreshSession()
      .then((nextSession) => {
        if (cancelled) {
          return;
        }
        setSession(normalizeSession(nextSession));
        setSessionState(getSessionStateForProvider(nextSession, authProvider));
      })
      .catch((refreshFailure) => {
        if (cancelled) {
          return;
        }
        setCallbackError(refreshFailure);
        setSessionState({ status: SESSION_STATES.AUTH_ERROR });
      })
      .finally(() => {
        if (!cancelled) {
          setSessionBootstrapPending(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authProvider, handlingOidcCallback]);

  useEffect(() => {
    if (!handlingOidcCallback || typeof authProvider.completeLoginCallback !== "function") {
      return;
    }

    let cancelled = false;
    setCallbackError(null);
    setSessionState({ status: SESSION_STATES.LOADING });

    authProvider.completeLoginCallback()
      .then((nextSession) => {
        if (cancelled) {
          return;
        }
        setSession(normalizeSession(nextSession));
        skipNextOidcBootstrapRef.current = true;
        const returnPath = authProvider.consumeLoginReturnPath?.() || "/";
        window.history.replaceState({}, "", returnPath);
        window.dispatchEvent(new PopStateEvent("popstate"));
        setSessionState(getSessionStateForProvider(nextSession, authProvider));
      })
      .catch((callbackFailure) => {
        if (cancelled) {
          return;
        }
        setCallbackError(callbackFailure);
        setSessionState({ status: SESSION_STATES.AUTH_ERROR });
      })
      .finally(() => {});

    return () => {
      cancelled = true;
    };
  }, [authProvider, handlingOidcCallback, session]);

  function changeSession(nextSession: Parameters<typeof normalizeSession>[0]) {
    setSession(normalizeSession(nextSession));
  }

  async function beginProviderSignIn() {
    if (typeof authProvider.beginLogin !== "function" || !authProvider.hasLoginConfiguration?.()) {
      return;
    }
    setProviderActionError(null);
    setProviderActionPending(true);
    try {
      await authProvider.beginLogin();
    } catch {
      setProviderActionError("The sign-in redirect could not be started. Check the identity provider configuration and try again.");
    } finally {
      setProviderActionPending(false);
    }
  }

  async function retryProviderSession() {
    if (typeof authProvider.refreshSession !== "function") {
      return;
    }
    setProviderActionError(null);
    setCallbackError(null);
    setSessionBootstrapPending(true);
    setSessionState({ status: SESSION_STATES.LOADING });
    try {
      const nextSession = await authProvider.refreshSession();
      setSession(normalizeSession(nextSession));
      setSessionState(getSessionStateForProvider(nextSession, authProvider));
    } catch {
      setSessionState({ status: SESSION_STATES.AUTH_ERROR });
    } finally {
      setSessionBootstrapPending(false);
    }
  }

  const providerBacked = authProvider.kind === "oidc" || authProvider.kind === "bff";
  const providerConfigured = typeof authProvider.beginLogin === "function"
    && Boolean(authProvider.hasLoginConfiguration?.());
  const signInLabel = authProvider.kind === "oidc" ? "Sign in with OIDC" : "Continue with organization sign-in";

  const detailMode = Boolean(selectedAlertId || selectedFraudCaseId || selectedSuspiciousTransactionId
    || selectedScoredTransactionId || invalidScoredTransactionSelection) && !detailSelectionPendingBoundaryReset;
  const runtimeSelectedAlertId = detailSelectionPendingBoundaryReset ? null : selectedAlertId;
  const runtimeSelectedFraudCaseId = detailSelectionPendingBoundaryReset ? null : selectedFraudCaseId;
  const runtimeSelectedSuspiciousTransactionId = detailSelectionPendingBoundaryReset ? null : selectedSuspiciousTransactionId;
  const runtimeSelectedScoredTransactionId = detailSelectionPendingBoundaryReset ? null : selectedScoredTransactionId;
  const runtimeSelectedScoringOccurrenceToken = detailSelectionPendingBoundaryReset ? null : selectedScoringOccurrenceToken;
  const runtimeInvalidScoredTransactionSelection = detailSelectionPendingBoundaryReset ? false : invalidScoredTransactionSelection;
  const runtimeSelectedLinkedAlertContext = detailSelectionPendingBoundaryReset ? false : selectedLinkedAlertContext;
  const detailTitle = (() => {
    if (runtimeSelectedLinkedAlertContext || runtimeSelectedAlertId) {
      return "Alert Context";
    }
    if (runtimeSelectedSuspiciousTransactionId) {
      return "Suspicious Transaction";
    }
    if (runtimeSelectedScoredTransactionId || runtimeInvalidScoredTransactionSelection) {
      return "Scored Transaction";
    }
    return "Fraud Case";
  })();

  if (handlingOidcCallback) {
    return (
      <PublicAuthenticationPage
        status={callbackError ? "callback-error" : "checking"}
        actionLabel={signInLabel}
        providerConfigured={providerConfigured}
        actionPending={providerActionPending}
        actionError={providerActionError}
        onSignIn={beginProviderSignIn}
      />
    );
  }

  if (providerBacked && sessionBootstrapPending) {
    return (
      <PublicAuthenticationPage
        status="checking"
        actionLabel={signInLabel}
        providerConfigured={providerConfigured}
        onSignIn={beginProviderSignIn}
      />
    );
  }

  if (providerBacked
      && sessionState.status !== SESSION_STATES.AUTHENTICATED
      && sessionState.status !== SESSION_STATES.ACCESS_DENIED) {
    const status = sessionState.status === SESSION_STATES.EXPIRED
      ? "expired"
      : sessionState.status === SESSION_STATES.AUTH_ERROR
        ? "provider-error"
        : sessionState.status === SESSION_STATES.LOADING
          ? "provider-error"
          : "sign-in";
    return (
      <PublicAuthenticationPage
        status={status}
        actionLabel={signInLabel}
        providerConfigured={providerConfigured}
        actionPending={providerActionPending}
        actionError={providerActionError}
        onSignIn={beginProviderSignIn}
        onRetry={retryProviderSession}
      />
    );
  }

  return (
    <WorkspaceRuntimeProvider session={session} authProvider={authProvider} sessionState={sessionState}
      sessionBootstrapPending={sessionBootstrapPending} enabled={Boolean(session?.userId)}>
      <WorkspaceDashboardShell
        workspacePage={workspacePage}
        workspaceWasExplicit={new URLSearchParams(window.location.search).has("workspace")}
        selectedAlertId={runtimeSelectedAlertId}
        selectedFraudCaseId={runtimeSelectedFraudCaseId}
        selectedSuspiciousTransactionId={runtimeSelectedSuspiciousTransactionId}
        selectedScoredTransactionId={runtimeSelectedScoredTransactionId}
        selectedScoringOccurrenceToken={runtimeSelectedScoringOccurrenceToken}
        invalidScoredTransactionSelection={runtimeInvalidScoredTransactionSelection}
        selectedLinkedAlertContext={runtimeSelectedLinkedAlertContext}
        clearSelection={clearSelection}
        navigateWorkspace={navigateWorkspace}
        openAlert={openAlert}
        openSuspiciousLinkedAlertContext={openSuspiciousLinkedAlertContext}
        openFraudCase={openFraudCase}
        openSuspiciousTransaction={openSuspiciousTransaction}
        openScoredTransaction={openScoredTransaction}
        invalidWorkspaceRoute={invalidWorkspaceRoute}
        sessionState={sessionState}
        setSessionState={setSessionState}
        onSessionChange={changeSession}
        detailTitle={detailMode ? detailTitle : null}
      />
    </WorkspaceRuntimeProvider>
  );
}

function sessionBoundaryKeyFor(session: AnalystSession, authProvider: AuthProvider): string {
  // UI reset key only: clears stale detail selections across user/role/authority boundary changes.
  // API client freshness is handled by WorkspaceRuntimeProvider from the full session/authProvider objects.
  const roles = Array.isArray(session?.roles) ? session.roles.join(",") : "";
  const authorities = Array.isArray(session?.authorities) ? session.authorities.join(",") : "";
  return [
    authProvider?.kind || "none",
    session?.userId || "",
    session?.actorId || "",
    session?.issuer || "",
    session?.subject || "",
    roles,
    authorities
  ].join(":");
}
