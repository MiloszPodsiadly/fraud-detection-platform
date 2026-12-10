import { useState } from "react";
import { createIdempotencyKey } from "../utils/idempotencyKey.js";
import { useOptionalWorkspaceRuntime } from "../workspace/useWorkspaceRuntime.js";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.js";
import type { ModelPromotionState } from "../governance/modelPromotionContracts.js";
import type {
  EmergencyAuthorizationReview,
  EmergencyGrantList,
  EmergencyGrantSummary,
  EmergencyRetirementAudit,
  EmergencyRetirementRequestCommand
} from "../governance/emergencyRetirementContracts.js";

type ApiClient = NonNullable<WorkspaceRuntime["apiClient"]>;
type RetirementProposal = ModelPromotionState["proposals"][number];
type EmergencyWorkflow = { load: () => Promise<unknown> };

interface ModelPromotionEmergencyPanelProps {
  workflow: EmergencyWorkflow;
  state: ModelPromotionState | null;
  pending?: RetirementProposal[];
  canRequest?: boolean;
  canAuthorize?: boolean;
  canAudit?: boolean;
}

/** Exceptional OIDC two-person route; normal retirement still uses the signed review button above. */
export function ModelPromotionEmergencyPanel({
  workflow, state, pending = [], canRequest, canAuthorize, canAudit
}: ModelPromotionEmergencyPanelProps) {
  const client = useOptionalWorkspaceRuntime()?.apiClient;
  const retirementProposals = pending.filter((proposal) => proposal.requestedTargetState === "RETIRED");
  const [proposalId, setProposalId] = useState("");
  const [incidentId, setIncidentId] = useState("");
  const [evidenceReference, setEvidenceReference] = useState("");
  const [reason, setReason] = useState("");
  const [requestCommand, setRequestCommand] = useState<EmergencyRetirementRequestCommand | null>(null);
  const [requested, setRequested] = useState<EmergencyGrantSummary | null>(null);
  const [authorizationId, setAuthorizationId] = useState("");
  const [inspected, setInspected] = useState<EmergencyAuthorizationReview | null>(null);
  const [authorizationRationale, setAuthorizationRationale] = useState("");
  const [authorized, setAuthorized] = useState<EmergencyGrantSummary | null>(null);
  const [affectedActorId, setAffectedActorId] = useState("");
  const [affectedIncidentId, setAffectedIncidentId] = useState("");
  const [affected, setAffected] = useState<EmergencyGrantList | null>(null);
  const [auditAuthorizationId, setAuditAuthorizationId] = useState("");
  const [audit, setAudit] = useState<EmergencyRetirementAudit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const selectedProposal = retirementProposals.find((proposal) => proposal.proposalId === proposalId);
  const canRequestHere = canRequest === true && state?.governanceScope.environment === "PRODUCTION"
    && retirementProposals.length > 0;

  async function perform(action: (apiClient: ApiClient) => Promise<void>): Promise<void> {
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await action(client);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : "Emergency operation did not complete.");
    } finally {
      setBusy(false);
    }
  }

  function request(): Promise<void> {
    return perform(async (apiClient) => {
      if (!selectedProposal || !incidentId.trim() || !evidenceReference.trim() || reason.trim().length < 20) {
        throw new Error("Choose a pending production retirement and provide incident evidence and a specific reason.");
      }
      const command: EmergencyRetirementRequestCommand = requestCommand || {
        authorizationId: createIdempotencyKey("emergency-retirement-authorization"),
        reviewOperationId: createIdempotencyKey("emergency-retirement-review"),
        approvalId: createIdempotencyKey("emergency-retirement-approval"),
        incidentId: incidentId.trim(),
        incidentEvidenceReference: evidenceReference.trim(),
        reason: reason.trim()
      };
      setRequestCommand(command);
      const result = await apiClient.requestEmergencyModelRetirement(selectedProposal.proposalId, command);
      setRequested(result);
      setAuthorizationId(result.authorizationId);
      setRequestCommand(null);
      setNotice("Request recorded. A different emergency authorizer must inspect the exact intent and issue a short-lived grant.");
    });
  }

  function inspect(): Promise<void> {
    return perform(async (apiClient) => {
      setAuthorized(null);
      const result = await apiClient.inspectEmergencyModelRetirement(authorizationId.trim());
      setInspected(result);
      setNotice("Compare the incident evidence, exact artifact SHA-256, production scope and revision before authorizing.");
    });
  }

  function authorize(): Promise<void> {
    return perform(async (apiClient) => {
      if (!inspected || inspected.authorizationId !== authorizationId.trim()
          || inspected.status !== "REQUESTED" || authorizationRationale.trim().length < 20) {
        throw new Error("Inspect a pending request and record an independent evidence-review rationale first.");
      }
      const result = await apiClient.authorizeEmergencyModelRetirement(inspected.authorizationId, {
        intentSha256: inspected.intentSha256,
        incidentEvidenceReference: inspected.incidentEvidenceReference,
        authorizationRationale: authorizationRationale.trim()
      });
      setAuthorized(result);
      setInspected({ ...inspected, status: result.status });
      setNotice("Exact intent authorized. The requester can claim the one-use capability in their own session.");
    });
  }

  function revoke(): Promise<void> {
    return perform(async (apiClient) => {
      if (!inspected || inspected.authorizationId !== authorizationId.trim()) {
        throw new Error("Inspect the exact authorization before revoking it.");
      }
      await apiClient.revokeEmergencyModelRetirement(inspected.authorizationId);
      setAuthorized(null);
      setInspected(null);
      setNotice("Emergency authorization revoked; it cannot be used for retirement.");
    });
  }

  function retire(): Promise<void> {
    return perform(async (apiClient) => {
      if (!selectedProposal || !authorizationId.trim()) {
        throw new Error("Select the bound retirement proposal and approved authorization ID.");
      }
      const claimed = await apiClient.claimEmergencyModelRetirement(authorizationId.trim());
      if (claimed.authorizationId !== authorizationId.trim()) {
        throw new Error("The claimed emergency grant does not match the selected authorization.");
      }
      await apiClient.consumeEmergencyModelRetirement(selectedProposal.proposalId,
        { authorizationId: authorizationId.trim(), token: claimed.token });
      setRequested(null);
      setNotice("Emergency retirement committed. Confirm the authoritative lifecycle and audit record.");
      await workflow.load();
    });
  }

  function findAffected(): Promise<void> {
    return perform(async (apiClient) => {
      if (!affectedActorId.trim() && !affectedIncidentId.trim()) {
        throw new Error("Enter an affected OIDC actor or incident ID.");
      }
      const result = await apiClient.findAffectedEmergencyModelRetirements(
        affectedActorId.trim(), affectedIncidentId.trim());
      setAffected(result);
    });
  }

  function revokeAffected(): Promise<void> {
    return perform(async (apiClient) => {
      if (!affected || !window.confirm("Revoke the listed active emergency authorizations?")) return;
      const result = await apiClient.revokeAffectedEmergencyModelRetirements({
        actorId: affectedActorId.trim() || null,
        incidentId: affectedIncidentId.trim() || null
      });
      setAffected(null);
      setNotice(`Revoked ${result.grants.length} active grants. ${result.hasMore ? "Repeat to process remaining grants." : "Recheck for new grants."}`);
    });
  }

  function loadAudit(): Promise<void> {
    return perform(async (apiClient) => {
      setAudit(null);
      setAudit(await apiClient.auditEmergencyModelRetirement(auditAuthorizationId.trim()));
    });
  }

  if (!canRequestHere && canAuthorize !== true && canAudit !== true) return null;
  return <section className="shadowPerformanceSubpanel" aria-label="Emergency model retirement">
    <h3>Exceptional production retirement</h3>
    <p className="sectionCopy">Use the normal signed review when WebAuthn works. Emergency retirement requires two dedicated operators with fresh IdP-verified step-up assurance and an exact five-minute grant. The local password-only realm does not meet that requirement. An incident ID or rationale alone never authorizes retirement.</p>
    {canRequestHere && <div className="shadowPerformanceStack">
      <label className="filterField"><span>Pending RETIRED proposal</span><select value={proposalId} onChange={(event) => { setProposalId(event.target.value); setRequestCommand(null); }}><option value="">Select proposal</option>{retirementProposals.map((proposal) => <option key={proposal.proposalId} value={proposal.proposalId}>{proposal.proposalId}</option>)}</select></label>
      <label className="filterField"><span>Incident / case ID</span><input value={incidentId} onChange={(event) => { setIncidentId(event.target.value); setRequestCommand(null); }} /></label>
      <label className="filterField"><span>Incident evidence reference</span><input value={evidenceReference} onChange={(event) => { setEvidenceReference(event.target.value); setRequestCommand(null); }} /></label>
      <label className="filterField"><span>Specific emergency reason</span><textarea value={reason} onChange={(event) => { setReason(event.target.value); setRequestCommand(null); }} /></label>
      <button className="secondaryButton" type="button" disabled={busy} onClick={request}>{requestCommand ? "Retry the same request" : "Request independent emergency authorization"}</button>
      {requested && <p role="status">Authorization ID: <code>{requested.authorizationId}</code>; expires {requested.expiresAt}.</p>}
      <label className="filterField"><span>Approved authorization ID</span><input value={authorizationId} onChange={(event) => setAuthorizationId(event.target.value)} /></label>
      <button className="secondaryButton" type="button" disabled={busy} onClick={retire}>Claim and retire exact model</button>
    </div>}
    {canAuthorize === true && <div className="shadowPerformanceStack">
      {!canRequestHere && <label className="filterField"><span>Emergency authorization ID</span><input value={authorizationId} onChange={(event) => { setAuthorizationId(event.target.value); setInspected(null); }} /></label>}
      <button className="secondaryButton" type="button" disabled={busy || !authorizationId.trim()} onClick={inspect}>Inspect exact authorization</button>
      {inspected && <dl className="shadowPerformanceDefinitionList">
        <div><dt>Exact model</dt><dd>{inspected.artifactIdentity.modelName} / {inspected.artifactIdentity.modelVersion}</dd></div>
        <div><dt>Artifact SHA-256</dt><dd>{inspected.artifactIdentity.modelArtifactSha256}</dd></div>
        <div><dt>Scope / state / revision</dt><dd>{inspected.governanceScope.institutionalScope} / {inspected.governanceScope.environment} / {inspected.currentState} / {inspected.currentRevision}</dd></div>
        <div><dt>Required outcome</dt><dd>{inspected.requiredOutcome}</dd></div>
        <div><dt>Incident and evidence</dt><dd>{inspected.incidentId} / {inspected.incidentEvidenceReference}</dd></div>
        <div><dt>Reason</dt><dd>{inspected.reason}</dd></div>
        <div><dt>Requester</dt><dd>{inspected.requesterActorId}</dd></div>
        <div><dt>Expiry</dt><dd>{inspected.expiresAt}</dd></div>
        <div><dt>Exact intent SHA-256</dt><dd>{inspected.intentSha256}</dd></div>
      </dl>}
      {inspected?.status === "REQUESTED" && <><label className="filterField"><span>Independent incident-evidence review rationale</span><textarea value={authorizationRationale} onChange={(event) => setAuthorizationRationale(event.target.value)} /></label><button className="secondaryButton" type="button" disabled={busy} onClick={authorize}>Authorize exact emergency grant</button></>}
      {inspected && ["REQUESTED", "AUTHORIZED", "CLAIMED"].includes(inspected.status) && <button className="secondaryButton" type="button" disabled={busy} onClick={revoke}>Revoke request</button>}
      {authorized && <p role="status">Authorization recorded; expires {authorized.expiresAt}. The requester claims the capability in their own session.</p>}
      <h4>Incident grant revocation</h4>
      <label className="filterField"><span>Affected OIDC actor ID</span><input value={affectedActorId} onChange={(event) => { setAffectedActorId(event.target.value); setAffected(null); }} /></label>
      <label className="filterField"><span>Affected incident ID</span><input value={affectedIncidentId} onChange={(event) => { setAffectedIncidentId(event.target.value); setAffected(null); }} /></label>
      <button className="secondaryButton" type="button" disabled={busy} onClick={findAffected}>Find active emergency grants</button>
      {affected && <><p>{affected.grants.length} active grants listed{affected.hasMore ? "; more remain" : ""}.</p>
        <ol>{affected.grants.map((grant) => <li key={grant.authorizationId}>{grant.authorizationId}: {grant.status}</li>)}</ol>
        <button className="secondaryButton" type="button" disabled={busy || !affected.grants.length} onClick={revokeAffected}>Revoke listed grants</button></>}
    </div>}
    {canAudit === true && <div className="shadowPerformanceStack">
      <h4>Emergency retirement audit</h4>
      <label className="filterField"><span>Authorization ID</span><input value={auditAuthorizationId} onChange={(event) => { setAuditAuthorizationId(event.target.value); setAudit(null); }} /></label>
      <button className="secondaryButton" type="button" disabled={busy || !auditAuthorizationId.trim()} onClick={loadAudit}>Verify recorded emergency decision</button>
      {audit && <dl className="shadowPerformanceDefinitionList">
        <div><dt>Proof status</dt><dd>{audit.proofStatus}</dd></div>
        <div><dt>Incident evidence</dt><dd>{audit.incidentEvidenceState}</dd></div>
        <div><dt>OIDC assurance</dt><dd>{audit.requesterAcr || "Unavailable"} / {audit.authorizerAcr || "Unavailable"}</dd></div>
        <div><dt>Incident / evidence</dt><dd>{audit.incidentId} / {audit.incidentEvidenceReference}</dd></div>
        <div><dt>Emergency reason</dt><dd>{audit.reason}</dd></div>
        <div><dt>Independent authorization rationale</dt><dd>{audit.authorizationRationale || "Not authorized"}</dd></div>
        <div><dt>Requester / authorizer</dt><dd>{audit.requesterActorId} / {audit.authorizedByActorId || "None"}</dd></div>
        <div><dt>Grant status</dt><dd>{audit.status}</dd></div>
      </dl>}
    </div>}
    {error && <p role="alert">{error || "Emergency operation did not complete. Inspect authoritative status before creating another request."}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
