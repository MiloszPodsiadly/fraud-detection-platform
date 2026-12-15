import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { isValidModelCard } from "../governance/modelCardValidation.js";
import type { ModelCard } from "../governance/modelCardValidation.js";
import { isOrderedCanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";
import type { LifecycleState, ModelPromotionAssessment, ModelPromotionSelector, ModelPromotionState } from "../governance/modelPromotionContracts.js";
import { LoadingPanel } from "./LoadingPanel.jsx";
import { ModelPromotionEmergencyPanel } from "./ModelPromotionEmergencyPanel.js";
import { useModelPromotionWorkflow } from "../workspace/useModelPromotionWorkflow.js";

type GovernanceEnvironment = "DEVELOPMENT" | "TEST" | "PRODUCTION";
type GovernanceIntendedUse = "FRAUD_RISK_SCORING" | "";
type CardSelection = Omit<ModelPromotionSelector, "environment" | "intendedUse" | "fromInclusive" | "toInclusive">
  & { fromInclusive: string; toInclusive: string };
type Workflow = ReturnType<typeof useModelPromotionWorkflow>;
type Proposal = ModelPromotionState["proposals"][number];
type DetailRow = readonly [label: string, value: string | number];

interface ModelPromotionPanelProps {
  workflow: Workflow;
  modelCard: unknown;
  canRead?: boolean;
  canRegister?: boolean;
  canPropose?: boolean;
  canApprove?: boolean;
  canReject?: boolean;
  canRetire?: boolean;
  canRequestEmergency?: boolean;
  canAuthorizeEmergency?: boolean;
  canAuditEmergency?: boolean;
}

const ENVIRONMENTS: readonly GovernanceEnvironment[] = ["DEVELOPMENT", "TEST", "PRODUCTION"];

export function ModelPromotionPanel({
  workflow,
  modelCard,
  canRead,
  canRegister,
  canPropose,
  canApprove,
  canReject,
  canRetire,
  canRequestEmergency,
  canAuthorizeEmergency,
  canAuditEmergency
}: ModelPromotionPanelProps) {
  const [environment, setEnvironment] = useState<GovernanceEnvironment | "">("");
  const [intendedUse, setIntendedUse] = useState<GovernanceIntendedUse>("");
  const validCard: ModelCard | null = isValidModelCard(modelCard) ? modelCard : null;
  const cardSelection = useMemo(() => selectionForCurrentCard(validCard), [validCard]);
  const cardSelectionKey = cardSelection === null ? null : JSON.stringify(cardSelection);
  const previousCardKey = useRef<string | null>(null);
  const hasCompleteEvidenceWindow = cardSelection !== null
    && isOrderedCanonicalUtcTimestamp(cardSelection.fromInclusive, cardSelection.toInclusive);
  const canLoadSelection = canRead === true && cardSelection !== null
    && isGovernanceEnvironment(environment) && intendedUse === "FRAUD_RISK_SCORING";

  useEffect(() => {
    if (cardSelection === null || cardSelectionKey === null) {
      if (previousCardKey.current !== null) {
        workflow.clear();
        setEnvironment("");
        setIntendedUse("");
      }
      previousCardKey.current = null;
      return;
    }
    if (previousCardKey.current !== cardSelectionKey) {
      if (previousCardKey.current !== null) workflow.clear();
      previousCardKey.current = cardSelectionKey;
      setEnvironment("");
      setIntendedUse("");
    }
  }, [cardSelection, cardSelectionKey, workflow.clear]);

  useEffect(() => {
    if (canRead !== true) workflow.clear();
  }, [canRead, workflow.clear]);

  function updateEnvironment(event: ChangeEvent<HTMLSelectElement>): void {
    const value = event.currentTarget.value;
    if (value === "" || isGovernanceEnvironment(value)) setEnvironment(value);
    workflow.clear();
  }

  function updateIntendedUse(event: ChangeEvent<HTMLSelectElement>): void {
    const value = event.currentTarget.value;
    if (value === "" || value === "FRAUD_RISK_SCORING") setIntendedUse(value);
    workflow.clear();
  }

  function load(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (canRead !== true || !cardSelection
        || !isGovernanceEnvironment(environment) || intendedUse !== "FRAUD_RISK_SCORING") return;
    void workflow.load({ ...cardSelection, environment, intendedUse });
  }

  const pending = workflow.state?.proposals.filter((proposal) => proposal.reviewStatus === "PENDING") ?? [];
  const stateErrorStatus = errorStatus(workflow.stateError);
  const mutationError = errorDetails(workflow.mutationError);
  const mutationTitle = mutationError.status === 409 || mutationError.code === "RECEIPT_CONFLICT"
    ? "Command conflict"
    : mutationError.code === "UNCERTAIN_OUTCOME" || workflow.hasRetryableMutation
      ? "Command outcome uncertain"
      : "Command not completed";

  return (
    <section className="panel modelCardPanel" id="model-promotion">
      <div className="panelHeader"><div><p className="eyebrow">Authoritative workflow</p><h2>Model Promotion</h2></div></div>
      <p className="sectionCopy">Governance evidence, reviewability, approval and deployment are separate controls. A CHAMPION state never confirms runtime activation.</p>
      {canRead === false && <State title="Access denied" message="Required permission: model-promotion:read." />}
      {canRead !== false && (
        <form className="filterGrid" onSubmit={load}>
          {!validCard && <State title="No trusted current model" message="A validated current Model Card is required. This workspace has no candidate catalog to select from." />}
          {validCard && cardSelection && (
            <details className="shadowPerformanceSubpanel modelCardSelectorDetails">
              <summary>Show model identity and supported evidence window</summary>
              <dl className="evidenceDefinitionList">
                <div><dt>Source</dt><dd>Configured current Model Card</dd></div>
                <div><dt>Card generated</dt><dd>{validCard.generatedAt}</dd></div>
                <div><dt>Model name</dt><dd><code>{cardSelection.modelName}</code></dd></div>
                <div><dt>Model version</dt><dd><code>{cardSelection.modelVersion}</code></dd></div>
                <div><dt>Feature contract</dt><dd><code>{cardSelection.featureContractVersion}</code></dd></div>
                <div><dt>Artifact SHA-256</dt><dd><code>{cardSelection.modelArtifactSha256}</code></dd></div>
                <div><dt>Evidence time basis</dt><dd>{validCard.evaluationSummary?.evaluationWindow.timeBasis || "UNAVAILABLE"}</dd></div>
                <div><dt>Window from (UTC)</dt><dd>{cardSelection.fromInclusive || "UNAVAILABLE"}</dd></div>
                <div><dt>Window to (UTC)</dt><dd>{cardSelection.toInclusive || "UNAVAILABLE"}</dd></div>
              </dl>
            </details>
          )}
          <label className="filterField">
            <span>Governance environment</span>
            <select aria-label="Governance environment" value={environment} onChange={updateEnvironment} required>
              <option value="">Select an environment</option>
              {ENVIRONMENTS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="filterField">
            <span>Intended use</span>
            <select aria-label="Intended use" value={intendedUse} onChange={updateIntendedUse} required>
              <option value="">Select an intended use</option>
              <option value="FRAUD_RISK_SCORING">FRAUD_RISK_SCORING</option>
            </select>
          </label>
          <p className="sectionCopy">Environment and intended use are explicit governance selectors. They are never inferred from the model card; the server validates them for every request.</p>
          {validCard && !hasCompleteEvidenceWindow && (
            <State title="Bounded evaluation window unavailable" message="Lifecycle state and history can still be read from the exact current model identity. Assessment and new transition proposals require a supported evaluation window; no window is guessed." />
          )}
          <div className="filterActions"><button className="primaryButton" type="submit" disabled={!canLoadSelection || workflow.isLoading}>Load authoritative governance</button></div>
        </form>
      )}
      {workflow.isLoading && <LoadingPanel label="Loading authoritative model-promotion governance..." />}
      {Boolean(workflow.stateError) && stateErrorStatus !== 404 && <State title="Governance state unavailable" message={errorMessage(workflow.stateError)} />}
      {stateErrorStatus === 404 && <State title="Candidate not registered" message="No authoritative lifecycle state exists for this exact model and scope. Assessment diagnostics may still be available." />}
      {Boolean(workflow.assessmentError) && <State title="Assessment unavailable" message={errorMessage(workflow.assessmentError)} />}
      {Boolean(workflow.mutationError) && (
        <State
          title={mutationTitle}
          message={errorMessage(workflow.mutationError)}
          action={workflow.hasRetryableMutation
            ? <button className="secondaryButton" type="button" disabled={workflow.isMutating} onClick={() => void workflow.retryLastMutation()}>Resolve original operation</button>
            : undefined}
        />
      )}
      {workflow.state && <StateDetails state={workflow.state} />}
      {workflow.assessment && <AssessmentDetails assessment={workflow.assessment} />}
      {workflow.assessment && !workflow.assessment.formalRecommendationEligible && (
        <State title="Formal recommendation assessment blocked" message={assessmentBlockerMessage(workflow.assessment)} />
      )}
      {canRead !== false && (
        <Actions workflow={workflow} state={workflow.state} pending={pending}
          canRegister={canRegister === true && stateErrorStatus === 404 && canLoadSelection}
          canPropose={canPropose === true && hasCompleteEvidenceWindow}
          canApprove={canApprove} canReject={canReject}
          canRetire={canRetire === true && hasCompleteEvidenceWindow} />
      )}
      {(canRequestEmergency === true || canAuthorizeEmergency === true || canAuditEmergency === true) && (
        <ModelPromotionEmergencyPanel
          workflow={workflow}
          state={workflow.state}
          pending={pending}
          canRequest={canRequestEmergency}
          canAuthorize={canAuthorizeEmergency}
          canAudit={canAuditEmergency}
        />
      )}
    </section>
  );
}

interface ActionsProps {
  workflow: Workflow;
  state: ModelPromotionState | null;
  pending: Proposal[];
  canRegister?: boolean;
  canPropose?: boolean;
  canApprove?: boolean;
  canReject?: boolean;
  canRetire?: boolean;
}

function Actions({ workflow, state, pending, canRegister, canPropose, canApprove, canReject, canRetire }: ActionsProps) {
  const [target, setTarget] = useState<LifecycleState | "">("");
  const [rationale, setRationale] = useState("");
  useEffect(() => {
    setTarget(state?.structurallyAllowedTargetStates.find((value) => value !== "RETIRED") ?? "");
  }, [state]);

  return (
    <div className="shadowPerformanceStack">
      <section className="shadowPerformanceSubpanel">
        <h3>Lifecycle action requests</h3>
        {!state && canRegister === true && (
          <button className="primaryButton" type="button" disabled={workflow.isMutating || workflow.hasRetryableMutation} onClick={() => void workflow.register()}>Register candidate</button>
        )}
        {(state || pending.length > 0) && (
          <label className="filterField"><span>Operator rationale</span><textarea value={rationale} onChange={(event) => setRationale(event.currentTarget.value)} required /></label>
        )}
        {state && canPropose === true && target && (
          <>
            <label className="filterField">
              <span>Structurally supported target (not approved)</span>
              <select value={target} onChange={(event) => {
                const requested = event.currentTarget.value;
                const selected = state.structurallyAllowedTargetStates.find((value) => value === requested);
                if (selected && selected !== "RETIRED") setTarget(selected);
              }}>
                {state.structurallyAllowedTargetStates.filter((value) => value !== "RETIRED").map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button className="primaryButton" type="button" disabled={workflow.isMutating || workflow.hasRetryableMutation || !rationale.trim()} onClick={() => void workflow.propose(target, rationale)}>Submit independent-review proposal</button>
          </>
        )}
        {state?.structurallyAllowedTargetStates.includes("RETIRED") && canRetire === true && (
          <button className="secondaryButton" type="button" disabled={workflow.isMutating || workflow.hasRetryableMutation || !rationale.trim()} onClick={() => void workflow.retire(rationale)}>Propose retirement</button>
        )}
        {pending.map((proposal) => (
          <div key={proposal.proposalId}>
            <p>Pending proposal: {proposal.requestedTargetState}</p>
            {canApprove === true && <button className="primaryButton" type="button" disabled={workflow.isMutating || workflow.hasRetryableMutation || !rationale.trim()} onClick={() => void workflow.review(proposal.proposalId, "APPROVED", rationale)}>Independently approve</button>}
            {canReject === true && <button className="secondaryButton" type="button" disabled={workflow.isMutating || workflow.hasRetryableMutation || !rationale.trim()} onClick={() => void workflow.review(proposal.proposalId, "REJECTED", rationale)}>Reject proposal</button>}
          </div>
        ))}
        <p className="sectionCopy">Listed targets are structurally supported lifecycle transitions, not evidence eligibility or approval. Current policy and evidence may block a proposal; an independent reviewer must approve a valid proposal. CHAMPION never authorizes runtime deployment. The server revalidates principal, environment scope, evidence, policy and reviewer independence before commit.</p>
      </section>
    </div>
  );
}

function StateDetails({ state }: { state: ModelPromotionState }) {
  return (
    <div className="shadowPerformanceGrid">
      <Section title="Authoritative lifecycle" rows={[
        ["Model", state.artifactIdentity.modelName],
        ["Version", state.artifactIdentity.modelVersion],
        ["Feature contract", state.artifactIdentity.featureContractVersion],
        ["Artifact SHA-256", state.artifactIdentity.modelArtifactSha256],
        ["Scope", `${state.governanceScope.institutionalScope} / ${state.governanceScope.environment}`],
        ["Intended use", state.intendedUse],
        ["Current lifecycle state", state.lifecycleState],
        ["Expected/current revision", state.currentRevision],
        ["Structurally supported targets (not eligibility)", state.structurallyAllowedTargetStates.join(", ") || "None"],
        ["Deployment status", state.deploymentStatus]
      ]} />
      <List title="Decision history" items={state.decisionHistory.map((decision) => `${decision.committedAt}: ${decision.eventType} → ${decision.resultingState} (revision ${decision.resultingRevision})`)} />
      <List title="Proposal and approval history" items={state.proposals.map((proposal) => `${proposal.submittedAt}: ${proposal.requestedTargetState} — ${proposal.reviewStatus}${proposal.reviewOutcome ? ` (${proposal.reviewOutcome})` : ""}`)} />
    </div>
  );
}

function AssessmentDetails({ assessment }: { assessment: ModelPromotionAssessment }) {
  const policy = assessment.appliedPolicy;
  const policySignatureTrust = policy.resolutionStatus === "AVAILABLE" && policy.authority === "INSTITUTIONAL_APPROVED"
    ? "VERIFIED"
    : policy.authority === "NON_INSTITUTIONAL_TEST" ? "NOT_INSTITUTIONAL" : "UNAVAILABLE";
  return (
    <div className="shadowPerformanceGrid">
      <Section title="Evidence-bound assessment" rows={[
        ["Assessment timestamp", assessment.assessmentCreatedAt],
        ["Status", assessment.assessmentStatus],
        ["Policy", `${policy.policyId || "UNAVAILABLE"} / ${policy.canonicalSha256 || "UNAVAILABLE"}`],
        ["Signed policy trust", policySignatureTrust],
        ["Policy approval authority (not model approval)", policy.authority || "UNAVAILABLE"],
        ["Evidence bundle SHA-256", assessment.sourceEvidence.evidenceBundleSha256],
        ["Model Card manifest", assessment.sourceEvidence.modelCardManifestSha256],
        ["Shadow Performance manifest", assessment.sourceEvidence.shadowPerformanceManifestSha256],
        ["Human reviewable", yesNo(assessment.humanReviewable)],
        ["Formal recommendation eligible", yesNo(assessment.formalRecommendationEligible)],
        ["Governance approved", yesNo(assessment.governanceApproved)],
        ["Deployment authorized", yesNo(assessment.deploymentAuthorized)],
        ["Deployment status", assessment.deploymentStatus]
      ]} />
      <List title="Criterion-by-criterion outcome" items={assessment.criteria.map((criterion) => `${criterion.criterion}: ${criterion.outcome} — ${criterion.reason}; source ${criterion.evidenceSource}; verification ${criterion.requiredVerificationLevel}`)} />
      <List title="Blockers" items={assessment.blockers} />
      <List title="Limitations and missing operational evidence" items={assessment.limitations} />
    </div>
  );
}

function Section({ title, rows }: { title: string; rows: readonly DetailRow[] }) {
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>{title}</h3>
      <dl className="shadowPerformanceDefinitionList">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}
      </dl>
    </section>
  );
}

function List({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>{title}</h3>
      {items.length > 0
        ? <ul className="shadowPerformanceList">{items.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul>
        : <p className="sectionCopy">None recorded.</p>}
    </section>
  );
}

function State({ title, message, action }: { title: string; message: string; action?: ReactNode }) {
  return <div className="statePanel warningPanel" role="status"><h3>{title}</h3><p>{message}</p>{action}</div>;
}

function yesNo(value: boolean): string {
  return value ? "YES" : "NO";
}

function errorMessage(error: unknown): string {
  const details = errorDetails(error);
  return details.message || "The authoritative model-promotion API could not complete this request.";
}

function errorStatus(error: unknown): number | undefined {
  return errorDetails(error).status;
}

function errorDetails(error: unknown): { message?: string; status?: number; code?: string } {
  if (error instanceof Error) {
    const status = "status" in error ? error.status : undefined;
    const code = "code" in error ? error.code : undefined;
    return {
      message: error.message,
      ...(typeof status === "number" ? { status } : {}),
      ...(typeof code === "string" ? { code } : {})
    };
  }
  if (!isRecord(error)) return {};
  return {
    ...(typeof error.message === "string" ? { message: error.message } : {}),
    ...(typeof error.status === "number" ? { status: error.status } : {}),
    ...(typeof error.code === "string" ? { code: error.code } : {})
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGovernanceEnvironment(value: string): value is GovernanceEnvironment {
  return ENVIRONMENTS.some((environment) => environment === value);
}

function selectionForCurrentCard(card: ModelCard | null): CardSelection | null {
  if (card === null) return null;
  const window = card.evaluationSummary?.evaluationWindow;
  return {
    modelName: card.subject.modelName,
    modelVersion: card.subject.modelVersion,
    featureContractVersion: card.subject.featureContractVersion,
    modelArtifactSha256: card.subject.modelArtifactSha256,
    fromInclusive: window?.fromInclusive || "",
    toInclusive: window?.toInclusive || ""
  };
}

function assessmentBlockerMessage(assessment: ModelPromotionAssessment): string {
  return assessment.blockers.length > 0
    ? assessment.blockers.join("; ")
    : "The evidence assessment cannot support a promotion proposal.";
}
