import { useCallback, useEffect, useRef, useState } from "react";
import { confirmPolicyAssertion, registerPolicyCredential } from "../governance/policyWebAuthn.js";
import { MODEL_POLICY_AUTHORITIES as POLICY } from "../auth/modelPolicyAuthorities.js";
import { isPlainObject } from "../governance/modelEvaluationGovernanceValidation.js";
import { isCredentialGrantStatus, isPolicyTrustChange } from "../governance/policySecurityContracts.js";
import type { createAlertsApiClient } from "../api/alertsApi.js";
import type {
  AuditRecoveryHistory, AuditRecoveryView, CredentialGrantReview, CredentialGrantReviewResult,
  CredentialGrantStatus, CredentialGrantView, GrantPurpose, IncidentGrantPage, PolicyCredential, PolicyTrustEntry,
  PolicyCredentialSecurityEvent, PolicySecurityActor, PolicySecurityOperations, PolicyTrustAuditEvent,
  PolicyTrustCandidate, PolicyTrustChange, PolicyTrustIntent, PolicyTrustRegistryView,
  PolicyTrustDeployment
} from "../governance/policySecurityContracts.js";

type ApiClient = ReturnType<typeof createAlertsApiClient>;
type GrantDecision = "APPROVE" | "REJECT";
type PolicySecurityPending = {
  operationId: string;
  actorId: string;
  label: string;
} & (
  | { kind: "credentialRevoke"; credentialId: string }
  | { kind: "grantRevoke"; requestId: string }
  | { kind: "grantReview"; requestId: string; decision: GrantDecision }
  | { kind: "trustRequest"; candidateSha256: string }
  | { kind: "trustReview"; requestId: string; decision: GrantDecision }
);
type PolicySecurityPendingSpec =
  | { kind: "credentialRevoke"; credentialId: string }
  | { kind: "grantRevoke"; requestId: string }
  | { kind: "grantReview"; requestId: string; decision: GrantDecision }
  | { kind: "trustRequest"; candidateSha256: string }
  | { kind: "trustReview"; requestId: string; decision: GrantDecision };
type AuditRecoveryPending = {
  actorId: string;
  outboxId: string;
  eventKind: string;
  eventId: string;
  operationId: string;
  reason: string;
  action: "RECONCILE" | "RETRY";
};
type PolicyTrustForm = Omit<PolicyTrustIntent,
  "roles" | "keyId" | "publicKeySha256" | "publicKeySpkiBase64" | "requestedGeneration"
  | "candidateRegistrySha256" | "targetIssuer" | "targetSubject"
  | "displayName" | "validFrom" | "validUntil" | "replacesKeyId" | "retireAt"> & {
    roles: string;
    keyId: string;
    publicKeySha256: string;
    publicKeySpkiBase64: string;
    targetIssuer: string;
    targetSubject: string;
    displayName: string;
    validFrom: string;
    validUntil: string;
    replacesKeyId: string;
    retireAt: string;
  };
type GrantForm = { targetIssuer: string; targetSubject: string; purpose: GrantPurpose; caseReference: string };
type TrustTextField = "targetIdentity" | "roles" | "caseReference" | "targetIssuer" | "targetSubject"
  | "displayName" | "keyId" | "publicKeySha256" | "publicKeySpkiBase64" | "validFrom"
  | "validUntil" | "replacesKeyId" | "retireAt";

const blankIntent = {
  registry: "ONLINE_ACTORS", action: "GRANT", targetIdentity: "", keyId: "",
  publicKeySha256: "", publicKeySpkiBase64: "", roles: "POLICY_APPROVER",
  environment: "TEST", intendedUse: "FRAUD_RISK_SCORING",
  caseReference: "", targetIssuer: "", targetSubject: "", displayName: "",
  validFrom: "", validUntil: "", replacesKeyId: "", retireAt: ""
} satisfies PolicyTrustForm;
const id = () => crypto.randomUUID();
const GRANT_PURPOSE_OPTIONS = [
  "FIRST", "ADDITIONAL", "LOST_DEVICE_RECOVERY", "COMPROMISE_RECOVERY", "LOST_DEVICE_REVOCATION", "COMPROMISE_REVOCATION"
] as const satisfies readonly GrantPurpose[];
const TRUST_REGISTRIES = ["ONLINE_ACTORS", "APPROVAL_KEYS", "ISSUER_KEYS"] as const;
const TRUST_ACTIONS = ["GRANT", "ADD", "ROTATE", "RETIRE", "REVOKE"] as const;
const TRUST_ENVIRONMENTS = ["DEVELOPMENT", "TEST", "PRODUCTION"] as const;
const can = (actor: PolicySecurityActor | null, authority: string): boolean => actor?.authorities.includes(authority) ?? false;
const explain = (error: unknown): string => error instanceof Error ? error.message : "The security operation could not be completed.";
function isGrantPurpose(value: string): value is GrantPurpose {
  return GRANT_PURPOSE_OPTIONS.some((purpose) => purpose === value);
}
function isTrustRegistry(value: string): value is PolicyTrustIntent["registry"] {
  return TRUST_REGISTRIES.some((registry) => registry === value);
}
function isTrustAction(value: string): value is PolicyTrustIntent["action"] {
  return TRUST_ACTIONS.some((action) => action === value);
}
function isTrustEnvironment(value: string): value is PolicyTrustIntent["environment"] {
  return TRUST_ENVIRONMENTS.some((environment) => environment === value);
}
const PENDING_KEY = "policy-security-pending-operation";
const AUDIT_RECOVERY_PENDING_KEY = "policy-audit-recovery-pending-operation";
const validOperationId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
function rememberSecurityPending(pending: PolicySecurityPending): void {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending)); }
  catch { /* The open view still retains the operation. */ }
}
function bindSecurityPending(
  operationId: string,
  actorId: string,
  label: string,
  spec: PolicySecurityPendingSpec
): PolicySecurityPending {
  switch (spec.kind) {
    case "credentialRevoke": return { operationId, actorId, label, kind: spec.kind, credentialId: spec.credentialId };
    case "grantRevoke": return { operationId, actorId, label, kind: spec.kind, requestId: spec.requestId };
    case "grantReview": return { operationId, actorId, label, kind: spec.kind, requestId: spec.requestId, decision: spec.decision };
    case "trustRequest": return { operationId, actorId, label, kind: spec.kind, candidateSha256: spec.candidateSha256 };
    case "trustReview": return { operationId, actorId, label, kind: spec.kind, requestId: spec.requestId, decision: spec.decision };
  }
}
function isSecurityPending(value: unknown, actorId: string): value is PolicySecurityPending {
  if (!isPlainObject(value) || value.actorId !== actorId || !validOperationId(value.operationId)
      || typeof value.label !== "string") return false;
  if (value.kind === "credentialRevoke") return typeof value.credentialId === "string";
  if (value.kind === "grantRevoke") return typeof value.requestId === "string";
  if (value.kind === "grantReview" || value.kind === "trustReview")
    return typeof value.requestId === "string" && (value.decision === "APPROVE" || value.decision === "REJECT");
  return value.kind === "trustRequest" && typeof value.candidateSha256 === "string";
}
function storedSecurityPending(actorId: string): PolicySecurityPending | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    return isSecurityPending(value, actorId) ? value : null;
  } catch { return null; }
}
function forgetSecurityPending(operationId: string): void {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    if (isPlainObject(value) && value.operationId === operationId)
      sessionStorage.removeItem(PENDING_KEY);
  } catch { /* Browser storage is optional. */ }
}
function isAuditRecoveryPending(value: unknown, actorId: string): value is AuditRecoveryPending {
  return isPlainObject(value) && value.actorId === actorId && validOperationId(value.operationId)
    && typeof value.outboxId === "string" && value.outboxId.length > 0 && value.outboxId.length <= 256
    && typeof value.eventKind === "string" && value.eventKind.length > 0
    && typeof value.eventId === "string" && value.eventId.length > 0
    && typeof value.reason === "string" && value.reason.trim().length > 0 && value.reason.length <= 500
    && (value.action === "RECONCILE" || value.action === "RETRY");
}
function storedAuditRecoveryPending(actorId: string): AuditRecoveryPending | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(AUDIT_RECOVERY_PENDING_KEY) || "null");
    return isAuditRecoveryPending(value, actorId) ? value : null;
  } catch { return null; }
}
function rememberAuditRecoveryPending(pending: AuditRecoveryPending): void {
  try { sessionStorage.setItem(AUDIT_RECOVERY_PENDING_KEY, JSON.stringify(pending)); }
  catch { /* Current view still retains the operation. */ }
}
function forgetAuditRecoveryPending(operationId: string): void {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(AUDIT_RECOVERY_PENDING_KEY) || "null");
    if (isPlainObject(value) && value.operationId === operationId)
      sessionStorage.removeItem(AUDIT_RECOVERY_PENDING_KEY);
  } catch { /* Browser storage is optional. */ }
}

type SecurityReceipt = PolicyCredentialSecurityEvent | CredentialGrantReview | CredentialGrantReviewResult
  | CredentialGrantStatus | PolicyTrustChange;
async function readSecurityReceipt(apiClient: ApiClient, pending: PolicySecurityPending): Promise<SecurityReceipt | null> {
  const { operationId, actorId } = pending;
  if (pending.kind === "credentialRevoke")
    return (await apiClient.listPolicyCredentialSecurityEvents()).find((event) =>
      event.id === `credential-revoke:${operationId}` && event.actorId === actorId
        && event.credentialId === pending.credentialId && event.action === "CREDENTIAL_REVOKED") ?? null;
  if (pending.kind === "grantReview") {
    const receipt = await apiClient.getPolicyCredentialGrantReview(pending.requestId);
    return receipt.reviewOperationId === operationId && receipt.reviewedBy === actorId
      && (pending.decision === "APPROVE" ? receipt.approved : receipt.rejected) ? receipt : null;
  }
  if (pending.kind === "grantRevoke") {
    const receipt = await apiClient.getPolicyCredentialGrantStatus(pending.requestId);
    return receipt.state === "REVOKED" && receipt.revocationOperationId === operationId
      && receipt.revokedBy === actorId ? receipt : null;
  }
  if (pending.kind === "trustRequest")
    return (await apiClient.listPolicyTrustChanges()).find((entry) =>
      entry.id === operationId && entry.requestedBy === actorId
        && entry.candidateSha256 === pending.candidateSha256) ?? null;
  if (pending.kind === "trustReview")
    return (await apiClient.listPolicyTrustChanges()).find((entry) =>
      entry.id === pending.requestId && entry.reviewedBy === actorId
        && entry.reviewProofId === `trust-review:${operationId}`
        && entry.status === (pending.decision === "APPROVE" ? "PENDING_OPERATOR_ACTION" : "REJECTED")) ?? null;
  return null;
}

export function PolicySecurityPage({ apiClient, enabled }: { apiClient: ApiClient; enabled: boolean }) {
  const [actor, setActor] = useState<PolicySecurityActor | null>(null);
  const [credentials, setCredentials] = useState<PolicyCredential[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [events, setEvents] = useState<PolicyCredentialSecurityEvent[]>([]);
  const [registries, setRegistries] = useState<PolicyTrustRegistryView[]>([]);
  const [changes, setChanges] = useState<PolicyTrustChange[]>([]);
  const [intent, setIntent] = useState<PolicyTrustForm>(blankIntent);
  const [grantToken, setGrantToken] = useState("");
  const [claimedPurpose, setClaimedPurpose] = useState<GrantPurpose | null>(null);
  const [myGrants, setMyGrants] = useState<CredentialGrantView[]>([]);
  const [grantReview, setGrantReview] = useState<CredentialGrantReview | null>(null);
  const [grant, setGrant] = useState<GrantForm>({ targetIssuer: "", targetSubject: "", purpose: "FIRST", caseReference: "" });
  const [approvalId, setApprovalId] = useState("");
  const [grantStatus, setGrantStatus] = useState<CredentialGrantStatus | null>(null);
  const [revocationReason, setRevocationReason] = useState("");
  const [revocationCase, setRevocationCase] = useState("");
  const [incidentActorId, setIncidentActorId] = useState("");
  const [incidentPage, setIncidentPage] = useState<IncidentGrantPage | null>(null);
  const [lostId, setLostId] = useState("");
  const [compromised, setCompromised] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [audit, setAudit] = useState<PolicyTrustAuditEvent[]>([]);
  const [deployment, setDeployment] = useState<PolicyTrustDeployment | null>(null);
  const [candidatePreview, setCandidatePreview] = useState<PolicyTrustCandidate | null>(null);
  const [previewedIntent, setPreviewedIntent] = useState("");
  const [reviewCandidate, setReviewCandidate] = useState<PolicyTrustCandidate | null>(null);
  const [operations, setOperations] = useState<PolicySecurityOperations | null>(null);
  const [auditRecovery, setAuditRecovery] = useState<AuditRecoveryView[]>([]);
  const [auditRecoveryHistory, setAuditRecoveryHistory] = useState<AuditRecoveryHistory[]>([]);
  const [auditRecoveryReasons, setAuditRecoveryReasons] = useState<Record<string, string>>({});
  const [auditRecoveryPending, setAuditRecoveryPending] = useState<AuditRecoveryPending | null>(null);
  const [uncertain, setUncertain] = useState<PolicySecurityPending | null>(null);

  function updateIntentText(field: TrustTextField, value: string): void {
    setIntent((current) => ({ ...current, [field]: value }));
  }

  const refresh = useCallback(async () => {
    const me = await apiClient.getPolicySecurityActor();
    const stored = storedSecurityPending(me.actorId);
    if (stored) setUncertain((current) => current || stored);
    const storedRecovery = storedAuditRecoveryPending(me.actorId);
    setAuditRecoveryPending(storedRecovery);
    setActor(me);
    const [devices, decisions, publicRegistries, requests, diagnostics, approvedGrants, recoveryQueue, recoveryHistory] = await Promise.all([
      can(me, POLICY.CREDENTIAL_ENROLL) ? apiClient.listPolicyCredentials() : [],
      can(me, POLICY.CREDENTIAL_ENROLL) ? apiClient.listPolicyCredentialSecurityEvents() : [],
      can(me, POLICY.TRUST_READ) ? apiClient.getPolicyTrustRegistries() : [],
      can(me, POLICY.TRUST_READ) ? apiClient.listPolicyTrustChanges() : [],
      can(me, POLICY.TRUST_READ) && can(me, POLICY.PRODUCTION)
        ? apiClient.getPolicySecurityOperations() : null,
      can(me, POLICY.CREDENTIAL_ENROLL) ? apiClient.listMyPolicyCredentialGrants() : [],
      can(me, POLICY.AUDIT_RECOVER) && can(me, POLICY.AUDIT_READ) && can(me, POLICY.PRODUCTION)
        ? apiClient.listAuditRecoveryObligations() : [],
      can(me, POLICY.AUDIT_RECOVER) && can(me, POLICY.AUDIT_READ) && can(me, POLICY.PRODUCTION)
        ? apiClient.listAuditRecoveryHistory() : []
    ]);
    setCredentials(devices);
    setEvents(decisions);
    setRegistries(publicRegistries);
    setChanges(requests);
    setOperations(diagnostics);
    setAuditRecovery(recoveryQueue);
    setAuditRecoveryHistory(recoveryHistory);
    setMyGrants(approvedGrants);
  }, [apiClient]);

  useEffect(() => {
    if (!enabled || !apiClient) return;
    let live = true;
    refresh().catch((failure) => { if (live) setError(explain(failure)); });
    return () => { live = false; };
  }, [apiClient, enabled, refresh]);

  useEffect(() => {
    setGrantToken("");
    setClaimedPurpose(null);
  }, [actor?.actorId]);

  async function run(operation: () => Promise<void>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      if (uncertain) throw new Error(`Resolve operation ${uncertain.operationId} before starting another security mutation.`);
      await operation();
      try { await refresh(); }
      catch { setError("Action response was received, but security state could not be refreshed. Refresh the view before proceeding."); }
    }
    catch (failure) { setError(explain(failure)); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function submitAuditRecovery(operation: AuditRecoveryPending): Promise<void> {
    setAuditRecoveryPending(operation);
    rememberAuditRecoveryPending(operation);
    await run(async () => {
      const receipt = await apiClient.recoverAuditObligation(operation.eventKind, operation.eventId, {
        operationId: operation.operationId, reason: operation.reason, action: operation.action
      });
      setAuditRecoveryPending(null);
      forgetAuditRecoveryPending(operation.operationId);
      setNotice(`Audit recovery ${operation.operationId}: ${receipt.classification}; local receipt ${receipt.localReceiptStatus}, integrity ${receipt.receiptIntegrityStatus}, referenced evidence ${receipt.referencedEvidenceStatus}, independent witness ${receipt.independentWitnessStatus}; SHA-256 ${receipt.receiptSha256}.`);
      setAuditRecoveryReasons((current) => ({ ...current, [operation.outboxId]: "" }));
    });
  }

  async function settleSigned(
    operationId: string,
    send: () => Promise<unknown>,
    receiptSpec: PolicySecurityPendingSpec,
    label: string
  ): Promise<unknown> {
    if (!actor) throw new Error("An authenticated actor is required for this security operation.");
    const pending = bindSecurityPending(operationId, actor.actorId, label, receiptSpec);
    try { return await send(); }
    catch (failure: unknown) {
      if (failure instanceof Error && "status" in failure && typeof failure.status === "number"
          && failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 429)
        throw failure;
      try {
        const receipt = await readSecurityReceipt(apiClient, pending);
        if (receipt) return receipt;
      } catch { /* The outcome remains uncertain. */ }
      setUncertain(pending);
      rememberSecurityPending(pending);
      throw new Error(`Outcome uncertain for ${label} operation ${operationId}. Check its durable receipt before a new action.`);
    }
  }

  async function checkUncertain(): Promise<void> {
    if (!uncertain || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError("");
    try {
      if (uncertain.actorId !== actor?.actorId)
        throw new Error("The signed-in actor changed; this receipt must be checked in its original session.");
      const receipt = await readSecurityReceipt(apiClient, uncertain);
      if (!receipt) throw new Error(`Operation ${uncertain.operationId} remains uncertain.`);
      setUncertain(null);
      forgetSecurityPending(uncertain.operationId);
      setNotice(`${uncertain.label} operation ${uncertain.operationId} has a durable receipt.`);
      await refresh();
    } catch (failure: unknown) { setError(explain(failure)); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function revoke(credential: PolicyCredential): Promise<void> {
    if (!window.confirm(`Revoke credential ${credential.label || credential.credentialId}?`)) return;
    await run(async () => {
      const operationId = id();
      const challenge = await apiClient.startPolicyCredentialRevocation(credential.credentialId, operationId);
      const responseJson = await confirmPolicyAssertion(challenge.optionsJson);
      await settleSigned(operationId,
        () => apiClient.finishPolicyCredentialRevocation(credential.credentialId,
          { operationId, challengeId: challenge.challengeId, responseJson }),
        { kind: "credentialRevoke", credentialId: credential.credentialId },
        "credential revocation");
      setNotice("Credential revoked. It can no longer sign new actions.");
    });
  }

  async function enrollWithToken(token: string): Promise<void> {
      if (!token) throw new Error("An independently approved enrollment grant is required.");
      const challenge = await apiClient.startPolicyCredentialRegistration(token);
      const responseJson = await registerPolicyCredential(challenge.optionsJson);
      await apiClient.finishPolicyCredentialRegistration({ challengeId: challenge.challengeId, responseJson, grantToken: token });
      setGrantToken(""); setClaimedPurpose(null); setNotice("Passkey enrolled.");
  }

  async function claimGrant(entry: CredentialGrantView): Promise<void> {
    await run(async () => {
      const issued = await apiClient.claimPolicyCredentialGrant(entry.requestId);
      setGrantToken(issued.token);
      setClaimedPurpose(entry.purpose);
      if (["FIRST", "ADDITIONAL", "LOST_DEVICE_RECOVERY", "COMPROMISE_RECOVERY"].includes(entry.purpose)) {
        await enrollWithToken(issued.token);
      } else {
        setNotice("Revocation authorization claimed. Enter the credential ID and complete revocation before expiry.");
      }
    });
  }

  async function reviewGrant(decision: GrantDecision): Promise<void> {
    await run(async () => {
      if (!grantReview || grantReview.approved || grantReview.rejected)
        throw new Error("Inspect an unreviewed exact grant first.");
      const fresh = await apiClient.getPolicyCredentialGrantReview(grantReview.requestId);
      if (JSON.stringify(fresh) !== JSON.stringify(grantReview))
        throw new Error("Grant request changed; inspect it again.");
      if (!window.confirm(`${decision} ${fresh.purpose} for ${fresh.targetIssuer} / ${fresh.targetSubject}, case ${fresh.caseReference}?`)) return;
      const intent = { operationId: id(), decision };
      const challenge = await apiClient.startPolicyCredentialGrantReview(fresh.requestId, intent);
      const responseJson = await confirmPolicyAssertion(challenge.optionsJson);
      await settleSigned(intent.operationId,
        () => apiClient.finishPolicyCredentialGrantReview(fresh.requestId,
          { intent, challengeId: challenge.challengeId, responseJson }),
        { kind: "grantReview", requestId: fresh.requestId, decision }, "credential grant review");
      setGrantReview(null);
      setNotice(`${decision} recorded. Only the target can claim the grant.`);
    });
  }

  function preparedIntent(): PolicyTrustIntent {
    const registry = registries.find((entry) => entry.registry === intent.registry);
    if (!registry || registry.status !== "READY" || registry.generation === null)
      throw new Error("Current public registry and generation are not ready.");
    return {
      ...intent, targetIdentity: intent.targetIdentity.trim(),
      keyId: intent.registry === "ONLINE_ACTORS" ? null : intent.keyId.trim(),
      publicKeySha256: intent.registry === "ONLINE_ACTORS" ? null : intent.publicKeySha256.trim(),
      publicKeySpkiBase64: intent.registry === "ONLINE_ACTORS" || !["ADD", "ROTATE"].includes(intent.action)
        ? null : intent.publicKeySpkiBase64.trim(),
      roles: intent.roles.split(",").map((role) => role.trim()).filter(Boolean),
      requestedGeneration: registry.generation + 1,
      candidateRegistrySha256: null,
      caseReference: intent.caseReference.trim(),
      targetIssuer: intent.registry === "ONLINE_ACTORS" ? intent.targetIssuer.trim() || null : null,
      targetSubject: intent.registry === "ONLINE_ACTORS" ? intent.targetSubject.trim() || null : null,
      displayName: intent.registry === "ONLINE_ACTORS" ? intent.displayName.trim() || null : null,
      validFrom: ["ADD", "ROTATE", "GRANT"].includes(intent.action) ? intent.validFrom.trim() : null,
      validUntil: ["ADD", "ROTATE", "GRANT"].includes(intent.action) ? intent.validUntil.trim() : null,
      replacesKeyId: intent.action === "ROTATE" ? intent.replacesKeyId.trim() : null,
      retireAt: ["RETIRE", "ROTATE"].includes(intent.action) ? intent.retireAt.trim() : null
    };
  }

  async function previewChange(): Promise<void> {
    await run(async () => {
      const candidate = preparedIntent();
      const preview = await apiClient.previewPolicyTrustChange(candidate);
      setCandidatePreview(preview);
      setPreviewedIntent(JSON.stringify(candidate));
    });
  }

  async function submitChange(): Promise<void> {
    await run(async () => {
      const candidate = preparedIntent();
      if (!candidatePreview || previewedIntent !== JSON.stringify(candidate)) {
        throw new Error("Preview the current exact registry diff before signing.");
      }
      if (!window.confirm(`Sign the displayed ${candidate.action} candidate ${candidatePreview.candidateSha256}? Approval will not activate it.`)) return;
      const boundCandidate = { ...candidate, candidateRegistrySha256: candidatePreview.candidateSha256 };
      const operationId = id();
      const challenge = await apiClient.startPolicyTrustChange({ operationId, intent: boundCandidate });
      const responseJson = await confirmPolicyAssertion(challenge.optionsJson);
      const result = await settleSigned(operationId,
        () => apiClient.finishPolicyTrustChange({ operationId, intent: boundCandidate,
          challengeId: challenge.challengeId, responseJson }),
        { kind: "trustRequest", candidateSha256: candidatePreview.candidateSha256 }, "trust change request");
      if (!isPolicyTrustChange(result)) throw new Error("Trust request receipt did not match the submitted operation.");
      setNotice(`Request ${result.id} is pending independent review; trust is unchanged.`);
      setCandidatePreview(null); setPreviewedIntent("");
    });
  }

  async function reviewChange(change: PolicyTrustChange, decision: GrantDecision): Promise<void> {
    await run(async () => {
      if (!reviewCandidate || reviewCandidate.requestId !== change.id
          || reviewCandidate.candidateSha256 !== change.candidateSha256) {
        throw new Error("Inspect the exact stored candidate diff before reviewing.");
      }
      const current = await apiClient.getPolicyTrustCandidate(change.id);
      if (current.candidateSha256 !== reviewCandidate.candidateSha256
          || current.requestStatus !== "PENDING_REVIEW") {
        throw new Error("Trust candidate changed or is no longer pending.");
      }
      if (!window.confirm(`${decision} the displayed exact candidate ${current.candidateSha256}? This does not activate trust.`)) return;
      const operationId = id();
      const challenge = await apiClient.startPolicyTrustReview(change.id, { operationId, decision });
      const responseJson = await confirmPolicyAssertion(challenge.optionsJson);
      const result = await settleSigned(operationId,
        () => apiClient.finishPolicyTrustReview(change.id,
          { decision, challengeId: challenge.challengeId, responseJson }),
        { kind: "trustReview", requestId: change.id, decision },
        "trust change review");
      if (!isPolicyTrustChange(result)) throw new Error("Trust review receipt did not match the submitted operation.");
      setNotice(`Change ${result.id}: ${result.status}. Deployment acknowledgement is still required.`);
      setReviewCandidate(null);
    });
  }

  if (!enabled) return <p>Security workspace access is unavailable.</p>;
  return <section className="policy-security-page">
    <header className="policySecurityHeader">
      <div><p className="eyebrow">Security operations</p><h2>Settings / Security &amp; Operations</h2>
        <p>Passkey, trust and audit controls remain separate. Approval is not deployment.</p>
        <span className="policySecurityContext">{actor ? "Principal context loaded" : "Principal context not loaded"}</span>
      </div>
      <button className="secondaryButton" type="button" disabled={busy}
        onClick={() => refresh().catch((failure) => setError(explain(failure)))}>Refresh security state</button>
    </header>
    <nav className="policySecurityNavigation" aria-label="Security workspace sections">
      {can(actor, POLICY.CREDENTIAL_ENROLL) && <a href="#security-passkeys">Passkeys and recovery</a>}
      {can(actor, POLICY.CREDENTIAL_ADMIN) && <a href="#security-credential-grants">Credential grants</a>}
      {can(actor, POLICY.TRUST_READ) && <>
        <a href="#security-trust-state">Trust registry</a>
        <a href="#security-trust-review">Trust request review</a>
      </>}
      {can(actor, POLICY.TRUST_REQUEST) && <a href="#security-trust-request">Request trust change</a>}
      <a href="#security-operations">Operations</a>
      {can(actor, POLICY.AUDIT_RECOVER) && can(actor, POLICY.AUDIT_READ) && can(actor, POLICY.PRODUCTION)
        && <a href="#security-audit-recovery">Audit recovery</a>}
    </nav>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {uncertain && <p role="status">Operation {uncertain.operationId} is unresolved. Its passkey assertion is not retained.
      <button type="button" disabled={busy} onClick={checkUncertain}>Check durable security receipt</button></p>}

    {can(actor, POLICY.CREDENTIAL_ENROLL) && <section id="security-passkeys" className="panel policySecuritySection"><h3>Security &amp; signing devices</h3>
      <ul>{credentials.map((device) => <li key={device.credentialId}>
        <code>{device.credentialId}</code> — {device.label || "Unlabeled passkey"} — {device.status || "ACTIVE"}
        {device.createdAt && <> — registered {new Date(device.createdAt).toLocaleString()}</>}
        <label>Passkey label <input value={labels[device.credentialId] ?? device.label ?? ""}
          onChange={(event) => setLabels({ ...labels, [device.credentialId]: event.target.value })} /></label>
        <button type="button" disabled={busy || !(labels[device.credentialId] ?? device.label ?? "").trim()}
          onClick={() => run(async () => {
            await apiClient.renamePolicyCredential(device.credentialId,
              labels[device.credentialId] ?? device.label ?? "");
            setLabels((current) => { const next = { ...current }; delete next[device.credentialId]; return next; });
            setNotice("Passkey label updated.");
          })}>Save label</button>
        {device.status === "ACTIVE" && <button type="button" disabled={busy} onClick={() => revoke(device)}>Revoke with passkey</button>}
      </li>)}</ul>
      <h4>Approved grants for this account</h4>
      <ul>{myGrants.map((entry) => <li key={entry.requestId}>
        {entry.purpose} / {entry.caseReference} / expires {entry.expiresAt}
        <button type="button" disabled={busy || entry.alreadyClaimed || !!grantToken} onClick={() => claimGrant(entry)}>
          {entry.purpose.endsWith("REVOCATION") ? "Claim for revocation" : "Claim and enroll passkey"}
        </button>
      </li>)}</ul>
      {grantToken && !claimedPurpose?.endsWith("REVOCATION") && <button type="button" disabled={busy} onClick={() => run(() => enrollWithToken(grantToken))}>
        Retry passkey enrollment with this claimed grant</button>}
      <h4>Lost-device or compromise recovery</h4>
      <p>A separate credential administrator must request and independently approve a short-lived grant.</p>
      <label>Credential ID <input value={lostId} onChange={(event) => setLostId(event.target.value)} /></label>
      <label><input type="checkbox" checked={compromised} onChange={(event) => setCompromised(event.target.checked)} /> Compromised (blocks historical reliance)</label>
      <button type="button" disabled={busy || !lostId || !grantToken} onClick={() => run(async () => {
        await apiClient.protectedPolicyCredentialRevocation(lostId,
          { grantToken, compromised });
        setGrantToken(""); setClaimedPurpose(null); setLostId(""); setNotice("Protected revocation completed.");
      })}>Revoke with recovery grant</button>
      <h4>Recent security decisions</h4>
      <ul>{events.map((event) => <li key={event.id}>{event.action} — {event.credentialId || "—"} — {event.occurredAt}</li>)}</ul>
    </section>}

    {can(actor, POLICY.CREDENTIAL_ADMIN) && <section id="security-credential-grants" className="panel policySecuritySection"><h3>Independent credential grants</h3>
      <label>OIDC issuer <input value={grant.targetIssuer} onChange={(e) => setGrant({ ...grant, targetIssuer: e.target.value })} /></label>
      <label>OIDC subject <input value={grant.targetSubject} onChange={(e) => setGrant({ ...grant, targetSubject: e.target.value })} /></label>
      <label>Purpose <select value={grant.purpose} onChange={(e) => {
        if (isGrantPurpose(e.target.value)) setGrant({ ...grant, purpose: e.target.value });
      }}>
        {GRANT_PURPOSE_OPTIONS.map((purpose) => <option key={purpose}>{purpose}</option>)}
      </select></label>
      <label>Case reference <input value={grant.caseReference} onChange={(e) => setGrant({ ...grant, caseReference: e.target.value })} /></label>
      <button type="button" disabled={busy} onClick={() => run(async () => {
        const result = await apiClient.requestPolicyCredentialGrant({ ...grant, operationId: id() });
        setApprovalId(result.requestId);
        setNotice(`Grant request ${result.requestId} needs a different credential administrator.`);
      })}>Request grant</button>
      <label>Request ID for independent approval <input value={approvalId} onChange={(e) => setApprovalId(e.target.value)} /></label>
      <button type="button" disabled={busy || !approvalId} onClick={() => run(async () => {
        setGrantReview(await apiClient.getPolicyCredentialGrantReview(approvalId));
      })}>Inspect grant request</button>
      {grantReview && <div><p>Request {grantReview.requestId}: {grantReview.purpose} for
        {" "}{grantReview.targetIssuer} / {grantReview.targetSubject}; requested by {grantReview.requestedBy};
        case {grantReview.caseReference}; expires {grantReview.expiresAt}.</p>
        <button type="button" disabled={busy || grantReview.approved || grantReview.rejected}
          onClick={() => reviewGrant("APPROVE")}>Approve with passkey</button>
        <button type="button" disabled={busy || grantReview.approved || grantReview.rejected}
          onClick={() => reviewGrant("REJECT")}>Reject with passkey</button>
        {grantReview.purpose === "FIRST" && !grantReview.approved && !grantReview.rejected &&
          <button type="button" disabled={busy} onClick={() => run(async () => {
            if (!window.confirm("Use an exact protected first-install authorization for this request?")) return;
            await apiClient.bootstrapPolicyCredentialGrant(grantReview.requestId);
            setGrantReview(null);
            setNotice("Protected first-install authorization consumed. The target can claim the grant.");
          })}>Approve with protected first-install authority</button>}
      </div>}
      <h4>Grant status and revocation</h4>
      <label>Grant ID <input value={approvalId} onChange={(e) => setApprovalId(e.target.value)} /></label>
      <button type="button" disabled={busy || !approvalId} onClick={() => run(async () => {
        setGrantStatus(await apiClient.getPolicyCredentialGrantStatus(approvalId));
      })}>Inspect status and audit</button>
      {grantStatus && <div>
        <p>{grantStatus.requestId}: {grantStatus.state} / {grantStatus.purpose};
          issuer {grantStatus.targetIssuer}; target {grantStatus.targetSubject}; expires {grantStatus.expiresAt}.</p>
        <p>Requester {grantStatus.requestedBy}; approver {grantStatus.approvedBy || "pending"};
          approval reference {grantStatus.approvalReference || "pending"}; case {grantStatus.caseReference}.</p>
        <p>Enrollment {grantStatus.consumedAt ? `committed at ${grantStatus.consumedAt} / credential ${grantStatus.credentialId}` : "not committed"}.
          {grantStatus.revokedAt && ` Revoked at ${grantStatus.revokedAt} by ${grantStatus.revokedBy}: ${grantStatus.revocationReason} / case ${grantStatus.revocationCaseReference}.`}</p>
        <h5>Grant audit</h5>
        <ol>{(grantStatus.history || []).map((event, index) => <li key={`${event.action}:${index}`}>
          {event.action} by {event.actorId} at {event.occurredAt}
          {event.reviewerActorId && ` / reviewer ${event.reviewerActorId}`}
          {event.reason && ` / ${event.reason}`}
        </li>)}</ol>
        {["REQUESTED", "APPROVED", "CLAIMED"].includes(grantStatus.state) && <>
          <label>Revocation reason <input value={revocationReason} onChange={(e) => setRevocationReason(e.target.value)} /></label>
          <label>Incident or administrative case <input value={revocationCase} onChange={(e) => setRevocationCase(e.target.value)} /></label>
          <button type="button" disabled={busy || !revocationReason.trim() || !revocationCase.trim()} onClick={() => run(async () => {
            const operationId = id();
            const result = await settleSigned(operationId,
              () => apiClient.revokePolicyCredentialGrant(grantStatus.requestId, {
                operationId, targetIssuer: grantStatus.targetIssuer, targetSubject: grantStatus.targetSubject,
                reason: revocationReason, caseReference: revocationCase, kind: "ADMINISTRATIVE"
              }), { kind: "grantRevoke", requestId: grantStatus.requestId }, "grant revocation");
            if (!isCredentialGrantStatus(result)) throw new Error("Grant revocation receipt did not match the request.");
            setGrantStatus(result); setNotice("Grant revoked.");
          })}>Revoke grant</button>
          {can(actor, POLICY.CREDENTIAL_INCIDENT_REVOKE) && <button type="button"
            disabled={busy || !revocationReason.trim() || !revocationCase.trim()} onClick={() => run(async () => {
              const operationId = id();
              const result = await settleSigned(operationId,
                () => apiClient.revokePolicyCredentialGrant(grantStatus.requestId, {
                  operationId, targetIssuer: grantStatus.targetIssuer, targetSubject: grantStatus.targetSubject,
                  reason: revocationReason, caseReference: revocationCase, kind: "SECURITY_INCIDENT"
                }), { kind: "grantRevoke", requestId: grantStatus.requestId }, "incident grant revocation");
              if (!isCredentialGrantStatus(result)) throw new Error("Incident grant receipt did not match the request.");
              setGrantStatus(result); setNotice("Incident grant revoked.");
            })}>Revoke for security incident</button>}
        </>}
      </div>}
      {can(actor, POLICY.CREDENTIAL_INCIDENT_REVOKE) && <div>
        <h4>Compromised actor grants</h4>
        <label>Exact actor ID <input value={incidentActorId} onChange={(e) => setIncidentActorId(e.target.value)} /></label>
        <button type="button" disabled={busy || !incidentActorId} onClick={() => run(async () => {
          setIncidentPage(await apiClient.findPolicyCredentialIncidentGrants(incidentActorId, null));
        })}>Find active grants</button>
        <ul>{(incidentPage?.grants || []).map((entry) => <li key={entry.requestId}>
          {entry.requestId}: {entry.state} / {entry.targetSubject} / expires {entry.expiresAt}
          <button type="button" disabled={busy} onClick={() => run(async () => {
            setApprovalId(entry.requestId);
            setGrantStatus(await apiClient.getPolicyCredentialGrantStatus(entry.requestId));
          })}>Inspect and revoke</button>
        </li>)}</ul>
        {incidentPage?.nextAfterId && <button type="button" disabled={busy} onClick={() => run(async () => {
          setIncidentPage(await apiClient.findPolicyCredentialIncidentGrants(incidentActorId, incidentPage.nextAfterId));
        })}>Next page</button>}
      </div>}
    </section>}

    {can(actor, POLICY.TRUST_READ) && <><section id="security-trust-state" className="panel policySecuritySection"><h3>Institutional mandates &amp; public trust</h3>
      <p>Registry values below are public metadata only. No signing or root private keys are available here.</p>
      {registries.map((registry) => <div key={registry.registry}>
        <h4>{registry.registry}: {registry.status}</h4>
        <p>Generation {registry.generation ?? "unknown"}; SHA-256 {registry.digestSha256 || "unknown"}; rollback floor {registry.rollbackFloor ?? "unknown"}</p>
        <ul>{(registry.entries || []).map((entry, index) => <li key={`${entry.identity}-${entry.keyId}-${index}`}>
          {entry.identity} {entry.keyId && ` / ${entry.keyId}`} — {entry.status} — {(entry.roles || []).join(", ")} — {entry.publicKeySha256 || ""}
        </li>)}</ul>
      </div>)}
      <p>These are reports from running instances, not proof of fleet activation or a complete instance inventory. Reconcile the deployment inventory separately.</p>
    </section>
      <section id="security-trust-review" className="panel policySecuritySection"><h3>Trust change requests</h3>
        <ul>{changes.map((change) => <li key={change.id}>
          {change.id}: {change.intent.registry} {change.intent.action} / {change.status} / generation {change.intent.requestedGeneration}
          <button type="button" disabled={busy} onClick={() => run(async () => { setAudit(await apiClient.getPolicyTrustChangeAudit(change.id)); })}>Audit</button>
          <button type="button" disabled={busy} onClick={() => run(async () => { setDeployment(await apiClient.getPolicyTrustDeployment(change.id)); })}>Deployment</button>
          <button type="button" disabled={busy} onClick={() => run(async () => {
            setReviewCandidate(await apiClient.getPolicyTrustCandidate(change.id));
          })}>Inspect candidate diff</button>
          {change.status === "PENDING_REVIEW" && can(actor, POLICY.TRUST_APPROVE) && change.requestedBy !== actor?.actorId && <>
            <button type="button" disabled={busy || reviewCandidate?.requestId !== change.id} onClick={() => reviewChange(change, "APPROVE")}>Approve displayed candidate with passkey</button>
            <button type="button" disabled={busy || reviewCandidate?.requestId !== change.id} onClick={() => reviewChange(change, "REJECT")}>Reject displayed candidate with passkey</button>
          </>}
        </li>)}</ul>
        {reviewCandidate && <TrustCandidateDiff candidate={reviewCandidate} />}
        {audit.length > 0 && <ol>{audit.map((entry) => <li key={entry.id}>{entry.action} by {entry.actorId} at {entry.occurredAt}</li>)}</ol>}
        {deployment && <div><h4>Deployment of {deployment.requestId}</h4>
          <p>Review: {deployment.requestStatus}; rollout: {deployment.rolloutState}; activation: {deployment.activationConfirmed ? "confirmed" : "not confirmed"}.</p>
          <p>Approved candidate: {deployment.registry}, generation {deployment.requestedGeneration}, digest {deployment.candidateRegistrySha256}; rollback floor {deployment.rollbackFloor}.</p>
          <p>File visible to this API instance: generation {deployment.configuredFileGeneration ?? "unknown"}, digest {deployment.configuredFileDigestSha256 || "unknown"}. This file view does not prove a running verifier reloaded it.</p>
          <p>Deployment ID: {deployment.deploymentId || "unknown"}; membership: {deployment.membershipEvidence || "unknown"}; evidence: {deployment.observationEvidence || "unverified heartbeat"}.</p>
          <p>A signed workload report proves possession of its configured reporting key. It does not independently attest the running process or confirm activation.</p>
          <p>consistent observed generation {deployment.consistentObservedGeneration ?? "unconfirmed"}; consistent observed digest {deployment.consistentObservedRegistrySha256 || "unconfirmed"}; mismatch reason: {deployment.mismatchReason || "none"}.</p>
          <p>Expected instances: {(deployment.expectedInstances || []).map((member) => `${member.role}/${member.instanceId}`).join(", ") || "unknown"}.</p>
          <p>Missing instances: {(deployment.missingInstances || []).map((member) => `${member.role}/${member.instanceId}`).join(", ") || "none"}; stale instances: {(deployment.staleInstances || []).map((member) => `${member.role}/${member.instanceId}`).join(", ") || "none"}; mismatched instances: {(deployment.mismatchedInstances || []).map((member) => `${member.role}/${member.instanceId}`).join(", ") || "none"}.</p>
          <p>Operator action: install the approved exact manifest on every expected instance, restart each process, check loaded trust and investigate missing, stale or mismatched reports. Approval alone does not activate trust.</p>
          {deployment.observationSetTruncated && <p>Observation list is truncated to the latest 100 records; consistency is not established.</p>}
          <ul>{(deployment.acknowledgements || []).map((ack, index) => <li key={`${ack.role}:${ack.instanceId}:${ack.processEpoch || index}`}>
            {ack.role} / {ack.instanceId}: generation {ack.generation}, digest {ack.digestSha256}, {ack.fresh ? "fresh" : "stale"}; process {ack.processEpoch || "unbound"}; {ack.reason || "unknown"}
          </li>)}</ul>
        </div>}
      </section></>}

    {can(actor, POLICY.TRUST_REQUEST) && <section id="security-trust-request" className="panel policySecuritySection"><h3>Request mandate or key change</h3>
      <p>Preview the complete server-built candidate before signing. Approval creates PENDING_OPERATOR_ACTION, not activation.</p>
      <label>Registry <select value={intent.registry} onChange={(e) => {
        if (isTrustRegistry(e.target.value)) setIntent({ ...intent, registry: e.target.value,
          action: e.target.value === "ONLINE_ACTORS" ? "GRANT" : "ADD" });
      }}>
        {TRUST_REGISTRIES.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Action <select value={intent.action} onChange={(e) => {
        if (isTrustAction(e.target.value)) setIntent({ ...intent, action: e.target.value });
      }}>
        {(intent.registry === "ONLINE_ACTORS" ? ["GRANT", "REVOKE"] as const : ["ADD", "ROTATE", "RETIRE", "REVOKE"] as const)
          .map((item) => <option key={item}>{item}</option>)}</select></label>
      {([["Target identity", "targetIdentity"], ["Roles (comma-separated)", "roles"],
        ["Case reference", "caseReference"]] as const).map(([label, field]) => <label key={field}>{label}
        <input value={intent[field]} onChange={(e) => updateIntentText(field, e.target.value)} /></label>)}
      {intent.registry === "ONLINE_ACTORS" && intent.action === "GRANT" && <>
        {([["OIDC issuer", "targetIssuer"], ["OIDC subject", "targetSubject"],
          ["Display name", "displayName"]] as const).map(([label, field]) => <label key={field}>{label}
          <input value={intent[field]} onChange={(e) => updateIntentText(field, e.target.value)} /></label>)}
      </>}
      {intent.registry !== "ONLINE_ACTORS" && <>{([["Key ID", "keyId"], ["Public key SHA-256", "publicKeySha256"]] as const).map(([label, field]) =>
        <label key={field}>{label}<input value={intent[field]} onChange={(e) => updateIntentText(field, e.target.value)} /></label>)}
        {["ADD", "ROTATE"].includes(intent.action) && <label>Public Ed25519 SPKI (base64)
          <input value={intent.publicKeySpkiBase64} onChange={(e) => updateIntentText("publicKeySpkiBase64", e.target.value)} /></label>}</>}
      {intent.action === "ROTATE" && <label>Existing key ID to rotate
        <input value={intent.replacesKeyId} onChange={(e) => updateIntentText("replacesKeyId", e.target.value)} /></label>}
      {["ADD", "ROTATE", "GRANT"].includes(intent.action) && ([["Effective from (UTC)", "validFrom"],
        ["Expires at (UTC)", "validUntil"]] as const).map(([label, field]) => <label key={field}>{label}
        <input value={intent[field]} onChange={(e) => updateIntentText(field, e.target.value)} /></label>)}
      {["RETIRE", "ROTATE"].includes(intent.action) && <label>Old key retirement cutoff (UTC)
        <input value={intent.retireAt} onChange={(e) => updateIntentText("retireAt", e.target.value)} /></label>}
      <label>Environment <select value={intent.environment} onChange={(e) => {
        if (isTrustEnvironment(e.target.value)) setIntent({ ...intent, environment: e.target.value });
      }}>
        {(can(actor, POLICY.PRODUCTION) ? TRUST_ENVIRONMENTS : ["DEVELOPMENT", "TEST"] as const).map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <button type="button" disabled={busy} onClick={previewChange}>Preview exact registry candidate</button>
      {candidatePreview && <TrustCandidateDiff candidate={{ ...candidatePreview,
        diff: candidatePreview.diff, requestStatus: "PREVIEW" }} />}
      <button type="button" disabled={busy || !candidatePreview} onClick={submitChange}>Sign displayed candidate with passkey</button>
    </section>}
    <section id="security-operations" className="panel policySecuritySection"><h3>Operations</h3>
      {operations ? <><p>Blocked publication jobs: {operations.blockedPublicationJobs ?? "unknown"}; signing worker: {operations.signingWorkerAvailability}; Mongo transaction capability: {operations.mongoTransactionReadiness}; OIDC/WebAuthn: {operations.oidcWebAuthnConfiguration}; trust instances: {operations.trustRegistryConsistency}.</p>
        <p>Observations are operational signals, not proof of protected deployment or complete instance inventory.</p></>
        : <p>Diagnostics require production trust-read mandate. Worker, Mongo, OIDC/WebAuthn and cross-instance consistency are UNKNOWN here.</p>}
    </section>
    {can(actor, POLICY.AUDIT_RECOVER) && can(actor, POLICY.AUDIT_READ) && can(actor, POLICY.PRODUCTION)
      && <section id="security-audit-recovery" className="panel policySecuritySection"><h3>Exhausted audit obligations</h3>
        <p>Recovery is available only when the immutable commitment verifies. A retry keeps the original event and request identity. Receipt SHA-256 checks local record integrity; it is not an external witness or WORM guarantee.</p>
        {auditRecoveryPending && !auditRecovery.some((item) => item.outboxId === auditRecoveryPending.outboxId)
          && <p role="status">Operation {auditRecoveryPending.operationId} may have completed. Replay its exact request to retrieve the durable receipt.
            <button type="button" disabled={busy} onClick={() => submitAuditRecovery(auditRecoveryPending)}>Replay pending recovery</button>
          </p>}
        {auditRecovery.length === 0 ? <p>No permanently blocked audit obligations.</p> : <ul>
          {auditRecovery.map((item) => <li key={item.outboxId}>
            {(() => {
              const pending = auditRecoveryPending?.outboxId === item.outboxId ? auditRecoveryPending : null;
              const reason = pending?.reason ?? auditRecoveryReasons[item.outboxId] ?? "";
              return <>
            <p>{item.eventKind} / {item.eventId} — {item.classification}; attempts {item.attemptCount}; recoveries {item.recoveryCount}.</p>
            <p>Receipt {item.localReceiptStatus}; receipt integrity {item.receiptIntegrityStatus}; referenced evidence {item.referencedEvidenceStatus}; independent witness {item.independentWitnessStatus}.</p>
            <p>Diagnostic: {item.diagnostic || "none"}; commitment {item.commitmentSha256 || "unavailable"}</p>
            {(pending || (item.eventKind !== null && item.eventId !== null
              && (item.action === "RECONCILE" || item.action === "RETRY"))) && <><label>Recovery reason <input
              disabled={!!pending}
              value={reason}
              onChange={(event) => setAuditRecoveryReasons((current) => ({ ...current, [item.outboxId]: event.target.value }))} /></label>
              <button type="button" disabled={busy || !reason.trim()}
                onClick={() => {
                  if (pending) {
                    void submitAuditRecovery(pending);
                    return;
                  }
                  if (!actor || item.eventKind === null || item.eventId === null
                      || (item.action !== "RECONCILE" && item.action !== "RETRY")) return;
                  void submitAuditRecovery({ actorId: actor.actorId, outboxId: item.outboxId,
                    eventKind: item.eventKind, eventId: item.eventId, operationId: id(), reason,
                    action: item.action });
                }}>{pending ? `Retry operation ${pending.operationId}`
                  : item.action === "RECONCILE" ? "Reconcile exact append" : "Request bounded retry"}</button>
            </>}
            </>;
            })()}
          </li>)}
        </ul>}
        <h4>Recovery history</h4>
        {auditRecoveryHistory.length === 0 ? <p>No recovery operations recorded.</p> : <ul>
          {auditRecoveryHistory.map((entry) => <li key={entry.operationId}>
            Operation {entry.operationId}, {entry.eventKind}/{entry.eventId}: {entry.classification} by {entry.actorId}; {entry.diagnostic}; request {entry.auditRequestId}; local receipt {entry.localReceiptStatus}, integrity {entry.receiptIntegrityStatus}, referenced evidence {entry.referencedEvidenceStatus}, independent witness {entry.independentWitnessStatus}; receipt SHA-256 {entry.receiptSha256 || "INTEGRITY FAILURE"}.
          </li>)}
        </ul>}
      </section>}
  </section>;
}

function TrustCandidateDiff({ candidate }: { candidate: PolicyTrustCandidate }) {
  const diff = candidate.diff || {};
  const before = diff.existingEntry;
  const after = diff.proposedEntry;
  const describe = (entry: PolicyTrustEntry | null) => entry ? <>
    <p>Identity {entry.identity || entry.issuerIdentity || entry.actorId}; key {entry.keyId || "OIDC actor"};
      fingerprint {entry.publicKeySha256 || "none"}; status {entry.status}</p>
    <p>Roles {(entry.roles || (candidate.registry === "ISSUER_KEYS" ? ["POLICY_ISSUER"] : [])).join(", ")}; environments {(entry.environments || []).join(", ")};
      scopes {(entry.institutionalScopes || []).join(", ")}; uses {(entry.intendedUses || []).join(", ")}</p>
    <p>Effective {entry.validFrom}; expires {entry.validUntil}</p>
  </> : <p>None</p>;
  return <section className="panel" aria-label="Exact trust candidate diff">
    <h4>{candidate.reviewSummary || `${diff.action} ${diff.targetIdentity}`}</h4>
    <p>Base generation {candidate.baseGeneration}; base SHA-256 {candidate.baseSha256}</p>
    <p>Candidate generation {candidate.candidateGeneration}; exact SHA-256 {candidate.candidateSha256}</p>
    <h5>Existing entry</h5>{describe(before)}
    {diff.updatedExistingEntry && <><h5>Existing entry after change</h5>{describe(diff.updatedExistingEntry)}</>}
    <h5>Proposed entry</h5>{describe(after)}
    <p>Authorities removed: {(diff.removedAuthorities || []).join(", ") || "none"};
      authorities added: {(diff.addedAuthorities || []).join(", ") || "none"}.</p>
    <p>Unexpected differences: none in the server-built single-action candidate.</p>
  </section>;
}
