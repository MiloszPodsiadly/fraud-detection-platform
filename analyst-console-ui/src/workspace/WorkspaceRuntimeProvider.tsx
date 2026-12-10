import { useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { createAlertsApiClient } from "../api/alertsApi.js";
import type { RequestAuthProvider } from "../auth/authHeaders.js";
import { AUTHORITIES, MODEL_GOVERNANCE_READ_AUTHORITIES, hasAuthority } from "../auth/session.js";
import type { AnalystSession } from "../auth/session.js";
import type { SessionState } from "../auth/sessionState.js";
import { MODEL_POLICY_AUTHORITIES as POLICY } from "../auth/modelPolicyAuthorities.js";
import { createFraudFeedbackWriteCoordinator } from "./fraudFeedbackWriteCoordinator.js";
import { WorkspaceRuntimeContext } from "./useWorkspaceRuntime.js";

type WorkspaceSession = AnalystSession | null | undefined;
type CapabilityState = boolean | undefined;
type WriteCoordinator = ReturnType<typeof createFraudFeedbackWriteCoordinator>;

interface WorkspaceAuthProvider extends RequestAuthProvider<WorkspaceSession> {
  getSessionState?: (session: WorkspaceSession) => SessionState | null | undefined;
  label?: string;
  supportsSessionEditing?: boolean;
  authenticatedModeLabel?: string;
  unauthenticatedModeLabel?: string;
  unauthenticatedDescription?: string;
  beginLogin?: () => unknown;
  beginLogout?: () => unknown;
  hasLoginConfiguration?: () => boolean;
}

interface WorkspaceRuntimeProps {
  session?: WorkspaceSession;
  authProvider?: WorkspaceAuthProvider | null;
  sessionState?: SessionState | null;
  sessionBootstrapPending?: boolean;
  enabled?: boolean;
  children?: ReactNode;
}

export interface WorkspaceRuntime {
  session: WorkspaceSession;
  authProvider: WorkspaceAuthProvider | null | undefined;
  sessionState: SessionState;
  sessionBootstrapPending: boolean;
  apiClient: ReturnType<typeof createAlertsApiClient> | null;
  workspaceSessionResetKey: string;
  sessionOwnerBoundaryKey: string;
  fraudFeedbackWriteCoordinator: WriteCoordinator;
  canReadAlerts: CapabilityState;
  canReadFraudCases: CapabilityState;
  canReadFraudFeedback: CapabilityState;
  canWriteFraudFeedback: CapabilityState;
  canReadTransactions: CapabilityState;
  canReadSuspiciousTransactions: CapabilityState;
  canReadOperationsOverview: CapabilityState;
  canReadModelGovernance: CapabilityState;
  canReadShadowPerformance: CapabilityState;
  canReadPromotionReadiness: CapabilityState;
  canReadModelCard: CapabilityState;
  canReadExactModelShadowPerformance: CapabilityState;
  canReadModelPromotion: CapabilityState;
  canReadPolicyGovernance: CapabilityState;
  canReadPolicySecurity: CapabilityState;
  canRegisterModelPromotion: CapabilityState;
  canProposeModelPromotion: CapabilityState;
  canApproveModelPromotion: CapabilityState;
  canRejectModelPromotion: CapabilityState;
  canRetireModelPromotion: CapabilityState;
  canRequestEmergencyModelRetirement: CapabilityState;
  canAuthorizeEmergencyModelRetirement: CapabilityState;
  canAuditEmergencyModelRetirement: boolean;
  canReadGovernanceAdvisories: CapabilityState;
  canWriteGovernanceAudit: CapabilityState;
  runtimeStatus: "ready" | "disabled";
}

export function WorkspaceRuntimeProvider({ session, authProvider, sessionState, sessionBootstrapPending = false,
  enabled = true, children }: WorkspaceRuntimeProps) {
  const authenticated = Boolean(session?.userId);
  const resolvedSessionState: SessionState = sessionState || authProvider?.getSessionState?.(session) || {
    status: authenticated ? "authenticated" : "unauthenticated"
  };
  const fraudFeedbackSessionResolved = authenticated && !sessionBootstrapPending
    && resolvedSessionState.status === "authenticated";
  const apiClient = useMemo(
    () => (enabled && authenticated ? createAlertsApiClient({ session, authProvider }) : null),
    [authProvider, authenticated, enabled, session]
  );
  const workspaceSessionResetKey = useMemo(
    () => workspaceSessionResetKeyFor(session, authProvider),
    [authProvider, session]
  );
  const sessionOwnerBoundaryKey = useMemo(
    () => sessionOwnerBoundaryKeyFor(session, authProvider),
    [authProvider, session]
  );
  const fraudFeedbackWriteCoordinatorRef = useRef<WriteCoordinator | null>(null);
  if (fraudFeedbackWriteCoordinatorRef.current === null) {
    fraudFeedbackWriteCoordinatorRef.current = createFraudFeedbackWriteCoordinator();
  }
  const fraudFeedbackWriteCoordinator = fraudFeedbackWriteCoordinatorRef.current;
  const shadowPerformanceRead = authorityState(session, AUTHORITIES.SHADOW_PERFORMANCE_READ);
  const promotionReadinessRead = authorityState(session, AUTHORITIES.PROMOTION_READINESS_READ);
  const modelCardRead = authorityState(session, AUTHORITIES.MODEL_CARD_READ);
  const modelShadowPerformanceRead = authorityState(session, AUTHORITIES.MODEL_SHADOW_PERFORMANCE_READ);
  const modelGovernanceRead = authorityGroupState(session, MODEL_GOVERNANCE_READ_AUTHORITIES);
  // Capability flags are frontend UX/request gates only. Backend authorization still enforces every protected API call.
  const value = useMemo<WorkspaceRuntime>(() => ({
    session,
    authProvider,
    sessionState: resolvedSessionState,
    sessionBootstrapPending,
    apiClient,
    workspaceSessionResetKey,
    sessionOwnerBoundaryKey,
    fraudFeedbackWriteCoordinator,
    canReadAlerts: authorityState(session, AUTHORITIES.ALERT_READ),
    canReadFraudCases: authorityState(session, AUTHORITIES.FRAUD_CASE_READ),
    canReadFraudFeedback: fraudFeedbackSessionResolved
      ? authorityState(session, AUTHORITIES.FRAUD_FEEDBACK_READ) : undefined,
    canWriteFraudFeedback: fraudFeedbackSessionResolved
      ? authorityState(session, AUTHORITIES.FRAUD_FEEDBACK_WRITE) : undefined,
    canReadTransactions: authorityState(session, AUTHORITIES.TRANSACTION_MONITOR_READ),
    canReadSuspiciousTransactions: authorityState(session, AUTHORITIES.SUSPICIOUS_TRANSACTION_READ),
    canReadOperationsOverview: authorityGroupState(session, [
      AUTHORITIES.TRANSACTION_MONITOR_READ,
      AUTHORITIES.ALERT_READ,
      AUTHORITIES.SUSPICIOUS_TRANSACTION_READ,
      AUTHORITIES.FRAUD_CASE_READ
    ]),
    canReadModelGovernance: modelGovernanceRead,
    canReadShadowPerformance: shadowPerformanceRead,
    canReadPromotionReadiness: promotionReadinessRead,
    canReadModelCard: modelCardRead,
    canReadExactModelShadowPerformance: modelShadowPerformanceRead,
    canReadModelPromotion: authorityState(session, AUTHORITIES.MODEL_PROMOTION_READ),
    canReadPolicyGovernance: authorityState(session, POLICY.READ),
    canReadPolicySecurity: authorityGroupState(session, [
      POLICY.CREDENTIAL_ENROLL, POLICY.CREDENTIAL_ADMIN, POLICY.TRUST_READ,
      POLICY.TRUST_REQUEST, POLICY.TRUST_APPROVE, POLICY.PUBLICATION_RECOVER
    ]),
    canRegisterModelPromotion: authorityState(session, AUTHORITIES.MODEL_PROMOTION_REGISTER),
    canProposeModelPromotion: authorityState(session, AUTHORITIES.MODEL_PROMOTION_PROPOSE),
    canApproveModelPromotion: authorityState(session, AUTHORITIES.MODEL_PROMOTION_APPROVE),
    canRejectModelPromotion: authorityState(session, AUTHORITIES.MODEL_PROMOTION_REJECT),
    canRetireModelPromotion: authorityState(session, AUTHORITIES.MODEL_PROMOTION_RETIRE),
    canRequestEmergencyModelRetirement: authorityState(session, AUTHORITIES.MODEL_PROMOTION_EMERGENCY_REQUEST),
    canAuthorizeEmergencyModelRetirement: authorityState(session, AUTHORITIES.MODEL_PROMOTION_EMERGENCY_AUTHORIZE),
    canAuditEmergencyModelRetirement: authorityState(session, POLICY.AUDIT_READ) === true
      && authorityState(session, AUTHORITIES.MODEL_PROMOTION_SCOPE_PRODUCTION) === true,
    // Governance advisory read views are backed by TRANSACTION_MONITOR_READ in the current backend authorization model.
    // Governance audit writes require GOVERNANCE_ADVISORY_AUDIT_WRITE; do not reuse read capability for write affordances.
    canReadGovernanceAdvisories: authorityState(session, AUTHORITIES.TRANSACTION_MONITOR_READ),
    canWriteGovernanceAudit: authorityState(session, AUTHORITIES.GOVERNANCE_ADVISORY_AUDIT_WRITE),
    runtimeStatus: enabled && authenticated ? "ready" : "disabled"
  }), [
    apiClient,
    authProvider,
    enabled,
    authenticated,
    modelCardRead,
    modelShadowPerformanceRead,
    modelGovernanceRead,
    fraudFeedbackWriteCoordinator,
    fraudFeedbackSessionResolved,
    promotionReadinessRead,
    session,
    resolvedSessionState,
    sessionBootstrapPending,
    shadowPerformanceRead,
    workspaceSessionResetKey,
    sessionOwnerBoundaryKey
  ]);

  return (
    <WorkspaceRuntimeContext.Provider value={value}>
      {children}
    </WorkspaceRuntimeContext.Provider>
  );
}

function authorityState(session: WorkspaceSession, authority: string): CapabilityState {
  return authorityGroupState(session, [authority]);
}

function authorityGroupState(session: WorkspaceSession, authorities: readonly string[]): CapabilityState {
  if (!session?.userId) {
    return undefined;
  }
  if (!Array.isArray(session.authorities) || session.authorities.length === 0) {
    return undefined;
  }
  return authorities.some((authority) => hasAuthority(session, authority));
}

function workspaceSessionResetKeyFor(session: WorkspaceSession, authProvider?: WorkspaceAuthProvider | null): string {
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

function sessionOwnerBoundaryKeyFor(session: WorkspaceSession, authProvider?: WorkspaceAuthProvider | null): string {
  return [
    authProvider?.kind || "none",
    session?.actorId || "",
    session?.issuer || "",
    session?.subject || ""
  ].join(":");
}
