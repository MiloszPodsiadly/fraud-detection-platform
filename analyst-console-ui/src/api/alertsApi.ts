import { ApiError } from "./apiError.js";
import { isAbortError } from "./apiErrors.js";
import { createApiTransport } from "./apiTransport.js";
import type { RequestAuthProvider } from "../auth/authHeaders.js";
import type { AnalystSession } from "../auth/session.js";
import { getConfiguredAuthProvider } from "../auth/authProvider.js";
import { isPlainObject } from "../governance/modelEvaluationGovernanceValidation.js";
import { isValidPromotionReviewReadinessReport } from "../governance/promotionReviewReadinessReportValidation.js";
import { isValidShadowPerformanceSummary } from "../governance/shadowPerformanceSummaryValidation.js";
import { isValidModelCard } from "../governance/modelCardValidation.js";
import {
  isValidExactModelShadowPerformance, matchesExactModelShadowPerformance
} from "../governance/exactModelShadowPerformanceValidation.js";
import type { ModelEvidenceSelector } from "../governance/exactModelShadowPerformanceValidation.js";
import { isModelPromotionAssessment, isModelPromotionState } from "../governance/modelPromotionContracts.js";
import type { ModelPromotionSelector } from "../governance/modelPromotionContracts.js";
import {
  isPolicyActionChallenge, isPolicyActor, isPolicyApproverDirectory, isPolicyHistoryPage, isPolicyPage,
  isPolicyProposal, isPolicySchema
} from "../governance/policyGovernanceContracts.js";
import type { PolicyDraftCommandInput, PolicyProposal, PolicySignedAction } from "../governance/policyGovernanceContracts.js";
import { isPolicyPublicationRecovery, isPolicyPublicationStatus } from "../governance/policyPublicationContracts.js";
import type { PolicyPublicationIdentity } from "../governance/policyPublicationContracts.js";
import {
  isEmergencyAuthorizationReview, isEmergencyGrantList, isEmergencyGrantSummary,
  isEmergencyRetirementAudit, isEmergencyRetirementReceipt, isIssuedEmergencyGrant
} from "../governance/emergencyRetirementContracts.js";
import type {
  DedicatedEngineDiagnosticSignal, DedicatedEngineResult, EngineComparison, EngineWarning
} from "../engineIntelligence/engineIntelligenceContractTypes.js";
import type {
  EmergencyAffectedSelector, EmergencyRetirementAuthorizationCommand, EmergencyRetirementRequestCommand
} from "../governance/emergencyRetirementContracts.js";
import {
  isAuditRecoveryHistory, isAuditRecoveryReceipt, isAuditRecoveryView, isCredentialGrantPage, isCredentialGrantRequestSummary, isCredentialGrantReview,
  isCredentialGrantReviewResult, isCredentialGrantStatus, isCredentialGrantView,
  isIssuedCredentialGrant, isPolicyCredential, isPolicyCredentialSecurityEvent,
  isPolicySecurityActor, isPolicySecurityOperations, isPolicyTrustAuditEvent,
  isPolicyTrustCandidate, isPolicyTrustChange, isPolicyTrustDeployment,
  isPolicyTrustRegistryView, isWebAuthnCeremony
} from "../governance/policySecurityContracts.js";
import type { AuditRecoveryReceipt, AuditRecoveryView, PolicyCredential } from "../governance/policySecurityContracts.js";
import * as engineIntelligenceContract from "../engineIntelligence/engineIntelligenceContractValidation.js";
import { validateFraudFeedbackRequest } from "../transactions/fraudFeedbackValidation.js";
import {
  isValidOperationsAlertAnalytics,
  isValidOperationsFraudCaseLifecycleAnalytics,
  isValidOperationsAnalyticsQuery,
  isValidOperationsSuspiciousSignalAnalytics,
  isValidOperationsTransactionAnalytics
} from "../operationsAnalytics/operationsAnalyticsContracts.js";
import type {
  OperationsAlertAnalytics,
  OperationsAnalyticsQuery,
  OperationsFraudCaseLifecycleAnalytics,
  OperationsSuspiciousSignalAnalytics,
  OperationsTransactionAnalytics
} from "../operationsAnalytics/operationsAnalyticsContracts.js";

export { isAbortError } from "./apiErrors.js";

const API_BASE_URL = import.meta.env.VITE_ALERT_API_BASE_URL ?? "";
const MAX_ENGINE_INTELLIGENCE_RESPONSE_BYTES =
  engineIntelligenceContract.MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES + 2_048;

type ApiSession = AnalystSession | null | undefined;
type Request = ReturnType<typeof createApiTransport>;
type RequestOptions = NonNullable<Parameters<Request>[1]>;
type SignalOptions = Pick<RequestOptions, "signal">;
type WriteOptions = SignalOptions & { idempotencyKey?: string };
type PolicyQuery = Readonly<Record<string, string | number | boolean | null | undefined>>;
type PolicyOperation = { operationId: string };
type VersionedPolicyOperation = PolicyOperation & { expectedVersion: number };
type PolicyDraftOperation = PolicyOperation & { draft: PolicyDraftCommandInput };
type PolicyActionIntent = VersionedPolicyOperation & {
  decision: "APPROVE" | "REJECT" | null;
  rationale: string | null;
};
type PolicyActionProof = PolicyOperation & { challengeId: string; responseJson: string };
type PolicyPublicationOptions = RequestOptions & PolicyPublicationIdentity;

interface ClientOptions {
  session?: ApiSession;
  authProvider?: RequestAuthProvider<ApiSession> | null;
  baseUrl?: string;
}

interface PageFilters {
  page?: number | string | null;
  size?: number | string | null;
}

interface ScoredTransactionFilters extends PageFilters {
  query?: string | null;
  riskLevel?: string | null;
  status?: string | null;
  classification?: string | null;
}

interface FraudCaseFilters {
  size?: number | string | null;
  cursor?: string | null;
  status?: string | null;
  priority?: string | null;
  riskLevel?: string | null;
  assignee?: string | null;
  assignedInvestigatorId?: string | null;
  createdFrom?: string | null;
  createdTo?: string | null;
  updatedFrom?: string | null;
  updatedTo?: string | null;
  linkedAlertId?: string | null;
  sort?: string | null;
}

interface SuspiciousTransactionFilters {
  size?: number | string | null;
  cursor?: string | null;
  status?: string | null;
  riskLevel?: string | null;
  customerId?: string | null;
  linkedAlertId?: string | null;
  detectedFrom?: string | null;
  detectedTo?: string | null;
}

interface AdvisoryFilters {
  severity?: string | null;
  modelVersion?: string | null;
  lifecycleStatus?: string | null;
  limit?: number;
}

interface AnalyticsFilters {
  windowDays?: number;
}

interface ModelPromotionStateOptions extends SignalOptions {
  historyLimit?: number;
}

export function createAlertsApiClient({
  session = null,
  authProvider = getConfiguredAuthProvider(),
  baseUrl = API_BASE_URL
}: ClientOptions = {}) {
  const request = createApiTransport({ baseUrl, session, authProvider });

  return Object.freeze({
    getOperationsTransactionAnalytics: (window: OperationsAnalyticsQuery, requestOptions?: SignalOptions) =>
      operationsAnalyticsRequest(request, "transactions", window, isValidOperationsTransactionAnalytics,
        "transaction analytics", requestOptions),
    getOperationsAlertAnalytics: (window: OperationsAnalyticsQuery, requestOptions?: SignalOptions) =>
      operationsAnalyticsRequest(request, "alerts", window, isValidOperationsAlertAnalytics,
        "alert analytics", requestOptions),
    getOperationsSuspiciousSignalAnalytics: (window: OperationsAnalyticsQuery, requestOptions?: SignalOptions) =>
      operationsAnalyticsRequest(request, "suspicious-signals", window, isValidOperationsSuspiciousSignalAnalytics,
        "suspicious-signal analytics", requestOptions),
    getOperationsFraudCaseLifecycleAnalytics: (requestOptions?: SignalOptions) =>
      requireOperationsAnalyticsResponse(
        request("/api/v1/operations/analytics/fraud-cases", requestOptions),
        isValidOperationsFraudCaseLifecycleAnalytics, "fraud-case lifecycle analytics"),
    listAlerts: (requestParams?: PageFilters, requestOptions?: SignalOptions) => listAlertsWithRequest(request, requestParams, requestOptions),
    listFraudCaseWorkQueue: (requestParams?: FraudCaseFilters, requestOptions?: SignalOptions) => listFraudCaseWorkQueueWithRequest(request, requestParams, requestOptions),
    getFraudCaseWorkQueueSummary: (requestOptions?: RequestOptions) => request("/api/v1/fraud-cases/work-queue/summary", requestOptions),
    listScoredTransactions: (requestParams?: ScoredTransactionFilters, requestOptions?: SignalOptions) => listScoredTransactionsWithRequest(request, requestParams, requestOptions),
    getScoredTransactionDetail: (transactionId: string, requestOptions?: SignalOptions) => getScoredTransactionDetailWithRequest(request, transactionId, requestOptions),
    getFraudFeedback: (transactionId: string, requestOptions?: SignalOptions) => getFraudFeedbackWithRequest(request, transactionId, requestOptions),
    createFraudFeedback: (transactionId: string, feedback: unknown, requestOptions?: SignalOptions) => createFraudFeedbackWithRequest(request, transactionId, feedback, requestOptions),
    listSuspiciousTransactions: (requestParams?: SuspiciousTransactionFilters, requestOptions?: SignalOptions) => listSuspiciousTransactionsWithRequest(request, requestParams, requestOptions),
    getSuspiciousTransactionSummary: (requestOptions?: RequestOptions) => request("/internal/suspicious-transactions/summary", requestOptions),
    getSuspiciousTransaction: (suspiciousTransactionId: string, requestOptions?: RequestOptions) => request(`/internal/suspicious-transactions/${encodeURIComponent(suspiciousTransactionId)}`, requestOptions),
    getSuspiciousTransactionLinkedAlertContext: (suspiciousTransactionId: string, requestOptions?: SignalOptions) => request(
      `/internal/suspicious-transactions/${encodeURIComponent(suspiciousTransactionId)}/linked-alert`,
      linkedAlertContextRequestOptions(requestOptions)
    ),
    getCurrentShadowPerformanceSummary: (requestOptions?: SignalOptions) => shadowPerformanceSummaryRequest(request, requestOptions),
    getCurrentPromotionReviewReadinessReport: (requestOptions?: SignalOptions) => promotionReviewReadinessReportRequest(request, requestOptions),
    getCurrentModelCard: (requestOptions?: SignalOptions) => modelCardRequest(request, requestOptions),
    getExactModelShadowPerformance: (selector: ModelEvidenceSelector, requestOptions?: SignalOptions) => exactModelShadowPerformanceRequest(
      request, selector, requestOptions
    ),
    getModelPromotionState: (selector: ModelPromotionSelector, requestOptions?: ModelPromotionStateOptions) => modelPromotionStateRequest(request, selector, requestOptions),
    getModelPromotionAssessment: (selector: ModelPromotionSelector, requestOptions?: SignalOptions) => modelPromotionAssessmentRequest(request, selector, requestOptions),
    registerModelPromotionCandidate: (command: unknown, requestOptions?: SignalOptions) => modelPromotionCommandRequest(request, "/candidates", command, requestOptions),
    proposeModelPromotionTransition: (command: unknown, requestOptions?: SignalOptions) => modelPromotionCommandRequest(request, "/proposals", command, requestOptions),
    proposeModelRetirement: (command: unknown, requestOptions?: SignalOptions) => modelPromotionCommandRequest(request, "/retirement-proposals", command, requestOptions),
    reviewModelPromotionProposal: (proposalId: string, command: unknown, requestOptions?: SignalOptions) => modelPromotionCommandRequest(
      request, `/proposals/${encodeURIComponent(proposalId)}/reviews`, command, requestOptions
    ),
    startSignedModelPromotionReview: (proposalId: string, command: unknown, requestOptions?: SignalOptions) => modelPromotionCommandRequest(
      request, `/proposals/${encodeURIComponent(proposalId)}/reviews/challenges`, command, requestOptions
    ),
    finishSignedModelPromotionReview: (proposalId: string, command: unknown, requestOptions?: SignalOptions) => modelPromotionCommandRequest(
      request, `/proposals/${encodeURIComponent(proposalId)}/reviews/signed`, command, requestOptions
    ),
    getSignedModelPromotionReviewOperation: (proposalId: string, operationId: string, requestOptions?: RequestOptions) => request(
      `/api/v1/governance/model-promotion/proposals/${encodeURIComponent(proposalId)}/reviews/operations/${encodeURIComponent(operationId)}`,
      requestOptions
    ),
    requestEmergencyModelRetirement: (proposalId: string, command: EmergencyRetirementRequestCommand, requestOptions?: SignalOptions) =>
      requireEmergencyResponse(modelPromotionCommandRequest(
        request, `/proposals/${encodeURIComponent(proposalId)}/reviews/emergency-authorizations`, command, requestOptions
      ), (value) => isEmergencyGrantSummary(value, {
        authorizationId: command.authorizationId, proposalId, status: "REQUESTED"
      }), "emergency request receipt"),
    inspectEmergencyModelRetirement: (authorizationId: string, requestOptions?: RequestOptions) => requireEmergencyResponse(
      request(`/api/v1/governance/model-promotion/emergency-authorizations/${encodeURIComponent(authorizationId)}`, requestOptions),
      (value) => isEmergencyAuthorizationReview(value, authorizationId), "emergency authorization review"),
    authorizeEmergencyModelRetirement: (authorizationId: string, command: EmergencyRetirementAuthorizationCommand, requestOptions?: SignalOptions) =>
      requireEmergencyResponse(modelPromotionCommandRequest(
        request, `/emergency-authorizations/${encodeURIComponent(authorizationId)}/approve`, command, requestOptions
      ), (value) => isEmergencyGrantSummary(value, { authorizationId, status: "AUTHORIZED" }), "emergency authorization receipt"),
    claimEmergencyModelRetirement: (authorizationId: string, requestOptions?: SignalOptions) => requireEmergencyResponse(
      modelPromotionCommandRequest(request, `/emergency-authorizations/${encodeURIComponent(authorizationId)}/claim`, {}, requestOptions),
      (value) => isIssuedEmergencyGrant(value, authorizationId), "one-time emergency grant"),
    revokeEmergencyModelRetirement: (authorizationId: string, requestOptions?: SignalOptions) => requireEmergencyResponse(
      modelPromotionCommandRequest(request, `/emergency-authorizations/${encodeURIComponent(authorizationId)}/revoke`, {}, requestOptions),
      (value) => isEmergencyGrantSummary(value, { authorizationId, status: "REVOKED" }), "emergency revocation receipt"),
    findAffectedEmergencyModelRetirements: (actorId: string | null | undefined, incidentId: string | null | undefined, requestOptions?: RequestOptions) => {
      const params = new URLSearchParams({ ...(actorId ? { actorId } : {}), ...(incidentId ? { incidentId } : {}) });
      return requireEmergencyResponse(
        request(`/api/v1/governance/model-promotion/emergency-authorizations/active?${params}`, requestOptions),
        (value) => isEmergencyGrantList(value), "affected emergency grants");
    },
    revokeAffectedEmergencyModelRetirements: (selector: EmergencyAffectedSelector, requestOptions?: SignalOptions) =>
      requireEmergencyResponse(modelPromotionCommandRequest(
        request, "/emergency-authorizations/active/revoke", selector, requestOptions
      ), (value) => isEmergencyGrantList(value, true), "emergency revocation results"),
    consumeEmergencyModelRetirement: (proposalId: string, command: { authorizationId: string; token: string }, requestOptions?: SignalOptions) =>
      requireEmergencyResponse(modelPromotionCommandRequest(
        request, `/proposals/${encodeURIComponent(proposalId)}/reviews/emergency`, command, requestOptions
      ), (value) => isEmergencyRetirementReceipt(value, proposalId), "emergency retirement receipt"),
    auditEmergencyModelRetirement: (authorizationId: string, requestOptions?: RequestOptions) => requireEmergencyResponse(
      request(`/api/v1/governance/model-promotion/emergency-authorizations/${encodeURIComponent(authorizationId)}/audit`, requestOptions),
      (value) => isEmergencyRetirementAudit(value, authorizationId), "emergency retirement audit"),
    getPolicyGovernanceActor: (options?: RequestOptions) => requirePolicyRead(
      request("/api/v1/governance/model-policies/me", options), isPolicyActor, "actor mandates"),
    getPolicyPage: (params: PolicyQuery = {}, options?: RequestOptions) => requirePolicyRead(
      request(`/api/v1/governance/model-policies/page?${new URLSearchParams(policyQueryEntries(params, true))}`, options),
      isPolicyPage, "list"),
    getPolicySchema: (options?: RequestOptions) => requirePolicyRead(
      request("/api/v1/governance/model-policies/schema", options), isPolicySchema, "criterion schema"),
    listPolicyApprovers: (environment: string, intendedUse: string, options?: RequestOptions) => requirePolicyRead(
      request(`/api/v1/governance/model-policies/approvers?${new URLSearchParams({ environment, intendedUse })}`, options),
      (value) => isPolicyApproverDirectory(value, environment, intendedUse), "approver directory"),
    getPolicyOperation: (operationId: string, options?: RequestOptions) => requirePolicyRead(
      request(`/api/v1/governance/model-policies/operations/${encodeURIComponent(operationId)}`, options),
      isPolicyProposal, "operation receipt"),
    getPolicyProposal: (id: string, options?: RequestOptions) => requirePolicyRead(
      request(policyProposalPath(id), options), (value): value is PolicyProposal => isPolicyProposal(value) && value.id === id,
      "proposal"),
    getPolicyHistoryPage: (id: string, params: PolicyQuery = {}, options?: RequestOptions) => requirePolicyRead(
      request(`${policyProposalPath(id)}/history/page?${new URLSearchParams(policyQueryEntries(params))}`, options),
      (value) => isPolicyHistoryPage(value, id, params.afterVersion == null ? null : Number(params.afterVersion)), "history"),
    getPolicyPublication: (id: string, { publicationRequestId, ...options }:
      RequestOptions & Pick<PolicyPublicationIdentity, "publicationRequestId"> = {}) => requirePolicyRead(
      request(`${policyProposalPath(id)}/publication`, options),
      (value) => isPolicyPublicationStatus(value, publicationRequestId), "publication status"),
    getPolicyPublicationRecovery: (id: string, { draftSha256, publicationRequestId, ...options }: PolicyPublicationOptions = {}) =>
      requirePolicyRead(request(`${policyProposalPath(id)}/publication/recovery`, options),
        (value) => isPolicyPublicationRecovery(value, id, { draftSha256, publicationRequestId }), "publication recovery"),
    requestPolicyPublicationRecovery: (id: string, command: PolicyOperation, options?: PolicyPublicationOptions) =>
      policyPublicationRecoveryCommand(request, id, "", command, options),
    reconcileCommittedPolicyPublication: (id: string, command: PolicyOperation, options?: PolicyPublicationOptions) =>
      policyPublicationRecoveryCommand(request, id, "/reconcile", command, options),
    createPolicyDraft: (command: PolicyDraftOperation, options?: RequestOptions) => requirePolicyRead(
      policyCommand(request, "/drafts", "POST", command, options), isPolicyProposal, "draft receipt"),
    updatePolicyDraft: (id: string, command: PolicyDraftOperation & VersionedPolicyOperation, options?: RequestOptions) => requirePolicyRead(
      policyCommand(request, `/drafts/${encodeURIComponent(id)}`, "PUT", command, options), isPolicyProposal, "draft receipt"),
    startPolicyAction: (id: string, action: PolicySignedAction, command: PolicyActionIntent, options?: RequestOptions) => requirePolicyRead(
      policyCommand(request, `/${encodeURIComponent(id)}/${action}/challenges`, "POST", command, options),
      (value) => isPolicyActionChallenge(value, command.operationId), "WebAuthn challenge"),
    finishPolicyAction: (id: string, action: PolicySignedAction, command: PolicyActionProof, options?: RequestOptions) => requirePolicyRead(
      policyCommand(request, `/${encodeURIComponent(id)}/${action}`, "POST", command, options), isPolicyProposal, "action receipt"),
    requestPolicyPublication: (id: string, command: VersionedPolicyOperation, options?: RequestOptions) => requirePolicyRead(
      policyCommand(request, `/${encodeURIComponent(id)}/publication-requests`, "POST", command, options),
      isPolicyProposal, "publication request receipt"),
    listPolicyCredentials: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/model-policies/webauthn/credentials", options), isListOf(isPolicyCredential), "credential list"),
    listPolicyCredentialSecurityEvents: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/model-policies/webauthn/security-events", options),
      isListOf(isPolicyCredentialSecurityEvent), "credential security events"),
    renamePolicyCredential: (credentialId: string, label: string, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, `/webauthn/credentials/${encodeURIComponent(credentialId)}/label`, "PUT", { label }, options),
      (value): value is PolicyCredential => isPolicyCredential(value) && value.credentialId === credentialId,
      "credential rename receipt"),
    startPolicyCredentialRevocation: (credentialId: string, operationId: string, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, `/webauthn/credentials/${encodeURIComponent(credentialId)}/revocation-challenges`,
        "POST", { operationId }, options), isWebAuthnCeremony, "credential revocation challenge"),
    finishPolicyCredentialRevocation: (credentialId: string, command: unknown, options?: RequestOptions) => policyCommand(request,
      `/webauthn/credentials/${encodeURIComponent(credentialId)}/revoke`, "POST", command, options),
    protectedPolicyCredentialRevocation: (credentialId: string, command: unknown, options?: RequestOptions) => policyCommand(request,
      `/webauthn/credentials/${encodeURIComponent(credentialId)}/protected-revoke`, "POST", command, options),
    requestPolicyCredentialGrant: (command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, "/webauthn/enrollment-grants", "POST", command, options),
      isCredentialGrantRequestSummary, "credential grant request receipt"),
    listMyPolicyCredentialGrants: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/model-policies/webauthn/enrollment-grants/mine", options),
      isListOf(isCredentialGrantView), "my credential grants"),
    claimPolicyCredentialGrant: (grantId: string, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, `/webauthn/enrollment-grants/${encodeURIComponent(grantId)}/claim`, "POST", {}, options),
      (value) => isIssuedCredentialGrant(value, grantId), "claimed credential grant"),
    getPolicyCredentialGrantReview: (grantId: string, options?: RequestOptions) => requirePolicySecurityResponse(
      request(`/api/v1/governance/model-policies/webauthn/enrollment-grants/${encodeURIComponent(grantId)}/review`, options),
      (value) => isCredentialGrantReview(value, grantId), "credential grant review"),
    getPolicyCredentialGrantStatus: (grantId: string, options?: RequestOptions) => requirePolicySecurityResponse(
      request(`/api/v1/governance/model-policies/webauthn/enrollment-grants/${encodeURIComponent(grantId)}/status`, options),
      (value) => isCredentialGrantStatus(value, grantId), "credential grant status"),
    revokePolicyCredentialGrant: (grantId: string, command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, `/webauthn/enrollment-grants/${encodeURIComponent(grantId)}/revoke`, "POST", command, options),
      (value) => isCredentialGrantStatus(value, grantId), "credential grant revocation receipt"),
    findPolicyCredentialIncidentGrants: (actorId: string, afterId: string | null | undefined, options?: RequestOptions) => requirePolicySecurityResponse(
      request(`/api/v1/governance/model-policies/webauthn/enrollment-grants/incidents?actorId=${encodeURIComponent(actorId)}`
        + (afterId ? `&afterId=${encodeURIComponent(afterId)}` : ""), options),
      isCredentialGrantPage, "credential incident grant page"),
    startPolicyCredentialGrantReview: (grantId: string, intent: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, `/webauthn/enrollment-grants/${encodeURIComponent(grantId)}/review/challenges`, "POST", intent, options),
      isWebAuthnCeremony, "credential grant review challenge"),
    finishPolicyCredentialGrantReview: (grantId: string, command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, `/webauthn/enrollment-grants/${encodeURIComponent(grantId)}/review`, "POST", command, options),
      (value) => isCredentialGrantReviewResult(value, grantId), "credential grant review receipt"),
    bootstrapPolicyCredentialGrant: (grantId: string, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, `/webauthn/enrollment-grants/${encodeURIComponent(grantId)}/bootstrap-approval`, "POST", {}, options),
      (value) => isCredentialGrantReviewResult(value, grantId), "credential bootstrap approval receipt"),
    startPolicyCredentialRegistration: (grantToken: string, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, "/webauthn/registrations", "POST", { grantToken }, options),
      isWebAuthnCeremony, "credential registration challenge"),
    finishPolicyCredentialRegistration: (command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      policyCommand(request, "/webauthn/registrations/complete", "POST", command, options),
      isPolicyCredential, "credential registration receipt"),
    getPolicySecurityActor: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/policy-security/me", options), isPolicySecurityActor, "security actor"),
    getPolicySecurityOperations: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/policy-security/operations", options), isPolicySecurityOperations, "security operations diagnostics"),
    listAuditRecoveryObligations: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/audit/recovery", options), isListOf(isAuditRecoveryView), "audit recovery obligations"),
    listAuditRecoveryHistory: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/audit/recovery/history", options), isListOf(isAuditRecoveryHistory), "audit recovery history"),
    recoverAuditObligation: (kind: string, eventId: string, command: unknown, options: RequestOptions = {}) => requirePolicySecurityResponse(
      request(`/api/v1/governance/audit/commitments/${encodeURIComponent(kind)}/${encodeURIComponent(eventId)}/recovery`,
        { ...options, method: "POST", body: JSON.stringify(command) }),
      (value): value is AuditRecoveryReceipt => isAuditRecoveryView(value) && isAuditRecoveryReceipt(value)
        && value.eventKind === kind && value.eventId === eventId
        && isPlainObject(command) && value.operationId === command.operationId, "audit recovery receipt"),
    getPolicyTrustRegistries: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/policy-trust/registries", options), isListOf(isPolicyTrustRegistryView), "trust registry list"),
    listPolicyTrustChanges: (options?: RequestOptions) => requirePolicySecurityResponse(
      request("/api/v1/governance/policy-trust/requests", options), isListOf(isPolicyTrustChange), "trust change list"),
    getPolicyTrustChangeAudit: (id: string, options?: RequestOptions) => requirePolicySecurityResponse(
      request(`/api/v1/governance/policy-trust/requests/${encodeURIComponent(id)}/audit`, options),
      (value) => Array.isArray(value) && value.every((event: unknown) => isPolicyTrustAuditEvent(event, id)), "trust change audit"),
    getPolicyTrustDeployment: (id: string, options?: RequestOptions) => requirePolicySecurityResponse(
      request(`/api/v1/governance/policy-trust/requests/${encodeURIComponent(id)}/deployment`, options),
      (value) => isPolicyTrustDeployment(value, id), "trust deployment view"),
    getPolicyTrustCandidate: (id: string, options?: RequestOptions) => requirePolicySecurityResponse(
      request(`/api/v1/governance/policy-trust/requests/${encodeURIComponent(id)}/candidate`, options),
      (value) => isPolicyTrustCandidate(value, id), "trust candidate"),
    previewPolicyTrustChange: (intent: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      trustCommand(request, "/requests/preview", intent, options), isPolicyTrustCandidate, "trust candidate preview"),
    startPolicyTrustChange: (command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      trustCommand(request, "/requests/challenges", command, options), isWebAuthnCeremony, "trust change challenge"),
    finishPolicyTrustChange: (command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      trustCommand(request, "/requests", command, options), isPolicyTrustChange, "trust change receipt"),
    startPolicyTrustReview: (id: string, command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      trustCommand(request, `/requests/${encodeURIComponent(id)}/reviews/challenges`, command, options),
      isWebAuthnCeremony, "trust review challenge"),
    finishPolicyTrustReview: (id: string, command: unknown, options?: RequestOptions) => requirePolicySecurityResponse(
      trustCommand(request, `/requests/${encodeURIComponent(id)}/reviews`, command, options),
      (value) => isPolicyTrustChange(value, id), "trust review receipt"),
    listGovernanceAdvisories: (requestParams?: AdvisoryFilters, requestOptions?: SignalOptions) => listGovernanceAdvisoriesWithRequest(request, requestParams, requestOptions),
    getGovernanceAdvisoryAnalytics: (requestParams?: AnalyticsFilters, requestOptions?: SignalOptions) => getGovernanceAdvisoryAnalyticsWithRequest(request, requestParams, requestOptions),
    getGovernanceAdvisoryAudit: (eventId: string, requestOptions?: RequestOptions) => request(`/governance/advisories/${encodeURIComponent(eventId)}/audit`, requestOptions),
    recordGovernanceAdvisoryAudit: (eventId: string, audit: unknown, requestOptions: RequestOptions = {}) => request(`/governance/advisories/${encodeURIComponent(eventId)}/audit`, {
      ...requestOptions,
      method: "POST",
      body: JSON.stringify(audit)
    }),
    getAlert: (alertId: string, requestOptions?: RequestOptions) => request(`/api/v1/alerts/${encodeURIComponent(alertId)}`, requestOptions),
    getAssistantSummary: (alertId: string, requestOptions?: RequestOptions) => request(`/api/v1/alerts/${encodeURIComponent(alertId)}/assistant-summary`, requestOptions),
    getFraudCase: (caseId: string, requestOptions?: RequestOptions) => request(`/api/v1/fraud-cases/${encodeURIComponent(caseId)}`, requestOptions),
    getFraudCaseEvidenceSummary: (caseId: string, requestOptions?: SignalOptions) => request(
      `/api/v1/fraud-cases/${encodeURIComponent(caseId)}/evidence-summary`,
      evidenceSummaryRequestOptions(requestOptions)
    ),
    getFraudCaseEvidenceTimeline: (caseId: string, requestOptions?: SignalOptions) => request(
      `/api/v1/fraud-cases/${encodeURIComponent(caseId)}/evidence-timeline`,
      evidenceTimelineRequestOptions(requestOptions)
    ),
    getEngineIntelligence: (transactionId: string, requestOptions?: SignalOptions) => getEngineIntelligenceWithRequest(request, transactionId, requestOptions),
    submitEngineIntelligenceFeedback: (transactionId: string, feedback: unknown, requestOptions?: WriteOptions) =>
      submitEngineIntelligenceFeedbackWithRequest(request, transactionId, feedback, requestOptions),
    updateFraudCase: (caseId: string, decision: unknown, { idempotencyKey, signal }: WriteOptions = {}) => request(`/api/v1/fraud-cases/${encodeURIComponent(caseId)}`, {
      method: "PATCH",
      signal,
      headers: idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {},
      body: JSON.stringify(decision)
    }),
    submitAnalystDecision: (alertId: string, decision: unknown, { idempotencyKey, signal }: WriteOptions = {}) => request(`/api/v1/alerts/${encodeURIComponent(alertId)}/decision`, {
      method: "POST",
      signal,
      headers: idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {},
      body: JSON.stringify(decision)
    })
  });
}

function policyQueryEntries(params: PolicyQuery, omitEmpty = false): [string, string][] {
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && (!omitEmpty || value !== "")) {
      entries.push([key, String(value)]);
    }
  }
  return entries;
}

function policyProposalPath(id: string) {
  return `/api/v1/governance/model-policies/${encodeURIComponent(id)}`;
}

function policyCommand(request: Request, suffix: string, method: "POST" | "PUT", command: unknown, options: RequestOptions = {}) {
  return request(`/api/v1/governance/model-policies${suffix}`, {
    ...options,
    method,
    body: JSON.stringify(command)
  });
}

function policyPublicationRecoveryCommand(
  request: Request, id: string, suffix: "" | "/reconcile", command: PolicyOperation,
  { draftSha256, publicationRequestId, ...options }: PolicyPublicationOptions = {}
) {
  const response = policyCommand(request, `/${encodeURIComponent(id)}/publication/recovery${suffix}`, "POST", command, options);
  return requirePolicyRead(response, (value) => isPolicyPublicationRecovery(value, id, { draftSha256, publicationRequestId }),
    "publication operation receipt");
}

function trustCommand(request: Request, suffix: string, command: unknown, options: RequestOptions = {}) {
  return request(`/api/v1/governance/policy-trust${suffix}`, {
    ...options, method: "POST", body: JSON.stringify(command)
  });
}

function listAlertsWithRequest(request: Request, { page = 0, size = 10 }: PageFilters = {}, { signal }: SignalOptions = {}) {
  const params = new URLSearchParams({
    page: String(page),
    size: String(size)
  });
  return request(`/api/v1/alerts?${params.toString()}`, { signal });
}

function listFraudCaseWorkQueueWithRequest(request: Request, {
  size = 20,
  cursor,
  status,
  priority,
  riskLevel,
  assignee,
  assignedInvestigatorId,
  createdFrom,
  createdTo,
  updatedFrom,
  updatedTo,
  linkedAlertId,
  sort = "createdAt,desc"
}: FraudCaseFilters = {}, { signal }: SignalOptions = {}) {
  const params = new URLSearchParams();
  params.set("size", String(Math.min(Math.max(Number(size) || 20, 1), 100)));
  appendOptionalParam(params, "cursor", cursor);
  appendOptionalParam(params, "status", status);
  appendOptionalParam(params, "priority", priority);
  appendOptionalParam(params, "riskLevel", riskLevel);
  appendOptionalParam(params, "assignee", assignee);
  appendOptionalParam(params, "assignedInvestigatorId", assignedInvestigatorId);
  appendOptionalParam(params, "createdFrom", toUtcInstantParam(createdFrom));
  appendOptionalParam(params, "createdTo", toUtcInstantParam(createdTo));
  appendOptionalParam(params, "updatedFrom", toUtcInstantParam(updatedFrom));
  appendOptionalParam(params, "updatedTo", toUtcInstantParam(updatedTo));
  appendOptionalParam(params, "linkedAlertId", linkedAlertId);
  params.set("sort", sort || "createdAt,desc");

  return request(`/api/v1/fraud-cases/work-queue?${params.toString()}`, { signal });
}

function listScoredTransactionsWithRequest(request: Request, { page = 0, size = 25, query, riskLevel, status, classification }: ScoredTransactionFilters = {}, { signal }: SignalOptions = {}) {
  const params = new URLSearchParams({
    page: String(Math.min(Math.max(Number(page) || 0, 0), 1000)),
    size: String(Math.min(Math.max(Number(size) || 25, 1), 100))
  });
  appendOptionalParam(params, "query", query);
  appendOptionalParam(params, "riskLevel", riskLevel);
  appendOptionalParam(params, "classification", classification || status);
  return request(`/api/v1/transactions/scored?${params.toString()}`, { signal });
}

function getScoredTransactionDetailWithRequest(request: Request, transactionId: string, requestOptions: SignalOptions = {}) {
  const normalizedTransactionId = normalizeEngineIntelligenceTransactionId(transactionId);
  if (!isValidEngineIntelligenceTransactionId(normalizedTransactionId)) {
    return Promise.reject(new ApiError({
      status: 400,
      error: "INVALID_TRANSACTION_ID",
      message: "Invalid scored transaction identifier."
    }));
  }
  return request(
    `/api/v1/transactions/scored/${encodeURIComponent(normalizedTransactionId)}`,
    scoredTransactionDetailRequestOptions(requestOptions)
  );
}

function scoredTransactionDetailRequestOptions({ signal }: SignalOptions = {}) {
  return {
    ...(signal ? { signal } : {})
  };
}

function getFraudFeedbackWithRequest(request: Request, transactionId: string, requestOptions: SignalOptions = {}) {
  const normalizedTransactionId = normalizeEngineIntelligenceTransactionId(transactionId);
  if (!isValidEngineIntelligenceTransactionId(normalizedTransactionId)) {
    return Promise.reject(new ApiError({
      status: 400,
      error: "INVALID_TRANSACTION_ID",
      message: "Invalid scored transaction identifier."
    }));
  }
  return request(
    `/api/v1/transactions/scored/${encodeURIComponent(normalizedTransactionId)}/feedback`,
    scoredTransactionDetailRequestOptions(requestOptions)
  );
}

function createFraudFeedbackWithRequest(request: Request, transactionId: string, feedback: unknown, { signal }: SignalOptions = {}) {
  const normalizedTransactionId = normalizeEngineIntelligenceTransactionId(transactionId);
  if (!isValidEngineIntelligenceTransactionId(normalizedTransactionId)) {
    return Promise.reject(new ApiError({
      status: 400,
      error: "INVALID_TRANSACTION_ID",
      message: "Invalid scored transaction identifier."
    }));
  }
  const validation = validateFraudFeedbackRequest(feedback);
  if (!validation.valid) {
    return Promise.reject(new ApiError({
      status: 400,
      error: validation.reason,
      message: "Feedback request is invalid."
    }));
  }
  return request(`/api/v1/transactions/scored/${encodeURIComponent(normalizedTransactionId)}/feedback`, {
    method: "POST",
    signal,
    body: JSON.stringify(validation.request)
  });
}

function listSuspiciousTransactionsWithRequest(request: Request, {
  size = 20,
  cursor,
  status,
  riskLevel,
  customerId,
  linkedAlertId,
  detectedFrom,
  detectedTo
}: SuspiciousTransactionFilters = {}, { signal }: SignalOptions = {}) {
  const params = new URLSearchParams();
  params.set("size", String(Math.min(Math.max(Number(size) || 20, 1), 100)));
  appendOptionalParam(params, "cursor", cursor);
  appendOptionalParam(params, "status", status);
  appendOptionalParam(params, "riskLevel", riskLevel);
  appendOptionalParam(params, "customerId", customerId);
  appendOptionalParam(params, "linkedAlertId", linkedAlertId);
  appendOptionalParam(params, "detectedFrom", toUtcInstantParam(detectedFrom));
  appendOptionalParam(params, "detectedTo", toUtcInstantParam(detectedTo));
  return request(`/internal/suspicious-transactions?${params.toString()}`, { signal });
}

function linkedAlertContextRequestOptions({ signal }: SignalOptions = {}) {
  return {
    ...(signal ? { signal } : {})
  };
}

function evidenceSummaryRequestOptions({ signal }: SignalOptions = {}) {
  return {
    ...(signal ? { signal } : {})
  };
}

function evidenceTimelineRequestOptions({ signal }: SignalOptions = {}) {
  return {
    ...(signal ? { signal } : {})
  };
}

async function shadowPerformanceSummaryRequest(request: Request, { signal }: SignalOptions = {}) {
  const response = await request("/api/v2/governance/shadow-performance/summary/current", {
    ...(signal ? { signal } : {})
  });
  if (!isValidShadowPerformanceSummary(response)) {
    return Object.freeze({ state: "invalid-response" });
  }
  return response;
}

async function promotionReviewReadinessReportRequest(request: Request, { signal }: SignalOptions = {}) {
  const response = await request("/api/v1/governance/promotion-review-readiness/current", {
    ...(signal ? { signal } : {})
  });
  if (!isValidPromotionReviewReadinessReport(response)) {
    return Object.freeze({ state: "invalid-response" });
  }
  return response;
}

async function modelCardRequest(request: Request, { signal }: SignalOptions = {}) {
  const response = await request("/api/v1/governance/model-card/current", {
    ...(signal ? { signal } : {})
  });
  if (!isValidModelCard(response)) {
    return Object.freeze({ state: "invalid-response" });
  }
  return response;
}

async function exactModelShadowPerformanceRequest(request: Request, selector: ModelEvidenceSelector, { signal }: SignalOptions = {}) {
  const requested: ModelEvidenceSelector = {
    modelName: String(selector?.modelName || "").trim(),
    modelVersion: String(selector?.modelVersion || "").trim(),
    featureContractVersion: String(selector?.featureContractVersion || "").trim(),
    modelArtifactSha256: String(selector?.modelArtifactSha256 || "").trim(),
    fromInclusive: String(selector?.fromInclusive || "").trim(),
    toInclusive: String(selector?.toInclusive || "").trim()
  };
  const params = new URLSearchParams();
  for (const field of ["modelName", "modelVersion", "featureContractVersion", "modelArtifactSha256"] as const) {
    const value = requested[field];
    if (!value) throw new TypeError(`${field} is required`);
    params.set(field, value);
  }
  for (const field of ["fromInclusive", "toInclusive"] as const) {
    const value = requested[field];
    if (value) params.set(field, value);
  }
  const response = await request(`/api/v1/governance/model-shadow-performance?${params.toString()}`, {
    ...(signal ? { signal } : {})
  });
  if (!isValidExactModelShadowPerformance(response) || !matchesExactModelShadowPerformance(response, requested)) {
    return Object.freeze({ state: "invalid-response" });
  }
  return response;
}

async function requirePolicyRead<T>(
  request: Promise<unknown>, validate: (value: unknown) => value is T, payload: string
): Promise<T> {
  const response = await request;
  if (!validate(response)) {
    throw new Error(`The policy ${payload} response is malformed or belongs to a different selection.`);
  }
  return response;
}

async function requireEmergencyResponse<T>(
  request: Promise<unknown>, validate: (value: unknown) => value is T, payload: string
): Promise<T> {
  const response = await request;
  if (!validate(response)) {
    throw new Error(`The ${payload} response is malformed or bound to a different emergency operation.`);
  }
  return response;
}

async function requirePolicySecurityResponse<T>(
  response: Promise<unknown>, validate: (value: unknown) => value is T, payload: string
): Promise<T> {
  const value = await response;
  if (!validate(value)) {
    throw new Error(`The policy-security ${payload} response is malformed or belongs to a different operation.`);
  }
  return value;
}

type OperationsAnalyticsResponse = OperationsTransactionAnalytics | OperationsAlertAnalytics
  | OperationsSuspiciousSignalAnalytics | OperationsFraudCaseLifecycleAnalytics;

function operationsAnalyticsRequest<T extends OperationsAnalyticsResponse>(
  request: Request,
  resource: "transactions" | "alerts" | "suspicious-signals",
  window: OperationsAnalyticsQuery,
  validate: (value: unknown) => value is T,
  label: string,
  requestOptions?: SignalOptions
): Promise<T> {
  if (!isValidOperationsAnalyticsQuery(window)) {
    throw new TypeError("The operations analytics window is invalid.");
  }
  const params = new URLSearchParams({
    from: window.from,
    to: window.to,
    bucketSeconds: String(window.bucketSeconds)
  });
  return requireOperationsAnalyticsResponse(
    request(`/api/v1/operations/analytics/${resource}?${params.toString()}`, requestOptions),
    validate,
    label
  );
}

async function requireOperationsAnalyticsResponse<T extends OperationsAnalyticsResponse>(
  response: Promise<unknown>,
  validate: (value: unknown) => value is T,
  label: string
): Promise<T> {
  const value = await response;
  if (!validate(value)) {
    throw new Error(`The ${label} response is malformed or outside the bounded analytics contract.`);
  }
  return value;
}

function isListOf<T>(validate: (value: unknown) => value is T) {
  return (value: unknown): value is T[] => Array.isArray(value) && value.length <= 10_000 && value.every(validate);
}

async function modelPromotionStateRequest(request: Request, selector: ModelPromotionSelector, { signal, historyLimit = 20 }: ModelPromotionStateOptions = {}) {
  const { params, requested } = modelPromotionParams(selector);
  params.set("historyLimit", String(Math.min(Math.max(Number(historyLimit) || 20, 1), 100)));
  const response = await request(`/api/v1/governance/model-promotion/state?${params.toString()}`, { signal });
  if (!isModelPromotionState(response, requested)) {
    throw new Error("The model promotion state response is malformed or belongs to a different selection.");
  }
  return response;
}

async function modelPromotionAssessmentRequest(request: Request, selector: ModelPromotionSelector, { signal }: SignalOptions = {}) {
  const { params, requested } = modelPromotionParams(selector, true);
  const response = await request(`/api/v1/governance/model-promotion/assessment?${params.toString()}`, { signal });
  if (!isModelPromotionAssessment(response, requested)) {
    throw new Error("The model promotion assessment response is malformed or belongs to a different selection.");
  }
  return response;
}

function modelPromotionCommandRequest(request: Request, suffix: string, command: unknown, { signal }: SignalOptions = {}) {
  return request(`/api/v1/governance/model-promotion${suffix}`, {
    method: "POST",
    signal,
    body: JSON.stringify(command)
  });
}

function modelPromotionParams(selector: ModelPromotionSelector, requiresWindow = false) {
  const requested: ModelPromotionSelector = {
    modelName: String(selector?.modelName || "").trim(),
    modelVersion: String(selector?.modelVersion || "").trim(),
    featureContractVersion: String(selector?.featureContractVersion || "").trim(),
    modelArtifactSha256: String(selector?.modelArtifactSha256 || "").trim(),
    environment: String(selector?.environment || "").trim(),
    intendedUse: String(selector?.intendedUse || "").trim(),
    fromInclusive: String(selector?.fromInclusive || "").trim(),
    toInclusive: String(selector?.toInclusive || "").trim()
  };
  const params = new URLSearchParams();
  for (const field of ["modelName", "modelVersion", "featureContractVersion", "modelArtifactSha256", "environment", "intendedUse"] as const) {
    const value = requested[field];
    if (!value) throw new TypeError(`${field} is required`);
    params.set(field, value);
  }
  if (requiresWindow) {
    for (const field of ["fromInclusive", "toInclusive"] as const) {
      const value = requested[field];
      if (!value) throw new TypeError(`${field} is required`);
      params.set(field, value);
    }
  }
  return { params, requested };
}

const ENGINE_INTELLIGENCE_TRANSACTION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const ENGINE_INTELLIGENCE_FEEDBACK_TYPES = new Set([
  "ENGINE_INTELLIGENCE_USEFULNESS",
  "ENGINE_DISAGREEMENT_REVIEW",
  "OPERATIONAL_STATUS_REVIEW",
  "MISSING_INTELLIGENCE_REVIEW"
]);
const ENGINE_INTELLIGENCE_FEEDBACK_USEFULNESS = new Set([
  "HELPFUL",
  "SOMEWHAT_HELPFUL",
  "NOT_HELPFUL",
  "NOT_SURE"
]);
const ENGINE_INTELLIGENCE_FEEDBACK_ACCURACY = new Set([
  "SIGNALS_LOOK_CORRECT",
  "SIGNALS_LOOK_PARTIALLY_CORRECT",
  "SIGNALS_LOOK_INCORRECT",
  "NOT_ENOUGH_INFORMATION",
  "OPERATIONAL_ISSUE_AFFECTED_REVIEW"
]);
const WARNING_CODES = new Set([
  "ENGINE_RESULT_LIMIT_APPLIED",
  "REASON_CODE_NULL_DROPPED",
  "REASON_CODE_BLANK_DROPPED",
  "REASON_CODE_UNSUPPORTED_DROPPED",
  "REASON_CODE_LIMIT_APPLIED",
  "EVIDENCE_LIMIT_APPLIED",
  "EVIDENCE_TEXT_TRUNCATED",
  "EVIDENCE_UNSAFE_DROPPED",
  "EVIDENCE_UNSUPPORTED_REASON_CODE_DROPPED",
  "CONTRIBUTION_LIMIT_APPLIED",
  "CONTRIBUTION_TEXT_TRUNCATED",
  "CONTRIBUTION_UNSAFE_DROPPED",
  "CONTRIBUTION_VALUE_DROPPED"
]);
const FORBIDDEN_ENGINE_INTELLIGENCE_TERMS = [
  "rawEvidence",
  "rawContribution",
  "featureSnapshot",
  "featureVector",
  "rawPayload",
  "payload",
  "endpoint",
  "token",
  "secret",
  "stacktrace",
  "exceptionMessage",
  "internalAggregation",
  "EngineIntelligenceProjection",
  "FraudEngine" + "AggregationResult",
  "NormalizedFraudEngine" + "Result",
  "Scoring" + "Context",
  "rawMlResponse",
  "platformVerdict",
  "finalDecision",
  "recommendedAction",
  "approve",
  "decline",
  "block",
  "winningEngine",
  "paymentAuthorization",
  "modelTrainingLabel",
  "groundTruth",
  "ruleUpdate"
];
const FORBIDDEN_COMPACT_ENGINE_INTELLIGENCE_TERMS = FORBIDDEN_ENGINE_INTELLIGENCE_TERMS
  .map((term) => compactEngineIntelligenceText(term));

async function getEngineIntelligenceWithRequest(request: Request, transactionId: string, requestOptions: SignalOptions = {}) {
  const normalizedTransactionId = normalizeEngineIntelligenceTransactionId(transactionId);
  if (!isValidEngineIntelligenceTransactionId(normalizedTransactionId)) {
    return Object.freeze({
      state: "not-found",
      available: false,
      transactionId: normalizedTransactionId
    });
  }
  try {
    const response = await request(
      `/api/v1/transactions/scored/${encodeURIComponent(normalizedTransactionId)}/engine-intelligence`,
      engineIntelligenceRequestOptions(requestOptions)
    );
    return normalizeEngineIntelligenceResponse(response, normalizedTransactionId);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    return engineIntelligenceFailureState(error, normalizedTransactionId);
  }
}

async function submitEngineIntelligenceFeedbackWithRequest(request: Request, transactionId: string, feedback: unknown, { idempotencyKey, signal }: WriteOptions = {}) {
  const normalizedTransactionId = normalizeEngineIntelligenceTransactionId(transactionId);
  const payload = normalizeEngineIntelligenceFeedbackPayload(feedback);
  if (!isValidEngineIntelligenceTransactionId(normalizedTransactionId) || !payload || typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
    return Object.freeze({ state: "validation-error" });
  }
  try {
    const response = await request(
      `/api/v1/transactions/scored/${encodeURIComponent(normalizedTransactionId)}/engine-intelligence/feedback`,
      {
        method: "POST",
        signal,
        headers: { "X-Idempotency-Key": idempotencyKey },
        body: JSON.stringify(payload)
      }
    );
    return normalizeEngineIntelligenceFeedbackResponse(response);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    return engineIntelligenceFeedbackFailureState(error);
  }
}

function normalizeEngineIntelligenceFeedbackPayload(feedback: unknown) {
  if (!engineIntelligenceContract.isPlainObject(feedback)) {
    return null;
  }
  const feedbackType = normalizedAllowedValue(feedback.feedbackType, ENGINE_INTELLIGENCE_FEEDBACK_TYPES);
  const usefulness = normalizedAllowedValue(feedback.usefulness, ENGINE_INTELLIGENCE_FEEDBACK_USEFULNESS);
  const accuracyAssessment = normalizedAllowedValue(feedback.accuracyAssessment, ENGINE_INTELLIGENCE_FEEDBACK_ACCURACY);
  if (!feedbackType || !usefulness || !accuracyAssessment || typeof feedback.engineIntelligenceAvailable !== "boolean") {
    return null;
  }
  const selectedReasonCodes = feedback.selectedReasonCodes === undefined
    ? []
    : normalizeReasonCodes(feedback.selectedReasonCodes);
  if (!selectedReasonCodes) {
    return null;
  }
  return Object.freeze({
    feedbackType,
    usefulness,
    accuracyAssessment,
    engineIntelligenceAvailable: feedback.engineIntelligenceAvailable,
    selectedReasonCodes
  });
}

function normalizeEngineIntelligenceFeedbackResponse(response: unknown) {
  if (!engineIntelligenceContract.isPlainObject(response)) {
    return Object.freeze({ state: "unavailable" });
  }
  if (response.operationStatus === "CREATED" || response.operationStatus === "EXISTING") {
    return Object.freeze({
      state: "saved",
      operationStatus: response.operationStatus,
      feedbackId: safeString(response.feedbackId),
      transactionId: safeString(response.transactionId)
    });
  }
  return Object.freeze({ state: "unavailable" });
}

function engineIntelligenceFeedbackFailureState(error: unknown) {
  if (error instanceof ApiError && (error.status === 400 || error.status === 422)) {
    return Object.freeze({ state: "validation-error" });
  }
  if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
    return Object.freeze({ state: "unauthorized" });
  }
  if (error instanceof ApiError && error.status === 404) {
    return Object.freeze({ state: "not-found" });
  }
  if (error instanceof ApiError && error.status === 409) {
    return Object.freeze({ state: "validation-error" });
  }
  return Object.freeze({ state: "unavailable" });
}

function engineIntelligenceRequestOptions({ signal }: SignalOptions = {}) {
  return {
    ...(signal ? { signal } : {}),
    maxResponseBytes: MAX_ENGINE_INTELLIGENCE_RESPONSE_BYTES
  };
}

function normalizeEngineIntelligenceResponse(response: unknown, fallbackTransactionId: string) {
  // This is the dedicated read-model endpoint. Its wire vocabulary intentionally differs from the
  // embedded public response: internal engine statuses are preserved after dedicated validation.
  if (!engineIntelligenceContract.isPlainObject(response)) {
    return unavailableEngineIntelligence(fallbackTransactionId);
  }
  if (!engineIntelligenceContract.hasOnlyKnownKeys(response, [
    "transactionId", "available", "reason", "generatedAt", "comparison", "engineCount",
    "diagnosticSignalCount", "warningCount", "engines", "diagnosticSignals", "warnings"
  ])) {
    return unavailableEngineIntelligence(fallbackTransactionId);
  }

  const transactionId = safeRenderableString(response.transactionId);
  if (!isValidEngineIntelligenceTransactionId(transactionId) || transactionId !== fallbackTransactionId) {
    return unavailableEngineIntelligence(fallbackTransactionId);
  }
  if (response.available === false && response.reason === "NOT_PROJECTED") {
    if (!engineIntelligenceContract.hasOnlyKeys(response, ["transactionId", "available", "reason"])) {
      return unavailableEngineIntelligence(transactionId);
    }
    return Object.freeze({
      state: "not-projected",
      available: false,
      transactionId,
      reason: "NOT_PROJECTED"
    });
  }

  if (!engineIntelligenceContract.isWithinEngineIntelligenceSerializedByteLimit({
    generatedAt: response.generatedAt,
    engines: response.engines,
    comparison: response.comparison,
    diagnosticSignals: response.diagnosticSignals,
    warnings: response.warnings
  })) {
    return unavailableEngineIntelligence(transactionId);
  }

  if (
    response.available !== true
    || Object.prototype.hasOwnProperty.call(response, "reason")
    || !engineIntelligenceContract.isCanonicalEngineIntelligenceTimestamp(response.generatedAt)
    || !Number.isInteger(response.engineCount)
    || response.engineCount !== engineIntelligenceContract.MAX_ENGINE_INTELLIGENCE_ENGINES
    || !Number.isInteger(response.diagnosticSignalCount)
    || !Number.isInteger(response.warningCount)
  ) {
    return unavailableEngineIntelligence(transactionId);
  }
  const comparisonResult = normalizeEngineComparison(response.comparison);
  if (!comparisonResult) {
    return unavailableEngineIntelligence(transactionId);
  }

  const engineResults = normalizeEngineResults(response.engines);
  const diagnosticSignalResults = normalizeDiagnosticSignals(response.diagnosticSignals);
  const warningResults = normalizeEngineWarnings(response.warnings);
  if (!engineResults || !diagnosticSignalResults || !warningResults) {
    return unavailableEngineIntelligence(transactionId);
  }
  const comparison = comparisonResult.normalized;
  const engines = engineResults.normalized;
  const diagnosticSignals = diagnosticSignalResults.normalized;
  const warnings = warningResults.normalized;
  if (response.diagnosticSignalCount !== diagnosticSignals.length || response.warningCount !== warnings.length) {
    return unavailableEngineIntelligence(transactionId);
  }
  if (!engineIntelligenceContract.isComparisonCoherent(comparisonResult.source, engineResults.source)
    || !engineIntelligenceContract.areDiagnosticSignalsCoherent(
      diagnosticSignalResults.source, engineResults.source
    )) {
    return unavailableEngineIntelligence(transactionId);
  }
  return Object.freeze({
    state: "available",
    available: true,
    transactionId,
    generatedAt: response.generatedAt,
    comparison,
    engineCount: engines.length,
    diagnosticSignalCount: diagnosticSignals.length,
    warningCount: warnings.length,
    engines: Object.freeze(engines),
    diagnosticSignals: Object.freeze(diagnosticSignals),
    warnings: Object.freeze(warnings)
  });
}

function engineIntelligenceFailureState(error: unknown, transactionId: string) {
  if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
    return Object.freeze({ state: "unauthorized", available: false, transactionId });
  }
  if (error instanceof ApiError && error.status === 404) {
    return Object.freeze({ state: "not-found", available: false, transactionId });
  }
  return unavailableEngineIntelligence(transactionId);
}

function unavailableEngineIntelligence(transactionId: string) {
  return Object.freeze({
    state: "unavailable",
    available: false,
    transactionId
  });
}

function normalizeEngineComparison(value: unknown): { normalized: EngineComparison; source: EngineComparison } | null {
  if (!engineIntelligenceContract.isComparisonShape(value)) {
    return null;
  }
  const normalized = engineIntelligenceContract.normalizeComparison(value);
  return normalized ? { normalized, source: value } : null;
}

function normalizeEngineResults(values: unknown) {
  if (!Array.isArray(values)) {
    return null;
  }
  if (values.length !== engineIntelligenceContract.MAX_ENGINE_INTELLIGENCE_ENGINES) {
    return null;
  }
  if (!engineIntelligenceContract.hasRequiredRulesMlEngineSet(values)) {
    return null;
  }
  const normalized = [];
  const source: DedicatedEngineResult[] = [];
  const entries: unknown[] = values;
  for (const value of entries) {
    if (!engineIntelligenceContract.isDedicatedEngineShape(value)) {
      return null;
    }
    const reasonCodes = normalizeReasonCodes(value.reasonCodes);
    if (!reasonCodes || !safeRenderableString(value.engineId)) {
      return null;
    }
    source.push(value);
    const normalizedEngine = {
      engineId: value.engineId,
      engineType: value.engineType,
      status: value.status,
      scoreBucket: value.scoreBucket,
      ...(value.riskLevel === undefined ? {} : { riskLevel: value.riskLevel }),
      reasonCodes: Object.freeze(reasonCodes),
      ...(value.modelIdentity ? { modelIdentity: Object.freeze({ ...value.modelIdentity }) } : {})
    };
    normalized.push(Object.freeze(normalizedEngine));
  }
  return { normalized, source };
}

function normalizeDiagnosticSignals(values: unknown) {
  if (!Array.isArray(values)) {
    return null;
  }
  if (values.length > engineIntelligenceContract.MAX_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNALS) {
    return null;
  }
  const normalized = [];
  const source: DedicatedEngineDiagnosticSignal[] = [];
  const entries: unknown[] = values;
  for (const value of entries) {
    if (!engineIntelligenceContract.isDedicatedDiagnosticSignalShape(value)) {
      return null;
    }
    const reasonCode = safeRenderableString(value.reasonCode);
    const reasonCodes = normalizeReasonCodes([reasonCode]);
    if (!reasonCodes || !safeRenderableString(value.engineId)) {
      return null;
    }
    source.push(value);
    normalized.push(Object.freeze({
      signalCategory: value.signalCategory,
      engineId: value.engineId,
      engineType: value.engineType,
      engineStatus: value.engineStatus,
      scoreBucket: value.scoreBucket,
      ...(value.riskLevel === undefined ? {} : { riskLevel: value.riskLevel }),
      reasonCodes: Object.freeze(reasonCodes)
    }));
  }
  return { normalized, source };
}

function normalizeEngineWarnings(values: unknown) {
  if (!Array.isArray(values)) {
    return null;
  }
  if (values.length > engineIntelligenceContract.MAX_ENGINE_INTELLIGENCE_WARNINGS) {
    return null;
  }
  const normalized = [];
  const source: EngineWarning[] = [];
  const entries: unknown[] = values;
  for (const value of entries) {
    if (!engineIntelligenceContract.isWarningShape(value, WARNING_CODES)) {
      return null;
    }
    source.push(value);
    normalized.push(Object.freeze({
      warningCode: value.warningCode,
      count: value.count
    }));
  }
  return { normalized, source };
}

function normalizeEngineIntelligenceTransactionId(transactionId: unknown) {
  return transactionId === null || transactionId === undefined ? "" : String(transactionId).trim();
}

function isValidEngineIntelligenceTransactionId(transactionId: string) {
  return ENGINE_INTELLIGENCE_TRANSACTION_ID_PATTERN.test(transactionId)
    && !containsForbiddenEngineIntelligenceTerm(transactionId);
}

function normalizedAllowedValue(value: unknown, allowedValues: ReadonlySet<string>) {
  const normalized = safeRenderableString(value);
  return normalized && allowedValues.has(normalized) ? normalized : "";
}

function normalizeReasonCodes(values: unknown) {
  if (!Array.isArray(values) || values.length > engineIntelligenceContract.MAX_ENGINE_INTELLIGENCE_REASON_CODES) {
    return null;
  }
  const normalized = [];
  const entries: unknown[] = values;
  for (const value of entries) {
    const reasonCode = safeRenderableString(value);
    if (!reasonCode) {
      return null;
    }
    normalized.push(reasonCode);
  }
  return normalized;
}

function safeRenderableString(value: unknown) {
  const normalized = safeString(value);
  return normalized && !containsForbiddenEngineIntelligenceTerm(normalized) ? normalized : "";
}

function safeString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function containsForbiddenEngineIntelligenceTerm(value: unknown) {
  const compact = compactEngineIntelligenceText(value);
  return FORBIDDEN_COMPACT_ENGINE_INTELLIGENCE_TERMS.some((term) => compact.includes(term));
}

function compactEngineIntelligenceText(value: unknown) {
  return String(value || "").replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

function listGovernanceAdvisoriesWithRequest(request: Request, { severity = "ALL", modelVersion = "", lifecycleStatus = "ALL", limit = 25 }: AdvisoryFilters = {}, { signal }: SignalOptions = {}) {
  const params = new URLSearchParams({
    limit: String(limit)
  });
  if (severity && severity !== "ALL") {
    params.set("severity", severity);
  }
  if (modelVersion && modelVersion.trim()) {
    params.set("model_version", modelVersion.trim());
  }
  if (lifecycleStatus && lifecycleStatus !== "ALL") {
    params.set("lifecycle_status", lifecycleStatus);
  }
  return request(`/governance/advisories?${params.toString()}`, { signal });
}

function getGovernanceAdvisoryAnalyticsWithRequest(request: Request, { windowDays = 7 }: AnalyticsFilters = {}, { signal }: SignalOptions = {}) {
  const params = new URLSearchParams({
    window_days: String(windowDays)
  });
  return request(`/governance/advisories/analytics?${params.toString()}`, { signal });
}

function appendOptionalParam(params: URLSearchParams, name: string, value: unknown) {
  if (value === undefined || value === null) {
    return;
  }
  const normalized = typeof value === "string" ? value.trim() : String(value);
  if (!normalized || normalized === "ALL") {
    return;
  }
  params.set(name, normalized);
}

export function toUtcInstantParam(value: unknown): string | null {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }
  const date = new Date(String(value).trim());
  if (Number.isNaN(date.getTime())) {
    throw new ApiError({
      status: 400,
      error: "INVALID_LOCAL_DATETIME",
      message: "Invalid local date filter."
    });
  }
  return date.toISOString();
}
