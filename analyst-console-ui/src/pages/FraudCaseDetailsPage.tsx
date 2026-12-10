import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.jsx";
import { isAbortError } from "../api/alertsApi.js";
import { AUTHORITIES, hasAuthority } from "../auth/session.js";
import { DetailHeader } from "../components/DetailHeader.jsx";
import { DetailStateBanner } from "../components/DetailStateBanner.jsx";
import { ErrorState } from "../components/ErrorState.jsx";
import { EngineIntelligencePanel } from "../components/EngineIntelligencePanel.jsx";
import { FraudCaseEvidenceSummarySection } from "../components/FraudCaseEvidenceSummarySection.jsx";
import { FraudCaseEvidenceTimelineSection } from "../components/FraudCaseEvidenceTimelineSection.jsx";
import { InvestigationLayout } from "../components/InvestigationLayout.jsx";
import { InvestigationTableViewport } from "../components/InvestigationPresentation.jsx";
import { FraudCaseReadSurfaceLayout } from "../components/FraudCaseReadSurfaceLayout.jsx";
import { LoadingPanel } from "../components/LoadingPanel.jsx";
import { RiskBadge } from "../components/RiskBadge.jsx";
import { WorkQueueBadge } from "../components/fraudCaseWorkQueue/WorkQueueBadge.jsx";
import { PermissionNotice } from "../components/SecurityStatePanels.jsx";
import { formatAmount, formatDateTime, formatScore } from "../utils/format.js";
import { createIdempotencyKey } from "../utils/idempotencyKey.js";

const CASE_STATUSES: readonly FraudCaseStatus[] = ["IN_REVIEW", "CONFIRMED_FRAUD", "FALSE_POSITIVE", "CLOSED"];
const SECURE_REQUEST_ID_ERROR = "Secure request identifier could not be generated. Reload the page and try again.";

type FraudCaseDetailState = "loading" | "loaded" | "access-denied" | "runtime-not-ready" | "stale" | "unavailable";
type FraudCaseStatus = "OPEN" | "IN_REVIEW" | "ESCALATED" | "RESOLVED" | "REOPENED" | "CONFIRMED_FRAUD" | "FALSE_POSITIVE" | "CLOSED";
interface FraudCaseTransaction {
  transactionId: string;
  riskLevel?: string | null;
  correlationId?: string | null;
  transactionAmount?: unknown;
  amountPln?: unknown;
  transactionTimestamp?: string | null;
  fraudScore?: number | null;
}
interface FraudCaseDetails {
  caseId: string;
  caseNumber?: string | null;
  status: FraudCaseStatus;
  priority?: string | null;
  suspicionType?: string | null;
  reason?: string | null;
  riskLevel?: string | null;
  totalAmountPln?: unknown;
  aggregationWindow?: string | null;
  thresholdPln?: unknown;
  transactions?: FraudCaseTransaction[];
  firstTransactionAt?: string | null;
  lastTransactionAt?: string | null;
  createdAt?: string | null;
  analystId?: string | null;
  assignedInvestigatorId?: string | null;
  decisionReason?: string | null;
  decisionTags?: string[];
  closureReason?: string | null;
  updatedAt?: string | null;
}
interface DecisionFormState {
  status: FraudCaseStatus;
  analystId: string;
  decisionReason: string;
  tags: string;
}
interface SubmitState {
  isSubmitting: boolean;
  error: string;
  success: string;
  warning: string;
}
interface FraudCaseDetailsPageProps {
  caseId: string;
  session: WorkspaceRuntime["session"];
  apiClient: NonNullable<WorkspaceRuntime["apiClient"]>;
  canReadFraudCase?: boolean;
  workspaceLabel?: string;
  onBack: () => void;
  onCaseUpdated?: () => unknown;
}

export function FraudCaseDetailsPage({
  caseId,
  session,
  apiClient,
  canReadFraudCase = true,
  workspaceLabel = "Fraud Case",
  onBack,
  onCaseUpdated
}: FraudCaseDetailsPageProps) {
  const [fraudCase, setFraudCase] = useState<FraudCaseDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [detailState, setDetailState] = useState<FraudCaseDetailState>("loading");
  const [lastSuccessfulLoadAt, setLastSuccessfulLoadAt] = useState<string | null>(null);
  const [expandedTransactionId, setExpandedTransactionId] = useState<string | null>(null);
  const [form, setForm] = useState<DecisionFormState>({
    status: "IN_REVIEW",
    analystId: "",
    decisionReason: "",
    tags: "rapid-transfer, grouped-low-risk"
  });
  const [decisionIdempotencyKey, setDecisionIdempotencyKey] = useState("");
  const [submitState, setSubmitState] = useState<SubmitState>({ isSubmitting: false, error: "", success: "", warning: "" });
  const loadRequestSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const mutationAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(false);
  const currentContextRef = useRef({ caseId, apiClient });
  const currentCaseRef = useRef<FraudCaseDetails | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const detailHeadingId = `detail-heading-fraud-case-${safeDomId(caseId)}`;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadAbortRef.current?.abort();
      mutationAbortRef.current?.abort();
      loadRequestSeqRef.current += 1;
      mutationSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    currentContextRef.current = { caseId, apiClient };
    mutationAbortRef.current?.abort();
    mutationAbortRef.current = null;
    mutationSeqRef.current += 1;
    setSubmitState({ isSubmitting: false, error: "", success: "", warning: "" });
  }, [apiClient, caseId]);

  useEffect(() => {
    currentCaseRef.current = fraudCase;
  }, [fraudCase]);

  useEffect(() => {
    if (!isLoading) {
      headingRef.current?.focus();
    }
  }, [caseId, isLoading]);

  const loadCase = useCallback(async () => {
    if (canReadFraudCase !== true) {
      loadAbortRef.current?.abort();
      setIsLoading(false);
      setError("");
      setDetailState(canReadFraudCase === false ? "access-denied" : "runtime-not-ready");
      return { status: canReadFraudCase === false ? "access-denied" : "runtime-not-ready" };
    }
    loadAbortRef.current?.abort();
    const abortController = new AbortController();
    loadAbortRef.current = abortController;
    const requestSeq = loadRequestSeqRef.current + 1;
    loadRequestSeqRef.current = requestSeq;
    const currentCaseId = caseId;
    const currentApiClient = apiClient;
    setIsLoading(true);
    setError("");
    setDetailState("loading");
    try {
      const response: unknown = await currentApiClient.getFraudCase(currentCaseId, { signal: abortController.signal });
      if (!isFraudCaseDetails(response)) throw new Error("Fraud case detail response could not be validated.");
      const nextCase = response;
      if (!isCurrentLoad(requestSeq, abortController.signal, loadRequestSeqRef, mountedRef)) {
        return;
      }
      setFraudCase(nextCase);
      setLastSuccessfulLoadAt(new Date().toISOString());
      setDetailState("loaded");
      setForm({
        status: nextCase.status === "OPEN" ? "IN_REVIEW" : nextCase.status,
        analystId: session?.userId || nextCase.analystId || nextCase.assignedInvestigatorId || "",
        decisionReason: nextCase.decisionReason || "",
        tags: (nextCase.decisionTags || ["rapid-transfer", "grouped-low-risk"]).join(", ")
      });
      setDecisionIdempotencyKey("");
    } catch (apiError) {
      if (loadRequestSeqRef.current !== requestSeq || isAbortError(apiError)) {
        return;
      }
      setError(errorMessage(apiError));
      setDetailState(currentCaseRef.current ? "stale" : "unavailable");
    } finally {
      if (loadRequestSeqRef.current === requestSeq) {
        setIsLoading(false);
        if (loadAbortRef.current === abortController) {
          loadAbortRef.current = null;
        }
      }
    }
  }, [apiClient, canReadFraudCase, caseId, session?.userId]);

  useEffect(() => {
    loadCase();
    return () => {
      loadAbortRef.current?.abort();
      loadRequestSeqRef.current += 1;
    };
  }, [loadCase]);

  if (isLoading) {
    return <LoadingPanel label="Loading fraud case..." />;
  }

  if (canReadFraudCase !== true) {
    return (
      <div className="pageEnter">
        <section className="panel detailsMain">
          <DetailHeader
            title="Fraud case detail"
            entityType="Fraud case"
            entityId={caseId}
            workspaceLabel={workspaceLabel}
            actionState={canReadFraudCase === false ? "Case update unavailable: missing authority" : "Case update unavailable: runtime not ready"}
            onBack={onBack}
            headingRef={headingRef}
            headingId={detailHeadingId}
          />
          <DetailStateBanner
            state={canReadFraudCase === false ? "access-denied" : "runtime-not-ready"}
            message={canReadFraudCase === false ? "This session does not include fraud case read authority." : "Fraud case detail cannot load until runtime capabilities are ready."}
          />
        </section>
      </div>
    );
  }

  if (error && !fraudCase) {
    return <ErrorState message={error} onRetry={loadCase} />;
  }
  if (!fraudCase) {
    return <ErrorState message="Fraud case detail is temporarily unavailable." onRetry={loadCase} />;
  }

  const canUpdateCase = hasAuthority(session, AUTHORITIES.FRAUD_CASE_UPDATE);
  const canSubmitEngineIntelligenceFeedback = hasAuthority(session, AUTHORITIES.ENGINE_INTELLIGENCE_FEEDBACK_WRITE);
  const actionDisabled = submitState.isSubmitting || !canUpdateCase || detailState === "stale";
  const actionState = fraudCaseActionState({ canUpdateCase, detailState });

  function changeForm(patch: Partial<DecisionFormState>): void {
    setForm((current) => ({ ...current, ...patch }));
    setDecisionIdempotencyKey("");
    setSubmitState((current) => ({ ...current, error: "", success: "", warning: "" }));
  }

  async function submitDecision(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!canUpdateCase || detailState === "stale" || mutationAbortRef.current) {
      return;
    }
    const abortController = new AbortController();
    mutationAbortRef.current = abortController;
    const mutationSeq = mutationSeqRef.current + 1;
    mutationSeqRef.current = mutationSeq;
    const currentCaseId = caseId;
    const currentApiClient = apiClient;
    setSubmitState({ isSubmitting: true, error: "", success: "", warning: "" });
    try {
      let idempotencyKey: string;
      try {
        idempotencyKey = decisionIdempotencyKey || createIdempotencyKey("fraud-case-update");
      } catch {
        setSubmitState({ isSubmitting: false, error: SECURE_REQUEST_ID_ERROR, success: "", warning: "" });
        return;
      }
      setDecisionIdempotencyKey(idempotencyKey);
      // Abort only protects the frontend request lifecycle; an unsafe request that reached the server may still complete.
      const response: unknown = await currentApiClient.updateFraudCase(currentCaseId, {
        status: form.status,
        analystId: session?.userId || form.analystId,
        decisionReason: form.decisionReason,
        tags: form.tags.split(",").map((tag) => tag.trim()).filter(Boolean)
      }, { idempotencyKey, signal: abortController.signal });
      if (!isCurrentMutation(mutationSeq, currentCaseId, currentApiClient, abortController.signal, mutationSeqRef, mountedRef, currentContextRef)) {
        return;
      }
      const responseRecord = isRecord(response) ? response : null;
      const updatedCandidate = responseRecord?.updated_case || responseRecord?.updatedCase
        || responseRecord?.current_case_snapshot || responseRecord?.currentCaseSnapshot || response;
      if (!isFraudCaseDetails(updatedCandidate)) throw new Error("Updated fraud case response could not be validated.");
      const updatedCase = updatedCandidate;
      setFraudCase(updatedCase);
      setForm({
        status: updatedCase.status === "OPEN" ? "IN_REVIEW" : updatedCase.status,
        analystId: session?.userId || updatedCase.analystId || updatedCase.assignedInvestigatorId || "",
        decisionReason: updatedCase.decisionReason || "",
        tags: (updatedCase.decisionTags || []).join(", ")
      });
      setDecisionIdempotencyKey("");
      setSubmitState({ isSubmitting: false, error: "", success: "Case decision saved.", warning: "" });
      let refreshWarning = "";
      try {
        await onCaseUpdated?.();
      } catch {
        refreshWarning = "Case decision saved. Latest dashboard state could not be refreshed.";
      }
      if (!isCurrentMutation(mutationSeq, currentCaseId, currentApiClient, abortController.signal, mutationSeqRef, mountedRef, currentContextRef)) {
        return;
      }
      if (refreshWarning) {
        setSubmitState({ isSubmitting: false, error: "", success: "Case decision saved.", warning: refreshWarning });
      }
    } catch (apiError) {
      if (!isCurrentMutation(mutationSeq, currentCaseId, currentApiClient, abortController.signal, mutationSeqRef, mountedRef, currentContextRef)) {
        return;
      }
      if (isAbortError(apiError)) {
        setSubmitState({ isSubmitting: false, error: "", success: "", warning: "" });
        return;
      }
      setSubmitState({ isSubmitting: false, error: errorMessage(apiError), success: "", warning: "" });
    } finally {
      if (mutationSeqRef.current === mutationSeq && mutationAbortRef.current === abortController) {
        mutationAbortRef.current = null;
      }
    }
  }

  return (
    <div className="pageEnter">
      <InvestigationLayout variant="decision-rail">
        <section className="panel detailsMain">
          <DetailHeader
            title={fraudCase.suspicionType || "Fraud case"}
            entityType="Fraud case"
            entityId={fraudCase.caseNumber || fraudCase.caseId}
            workspaceLabel={workspaceLabel}
            status={fraudCase.status}
            riskLevel={fraudCase.riskLevel}
            actionState={actionState}
            lastLoadedAt={lastSuccessfulLoadAt}
            onBack={onBack}
            headingRef={headingRef}
            headingId={detailHeadingId}
          />
          <DetailStateBanner
            state={detailState === "stale" ? "stale" : null}
            message={detailState === "stale" ? staleFraudCaseMessage(error) : error}
            onRetry={loadCase}
            retryLabel={`Retry fraud case ${fraudCase.caseNumber || fraudCase.caseId} detail`}
          />
          <p className="sectionCopy">{fraudCase.reason}</p>

          <div className="metricGrid">
            <div className="metricCard">
              <strong>{formatPln(fraudCase.totalAmountPln)}</strong>
              <span>Total PLN</span>
            </div>
            <div className="metricCard">
              <strong>{fraudCase.transactions?.length || 0}</strong>
              <span>Transactions</span>
            </div>
            <div className="metricCard">
              <strong>{formatAggregationWindow(fraudCase.aggregationWindow)}</strong>
              <span>Aggregation window</span>
            </div>
            <div className="metricCard">
              <strong>{formatPln(fraudCase.thresholdPln)}</strong>
              <span>Threshold</span>
            </div>
          </div>

          {caseId && (
            <FraudCaseReadSurfaceLayout>
              <FraudCaseEvidenceSummarySection
                caseId={caseId}
                getFraudCaseEvidenceSummary={apiClient.getFraudCaseEvidenceSummary}
              />
              <FraudCaseEvidenceTimelineSection
                caseId={caseId}
                getFraudCaseEvidenceTimeline={apiClient.getFraudCaseEvidenceTimeline}
              />
            </FraudCaseReadSurfaceLayout>
          )}

          <section className="subPanel">
            <div className="panelHeader">
              <div>
                <p className="eyebrow">Evidence</p>
                <h2>Grouped transactions</h2>
              </div>
            </div>
            <InvestigationTableViewport label="Grouped fraud case transactions">
              <table className="alertTable">
                <thead>
                  <tr>
                    <th>Risk</th>
                    <th>Transaction</th>
                    <th>Amount</th>
                    <th>PLN</th>
                    <th>Timestamp</th>
                    <th className="numericCell">Score</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {(fraudCase.transactions || []).map((transaction) => {
                    const expanded = expandedTransactionId === transaction.transactionId;
                    return (
                      <Fragment key={transaction.transactionId}>
                        <tr key={transaction.transactionId}>
                          <td><RiskBadge riskLevel={transaction.riskLevel} /></td>
                          <td>
                            <strong>{transaction.transactionId}</strong>
                            <span>{transaction.correlationId || "No correlation"}</span>
                          </td>
                          <td>{formatAmount(transaction.transactionAmount)}</td>
                          <td>{formatPln(transaction.amountPln)}</td>
                          <td>{formatDateTime(transaction.transactionTimestamp)}</td>
                          <td className="numericCell">{formatScore(transaction.fraudScore)}</td>
                          <td>
                            <button
                              className="rowButton compactButton"
                              type="button"
                              aria-expanded={expanded}
                              onClick={() => setExpandedTransactionId(expanded ? null : transaction.transactionId)}
                            >
                              {expanded ? "Hide" : "Details"}
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="transactionDetailRow" key={`${transaction.transactionId}-details`}>
                            <td colSpan={7}>
                              <dl className="transactionDetailGrid">
                                <div>
                                  <dt>Transaction ID</dt>
                                  <dd>{transaction.transactionId}</dd>
                                </div>
                                <div>
                                  <dt>Correlation ID</dt>
                                  <dd>{transaction.correlationId || "Not supplied"}</dd>
                                </div>
                                <div>
                                  <dt>Original amount</dt>
                                  <dd>{formatAmount(transaction.transactionAmount)}</dd>
                                </div>
                                <div>
                                  <dt>PLN amount</dt>
                                  <dd>{formatPln(transaction.amountPln)}</dd>
                                </div>
                                <div>
                                  <dt>Fraud score</dt>
                                  <dd>{formatScore(transaction.fraudScore)}</dd>
                                </div>
                                <div>
                                  <dt>Risk level</dt>
                                  <dd>{transaction.riskLevel || "UNKNOWN"}</dd>
                                </div>
                                <div>
                                  <dt>Timestamp</dt>
                                  <dd>{formatDateTime(transaction.transactionTimestamp)}</dd>
                                </div>
                              </dl>
                              <EngineIntelligencePanel
                                transactionId={transaction.transactionId}
                                getEngineIntelligence={apiClient.getEngineIntelligence}
                                submitEngineIntelligenceFeedback={apiClient.submitEngineIntelligenceFeedback}
                                canSubmitFeedback={canSubmitEngineIntelligenceFeedback}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </InvestigationTableViewport>
          </section>
        </section>

        <aside className="panel decisionRail" aria-label="Fraud case decision actions">
          <p className="eyebrow">Decision</p>
          <h2>Update case</h2>
          {!canUpdateCase && (
            <PermissionNotice
              session={session}
              authority={AUTHORITIES.FRAUD_CASE_UPDATE}
              action="updating a fraud case"
            />
          )}
          {canUpdateCase && <form className="decisionForm" onSubmit={submitDecision}>
            <label>
              Status
              <select value={form.status} onChange={(event) => changeForm({ status: caseStatusFromInput(event.currentTarget.value) })} disabled={actionDisabled}>
                {!CASE_STATUSES.includes(form.status) && <option value={form.status} disabled>{form.status} (current state)</option>}
                {CASE_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
              </select>
            </label>
            <label>
              Analyst
              <input value={session?.userId || form.analystId} readOnly disabled />
            </label>
            <label>
              Reason
              <textarea rows={5} required value={form.decisionReason} onChange={(event) => changeForm({ decisionReason: event.currentTarget.value })} disabled={actionDisabled} />
            </label>
            <label>
              Tags
              <input value={form.tags} onChange={(event) => changeForm({ tags: event.target.value })} disabled={actionDisabled} />
            </label>
            {submitState.error && <p className="formError">{submitState.error}</p>}
            {submitState.success && <p className="formSuccess">{submitState.success}</p>}
            {submitState.warning && <p className="formWarning">{submitState.warning}</p>}
            {detailState === "stale" && <p className="formWarning">Refresh fraud case detail successfully before saving a case decision.</p>}
            <button className="primaryButton" type="submit" disabled={actionDisabled}>
              {submitState.isSubmitting ? "Saving..." : "Save case decision"}
            </button>
          </form>}

          <div className="caseStatePanel">
            <h3>Current decision</h3>
            <dl className="caseStateList">
              <div>
                <dt>Status</dt>
                <dd><span className="statusPill">{fraudCase.status || "UNKNOWN"}</span></dd>
              </div>
              <div>
                <dt>Priority</dt>
                <dd><WorkQueueBadge type="priority" value={fraudCase.priority} /></dd>
              </div>
              <div>
                <dt>First transaction</dt>
                <dd>{formatDateTime(fraudCase.firstTransactionAt)}</dd>
              </div>
              <div>
                <dt>Last transaction</dt>
                <dd>{formatDateTime(fraudCase.lastTransactionAt)}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDateTime(fraudCase.createdAt)}</dd>
              </div>
              <div>
                <dt>Assigned investigator</dt>
                <dd>{fraudCase.assignedInvestigatorId || fraudCase.analystId || "Unassigned"}</dd>
              </div>
              <div>
                <dt>Decision reason</dt>
                <dd>{fraudCase.decisionReason || fraudCase.closureReason || "Not recorded"}</dd>
              </div>
              <div>
                <dt>Updated</dt>
                <dd>{formatDateTime(fraudCase.updatedAt)}</dd>
              </div>
            </dl>
          </div>
        </aside>
      </InvestigationLayout>
    </div>
  );
}

function fraudCaseActionState({ canUpdateCase, detailState }: { canUpdateCase: boolean; detailState: FraudCaseDetailState }): string {
  if (!canUpdateCase) {
    return "Case update unavailable: missing authority";
  }
  if (detailState === "runtime-not-ready") {
    return "Case update unavailable: runtime not ready";
  }
  if (detailState === "stale") {
    return "Case update unavailable: refresh required";
  }
  return "Case update available";
}

function safeDomId(value: unknown): string {
  const safe = String(value || "unknown").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "unknown";
}

function staleFraudCaseMessage(error: string): string {
  return error
    ? `Refresh fraud case detail successfully before updating the case decision. Last refresh error: ${error}`
    : "Refresh fraud case detail successfully before updating the case decision.";
}

function isCurrentLoad(
  requestSeq: number,
  signal: AbortSignal,
  requestSeqRef: RefObject<number>,
  mountedRef: RefObject<boolean>
): boolean {
  return mountedRef.current && requestSeqRef.current === requestSeq && !signal.aborted;
}

function isCurrentMutation(
  mutationSeq: number,
  caseId: string,
  apiClient: NonNullable<WorkspaceRuntime["apiClient"]>,
  signal: AbortSignal,
  mutationSeqRef: RefObject<number>,
  mountedRef: RefObject<boolean>,
  currentContextRef: RefObject<{ caseId: string; apiClient: NonNullable<WorkspaceRuntime["apiClient"]> }>
): boolean {
  return mountedRef.current
    && mutationSeqRef.current === mutationSeq
    && currentContextRef.current.caseId === caseId
    && currentContextRef.current.apiClient === apiClient
    && !signal.aborted;
}

function formatPln(value: unknown): string {
  const amount = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(amount)) return "Not available";

  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "PLN"
  }).format(amount);
}

function formatAggregationWindow(value: unknown): string {
  if (typeof value !== "string") return "Not available";
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value);
  if (!match || !match.slice(1).some(Boolean)) return "Not available";
  const [, hours, minutes, seconds] = match;
  const parts: string[] = [];
  if (hours) parts.push(`${hours} hr`);
  if (minutes) parts.push(`${minutes} min`);
  if (seconds) parts.push(`${seconds} sec`);
  return parts.join(" ");
}

const CASE_STATUSES_WITH_OPEN: readonly FraudCaseStatus[] = [
  "OPEN", "IN_REVIEW", "ESCALATED", "RESOLVED", "REOPENED", "CONFIRMED_FRAUD", "FALSE_POSITIVE", "CLOSED"
];

function isFraudCaseDetails(value: unknown): value is FraudCaseDetails {
  if (!isRecord(value) || typeof value.caseId !== "string" || !value.caseId.trim()
      || typeof value.status !== "string"
      || !CASE_STATUSES_WITH_OPEN.some((status) => status === value.status)
      || !Array.isArray(value.transactions)) return false;
  return value.transactions.every((transaction: unknown) => isRecord(transaction)
    && typeof transaction.transactionId === "string" && Boolean(transaction.transactionId.trim()));
}

function caseStatusFromInput(value: string): FraudCaseStatus {
  return CASE_STATUSES_WITH_OPEN.find((status) => status === value) ?? "IN_REVIEW";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (isRecord(error) && typeof error.message === "string") return error.message;
  return "Fraud case update could not be completed.";
}
