import { useEffect, useRef, useState } from "react";
import { createAlertsApiClient } from "../api/alertsApi.js";
import { confirmPolicyAssertion, registerPolicyCredential } from "../governance/policyWebAuthn.js";
import { emptyPolicyDraft, PolicyDraftWizard } from "../governance/PolicyDraftWizard.js";
import {
  isPolicyProposal, isPolicyReceiptExpectation, matchesPolicyReceipt, POLICY_STATES
} from "../governance/policyGovernanceContracts.js";
import type {
  PolicyActor, PolicyApprover, PolicyCriterionSchema, PolicyDraftCommandInput, PolicyProposal,
  PolicyCriterionRule, PolicyReceiptExpectation, PolicySignedAction
} from "../governance/policyGovernanceContracts.js";
import { isPolicyPublicationRecovery, policyPublicationOutcome } from "../governance/policyPublicationContracts.js";
import type {
  PolicyPublicationOperation, PolicyPublicationRecovery, PolicyPublicationStatus
} from "../governance/policyPublicationContracts.js";
import type { PolicyCredential } from "../governance/policySecurityContracts.js";
import { MODEL_POLICY_AUTHORITIES as POLICY, MODEL_POLICY_AUTHORITY_PREFIX } from "../auth/modelPolicyAuthorities.js";

type ApiClient = NonNullable<ReturnType<typeof createAlertsApiClient>>;
type PolicyHistoryEvent = Awaited<ReturnType<ApiClient["getPolicyHistoryPage"]>>["items"][number];
type ExactPolicyDraft = Omit<PolicyProposal["draft"], "criteria"> & {
  criteria: PolicyCriterionRule<string, number>[];
};
interface PendingPolicyMutation {
  operationId: string;
  actorId?: string;
  kind?: "policy" | "recovery" | "reconciliation";
  proposalId?: string;
  publicationRequestId?: string | null;
  draftSha256?: string;
  expected?: PolicyReceiptExpectation;
  requestFn: (() => Promise<PolicyProposal | PolicyPublicationRecovery>) | null;
}

interface PolicyGovernancePageProps {
  apiClient: ApiClient | null;
  enabled: boolean;
}

const PREFIX = MODEL_POLICY_AUTHORITY_PREFIX;
const PENDING_KEY = "policy-governance-pending-operation";
const createId = () => crypto.randomUUID();
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorField(error: unknown, key: "status" | "name" | "message"): unknown {
  return isRecord(error) ? error[key] : undefined;
}

function rememberPending(pending: PendingPolicyMutation) {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({
    operationId: pending.operationId, actorId: pending.actorId,
    kind: pending.kind || "policy", expected: pending.expected || null,
    proposalId: pending.proposalId || null, publicationRequestId: pending.publicationRequestId || null,
    draftSha256: pending.draftSha256
  })); } catch { /* In-memory recovery remains available. */ }
}
function storedPending(actorId: string): PendingPolicyMutation | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    if (!isRecord(value) || value.actorId !== actorId || typeof value.operationId !== "string"
        || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.operationId)
        || !["policy", "recovery", "reconciliation"].includes(String(value.kind))) return null;
    const kind = value.kind as "policy" | "recovery" | "reconciliation";
    if (value.kind === "policy" && !isPolicyReceiptExpectation(value.expected)) return null;
    if (["recovery", "reconciliation"].includes(String(value.kind))
        && typeof value.proposalId !== "string") return null;
    if (kind !== "policy" && (typeof value.proposalId !== "string" || typeof value.draftSha256 !== "string")) return null;
    return {
      operationId: value.operationId,
      actorId,
      kind,
      ...(isPolicyReceiptExpectation(value.expected) ? { expected: value.expected } : {}),
      ...(typeof value.proposalId === "string" ? { proposalId: value.proposalId } : {}),
      ...(typeof value.publicationRequestId === "string" ? { publicationRequestId: value.publicationRequestId } : {}),
      ...(typeof value.draftSha256 === "string" ? { draftSha256: value.draftSha256 } : {}),
      requestFn: null
    };
  } catch { return null; }
}
function forgetPending(operationId: string) {
  try {
    if (JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null")?.operationId === operationId)
      sessionStorage.removeItem(PENDING_KEY);
  } catch { /* Browser storage is optional. */ }
}
const publicationIdentity = (proposal: { publicationRequestId?: string | null; draftSha256?: string } | null | undefined) => ({
  publicationRequestId: proposal?.publicationRequestId, draftSha256: proposal?.draftSha256
});
const policyReceiptConflict = () => new Error("Durable operation receipt conflicts with the intended action.");
export const exactDraft = (proposal: PolicyProposal | null | undefined): ExactPolicyDraft | null => {
  if (!proposal?.exactThresholds || !proposal.draft?.criteria) return null;
  const exactThresholds = proposal.exactThresholds;
  const criteria = proposal.draft.criteria.map((rule) => ({
    ...rule, thresholds: exactThresholds[rule.criterion]
  }));
  if (!Number.isSafeInteger(proposal.draft.revision)
      || criteria.some((rule, index) => !Number.isSafeInteger(rule.maximumEvidenceAgeSeconds)
        || !rule.thresholds || Object.keys(rule.thresholds).sort().join("|")
          !== Object.keys(proposal.draft.criteria[index]?.thresholds || {}).sort().join("|")
        || Object.values(rule.thresholds).some((value) => typeof value !== "string"))) return null;
  return { ...proposal.draft, criteria: criteria as PolicyCriterionRule<string, number>[] };
};
const editableDraft = (proposal: PolicyProposal | null | undefined): ReturnType<typeof emptyPolicyDraft> | null => {
  const draft = exactDraft(proposal);
  if (!draft || draft.criteria.some((rule) => !rule.thresholds)) return null;
  return ({
  policyId: draft.policyId, revision: draft.revision, governanceScope: draft.governanceScope,
  intendedUse: draft.intendedUse, intendedApproverActorId: draft.approverIdentity,
  approvalReference: draft.approvalReference,
  effectiveFromInclusive: draft.effectiveFromInclusive,
  effectiveToExclusive: draft.effectiveToExclusive, criteria: draft.criteria
});
};
const readableError = (error: unknown): string => errorField(error, "status") === 409 ? "The policy changed. Refresh and review the current revision before retrying."
  : errorField(error, "status") === 401 ? "Your session expired. Sign in again before continuing."
    : errorField(error, "status") === 403 ? "The backend denied this action for your current identity or scope."
      : errorField(error, "name") === "NotAllowedError" ? "WebAuthn was cancelled or timed out; no decision was saved."
        : typeof errorField(error, "message") === "string" ? errorField(error, "message") as string : "The operation failed.";

export function PolicyGovernancePage({ apiClient, enabled }: PolicyGovernancePageProps) {
  const api = apiClient as ApiClient;
  const [actor, setActor] = useState<PolicyActor | null>(null);
  const [policies, setPolicies] = useState<PolicyProposal[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [schema, setSchema] = useState<PolicyCriterionSchema[]>([]);
  const [approvers, setApprovers] = useState<PolicyApprover[]>([]);
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [publication, setPublication] = useState<PolicyPublicationStatus | null>(null);
  const [recovery, setRecovery] = useState<PolicyPublicationRecovery | null>(null);
  const [history, setHistory] = useState<PolicyHistoryEvent[] | null>(null);
  const [credentials, setCredentials] = useState<PolicyCredential[] | null>(null);
  const [enrollmentGrant, setEnrollmentGrant] = useState("");
  const [editor, setEditor] = useState<ReturnType<typeof emptyPolicyDraft> | null>(null);
  const [pendingMutation, setPendingMutation] = useState<{ operationId: string } | null>(null);
  const pendingMutationRef = useRef<PendingPolicyMutation | null>(null);
  const [rationale, setRationale] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const busyRef = useRef(false);
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  const selectionReadRef = useRef<AbortController | null>(null);
  const selected = policies.find((policy) => policy.id === selectedId);
  const grants = new Set(actor?.authorities || []);
  const can = (authority: string) => grants.has(`${PREFIX}${authority}`);
  const ownPolicy = selected?.authorActorId === actor?.actorId;
  const canReview = selected?.status === "SUBMITTED" && !ownPolicy
    && selected?.draft?.approverIdentity === actor?.actorId;

  useEffect(() => {
    if (!enabled || !apiClient) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    Promise.all([
      api.getPolicyGovernanceActor({ signal: controller.signal }),
      api.getPolicyPage({ size: 25 }, { signal: controller.signal }),
      api.getPolicySchema({ signal: controller.signal })
    ]).then(([identity, page, criterionSchema]) => {
      if (controller.signal.aborted) return;
      const stored = storedPending(identity.actorId);
      if (stored) {
        pendingMutationRef.current = stored;
        setPendingMutation({ operationId: stored.operationId });
      }
      setActor(identity);
      setPolicies(page.items);
      setNextCursor(page.nextCursor);
      setSchema(criterionSchema);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted && errorField(failure, "name") !== "AbortError") setError(readableError(failure));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiClient, enabled]);

  useEffect(() => {
    setPublication(null);
    setRecovery(null);
    setHistory(null);
    setHistoryCursor(null);
    setCredentials(null);
    setRationale("");
    setReceipt("");
    if (!enabled || !apiClient || !selectedId || !actor) return;
    const controller = new AbortController();
    const { signal } = controller;
    selectionReadRef.current = controller;
    const onFailure = (failure: unknown) => {
      if (!signal.aborted && errorField(failure, "name") !== "AbortError") setError(readableError(failure));
    };
    if (can("audit:read")) {
      api.getPolicyHistoryPage(selectedId, { size: 25 }, { signal }).then((page) => {
        if (signal.aborted) return;
        setHistory(page.items);
        setHistoryCursor(page.nextCursor);
      }).catch(onFailure);
    }
    api.getPolicyPublication(selectedId, { signal, publicationRequestId: selected?.publicationRequestId }).then((result) => {
      if (!signal.aborted) setPublication(result);
    }).catch(onFailure);
    if (can("publication:recover")) {
      api.getPolicyPublicationRecovery(selectedId, { signal, ...publicationIdentity(selected) }).then((result) => {
        if (!signal.aborted) setRecovery(result);
      }).catch(onFailure);
    }
    return () => {
      controller.abort();
      selectionReadRef.current = null;
    };
  }, [apiClient, enabled, selectedId, actor]);

  useEffect(() => {
    setApprovers([]);
    if (!enabled || !actor?.authorities?.includes(POLICY.DIRECTORY_READ) || !editor || !apiClient) return;
    const controller = new AbortController();
    api.listPolicyApprovers(editor.governanceScope.environment, editor.intendedUse,
      { signal: controller.signal }).then((entries) => {
        if (!controller.signal.aborted) setApprovers(entries);
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted && errorField(failure, "name") !== "AbortError") setError(readableError(failure));
      });
    return () => controller.abort();
  }, [apiClient, enabled, actor, editor?.governanceScope?.environment, editor?.intendedUse]);

  function selectPolicy(id: string | null) {
    if (id !== selectedId) selectionReadRef.current?.abort();
    setSelectedId(id);
  }

  async function reload(selectId: string | null = selectedId) {
    const selection = selectionReadRef.current;
    const page = await api.getPolicyPage({ size: 25, status: filterStatus,
      policyIdPrefix: search.trim() });
    setPolicies(page.items);
    setNextCursor(page.nextCursor);
    if (selection !== selectionReadRef.current || selection?.signal.aborted) return;
    selectPolicy(selectId);
    if (selectId && selectId === selectedId && selection) {
      const { signal } = selection;
      const identity = publicationIdentity(page.items.find((item) => item.id === selectId) || selected);
      const status = await api.getPolicyPublication(selectId, { signal, publicationRequestId: identity.publicationRequestId });
      if (signal.aborted) return;
      setPublication(status);
      if (can("publication:recover")) {
        const recoveryStatus = await api.getPolicyPublicationRecovery(selectId, { signal, ...identity });
        if (signal.aborted) return;
        setRecovery(recoveryStatus);
      }
      if (can("audit:read")) {
        const timeline = await api.getPolicyHistoryPage(selectId, { size: 25 }, { signal });
        if (signal.aborted) return;
        setHistory(timeline.items);
        setHistoryCursor(timeline.nextCursor);
      }
    }
  }

  async function act(work: () => unknown | Promise<unknown>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setReceipt("");
    try { await work(); }
    catch (failure: unknown) { if (errorField(failure, "name") !== "AbortError") setError(readableError(failure)); }
    finally {
      busyRef.current = false;
      setBusy(false);
      queueMicrotask(() => feedbackRef.current?.focus());
    }
  }

  async function runMutation(
    operationId: string,
    requestFn: () => Promise<PolicyProposal>,
    expected: PolicyReceiptExpectation,
    retryable = true
  ): Promise<PolicyProposal> {
    let result: PolicyProposal | undefined;
    try {
      result = await requestFn();
    } catch (failure: unknown) {
      if (errorField(failure, "status") === 401 || errorField(failure, "status") === 403) throw failure;
    }
    if (!matchesPolicyReceipt(result, expected)) {
      try {
        result = await api.getPolicyOperation(operationId);
      } catch {
        pendingMutationRef.current = { operationId, requestFn: retryable ? requestFn : null,
          expected, actorId: actor?.actorId };
        rememberPending(pendingMutationRef.current);
        setPendingMutation({ operationId });
        throw new Error(`Outcome uncertain for operation ${operationId}. Check its durable status before any new action.`);
      }
      if (!matchesPolicyReceipt(result, expected)) throw policyReceiptConflict();
    }
    if (!result) throw new Error("The durable operation receipt is unavailable.");
    pendingMutationRef.current = null;
    setPendingMutation(null);
    forgetPending(operationId);
    return result;
  }

  async function retryPendingMutation() {
    const pending = pendingMutationRef.current;
    if (!pending) return;
    await act(async () => {
      if (pending.actorId && pending.actorId !== actor?.actorId)
        throw new Error("The signed-in actor changed; this operation cannot be resumed here.");
      if (pending.kind === "recovery" || pending.kind === "reconciliation") {
        if (!pending.actorId || !pending.proposalId) throw new Error("The publication operation identity is incomplete.");
        const signal = selectionReadRef.current?.signal;
        const identity = publicationIdentity(pending);
        const operation: PolicyPublicationOperation = {
          kind: pending.kind,
          operationId: pending.operationId,
          proposalId: pending.proposalId,
          actorId: pending.actorId,
          ...identity
        };
        let result = await api.getPolicyPublicationRecovery(pending.proposalId, identity);
        let outcome = policyPublicationOutcome(result, operation);
        if (!outcome && pending.requestFn) {
          const retried = await pending.requestFn();
          if (!isPolicyPublicationRecovery(retried, pending.proposalId, identity)) {
            throw new Error("The publication operation returned an invalid durable receipt.");
          }
          result = retried;
          outcome = policyPublicationOutcome(result, operation);
        }
        if (!outcome) throw new Error(`Publication operation ${pending.operationId} remains uncertain. Check its durable history again.`);
        pendingMutationRef.current = null;
        setPendingMutation(null);
        forgetPending(pending.operationId);
        await showPublicationOutcome(result, pending.proposalId, outcome, signal);
        return;
      }
      if (!pending.expected) throw new Error("The policy operation receipt expectation is unavailable.");
      let result: PolicyProposal;
      try {
        const receipt = await api.getPolicyOperation(pending.operationId);
        if (!matchesPolicyReceipt(receipt, pending.expected)) throw policyReceiptConflict();
        result = receipt;
        pendingMutationRef.current = null;
        setPendingMutation(null);
        forgetPending(pending.operationId);
      } catch (failure: unknown) {
        if (errorField(failure, "status") !== 404) throw failure;
        if (!pending.requestFn) throw new Error(`Operation ${pending.operationId} has no committed receipt yet. The passkey assertion was discarded; check again before considering a new ceremony.`);
        const retryRequest = pending.requestFn;
        result = await runMutation(pending.operationId, async () => {
          const retried = await retryRequest();
          if (!isPolicyProposal(retried)) throw new Error("The policy operation returned an invalid durable receipt.");
          return retried;
        }, pending.expected);
      }
      await reload(result.id);
      setReceipt(`Committed receipt recovered: ${result.status}, version ${result.version}.`);
    });
  }

  function openPolicy(policy: PolicyProposal) {
    selectPolicy(policy.id);
    setEditor(policy.status === "DRAFT" ? editableDraft(policy) : null);
    setError("");
  }

  async function saveDraft(draft: PolicyDraftCommandInput) {
    await act(async () => {
      const operationId = createId();
      const currentDraft = selected?.status === "DRAFT" ? selected : null;
      const result = await runMutation(operationId, () => currentDraft
        ? api.updatePolicyDraft(currentDraft.id, { operationId, expectedVersion: currentDraft.version, draft })
        : api.createPolicyDraft({ operationId, draft }),
      { status: "DRAFT", policyId: draft.policyId, revision: draft.revision,
        id: currentDraft?.id, version: currentDraft ? currentDraft.version + 1 : 0 });
      await reload(result.id);
      setEditor(editableDraft(result));
      setReceipt(`Draft saved: ${result.id}, version ${result.version}.`);
    });
  }

  async function confirmAction(action: PolicySignedAction, decision: "APPROVE" | "REJECT" | null) {
    if (!selected || !window.confirm(`Confirm ${decision || "SUBMITTED"} for exact SHA-256 ${selected.draftSha256}?`)) return;
    await act(async () => {
      const signal = selectionReadRef.current?.signal;
      if (!signal || signal.aborted) return;
      const operationId = createId();
      const challenge = await api.startPolicyAction(selected.id, action,
        { operationId, expectedVersion: selected.version, decision,
          rationale: action === "review" ? rationale.trim() : null }, { signal });
      if (signal.aborted) return;
      const responseJson = await confirmPolicyAssertion(challenge.optionsJson, signal);
      if (signal.aborted) return;
      const command = { operationId, challengeId: challenge.challengeId, responseJson };
      const expectedStatus = action === "submit" ? "SUBMITTED"
        : decision === "APPROVE" ? "APPROVED" : "REJECTED";
      const result = await runMutation(operationId, () =>
        api.finishPolicyAction(selected.id, action, command),
      { id: selected.id, status: expectedStatus, version: selected.version + 1, draftSha256: selected.draftSha256 }, false);
      if (signal.aborted) return;
      await reload(result.id);
      setReceipt(`${result.status} committed. Receipt version ${result.version}; approval reference ${result.approvalEvidenceReference || "none"}.`);
    });
  }

  async function enrollCredential() {
    await act(async () => {
      const grantToken = enrollmentGrant.trim();
      if (!grantToken) throw new Error("An independently approved enrollment grant is required.");
      const challenge = await api.startPolicyCredentialRegistration(grantToken);
      const responseJson = await registerPolicyCredential(challenge.optionsJson);
      const credential = await api.finishPolicyCredentialRegistration({ challengeId: challenge.challengeId, responseJson, grantToken });
      setEnrollmentGrant("");
      setCredentials(await api.listPolicyCredentials());
      setReceipt(`Credential ${credential.credentialId} registered.`);
    });
  }

  async function requestPublication() {
    if (!selected || !window.confirm(`Request publication for ${selected.draft.policyId} revision ${selected.draft.revision}?`)) return;
    await act(async () => {
      const operationId = createId();
      const command = { operationId, expectedVersion: selected.version };
      const result = await runMutation(operationId, () =>
        api.requestPolicyPublication(selected.id, command),
      { id: selected.id, status: "PUBLICATION_PENDING", version: selected.version + 1, draftSha256: selected.draftSha256 });
      await reload(result.id);
      setReceipt(`Publication request committed. State: ${result.status}.`);
    });
  }

  async function showPublicationOutcome(
    result: PolicyPublicationRecovery,
    proposalId: string,
    outcome: "queued" | "reconciled",
    signal: AbortSignal | undefined
  ) {
    if (selectedId === proposalId && signal && !signal.aborted) {
      setRecovery(result);
      const status = await api.getPolicyPublication(proposalId, { signal, publicationRequestId: result.publicationRequestId });
      if (!signal.aborted) setPublication(status);
    }
    setReceipt(outcome === "reconciled"
      ? `Committed publication reconciliation confirmed: ${result.state}.`
      : `Recovery queued for worker. Current job state: ${result.state}.`);
  }

  async function runPublicationOperation(kind: "reconciliation" | "recovery") {
    const reconcile = kind === "reconciliation";
    if (!selected || !actor || !(reconcile ? recovery?.reconcileSafe : recovery?.retrySafe)) return;
    const currentRecovery = recovery;
    if (!currentRecovery) return;
    const identity = { publicationRequestId: currentRecovery.publicationRequestId, draftSha256: selected.draftSha256 };
    const message = reconcile ? "Reconcile the exact committed publication" : "Request one bounded worker recovery for publication";
    if (!window.confirm(`${message} ${identity.publicationRequestId}?`)) return;
    await act(async () => {
      const signal = selectionReadRef.current?.signal;
      const operationId = createId();
      const operation = { kind, operationId, proposalId: selected.id, actorId: actor.actorId, ...identity };
      const request = reconcile ? api.reconcileCommittedPolicyPublication : api.requestPolicyPublicationRecovery;
      const requestFn = () => request(selected.id, { operationId }, identity);
      let result: PolicyPublicationRecovery | undefined;
      try {
        result = await requestFn();
      } catch (failure: unknown) {
        if (errorField(failure, "status") === 401 || errorField(failure, "status") === 403) throw failure;
      }
      if (result !== undefined && !isPolicyPublicationRecovery(result, selected.id, identity)) {
        throw new Error("The publication operation returned an invalid durable receipt.");
      }
      let outcome = policyPublicationOutcome(result, operation);
      if (!outcome) {
        try {
          result = await api.getPolicyPublicationRecovery(selected.id, identity);
          outcome = policyPublicationOutcome(result, operation);
        } catch { /* Durable outcome remains uncertain. */ }
        if (!outcome) {
          pendingMutationRef.current = { ...operation, requestFn };
          rememberPending(pendingMutationRef.current);
          setPendingMutation({ operationId });
          throw new Error(`Outcome uncertain for ${kind} operation ${operationId}. Check its durable receipt.`);
        }
      }
      if (!result) throw new Error("The publication operation outcome remains unavailable.");
      await showPublicationOutcome(result, selected.id, outcome, signal);
    });
  }

  if (!enabled || !apiClient) return <section className="panel"><h2>Policy Governance</h2><p>Policy read authority is required.</p></section>;
  const queue = policies.filter((item) => item.status === "SUBMITTED"
    && item.draft?.approverIdentity === actor?.actorId && item.authorActorId !== actor?.actorId);

  return <section className="panelStack" aria-label="Policy Governance workspace">
    <div className="panel"><div className="panelHeader"><div><p className="eyebrow">Institutional governance</p><h2>Policy Governance</h2></div></div>
      <p>Policy authorization is distinct from model promotion and runtime deployment.</p>
      {loading && <p role="status">Loading policies…</p>}
      <div tabIndex={-1} ref={feedbackRef} aria-live="polite">
        {error && <p role="alert">{error}</p>}{receipt && <p role="status">{receipt}</p>}
        {pendingMutation && <div role="status"><p>Operation {pendingMutation.operationId} has an uncertain outcome. Check the durable receipt; no approval is claimed before it is found.</p>
          <button type="button" disabled={busy} onClick={retryPendingMutation}>Check operation status</button></div>}
      </div>
    </div>
    <nav className="policyGovernanceNavigation" aria-label="Policy governance sections">
      <a href="#policy-governance-list">Policies</a>
      {(can("approve") || can("reject")) && <a href="#policy-review-queue">Assigned reviews</a>}
      {can("create") && <a href="#policy-draft-editor">Draft editor</a>}
      {selected && <a href="#policy-detail">Selected policy</a>}
      {can("credential:enroll") && <a href="#policy-webauthn">WebAuthn credentials</a>}
    </nav>
    <div id="policy-governance-list" className="panel policyGovernanceSection"><h3>Policies</h3>
      <button type="button" disabled={busy} onClick={() => act(() => reload())}>Refresh</button>
      <label>Search policy ID <input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <label>Status <select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
        <option value="">All states</option>{POLICY_STATES.map((item) => <option key={item}>{item}</option>)}</select></label>
      <button type="button" disabled={busy} onClick={() => act(() => reload(null))}>Apply filters</button>
      <ul>{policies.map((policy) => <li key={policy.id}>
        <button type="button" onClick={() => openPolicy(policy)} aria-current={selectedId === policy.id ? "true" : undefined}>
          {policy.draft?.policyId} · revision {policy.draft?.revision} · {policy.status}
        </button>
      </li>)}</ul>
      {nextCursor && <button type="button" disabled={busy} onClick={() => act(async () => {
        const page = await api.getPolicyPage({ size: 25, cursor: nextCursor,
          status: filterStatus, policyIdPrefix: search.trim() });
        setPolicies((current) => [...current, ...page.items]);
        setNextCursor(page.nextCursor);
      })}>Load more policies</button>}
      {!loading && actor && policies.length === 0 && <p>No policies in your authorized scope.</p>}
    </div>
    {can("approve") || can("reject") ? <div id="policy-review-queue" className="panel policyGovernanceSection"><h3>Pending approval queue</h3>
      {queue.length === 0 ? <p>No assigned independent reviews.</p> : <ul>{queue.map((item) =>
        <li key={item.id}><button type="button" onClick={() => openPolicy(item)}>{item.draft.policyId} · {item.draftSha256}</button></li>)}</ul>}
    </div> : null}
    {can("create") && <div id="policy-draft-editor" className="panel policyGovernanceSection"><h3>{selected?.status === "DRAFT" ? "Edit draft" : "New draft"}</h3>
      <p>Review the full criteria and thresholds before saving. Authority identities are set by the backend.</p>
      <button type="button" disabled={busy} onClick={() => {
        selectPolicy(null);
        setEditor(emptyPolicyDraft(schema));
      }}>New draft</button>
      {editor && <PolicyDraftWizard key={selectedId || "new"} draft={editor} onChange={setEditor} schema={schema}
        approvers={approvers} savedDraft={selected?.status === "DRAFT" ? editableDraft(selected) : null}
        busy={busy || !!pendingMutation} onSave={saveDraft} />}
    </div>}
    {selected && <div id="policy-detail" className="panel policyGovernanceSection"><h3>Policy detail · {selected.draft.policyId}</h3>
      <p>Status: {POLICY_STATES.includes(selected.status) ? selected.status : "Unavailable"} · immutable draft SHA-256: <code>{selected.draftSha256}</code></p>
      <p>Author: {selected.authorActorId} · intended approver: {selected.draft.approverIdentity}</p>
      <p>Scope: {selected.draft.governanceScope?.institutionalScope} / {selected.draft.governanceScope?.environment} · use: {selected.draft.intendedUse}</p>
      <p>Effective: {selected.draft.effectiveFromInclusive} – {selected.draft.effectiveToExclusive}</p>
      {exactDraft(selected) ? <details open><summary>Exact {selected.status === "DRAFT" ? "draft" : "submitted revision"} and thresholds</summary>
        <pre className="policyGovernanceJson">{JSON.stringify(exactDraft(selected), null, 2)}</pre></details>
        : <p role="alert">Exact threshold read-back is unavailable. Review and decisions are disabled until the policy is refreshed from an exact-capable server.</p>}
      {selected.status === "DRAFT" && can("submit") && selected.authorActorId === actor?.actorId &&
        <button type="button" disabled={busy || !!pendingMutation || !exactDraft(selected)} onClick={() => confirmAction("submit", null)}>Review SHA and submit with WebAuthn</button>}
      {selected.status === "SUBMITTED" && <div><h4>Independent review</h4>
        {ownPolicy && <p>You authored this policy and cannot review it.</p>}
        {canReview && <><p>Confirm the complete immutable content above before deciding.</p>
          <label htmlFor="policy-review-rationale">Rationale</label>
          <textarea id="policy-review-rationale" value={rationale} onChange={(event) => setRationale(event.target.value)} />
          <p>The rationale is bound to the WebAuthn challenge and visible in authorized history.</p>
          <button type="button" disabled={busy || !!pendingMutation || !exactDraft(selected) || !rationale.trim() || !can("approve")} onClick={() => confirmAction("review", "APPROVE")}>Approve with WebAuthn</button>
          <button type="button" disabled={busy || !!pendingMutation || !exactDraft(selected) || !rationale.trim() || !can("reject")} onClick={() => confirmAction("review", "REJECT")}>Reject with WebAuthn</button></>}
      </div>}
      {selected.status === "APPROVED" && can("publish:request") &&
        <button type="button" disabled={busy || !!pendingMutation} onClick={requestPublication}>Request publication</button>}
      <div><h4>Publication and trust</h4>
        {publication?.requestId && <p>Original publication request: <code>{publication.requestId}</code></p>}
        {publication?.state === "BLOCKED" && <p role="alert">Publication is blocked. Inspect durable policy and evidence before requesting recovery.</p>}
        {publication?.state === "CLAIMED" && <p role="status">A worker holds the publication lease. The commit outcome may be uncertain until durable reconciliation completes.</p>}
        {publication?.state === "RETRYABLE" && <p>Publication is awaiting a bounded worker retry.</p>}
        {publication?.state === "PUBLISHED" && <p role="status">The policy publication commit and job acknowledgement are confirmed.</p>}
        {can("publication:recover") && recovery && <div>
          <p>Job {recovery.state}; proposal {recovery.proposalState || "unknown"}; attempts {recovery.attempts}; recoveries {recovery.recoveryCount}; reconciliations {recovery.reconciliationCount ?? "unknown"}.</p>
          <p>Committed publication: {recovery.classification || "OUTCOME_UNKNOWN"}; historical integrity {recovery.classificationDiagnostic || "unavailable"}.</p>
          {recovery.publicationReceipt && <p>Immutable receipt: {recovery.publicationReceipt.policyId} revision {recovery.publicationReceipt.revision}; SHA-256 {recovery.publicationReceipt.canonicalSha256}; published {recovery.publicationReceipt.publishedAt}.</p>}
          <p>{recovery.classification === "IMMUTABLE_CONFLICT" ? "Immutable conflict requires incident investigation." : ""}</p>
          <button type="button" disabled={busy || !!pendingMutation || !recovery.reconcileSafe}
            onClick={() => runPublicationOperation("reconciliation")}>Reconcile committed publication</button>
          <button type="button" disabled={busy || !!pendingMutation || !recovery.retrySafe}
            onClick={() => runPublicationOperation("recovery")}>Retry new signing attempt</button>
          {recovery.attemptHistory?.length > 0 && <ol>{recovery.attemptHistory.map((attempt) =>
            <li key={attempt.id}>Attempt {attempt.attempt}: {attempt.outcome}; {attempt.failureCode || "no failure code"}</li>)}</ol>}
          {recovery.recoveryHistory?.length > 0 && <ol>{recovery.recoveryHistory.map((event) =>
            <li key={event.operationId}>{event.requestedAt}; {event.previousFailureCode}; attempt {event.previousAttempts}; operator {event.actorId}</li>)}</ol>}
          {recovery.reconciliationHistory?.length > 0 && <ol>{recovery.reconciliationHistory.map((event) =>
            <li key={event.operationId}>Reconciled {event.reconciledAt} by {event.actorId}; SHA-256 {event.policyCanonicalSha256}</li>)}</ol>}
        </div>}
        <p>Job: {publication?.state || "Loading"}{publication?.failureCode ? ` · ${publication.failureCode}` : ""}</p>
        <p>Issuer signature: {publication?.signatureStatus || "UNAVAILABLE"}</p>
        <p>Independent approval evidence: {publication?.approvalEvidenceStatus || "UNAVAILABLE"}</p>
        <p>Full policy authorization: {publication?.verificationStatus || "UNAVAILABLE"}{publication?.verificationReason ? ` · ${publication.verificationReason}` : ""}</p>
        <p>Model promotion: separate workflow, not evaluated here. Runtime deployment authorization: separate control, not evaluated here.</p>
      </div>
      {can("audit:read") && <div><h4>Policy and publication history</h4>
        {historyCursor !== null && <button type="button" disabled={busy} onClick={() => act(async () => {
          const signal = selectionReadRef.current?.signal;
          if (!signal || signal.aborted) return;
          const page = await api.getPolicyHistoryPage(selected.id,
            { size: 25, afterVersion: historyCursor }, { signal });
          if (signal.aborted) return;
          setHistory((current) => [...(current || []), ...page.items]);
          setHistoryCursor(page.nextCursor);
        })}>Load more history</button>}
        {history === null ? <p>Loading authorized history…</p> : <ol>{history.map((event) =>
          <li key={event.id}>{event.action} · {event.fromStatus} → {event.toStatus} · {event.committedAt}
            {event.rationale && <span> · Rationale: {event.rationale}</span>}</li>)}</ol>}
      </div>}
    </div>}
    {can("credential:enroll") && <div id="policy-webauthn" className="panel policyGovernanceSection"><h3>WebAuthn credential</h3>
      <label>Approved enrollment grant <input type="password" autoComplete="off" value={enrollmentGrant}
        onChange={(event) => setEnrollmentGrant(event.target.value)} /></label>
      <button type="button" disabled={busy || !enrollmentGrant.trim()} onClick={enrollCredential}>Register credential</button>
      <button type="button" disabled={busy} onClick={() => act(async () => setCredentials(await api.listPolicyCredentials()))}>Show my credentials</button>
      {credentials && <p>{credentials.length} registered credential(s).</p>}
    </div>}
  </section>;
}
