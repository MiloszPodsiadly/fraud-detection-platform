import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { AssistantSummary } from "../components/AssistantSummaryPanel.jsx";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.jsx";
import type { AlertSummary } from "../workspace/useAlertQueue.js";
import { isAbortError } from "../api/alertsApi.js";
import { AUTHORITIES, hasAuthority } from "../auth/session.js";
import { AnalystDecisionForm } from "../components/AnalystDecisionForm.jsx";
import { AlertScoringEvidence, ReasonCodeReference } from "../components/AlertScoringEvidence.jsx";
import { AssistantSummaryPanel } from "../components/AssistantSummaryPanel.jsx";
import { DetailHeader } from "../components/DetailHeader.jsx";
import { DetailStateBanner } from "../components/DetailStateBanner.jsx";
import { EmptyState } from "../components/EmptyState.jsx";
import { ErrorState } from "../components/ErrorState.jsx";
import { InvestigationLayout } from "../components/InvestigationLayout.jsx";
import { EvidenceFields, InvestigationSection, InvestigationSectionNavigation } from "../components/InvestigationPresentation.jsx";
import { LoadingPanel } from "../components/LoadingPanel.jsx";
import { PermissionNotice } from "../components/SecurityStatePanels.jsx";
import { TransactionSummary } from "../components/TransactionSummary.jsx";
import { formatDateTime, formatScore } from "../utils/format.js";
import { isWorkspaceDetailRuntimeAvailable, normalizeWorkspaceDetailRuntimeState } from "../workspace/workspaceRuntimeStates.js";

type AlertDetails = AlertSummary & {
  alertId: string;
  alertReason: string;
  alertStatus: string;
  riskLevel?: string | null;
  fraudScore?: number | null;
  analystDecision?: string | null;
  analystId?: string | null;
  decidedAt?: string | null;
  createdAt?: string | null;
  correlationId?: string | null;
  alertTimestamp?: string | null;
  reasonCodes?: string[] | null;
  featureSnapshot?: unknown;
  scoreDetails?: unknown;
  transactionAmount?: unknown;
  merchantInfo?: { merchantName?: string | null; merchantId?: string | null; merchantCategoryCode?: string | null; channel?: string | null } | null;
  deviceInfo?: { deviceId?: string | null; ipAddress?: string | null } | null;
  locationInfo?: { city?: string | null; countryCode?: string | null } | null;
  customerContext?: { segment?: string | null } | null;
};
type ApiClient = NonNullable<WorkspaceRuntime["apiClient"]>;
type DetailRequestStatus = "loaded" | "stale" | "aborted" | "failed" | "access-denied" | "runtime-not-ready";
type DetailState = "loading" | "loaded" | "stale" | "unavailable" | "not-found" | "access-denied" | "runtime-not-ready";
interface AlertDetailsPageProps {
  alertId: string;
  alertSummary: AlertSummary | null | undefined;
  alertSummaryRuntimeState: unknown;
  session: WorkspaceRuntime["session"];
  apiClient: ApiClient;
  canReadAlert?: boolean;
  workspaceLabel?: string;
  onBack: () => void;
  onDecisionSubmitted: () => unknown;
}
interface AssistantRequestContext {
  alertId: string;
  apiClient: ApiClient;
  alertRequestSeq: number;
}

export function AlertDetailsPage({
  alertId,
  alertSummary,
  alertSummaryRuntimeState,
  session,
  apiClient,
  canReadAlert = true,
  workspaceLabel = "Fraud Transaction",
  onBack,
  onDecisionSubmitted
}: AlertDetailsPageProps) {
  const [alert, setAlert] = useState<AlertDetails | null>(null);
  const [assistantSummary, setAssistantSummary] = useState<AssistantSummary | null>(null);
  const [isAssistantLoading, setIsAssistantLoading] = useState(false);
  const [assistantError, setAssistantError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [detailState, setDetailState] = useState<DetailState>("loading");
  const [lastSuccessfulLoadAt, setLastSuccessfulLoadAt] = useState<string | null>(null);
  const alertRequestSeqRef = useRef(0);
  const assistantRequestSeqRef = useRef(0);
  const alertAbortRef = useRef<AbortController | null>(null);
  const assistantAbortRef = useRef<AbortController | null>(null);
  const currentContextRef = useRef({ alertId, apiClient });
  const currentAlertRef = useRef<AlertDetails | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const canSubmitDecision = hasAuthority(session, AUTHORITIES.ALERT_DECISION_SUBMIT);
  const detailHeadingId = `detail-heading-alert-${safeDomId(alertId)}`;
  const normalizedAlertSummaryRuntimeState = normalizeWorkspaceDetailRuntimeState(alertSummaryRuntimeState);

  useEffect(() => {
    currentContextRef.current = { alertId, apiClient };
  }, [alertId, apiClient]);

  useEffect(() => {
    currentAlertRef.current = alert;
  }, [alert]);

  useEffect(() => {
    if (!isLoading) {
      headingRef.current?.focus();
    }
  }, [alertId, isLoading]);

  const loadAssistantSummary = useCallback(async (context: AssistantRequestContext = {
    alertId,
    apiClient,
    alertRequestSeq: alertRequestSeqRef.current
  }) => {
    assistantAbortRef.current?.abort();
    const abortController = new AbortController();
    assistantAbortRef.current = abortController;
    const requestSeq = assistantRequestSeqRef.current + 1;
    assistantRequestSeqRef.current = requestSeq;
    const currentAlertId = context.alertId;
    const currentApiClient = context.apiClient;
    setIsAssistantLoading(true);
    setAssistantError("");
    try {
      const nextSummary = await currentApiClient.getAssistantSummary(currentAlertId, { signal: abortController.signal });
      if (!isCurrentAssistantRequest(requestSeq, context, abortController.signal, assistantRequestSeqRef, alertRequestSeqRef, currentContextRef)) {
      return { status: "stale" as const };
      }
      if (!isAssistantSummary(nextSummary)) {
        setAssistantSummary(null);
        setAssistantError("Assistant summary response could not be validated.");
        return { status: "failed" as const };
      }
      setAssistantSummary(nextSummary);
      return { status: "loaded" as const };
    } catch (apiError) {
      if (!isCurrentAssistantRequest(requestSeq, context, abortController.signal, assistantRequestSeqRef, alertRequestSeqRef, currentContextRef)) {
        return { status: "stale" };
      }
      if (isAbortError(apiError)) {
        return { status: "aborted" };
      }
      setAssistantError(errorMessage(apiError));
      return { status: "failed" as const };
    } finally {
      if (assistantRequestSeqRef.current === requestSeq) {
        setIsAssistantLoading(false);
        if (assistantAbortRef.current === abortController) {
          assistantAbortRef.current = null;
        }
      }
    }
  }, [alertId, apiClient]);

  const loadAlert = useCallback(async () => {
    if (canReadAlert !== true) {
      alertAbortRef.current?.abort();
      assistantAbortRef.current?.abort();
      setIsLoading(false);
      setError("");
      setDetailState(canReadAlert === false ? "access-denied" : "runtime-not-ready");
      return { status: (canReadAlert === false ? "access-denied" : "runtime-not-ready") as DetailRequestStatus };
    }
    alertAbortRef.current?.abort();
    assistantAbortRef.current?.abort();
    const abortController = new AbortController();
    alertAbortRef.current = abortController;
    const requestSeq = alertRequestSeqRef.current + 1;
    alertRequestSeqRef.current = requestSeq;
    assistantRequestSeqRef.current += 1;
    const currentAlertId = alertId;
    const currentApiClient = apiClient;
    setIsLoading(true);
    setError("");
    setDetailState("loading");
    setAssistantSummary(null);
    setAssistantError("");
    try {
      const response: unknown = await currentApiClient.getAlert(currentAlertId, { signal: abortController.signal });
      if (!isAlertDetails(response)) throw new Error("Alert detail response could not be validated.");
      const nextAlert = response;
      if (alertRequestSeqRef.current !== requestSeq || abortController.signal.aborted) {
        return { status: abortController.signal.aborted ? "aborted" as const : "stale" as const };
      }
      setAlert(nextAlert);
      const loadedAt = new Date().toISOString();
      setLastSuccessfulLoadAt(loadedAt);
      setDetailState("loaded");
      loadAssistantSummary({
        alertId: currentAlertId,
        apiClient: currentApiClient,
        alertRequestSeq: requestSeq
      });
      return { status: "loaded" as const };
    } catch (apiError) {
      if (alertRequestSeqRef.current !== requestSeq) {
      return { status: "stale" as const };
      }
      if (isAbortError(apiError)) {
      return { status: "aborted" as const };
      }
      const safeState = alertDetailFailureState(apiError, currentAlertRef.current);
      setError(safeState.message);
      setDetailState(safeState.state);
      return { status: "failed" as const };
    } finally {
      if (alertRequestSeqRef.current === requestSeq) {
        setIsLoading(false);
        if (alertAbortRef.current === abortController) {
          alertAbortRef.current = null;
        }
      }
    }
  }, [alertId, apiClient, canReadAlert, loadAssistantSummary]);

  useEffect(() => {
    loadAlert();
    return () => {
      alertAbortRef.current?.abort();
      assistantAbortRef.current?.abort();
      alertRequestSeqRef.current += 1;
      assistantRequestSeqRef.current += 1;
    };
  }, [loadAlert]);

  async function handleDecisionSubmitted(): Promise<{ status: DetailRequestStatus } | null> {
    const refreshResult = await loadAlert();
    if (refreshResult?.status === "loaded") {
      await onDecisionSubmitted();
    }
    return refreshResult;
  }

  const actionState = alertActionState({
    canSubmitDecision,
    detailState,
    canReadAlert,
    hasAlert: Boolean(alert)
  });
  const decisionDisabled = isLoading || detailState === "stale" || Boolean(error && !alert);
  const decisionDisabledReason = detailState === "stale"
    ? "Refresh alert details successfully before submitting a decision."
    : isLoading
      ? "Alert details are loading. Decision submission is unavailable until the current record is ready."
      : error && !alert
        ? "Alert details could not be loaded. Retry the read before submitting a decision."
        : undefined;

  return (
    <InvestigationLayout className="pageEnter" variant={canSubmitDecision ? "decision-rail" : "full-width"}>
      <div className="panel detailsMain">
        {isLoading && <LoadingPanel label="Loading alert details..." />}
        {!isLoading && canReadAlert !== true && (
          <>
            <DetailHeader
              title="Alert detail"
              entityType="Alert"
              entityId={alertId}
              workspaceLabel={workspaceLabel}
              actionState={actionState}
              onBack={onBack}
              headingRef={headingRef}
              headingId={detailHeadingId}
            />
            <DetailStateBanner
              state={canReadAlert === false ? "access-denied" : "runtime-not-ready"}
              message={canReadAlert === false ? "This session does not include alert read authority." : "Alert detail cannot load until runtime capabilities are ready."}
            />
          </>
        )}
        {!isLoading && canReadAlert === true && detailState === "access-denied" && (
          <PermissionNotice
            session={session}
            authority={AUTHORITIES.ALERT_READ}
            action="reading alert detail"
          />
        )}
        {!isLoading && canReadAlert === true && detailState === "not-found" && (
          <EmptyState title="Alert not found" message="The selected alert is no longer available." />
        )}
        {!isLoading && canReadAlert === true && error && !alert && detailState !== "access-denied" && detailState !== "not-found" && (
          <ErrorState message={error} onRetry={loadAlert} />
        )}
        {!isLoading && canReadAlert === true && !error && !alert && detailState !== "not-found" && (
          <EmptyState title="Alert not found" message="The selected alert is no longer available." />
        )}
        {!isLoading && canReadAlert === true && alert && (
          <>
            <DetailHeader
              title={alert.alertReason}
              entityType="Alert"
              entityId={alert.alertId}
              workspaceLabel={workspaceLabel}
              status={alert.alertStatus}
              riskLevel={alert.riskLevel}
              actionState={actionState}
              lastLoadedAt={lastSuccessfulLoadAt}
              onBack={onBack}
              headingRef={headingRef}
              headingId={detailHeadingId}
            />
            <DetailStateBanner
              state={detailState === "stale" ? "stale" : null}
              message={detailState === "stale" ? staleAlertMessage(error) : error}
              onRetry={loadAlert}
              retryLabel={`Retry alert ${alert.alertId} detail`}
            />
            {!isWorkspaceDetailRuntimeAvailable(normalizedAlertSummaryRuntimeState) && !alertSummary && (
              <DetailStateBanner
                state="runtime-not-ready"
                message="Alert queue summary is not mounted for this workspace; detail data is loaded directly from the alert service."
              />
            )}
            <InvestigationSectionNavigation label="Alert investigation sections" items={[
              { id: "alert-overview", label: "Overview" },
              { id: "alert-risk", label: "Risk explanation" },
              { id: "alert-transaction", label: "Transaction context" },
              { id: "alert-evidence", label: "Evidence" },
              { id: "alert-review", label: "Review" }
            ]} />

            <InvestigationSection
              id="alert-overview"
              title="Overview"
              eyebrow="Alert investigation"
              description="An alert is an investigation signal. It does not confirm fraud or make a payment decision."
            >
              <div className="metricGrid">
                <Metric label="Fraud score" value={formatScore(alert.fraudScore)} />
                <Metric label="Recorded risk" value={alert.riskLevel} />
                <Metric label="Operational status" value={alert.alertStatus} />
                <Metric label="Customer" value={alert.customerId} />
                <Metric label="Transaction" value={alert.transactionId} />
              </div>
              <EvidenceFields items={[
                { label: "Alert ID", value: identifierValue(alert.alertId) },
                { label: "Event time", value: formatDateTime(alert.alertTimestamp) },
                { label: "Created at", value: formatDateTime(alert.createdAt) },
                { label: "Correlation ID", value: identifierValue(alert.correlationId) }
              ]} />
            </InvestigationSection>

            <InvestigationSection
              id="alert-risk"
              title="Risk explanation"
              eyebrow="Recorded reasons and decision history"
              description="Reason codes describe the alert payload. An analyst decision and a case outcome remain separate records."
            >
              <div className="splitGrid">
                <section className="subPanel">
                  <h3>Reason codes</h3>
                  <ReasonCodeReference reasonCodes={alert.reasonCodes || []} />
                </section>

                <section className="subPanel">
                  <h3>Analyst decision record</h3>
                  <dl className="kvList">
                    <div><dt>Alert status</dt><dd>{alert.alertStatus || "Unknown"}</dd></div>
                    <div><dt>Alert event time</dt><dd>{formatDateTime(alert.alertTimestamp)}</dd></div>
                    <div><dt>Analyst decision</dt><dd>{alert.analystDecision || "Pending"}</dd></div>
                    <div><dt>Analyst</dt><dd>{alert.analystId || "Unassigned"}</dd></div>
                    <div><dt>Decision recorded at</dt><dd>{formatDateTime(alert.decidedAt)}</dd></div>
                  </dl>
                </section>
              </div>
            </InvestigationSection>

            <InvestigationSection id="alert-transaction" title="Transaction context" eyebrow="Fields supplied with this alert">
              <TransactionSummary alert={alert} />
            </InvestigationSection>

            <InvestigationSection
              id="alert-evidence"
              title="Evidence"
              eyebrow="Alert-linked evidence"
              description="Assistant summary and technical evidence are shown only for this authorized alert read."
            >
              <AssistantSummaryPanel
                summary={assistantSummary}
                isLoading={isAssistantLoading}
                error={assistantError}
                onRetry={loadAssistantSummary}
              />
              <AlertScoringEvidence featureSnapshot={alert.featureSnapshot} scoreDetails={alert.scoreDetails} />
            </InvestigationSection>
          </>
        )}
        {!isLoading && canReadAlert === true && alert && !canSubmitDecision && (
          <section id="alert-review" className="alertReviewAccessNotice" aria-labelledby="alert-review-access-heading">
            <h3 id="alert-review-access-heading">Review access</h3>
            <PermissionNotice
              session={session}
              authority={AUTHORITIES.ALERT_DECISION_SUBMIT}
              action="submitting an analyst decision"
            />
          </section>
        )}
      </div>

      {canSubmitDecision && (
        <aside className="panel decisionRail" id="alert-review" aria-label="Alert decision actions">
          <AnalystDecisionForm
            alertId={alertId}
            session={session}
            apiClient={apiClient}
            canSubmit
            disabled={decisionDisabled}
            disabledReason={decisionDisabledReason}
            summary={alert || alertSummary}
            onSubmitted={handleDecisionSubmitted}
          />
        </aside>
      )}
    </InvestigationLayout>
  );
}

function alertActionState({ canSubmitDecision, detailState, canReadAlert, hasAlert }: {
  canSubmitDecision: boolean; detailState: DetailState; canReadAlert: boolean | undefined; hasAlert: boolean;
}): string {
  if (canReadAlert === false || !canSubmitDecision) {
    return "Decision action unavailable: missing authority";
  }
  if (canReadAlert !== true || (!hasAlert && detailState === "runtime-not-ready")) {
    return "Decision action unavailable: runtime not ready";
  }
  if (detailState === "stale") {
    return "Decision action unavailable: refresh required";
  }
  return "Decision action available";
}

function safeDomId(value: unknown): string {
  const safe = String(value || "unknown").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "unknown";
}

function staleAlertMessage(error: string): string {
  return error
    ? `Refresh alert detail successfully before submitting a decision. Last refresh error: ${error}`
    : "Refresh alert detail successfully before submitting a decision.";
}

function alertDetailFailureState(error: unknown, currentAlert: AlertDetails | null): { state: "stale" | "unavailable"; message: string } {
  return {
    state: currentAlert ? "stale" : "unavailable",
    message: errorMessage(error)
  };
}

function Metric({ label, value }: { label: string; value: unknown }) {
  const displayValue = (typeof value === "string" || typeof value === "number") && value !== ""
    ? value
    : "Unknown";
  return (
    <div className="metricCard">
      <span>{label}</span>
      <strong>{displayValue}</strong>
    </div>
  );
}

function identifierValue(value: string | null | undefined) {
  return value ? <code className="investigationIdentifier">{value}</code> : null;
}

function isCurrentAssistantRequest(
  requestSeq: number,
  context: AssistantRequestContext,
  signal: AbortSignal,
  assistantRequestSeqRef: RefObject<number>,
  alertRequestSeqRef: RefObject<number>,
  currentContextRef: RefObject<{ alertId: string; apiClient: ApiClient }>
): boolean {
  return assistantRequestSeqRef.current === requestSeq
    && alertRequestSeqRef.current === context.alertRequestSeq
    && currentContextRef.current.alertId === context.alertId
    && currentContextRef.current.apiClient === context.apiClient
    && !signal.aborted;
}

function isAlertDetails(value: unknown): value is AlertDetails {
  if (!isRecord(value) || typeof value.alertId !== "string" || !value.alertId.trim()
      || typeof value.alertReason !== "string" || typeof value.alertStatus !== "string") return false;
  return (value.riskLevel == null || typeof value.riskLevel === "string")
    && (value.fraudScore == null || (typeof value.fraudScore === "number" && Number.isFinite(value.fraudScore)))
    && (value.reasonCodes == null || (Array.isArray(value.reasonCodes) && value.reasonCodes.every((code: unknown) => typeof code === "string")));
}

function isAssistantSummary(value: unknown): value is AssistantSummary {
  if (!isRecord(value)) return false;
  const nextAction = value.recommendedNextAction;
  const reasons = value.mainFraudReasons;
  return (value.generatedAt == null || typeof value.generatedAt === "string")
    && (nextAction == null || isRecord(nextAction))
    && (reasons == null || (Array.isArray(reasons) && reasons.every((reason: unknown) => isRecord(reason) && typeof reason.reasonCode === "string")))
    && (value.supportingEvidence == null || isRecord(value.supportingEvidence))
    && (value.customerRecentBehaviorSummary == null || isRecord(value.customerRecentBehaviorSummary));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (isRecord(error) && typeof error.message === "string") return error.message;
  return "The request could not be completed.";
}
