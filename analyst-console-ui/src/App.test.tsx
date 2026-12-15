import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  callbackPath,
  completeLoginCallback,
  providerState,
  refreshSession,
  listAlerts,
  listFraudCaseWorkQueue,
  listGovernanceAdvisories,
  getGovernanceAdvisoryAnalytics,
  getFraudCaseWorkQueueSummary,
  getAlert,
  getAssistantSummary,
  getFraudCase,
  isAbortError,
  listScoredTransactions,
  listSuspiciousTransactions,
  getSuspiciousTransactionSummary,
  getSuspiciousTransaction,
  getSuspiciousTransactionLinkedAlertContext,
  getCurrentShadowPerformanceSummary,
  getCurrentModelCard,
  getOperationsTransactionAnalytics,
  getOperationsAlertAnalytics,
  getOperationsSuspiciousSignalAnalytics,
  getOperationsFraudCaseLifecycleAnalytics,
  createAlertsApiClient
} = vi.hoisted(() => {
  const listAlerts = vi.fn();
  const listFraudCaseWorkQueue = vi.fn();
  const listGovernanceAdvisories = vi.fn();
  const getGovernanceAdvisoryAnalytics = vi.fn();
  const getFraudCaseWorkQueueSummary = vi.fn();
  const getAlert = vi.fn();
  const getAssistantSummary = vi.fn();
  const getFraudCase = vi.fn();
  const listScoredTransactions = vi.fn();
  const listSuspiciousTransactions = vi.fn();
  const getSuspiciousTransactionSummary = vi.fn();
  const getSuspiciousTransaction = vi.fn();
  const getSuspiciousTransactionLinkedAlertContext = vi.fn();
  const getCurrentShadowPerformanceSummary = vi.fn();
  const getCurrentModelCard = vi.fn();
  const getOperationsTransactionAnalytics = vi.fn();
  const getOperationsAlertAnalytics = vi.fn();
  const getOperationsSuspiciousSignalAnalytics = vi.fn();
  const getOperationsFraudCaseLifecycleAnalytics = vi.fn();
  return {
    callbackPath: { value: true },
    completeLoginCallback: vi.fn(),
    providerState: {
      value: {
        kind: "oidc",
        label: "OIDC session",
        supportsSessionEditing: false,
        authenticatedModeLabel: "oidc",
        unauthenticatedModeLabel: "waiting for oidc",
        unauthenticatedDescription: "Use the configured OIDC sign-in flow to start a real provider session.",
        getInitialSession: () => ({ userId: "", roles: [], extraAuthorities: [], authorities: [] }),
        getSessionState: () => ({ status: "unauthenticated" }),
        persistSession: vi.fn(),
        refreshSession: vi.fn(),
        completeLoginCallback: vi.fn(),
        beginLogin: vi.fn(),
        beginLogout: vi.fn(),
        consumeLoginReturnPath: vi.fn(() => null),
        hasLoginConfiguration: () => true,
        getRequestHeaders: () => ({})
      }
    },
    refreshSession: vi.fn(),
    listAlerts,
    listFraudCaseWorkQueue,
    listGovernanceAdvisories,
    getGovernanceAdvisoryAnalytics,
    getFraudCaseWorkQueueSummary,
    getAlert,
    getAssistantSummary,
    getFraudCase,
    isAbortError: (error) => error?.name === "AbortError",
    listScoredTransactions,
    listSuspiciousTransactions,
    getSuspiciousTransactionSummary,
    getSuspiciousTransaction,
    getSuspiciousTransactionLinkedAlertContext,
    getCurrentShadowPerformanceSummary,
    getCurrentModelCard,
    getOperationsTransactionAnalytics,
    getOperationsAlertAnalytics,
    getOperationsSuspiciousSignalAnalytics,
    getOperationsFraudCaseLifecycleAnalytics,
    createAlertsApiClient: vi.fn(() => ({
      listAlerts,
      listFraudCaseWorkQueue,
      listGovernanceAdvisories,
      getGovernanceAdvisoryAnalytics,
      getFraudCaseWorkQueueSummary,
      listScoredTransactions,
      listSuspiciousTransactions,
      getSuspiciousTransactionSummary,
      getSuspiciousTransaction,
      getSuspiciousTransactionLinkedAlertContext,
      getCurrentShadowPerformanceSummary,
      getCurrentModelCard,
      getOperationsTransactionAnalytics,
      getOperationsAlertAnalytics,
      getOperationsSuspiciousSignalAnalytics,
      getOperationsFraudCaseLifecycleAnalytics,
      getGovernanceAdvisoryAudit: vi.fn(),
      getAlert,
      getAssistantSummary,
      getFraudCase,
      updateFraudCase: vi.fn(),
      recordGovernanceAdvisoryAudit: vi.fn()
    }))
  };
});

vi.mock("./api/alertsApi.js", () => ({
  createAlertsApiClient,
  listAlerts,
  listFraudCaseWorkQueue,
  listGovernanceAdvisories,
  getGovernanceAdvisoryAnalytics,
  getFraudCaseWorkQueueSummary,
  getAlert,
  getAssistantSummary,
  getFraudCase,
  isAbortError,
  listScoredTransactions,
  listSuspiciousTransactions,
  getSuspiciousTransactionSummary,
  getSuspiciousTransaction,
  getSuspiciousTransactionLinkedAlertContext,
  getCurrentShadowPerformanceSummary,
  getOperationsTransactionAnalytics,
  getOperationsAlertAnalytics,
  getOperationsSuspiciousSignalAnalytics,
  getOperationsFraudCaseLifecycleAnalytics,
  getGovernanceAdvisoryAudit: vi.fn(),
  getAssistantSummary,
  getFraudCase,
  recordGovernanceAdvisoryAudit: vi.fn()
}));

vi.mock("./operationsAnalytics/OperationsEChart.js", () => ({
  OperationsEChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />
}));

vi.mock("./auth/authProvider.js", () => ({
  getConfiguredAuthProvider: () => providerState.value,
  DEMO_PROVIDER_FALLBACK: {
    kind: "demo",
    label: "Local demo session",
    supportsSessionEditing: true,
    authenticatedModeLabel: "local/dev only",
    unauthenticatedModeLabel: "headers off",
    unauthenticatedDescription: "Demo auth headers are disabled"
  }
}));

vi.mock("./auth/oidcClient.js", () => ({
  isOidcCallbackPath: () => callbackPath.value && window.location.pathname === "/auth/callback"
}));

import App from "./App.jsx";
import { normalizeSession } from "./auth/session.js";

describe("App", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, "", "/?workspace=analyst");
    callbackPath.value = true;
    refreshSession.mockResolvedValue({ userId: "", roles: [], extraAuthorities: [], authorities: [] });
    listFraudCaseWorkQueue.mockResolvedValue({ content: [], size: 20, hasNext: false, nextCursor: null, sort: "createdAt,desc" });
    getFraudCaseWorkQueueSummary.mockResolvedValue(summary(0));
    getOperationsTransactionAnalytics.mockResolvedValue(null);
    getOperationsAlertAnalytics.mockResolvedValue(null);
    getOperationsSuspiciousSignalAnalytics.mockResolvedValue(null);
    getOperationsFraudCaseLifecycleAnalytics.mockResolvedValue(null);
    getAlert.mockResolvedValue(alertDetails("alert-stable"));
    getAssistantSummary.mockResolvedValue({ summary: "Assistant summary" });
    getFraudCase.mockResolvedValue(fraudCaseDetails("case-stable"));
    listSuspiciousTransactions.mockResolvedValue({ content: [], size: 20, hasNext: false, nextCursor: null });
    getSuspiciousTransactionSummary.mockResolvedValue({ totalSuspiciousTransactions: 0 });
    getSuspiciousTransaction.mockResolvedValue(suspiciousTransactionDetails("suspicious-stable"));
    getSuspiciousTransactionLinkedAlertContext.mockResolvedValue(linkedAlertContext());
    getCurrentShadowPerformanceSummary.mockResolvedValue(shadowPerformanceSummary());
    getCurrentModelCard.mockResolvedValue({ state: "invalid-response" });
    listGovernanceAdvisories.mockResolvedValue({ status: "AVAILABLE", count: 0, retention_limit: 200, advisory_events: [] });
    getGovernanceAdvisoryAnalytics.mockResolvedValue({
      status: "AVAILABLE",
      window: { from: null, to: null, days: 7 },
      totals: { advisories: 0, reviewed: 0, open: 0 },
      decision_distribution: {},
      lifecycle_distribution: {},
      reporting_metadata: {
        generated_at: "2026-04-26T12:00:00Z",
        advisory_sample_count: 0,
        audit_sample_count: 0,
        review_timeliness_sample_count: 0,
        interval_semantics: "UTC_HALF_OPEN",
        display_timezone: "UTC",
        source_freshness: "UNKNOWN",
        freshness_reason_code: "SOURCE_WATERMARK_NOT_REPORTED"
      },
      review_timeliness: { status: "LOW_CONFIDENCE" }
    });
    providerState.value = {
      kind: "oidc",
      label: "OIDC session",
      supportsSessionEditing: false,
      authenticatedModeLabel: "oidc",
      unauthenticatedModeLabel: "waiting for oidc",
      unauthenticatedDescription: "Use the configured OIDC sign-in flow to start a real provider session.",
      getInitialSession: () => ({ userId: "", roles: [], extraAuthorities: [], authorities: [] }),
      getSessionState: () => ({ status: "unauthenticated" }),
      persistSession: vi.fn(),
      refreshSession,
      completeLoginCallback,
      beginLogin: vi.fn(),
      beginLogout: vi.fn(),
      consumeLoginReturnPath: vi.fn(() => null),
      hasLoginConfiguration: () => true,
      getRequestHeaders: () => ({})
    };
  });

  it("handles the dedicated OIDC callback path before loading active workspace and navigation counters", async () => {
    window.history.replaceState({}, "", "/auth/callback");
    completeLoginCallback.mockImplementation(async () => {
      return {
        userId: "subject-1",
        roles: ["ANALYST"],
        extraAuthorities: [],
        authorities: ["alert:read", "fraud-case:read", "transaction-monitor:read", "assistant-summary:read"]
      };
    });
    listAlerts.mockResolvedValue({ content: [], totalElements: 1, totalPages: 1, page: 0, size: 10 });
    listScoredTransactions.mockResolvedValue({ content: [], totalElements: 3, totalPages: 1, page: 0, size: 25, totalElementsCapped: false });
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: (session) => ({ status: session?.userId ? "authenticated" : "unauthenticated" }),
      consumeLoginReturnPath: vi.fn(() => "/?workspace=transaction-scoring"),
      getRequestHeaders: () => ({ Authorization: "Bearer callback-token" })
    };

    render(<App />);

    await waitFor(() => expect(completeLoginCallback).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(listScoredTransactions).toHaveBeenCalledTimes(1));
    expect(providerState.value.consumeLoginReturnPath).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("?workspace=transaction-scoring");
    expect(await screen.findByRole("heading", { name: "Transaction scoring stream" })).toBeInTheDocument();
    expect(getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();
    expect(listAlerts).not.toHaveBeenCalled();
    expect(listFraudCaseWorkQueue).not.toHaveBeenCalled();
    expect(listScoredTransactions).toHaveBeenCalledWith({
      page: 0,
      size: 25,
      query: "",
      riskLevel: "ALL",
      status: "ALL"
    }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("clears a selected detail when the OIDC callback changes the active account", async () => {
    window.history.replaceState({}, "", "/auth/callback?alertId=previous-account-alert");
    const previousAccount = {
      ...authenticatedSession(),
      userId: "analyst-account-a",
      issuer: "https://identity.example.test/realm-a",
      subject: "account-a"
    };
    callbackPath.value = true;
    completeLoginCallback.mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => {
        resolve({
          ...authenticatedSession(),
          userId: "analyst-account-b",
          issuer: "https://identity.example.test/realm-b",
          subject: "account-b"
        });
      }, 0);
    }));
    providerState.value = {
      ...providerState.value,
      getInitialSession: () => previousAccount,
      getSessionState: (session) => ({ status: session?.userId ? "authenticated" : "unauthenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer account-b-token" })
    };
    listAlerts.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 10 });
    listScoredTransactions.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 25, totalElementsCapped: false });

    render(<App />);

    await waitFor(() => expect(completeLoginCallback).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.search).not.toContain("alertId"));
    expect(getAlert).not.toHaveBeenCalled();
  });

  it("does not load dashboard data when oidc bootstrap reports an expired session", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue({
      userId: "",
      roles: [],
      extraAuthorities: [],
      authorities: []
    });
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "expired", expiresAt: "2026-04-24T10:00:00Z" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("heading", { name: "Your session has expired" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in again with OIDC" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check sign-in again" })).toBeEnabled();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
    expect(listAlerts).not.toHaveBeenCalled();
    expect(listFraudCaseWorkQueue).not.toHaveBeenCalled();
    expect(getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();
    expect(listScoredTransactions).not.toHaveBeenCalled();
  });

  it("shows a dedicated sign-in page without protected shell content for an unauthenticated provider", async () => {
    callbackPath.value = false;
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toHaveClass("srOnly");
    expect(screen.getByRole("button", { name: "Access platform" })).toBeEnabled();
    expect(screen.getByRole("radiogroup", { name: "Color theme" })).toBeInTheDocument();
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(screen.getAllByText("Fraud Detection Platform")).toHaveLength(1);
    expect(screen.queryByText("Analyst workspace")).not.toBeInTheDocument();
    expect(document.querySelector(".publicAuthSignIn")).toBeInTheDocument();
    expect(document.querySelector(".publicAuthCard")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Transactions" })).not.toBeInTheDocument();
    expect(createAlertsApiClient).not.toHaveBeenCalled();
    expect(listAlerts).not.toHaveBeenCalled();
    expect(listFraudCaseWorkQueue).not.toHaveBeenCalled();
    expect(getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();
    expect(listScoredTransactions).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Access platform" }));
    expect(providerState.value.beginLogin).toHaveBeenCalledTimes(1);
  });

  it("accepts one organization sign-in while the BFF redirect is pending and allows recovery on failure", async () => {
    const redirect = deferred();
    providerState.value = {
      ...providerState.value,
      kind: "bff",
      requiresSessionBootstrap: true,
      beginLogin: vi.fn().mockReturnValueOnce(redirect.promise)
    };
    render(<App />);

    const signIn = await screen.findByRole("button", { name: "Access platform" });
    fireEvent.click(signIn);
    expect(signIn).toBeDisabled();
    expect(signIn).toHaveAccessibleName("Redirecting to sign in…");
    fireEvent.click(signIn);
    expect(providerState.value.beginLogin).toHaveBeenCalledTimes(1);

    redirect.reject(new Error("state=do-not-disclose"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The sign-in redirect could not be started");
    expect(signIn).toHaveAccessibleDescription(/The sign-in redirect could not be started/);
    expect(signIn).toBeEnabled();
    expect(screen.queryByText(/do-not-disclose/)).not.toBeInTheDocument();
    expect(createAlertsApiClient).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
  });

  it("keeps public landing and globe styles out of the protected shell stylesheet", () => {
    const shellCss = readFileSync(resolve(process.cwd(), "src/components/application-shell.css"), "utf8");
    const landingCss = readFileSync(resolve(process.cwd(), "src/landing/landing.css"), "utf8");
    const signInRule = landingCss.match(/\.publicAuthSignIn\s*\{([^}]*)\}/)?.[1] ?? "";

    expect(shellCss).not.toMatch(/\.(?:publicAuth|riskGlobe)/);
    expect(signInRule).not.toMatch(/\b(?:background|border|box-shadow)\s*:/);
    expect(landingCss).not.toMatch(/(^|})\s*(?:body|:root|\*)\s*\{/m);
  });

  it("keeps protected content hidden while the initial identity check is pending", async () => {
    callbackPath.value = false;
    const pendingSession = deferred();
    refreshSession.mockReturnValue(pendingSession.promise);

    render(<App />);

    expect(screen.getByRole("heading", { name: "Checking your sign-in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign in|access platform/i })).not.toBeInTheDocument();
    expect(createAlertsApiClient).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Transactions" })).not.toBeInTheDocument();
    expect(listAlerts).not.toHaveBeenCalled();

    pendingSession.resolve({ userId: "", roles: [], extraAuthorities: [], authorities: [] });
    expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  });

  it("shows safe provider recovery when session bootstrap fails", async () => {
    callbackPath.value = false;
    refreshSession.mockRejectedValue(new Error("access_token=must-not-render"));

    render(<App />);

    expect(await screen.findByRole("heading", { name: "We couldn't verify your sign-in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check sign-in again" })).toBeInTheDocument();
    expect(screen.queryByText(/access_token|must-not-render/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
    expect(listAlerts).not.toHaveBeenCalled();

    refreshSession.mockResolvedValueOnce(providerState.value.getInitialSession());
    fireEvent.click(screen.getByRole("button", { name: "Check sign-in again" }));
    expect(await screen.findByRole("button", { name: "Access platform" })).toBeEnabled();
    expect(refreshSession).toHaveBeenCalledTimes(2);
    expect(providerState.value.beginLogin).not.toHaveBeenCalled();
    expect(createAlertsApiClient).not.toHaveBeenCalled();
  });

  it("does not offer provider sign-in when required configuration is missing", async () => {
    callbackPath.value = false;
    providerState.value = {
      ...providerState.value,
      hasLoginConfiguration: () => false
    };

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign-in is not configured" })).toBeDisabled();
    const signIn = screen.getByRole("region", { name: "Sign in to continue" });
    expect(within(signIn).getByRole("status")).toHaveTextContent("Ask your administrator to configure the identity provider");
    expect(listAlerts).not.toHaveBeenCalled();
  });

  it("keeps provider startup errors generic and retryable", async () => {
    callbackPath.value = false;
    providerState.value.beginLogin.mockRejectedValue(new Error("authorization_code=must-not-render"));
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Access platform" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The sign-in redirect could not be started");
    expect(screen.queryByText(/authorization_code|must-not-render/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in with OIDC" })).toBeEnabled();
  });

  it("does not expose callback error details or protected content", async () => {
    window.history.replaceState({}, "", "/auth/callback");
    completeLoginCallback.mockRejectedValue(new Error("code=private-response&state=secret"));

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Sign-in wasn't completed" })).toBeInTheDocument();
    expect(screen.queryByText(/private-response|secret/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in again with OIDC" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Workspace overview metrics" })).not.toBeInTheDocument();
    expect(listAlerts).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign in again with OIDC" }));
    expect(providerState.value.beginLogin).toHaveBeenCalledTimes(1);
    expect(createAlertsApiClient).not.toHaveBeenCalled();
  });

  it("loads analyst workspace data once after an authenticated oidc bootstrap without flipping the session badge back to loading", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue({
      userId: "subject-1",
      roles: ["READ_ONLY_ANALYST"],
      extraAuthorities: [],
      authorities: ["alert:read", "fraud-case:read", "transaction-monitor:read", "assistant-summary:read"]
    });
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listAlerts.mockResolvedValue({ content: [], totalElements: 1, totalPages: 1, page: 0, size: 10 });
    listScoredTransactions.mockResolvedValue({ content: [], totalElements: 3, totalPages: 1, page: 0, size: 25, totalElementsCapped: false });

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1));
    expect(listFraudCaseWorkQueue).toHaveBeenCalledTimes(1);
    expect(listAlerts).not.toHaveBeenCalled();
    expect(listScoredTransactions).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByText("Loading session state...")).not.toBeInTheDocument();
  });

  it("opens the authorized operations overview at the implicit home URL", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/");
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    expect(await screen.findByRole("link", { name: "Operations overview" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "Operations Overview" })).toBeInTheDocument();
    await waitFor(() => expect(getOperationsTransactionAnalytics).toHaveBeenCalledTimes(1));
    expect(getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();
    expect(listFraudCaseWorkQueue).not.toHaveBeenCalled();
  });

  it("creates the api client only after bootstrap supplies current auth material for the same identity", async () => {
    callbackPath.value = false;
    const initialSession = authenticatedSession();
    const refreshedSession = authenticatedSession();
    refreshSession.mockResolvedValue(refreshedSession);
    providerState.value = {
      ...providerState.value,
      getInitialSession: () => initialSession,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: vi.fn()
        .mockReturnValueOnce({ Authorization: "Bearer token-old" })
        .mockReturnValue({ Authorization: "Bearer token-new" })
    };
    listAlerts.mockResolvedValue({ content: [], totalElements: 1, totalPages: 1, page: 0, size: 10 });
    listScoredTransactions.mockResolvedValue({ content: [], totalElements: 3, totalPages: 1, page: 0, size: 25, totalElementsCapped: false });

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1));
    const authenticatedClientCreations = createAlertsApiClient.mock.calls
      .filter(([options]) => options.session?.userId === "subject-1");
    expect(authenticatedClientCreations).toHaveLength(1);
    expect(authenticatedClientCreations.at(-1)[0].session.userId).toBe(refreshedSession.userId);
    expect(authenticatedClientCreations.at(-1)[0].session.roles).toEqual(refreshedSession.roles);
    expect(new Set(authenticatedClientCreations.at(-1)[0].session.authorities))
      .toEqual(new Set(normalizeSession(refreshedSession).authorities));
  });

  it("keeps fraud case queue failures scoped to the active workspace", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listFraudCaseWorkQueue.mockRejectedValue(new Error("queue read unavailable"));

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Unable to load work queue" })).toBeInTheDocument();
    expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1);
    expect(listAlerts).not.toHaveBeenCalled();
    expect(listScoredTransactions).not.toHaveBeenCalled();
  });

  it("clears the active fraud case error state on session boundary reset", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: (session) => ({ status: session?.userId ? "authenticated" : "unauthenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" }),
      beginLogout: vi.fn().mockResolvedValue(undefined)
    };
    listFraudCaseWorkQueue.mockRejectedValue(new Error("queue read unavailable"));

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Unable to load work queue" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Unable to load work queue" })).not.toBeInTheDocument());
  });

  it("clears stale detail selection across session boundary before loading detail data", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?alertId=alert-stale");
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: (session) => ({ status: session?.userId ? "authenticated" : "unauthenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listAlerts.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 10 });
    listScoredTransactions.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 25, totalElementsCapped: false });

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.search).not.toContain("alertId"));
    expect(getAlert).not.toHaveBeenCalled();
  });

  it("clears stale fraud case detail selection across session boundary before loading detail data", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?fraudCaseId=case-stale");
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: (session) => ({ status: session?.userId ? "authenticated" : "unauthenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listAlerts.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 10 });
    listScoredTransactions.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 25, totalElementsCapped: false });

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.search).not.toContain("fraudCaseId"));
    expect(getFraudCase).not.toHaveBeenCalled();
  });

  it("clears selected detail when editable session authorities change", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?alertId=alert-stable");
    providerState.value = {
      kind: "demo",
      label: "Local demo session",
      supportsSessionEditing: true,
      authenticatedModeLabel: "local/dev only",
      unauthenticatedModeLabel: "headers off",
      unauthenticatedDescription: "Demo auth headers are disabled",
      getInitialSession: authenticatedSession,
      getSessionState: (session) => ({ status: session?.userId ? "authenticated" : "unauthenticated" }),
      persistSession: vi.fn(),
      beginLogin: vi.fn(),
      beginLogout: vi.fn(),
      hasLoginConfiguration: () => false,
      getRequestHeaders: () => ({ Authorization: "Bearer demo-token" })
    };

    render(<App />);

    await waitFor(() => expect(getAlert).toHaveBeenCalledWith("alert-stable", expect.objectContaining({ signal: expect.any(AbortSignal) })));
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "ANALYST" } });

    await waitFor(() => expect(window.location.search).not.toContain("alertId"));
  });

  it("keeps selected detail when session metadata changes without user role or authority boundary change", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?alertId=alert-stable");
    const normalizedReadOnlyAuthorities = ["alert:read", "assistant-summary:read", "fraud-case:read", "transaction-monitor:read"];
    const initialSession = {
      ...authenticatedSession(),
      authorities: normalizedReadOnlyAuthorities,
      displayName: "Analyst One"
    };
    refreshSession.mockResolvedValue({
      ...authenticatedSession(),
      authorities: normalizedReadOnlyAuthorities,
      displayName: "Analyst One Refreshed"
    });
    providerState.value = {
      ...providerState.value,
      getInitialSession: () => initialSession,
      getSessionState: (session) => ({ status: session?.userId ? "authenticated" : "unauthenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getAlert).toHaveBeenCalledWith("alert-stable", expect.objectContaining({ signal: expect.any(AbortSignal) })));
    expect(window.location.search).toContain("alertId=alert-stable");
  });

  it("does not fetch auth-sensitive workspace reads while authorities are unknown", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue({
      userId: "subject-unknown",
      roles: [],
      extraAuthorities: [],
      authorities: []
    });
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    expect(listAlerts).not.toHaveBeenCalled();
    expect(listFraudCaseWorkQueue).not.toHaveBeenCalled();
    expect(getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();
    expect(listScoredTransactions).not.toHaveBeenCalled();
    expect(listGovernanceAdvisories).not.toHaveBeenCalled();
    expect(getGovernanceAdvisoryAnalytics).not.toHaveBeenCalled();
  });

  it("navigationHiddenWithoutSuspiciousTransactionRead", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("link", { name: "Suspicious signals" })).not.toBeInTheDocument();
    expect(listSuspiciousTransactions).not.toHaveBeenCalled();
  });

  it("modelGovernanceVisibleWithModelPromotionRead", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("link", { name: "Model evidence" })).toBeInTheDocument();
    expect(getCurrentShadowPerformanceSummary).not.toHaveBeenCalled();
  });

  it("dashboardVisibleWithShadowPerformanceRead", async () => {
    callbackPath.value = false;
    const session = authenticatedSessionWithShadowPerformanceRead();
    refreshSession.mockResolvedValue(session);
    providerState.value = {
      ...providerState.value,
      getInitialSession: () => session,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("link", { name: "Model evidence" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Model evidence" }));
    expect(await screen.findByRole("heading", { name: "Shadow Performance Summary" })).toBeInTheDocument();
    await waitFor(() => expect(getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
  });

  it("modelGovernanceVisibleWithModelCardReadOnly", async () => {
    callbackPath.value = false;
    const session = authenticatedSession({
      extraAuthorities: ["model-card:read"],
      authorities: ["model-card:read"]
    });
    refreshSession.mockResolvedValue(session);
    providerState.value = {
      ...providerState.value,
      getInitialSession: () => session,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "Model evidence" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Model Card & artifact evidence" }));
    expect(await screen.findByRole("heading", { name: "Model Card" })).toBeInTheDocument();
    await waitFor(() => expect(getCurrentModelCard).toHaveBeenCalledTimes(1));
    expect(getCurrentShadowPerformanceSummary).not.toHaveBeenCalled();
  });

  it("dashboardRouteRequiresShadowPerformanceRead", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?workspace=shadow-performance");
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    expect(await screen.findByText("You do not have permission to view Shadow Performance Summary. Required permission: shadow-performance:read.")).toBeInTheDocument();
    expect(getCurrentShadowPerformanceSummary).not.toHaveBeenCalled();
  });

  it("directRouteWithoutAuthorityShowsAccessDeniedState", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?workspace=suspicious-transactions");
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeInTheDocument();
    expect(listSuspiciousTransactions).not.toHaveBeenCalled();
  });

  it("backend403RendersAccessDeniedState", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?workspace=suspicious-transactions");
    const session = authenticatedSessionWithSuspiciousRead();
    refreshSession.mockResolvedValue(session);
    providerState.value = {
      ...providerState.value,
      getInitialSession: () => session,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listSuspiciousTransactions.mockRejectedValue({ status: 403, message: "forbidden" });

    render(<App />);

    await waitFor(() => expect(listSuspiciousTransactions).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeInTheDocument();
  });

  it("AppLinkedAlertContextTitleUsesRuntimeRouteValuesTest", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?workspace=suspicious-transactions&suspiciousTransactionId=suspicious-1&linkedAlertContext=1");
    const session = {
      userId: "subject-1",
      roles: ["READ_ONLY_ANALYST"],
      extraAuthorities: ["suspicious-transaction:read"],
      authorities: ["alert:read", "assistant-summary:read", "fraud-case:read", "transaction-monitor:read", "suspicious-transaction:read"]
    };
    providerState.value = {
      kind: "demo",
      label: "Local demo session",
      supportsSessionEditing: true,
      authenticatedModeLabel: "local/dev only",
      unauthenticatedModeLabel: "headers off",
      unauthenticatedDescription: "Demo auth headers are disabled",
      getInitialSession: () => session,
      getSessionState: () => ({ status: "authenticated" }),
      persistSession: vi.fn(),
      beginLogin: vi.fn(),
      beginLogout: vi.fn(),
      hasLoginConfiguration: () => false,
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    getSuspiciousTransaction.mockResolvedValue(suspiciousTransactionDetails("suspicious-1"));

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Alert Context" })).toBeInTheDocument();
    await waitFor(() => expect(getSuspiciousTransactionLinkedAlertContext).toHaveBeenCalledWith("suspicious-1", expect.objectContaining({
      signal: expect.any(AbortSignal)
    })));
  });

  it("AppLinkedAlertContextTitleDoesNotShowStaleLinkedAlertTitleAfterBoundaryResetTest", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?workspace=suspicious-transactions&suspiciousTransactionId=suspicious-stale&linkedAlertContext=1");
    const initialSession = authenticatedSessionWithSuspiciousRead();
    const refreshedSession = authenticatedSession({
      authorities: ["fraud-case:read", "transaction-monitor:read"]
    });
    refreshSession.mockResolvedValue(refreshedSession);
    providerState.value = {
      ...providerState.value,
      getInitialSession: () => initialSession,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };

    render(<App />);

    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.search).not.toContain("linkedAlertContext"));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Alert Context" })).not.toBeInTheDocument());
  });

  it("AppLinkedAlertContextTitleSourceUsesRuntimeValuesTest", () => {
    const appSource = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf8");
    const detailTitleBlock = appSource.match(/const detailTitle = \(\(\) => \{[\s\S]*?\}\)\(\);/)?.[0] || "";

    expect(detailTitleBlock).toContain("runtimeSelectedLinkedAlertContext");
    expect(detailTitleBlock).toContain("runtimeSelectedSuspiciousTransactionId");
    expect(detailTitleBlock).toContain("runtimeSelectedAlertId");
    expect(detailTitleBlock).not.toContain("selectedLinkedAlertContext || selectedAlertId");
  });

  it("keeps transaction scoring usable when the fraud case global summary fails", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    getFraudCaseWorkQueueSummary.mockRejectedValue({ status: 503, message: "summary unavailable" });
    listScoredTransactions.mockResolvedValue(transactionPage("txn-visible"));

    render(<App />);

    await waitFor(() => expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "Transactions" }));

    expect(await screen.findByRole("row", { name: /txn-visible/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Session required" })).not.toBeInTheDocument();
  });

  it("keeps fraud case reads off the transaction scoring workspace", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?workspace=transaction-scoring");
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listScoredTransactions.mockResolvedValue(transactionPage("txn-visible"));
    getFraudCaseWorkQueueSummary.mockResolvedValue(summary(47));

    render(<App />);

    expect(await screen.findByRole("row", { name: /txn-visible/ })).toBeInTheDocument();
    expect(getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();
    expect(listFraudCaseWorkQueue).not.toHaveBeenCalled();
  });

  it("loads the fraud case summary when navigating into the fraud case workspace", async () => {
    callbackPath.value = false;
    window.history.replaceState({}, "", "/?workspace=transaction-scoring");
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listScoredTransactions.mockResolvedValue(transactionPage("txn-visible"));
    getFraudCaseWorkQueueSummary.mockResolvedValue(summary(47));

    render(<App />);

    expect(await screen.findByRole("row", { name: /txn-visible/ })).toBeInTheDocument();
    expect(getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("link", { name: "Global fraud cases" }));

    await waitFor(() => expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1));
    expect(listFraudCaseWorkQueue).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Global fraud case snapshot")).toHaveTextContent("47");
  });

  it("stops fraud case reads after switching away and refreshes only the active workspace", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listScoredTransactions.mockResolvedValue(transactionPage("txn-visible"));
    getFraudCaseWorkQueueSummary.mockResolvedValue(summary(47));

    render(<App />);

    await waitFor(() => expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1));
    expect(listFraudCaseWorkQueue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("link", { name: "Transactions" }));
    expect(await screen.findByRole("row", { name: /txn-visible/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(transactionStreamRequestCount()).toBe(2));
    expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1);
    expect(listFraudCaseWorkQueue).toHaveBeenCalledTimes(1);
  });

  it("keeps workspace state synchronized with browser back and forward navigation", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    listScoredTransactions.mockResolvedValue(transactionPage("txn-visible"));

    render(<App />);

    await waitFor(() => expect(getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "Transactions" }));
    expect(await screen.findByRole("row", { name: /txn-visible/ })).toBeInTheDocument();

    window.history.pushState({}, "", "/?workspace=analyst");
    window.dispatchEvent(new PopStateEvent("popstate"));

    expect(await screen.findByRole("heading", { name: "Fraud Case Work Queue" })).toBeInTheDocument();
  });

  it("keeps the newest transaction stream response when an older request resolves later", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    const firstTransactions = deferred();
    const secondTransactions = deferred();
    listAlerts.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 10 });
    mockTransactionStreamResponses(firstTransactions, secondTransactions);

    render(<App />);

    await waitFor(() => expect(screen.getByRole("link", { name: "Transactions" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("link", { name: "Transactions" }));
    await waitFor(() => expect(transactionStreamRequestCount()).toBe(1));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "customer-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => expect(transactionStreamRequestCount()).toBe(2));

    secondTransactions.resolve(transactionPage("txn-new"));
    await screen.findByRole("row", { name: /txn-new/ });

    firstTransactions.resolve(transactionPage("txn-old"));
    await waitFor(() => expect(screen.queryByRole("row", { name: /txn-old/ })).not.toBeInTheDocument());
    expect(screen.getByRole("row", { name: /txn-new/ })).toBeInTheDocument();
  });

  it("does not show a stale transaction stream error after a newer request succeeds", async () => {
    callbackPath.value = false;
    refreshSession.mockResolvedValue(authenticatedSession());
    providerState.value = {
      ...providerState.value,
      getSessionState: () => ({ status: "authenticated" }),
      getRequestHeaders: () => ({ Authorization: "Bearer token-1" })
    };
    const firstTransactions = deferred();
    const secondTransactions = deferred();
    listAlerts.mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, page: 0, size: 10 });
    mockTransactionStreamResponses(firstTransactions, secondTransactions);

    render(<App />);

    await waitFor(() => expect(screen.getByRole("link", { name: "Transactions" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("link", { name: "Transactions" }));
    await waitFor(() => expect(transactionStreamRequestCount()).toBe(1));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "customer-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => expect(transactionStreamRequestCount()).toBe(2));

    secondTransactions.resolve(transactionPage("txn-new"));
    await screen.findByRole("row", { name: /txn-new/ });

    firstTransactions.reject(new Error("old request failed"));
    await waitFor(() => expect(screen.queryByText("Unable to load dashboard data")).not.toBeInTheDocument());
    expect(screen.getByRole("row", { name: /txn-new/ })).toBeInTheDocument();
  });
});

function authenticatedSession(overrides = {}) {
  return {
    userId: "subject-1",
    roles: ["READ_ONLY_ANALYST"],
    extraAuthorities: [],
    authorities: ["alert:read", "fraud-case:read", "transaction-monitor:read", "assistant-summary:read"],
    ...overrides
  };
}

function authenticatedSessionWithSuspiciousRead() {
  return authenticatedSession({
    extraAuthorities: ["suspicious-transaction:read"],
    authorities: [
      "alert:read",
      "fraud-case:read",
      "transaction-monitor:read",
      "assistant-summary:read",
      "suspicious-transaction:read"
    ]
  });
}

function authenticatedSessionWithShadowPerformanceRead() {
  return authenticatedSession({
    extraAuthorities: ["shadow-performance:read"],
    authorities: [
      "alert:read",
      "fraud-case:read",
      "transaction-monitor:read",
      "assistant-summary:read",
      "shadow-performance:read"
    ]
  });
}

function alertDetails(alertId) {
  return {
    alertId,
    alertReason: "High risk transfer",
    createdAt: "2026-05-10T10:00:00Z",
    correlationId: "corr-1",
    riskLevel: "HIGH",
    fraudScore: 0.91,
    alertStatus: "OPEN",
    customerId: "customer-1",
    transactionId: "txn-1",
    reasonCodes: ["RISK_SCORE"],
    featureSnapshot: {},
    scoreDetails: {}
  };
}

function fraudCaseDetails(caseId) {
  return {
    caseId,
    suspicionType: "Grouped transfers",
    reason: "Multiple suspicious transfers",
    status: "OPEN",
    totalAmountPln: 1200,
    transactions: [],
    decisionTags: []
  };
}

function suspiciousTransactionDetails(suspiciousTransactionId) {
  return {
    suspiciousTransactionId,
    transactionId: "txn-1",
    customerId: "customer-1",
    accountId: "account-1",
    riskScore: 0.94,
    riskLevel: "CRITICAL",
    detectionSource: "SCORING",
    status: "NEW",
    detectedAt: "2026-05-16T12:00:00Z",
    createdAt: "2026-05-16T12:00:00Z",
    updatedAt: "2026-05-16T12:00:00Z",
    reasonCodes: ["HIGH_AMOUNT_ACTIVITY"],
    evidenceStatus: "AVAILABLE",
    evidenceSnapshotItemCount: 1,
    evidenceProjectionState: "PROJECTED"
  };
}

function linkedAlertContext() {
  return {
    state: "LINKED_ALERT_AVAILABLE",
    alertId: "alert-1",
    createdAt: "2026-05-10T10:00:00Z",
    updatedAt: "2026-05-10T10:10:00Z",
    correlationId: "corr-1",
    riskLevel: "HIGH",
    alertScore: 0.91,
    alertStatus: "OPEN",
    customerId: "customer-1",
    accountId: "account-1",
    transactionId: "txn-1",
    scoreDecisionId: "score-1",
    reasonCodes: ["HIGH_AMOUNT_ACTIVITY"]
  };
}

function shadowPerformanceSummary() {
  return {
    reportType: "SHADOW_PERFORMANCE_SUMMARY_V2",
    summaryVersion: "shadow-performance-summary-v2",
    generatedAt: "2026-06-13T02:00:00Z",
    evaluationSubject: {
      subjectType: "PLATFORM_RECOMMENDATION",
      sourceComponent: "ENGINE_INTELLIGENCE_PROJECTION",
      sourceVersion: "ENGINE_INTELLIGENCE_PROJECTION_V1",
      featureContractVersion: "NOT_APPLICABLE",
      modelIdentity: "NOT_AVAILABLE",
      modelArtifactSha256: "NOT_AVAILABLE",
      identityCompleteness: "PLATFORM_RECOMMENDATION_NOT_MODEL_ARTIFACT_SCOPED"
    },
    metricBasis: "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK",
    governance: {
      governanceStatus: "DIAGNOSTIC_ONLY",
      diagnosticOnly: true,
      notProductionApproval: true,
      notPromotionApproval: true,
      notThresholdRecommendation: true,
      notPaymentAuthorization: true,
      notAutomaticDecisioning: true
    },
    evaluation: {
      evaluationCardType: "PLATFORM_RECOMMENDATION_EVALUATION_CARD_V1",
      evaluationCardVersion: "platform-recommendation-evaluation-card-v1",
      evaluationPurpose: "OFFLINE_DIAGNOSTIC",
      evaluationReportType: "FEEDBACK_DATASET_OFFLINE_EVALUATION_V1",
      evaluationReportVersion: "feedback-dataset-evaluation-v1",
      evaluationReportGeneratedAt: "2026-06-10T00:00:00Z",
      evaluationCardGeneratedAt: "2026-06-12T00:00:00Z",
      evaluationArtifactSetVersion: "feedback-dataset-evaluation-report-artifact-set-v1",
      datasetVersion: "feedback-dataset-v3",
      datasetTimeBasis: "FEEDBACK_CREATED_AT",
      sourceManifestSha256: "a".repeat(64),
      sourceEvaluationCardManifestSha256: "b".repeat(64)
    },
    evaluationPopulation: {
      recordsEvaluated: 5,
      positiveClassCount: 3,
      negativeClassCount: 2
    },
    metrics: {
      alertRecommendedPrecision: metric(0.666667),
      alertRecommendedRecall: metric(0.5),
      falsePositiveRate: metric(0.25),
      falseNegativeRate: metric(0.2)
    },
    warnings: ["MISSING_ML_SIGNAL_PRESENT"],
    limitations: shadowDiagnosticLimitations(),
    banner: "Shadow performance metrics are offline diagnostics only. They are not model promotion approval, threshold recommendation, production decisioning approval, payment authorization, automatic approve / decline / block logic, or analyst recommendation logic."
  };
}

function metric(value) {
  return { available: true, value, reason: null };
}

function shadowDiagnosticLimitations() {
  return [
    "ANALYST_FEEDBACK_LABELS_ARE_NOT_LEGAL_GROUND_TRUTH",
    "METRICS_ARE_PLATFORM_RECOMMENDATION_DIAGNOSTICS",
    "OFFLINE_DIAGNOSTIC_METRICS_ARE_NOT_PRODUCTION_APPROVAL",
    "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_APPROVE_PROMOTION",
    "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_AUTHORIZE_AUTOMATIC_DECLINE",
    "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_CHANGE_SCORING_THRESHOLDS",
    "PSEUDONYMOUS_REFERENCES_ARE_NOT_ANONYMIZATION",
    "SMALL_SAMPLE_SIZE_MAY_BE_INCONCLUSIVE"
  ];
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function transactionPage(transactionId) {
  return {
    content: [{
      transactionId,
      customerId: "customer-123",
      transactionAmount: { amount: 120, currency: "PLN" },
      merchantInfo: { merchantName: "Merchant" },
      fraudScore: 0.1,
      riskLevel: "LOW",
      alertRecommended: false,
      scoredAt: "2026-05-11T10:00:00Z"
    }],
    totalElements: 1,
    totalPages: 1,
    page: 0,
    size: 25,
    totalElementsCapped: false
  };
}

function mockTransactionStreamResponses(first, second) {
  let streamRequestCount = 0;
  listScoredTransactions.mockImplementation(({ size }) => {
    if (size === 1) {
      return Promise.resolve(transactionPage("txn-global-counter"));
    }
    streamRequestCount += 1;
    return streamRequestCount === 1 ? first.promise : second.promise;
  });
}

function transactionStreamRequestCount() {
  return listScoredTransactions.mock.calls.filter(([request]) => request.size !== 1).length;
}

function summary(totalFraudCases) {
  return {
    totalFraudCases,
    generatedAt: "2026-05-12T10:00:00Z",
    scope: "GLOBAL_FRAUD_CASES",
    snapshotConsistentWithWorkQueue: false
  };
}
