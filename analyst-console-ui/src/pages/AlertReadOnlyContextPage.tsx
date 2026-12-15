import { useEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { isAbortError } from "../api/alertsApi.js";
import { DetailHeader } from "../components/DetailHeader.jsx";
import { EmptyState } from "../components/EmptyState.jsx";
import { ErrorState } from "../components/ErrorState.jsx";
import { InvestigationLayout } from "../components/InvestigationLayout.jsx";
import { EvidenceFields, InvestigationSection, InvestigationSectionNavigation } from "../components/InvestigationPresentation.jsx";
import { presentRulesMlComparison } from "../evidence/scoringEvidenceAdapters.js";
import { RulesMlComparison } from "../components/AlertScoringEvidence.jsx";
import { LoadingPanel } from "../components/LoadingPanel.jsx";
import { formatDateTime, formatScore } from "../utils/format.js";

type LinkedAlertDetailState = "idle" | "invalid" | "ready" | "loading" | "available" | "access-denied"
  | "no-linked-alert" | "linked-alert-not-found" | "relationship-mismatch" | "temporarily-unavailable" | "unknown-state";
interface LinkedAlertContextClient {
  getSuspiciousTransactionLinkedAlertContext: (suspiciousTransactionId: string, options: { signal: AbortSignal }) => Promise<unknown>;
}
interface AvailableLinkedAlertContext {
  state: "LINKED_ALERT_AVAILABLE";
  alertId: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  correlationId?: string | null;
  riskLevel?: string | null;
  alertScore?: number | null;
  alertStatus: string;
  customerId?: string | null;
  accountId?: string | null;
  transactionId?: string | null;
  scoreDecisionId?: string | null;
  reasonCodes?: string[] | null;
}
interface AlertReadOnlyContextPageProps {
  suspiciousTransactionId: string | null | undefined;
  linkedAlertContextClient: unknown;
  canReadAlert?: boolean;
  workspaceLabel?: string;
  onBack: () => void;
}

export function AlertReadOnlyContextPage({
  suspiciousTransactionId,
  linkedAlertContextClient,
  canReadAlert = true,
  workspaceLabel = "Suspicious Transactions",
  onBack
}: AlertReadOnlyContextPageProps) {
  const [context, setContext] = useState<AvailableLinkedAlertContext | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [detailState, setDetailState] = useState<LinkedAlertDetailState>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const effectiveClient = getLinkedAlertContextClient(linkedAlertContextClient);
  const routeState = routeReadinessState({ suspiciousTransactionId });
  const canFetchContext = canReadAlert === true && routeState.state === "ready" && Boolean(effectiveClient);
  const availableContext = detailState === "available" && context?.state === "LINKED_ALERT_AVAILABLE" ? context : null;

  useEffect(() => {
    if (!canFetchContext || !effectiveClient || !suspiciousTransactionId) {
      abortRef.current?.abort();
      requestSeqRef.current += 1;
      setIsLoading(false);
      setContext(null);
      setErrorMessage("");
      setDetailState(routeState.state);
      return;
    }

    abortRef.current?.abort();
    const abortController = new AbortController();
    abortRef.current = abortController;
    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setContext(null);
    setIsLoading(true);
    setErrorMessage("");
    setDetailState("loading");

    effectiveClient.getSuspiciousTransactionLinkedAlertContext(suspiciousTransactionId, { signal: abortController.signal })
      .then((nextContext) => {
        if (requestSeqRef.current !== requestSeq || abortController.signal.aborted) {
          return;
        }
        const state = stateForLinkedAlertContext(nextContext);
        const validAvailableContext = state === "available" && isAvailableLinkedAlertContext(nextContext);
        setContext(validAvailableContext ? nextContext : null);
        setDetailState(state === "available" && !validAvailableContext ? "unknown-state" : state);
      })
      .catch((apiError) => {
        if (requestSeqRef.current !== requestSeq || isAbortError(apiError)) {
          return;
        }
        const safeState = readOnlyFailureState(apiError);
        setContext(null);
        setErrorMessage(safeState.message);
        setDetailState(safeState.state);
      })
      .finally(() => {
        if (requestSeqRef.current === requestSeq) {
          setIsLoading(false);
          if (abortRef.current === abortController) {
            abortRef.current = null;
          }
        }
      });

    return () => {
      abortController.abort();
      requestSeqRef.current += 1;
    };
  }, [canFetchContext, effectiveClient, routeState.state, suspiciousTransactionId]);

  useEffect(() => {
    if (!isLoading) {
      headingRef.current?.focus();
    }
  }, [isLoading, detailState]);

  if (canReadAlert === false) {
    return (
      <ReadOnlyState
        title="Alert context unavailable"
        message="Alert detail requires alert read access."
        workspaceLabel={workspaceLabel}
        onBack={onBack}
        headingRef={headingRef}
      />
    );
  }

  if (routeState.state === "invalid") {
    return (
      <ReadOnlyState
        title="Invalid linked alert context"
        message="Linked alert context could not be verified."
        workspaceLabel={workspaceLabel}
        onBack={onBack}
        headingRef={headingRef}
      />
    );
  }

  if (!effectiveClient) {
    return (
      <ReadOnlyState
        title="Alert context unavailable"
        message="Alert context is temporarily unavailable."
        workspaceLabel={workspaceLabel}
        onBack={onBack}
        headingRef={headingRef}
      />
    );
  }

  return (
    <InvestigationLayout className="pageEnter" variant="full-width">
      <div className="panel detailsMain">
        {isLoading && <LoadingPanel label="Loading alert context..." />}
        {!isLoading && detailState === "access-denied" && (
          <ReadOnlyStateContent
            title="Alert context unavailable"
            message="Alert detail requires alert read access."
            workspaceLabel={workspaceLabel}
            onBack={onBack}
            headingRef={headingRef}
          />
        )}
        {!isLoading && detailState === "no-linked-alert" && (
          <ReadOnlyStateContent
            title="No linked alert"
            message="No linked alert."
            workspaceLabel={workspaceLabel}
            onBack={onBack}
            headingRef={headingRef}
          />
        )}
        {!isLoading && detailState === "linked-alert-not-found" && (
          <ReadOnlyStateContent
            title="Linked alert unavailable"
            message="Linked alert is not available."
            workspaceLabel={workspaceLabel}
            onBack={onBack}
            headingRef={headingRef}
          />
        )}
        {!isLoading && detailState === "relationship-mismatch" && (
          <ReadOnlyStateContent
            title="Invalid linked alert context"
            message="Linked alert context could not be verified."
            workspaceLabel={workspaceLabel}
            onBack={onBack}
            headingRef={headingRef}
          />
        )}
        {!isLoading && detailState === "temporarily-unavailable" && (
          <ReadOnlyStateContent
            title="Linked alert context unavailable"
            message="Linked alert context is temporarily unavailable."
            workspaceLabel={workspaceLabel}
            onBack={onBack}
            headingRef={headingRef}
          />
        )}
        {!isLoading && detailState === "unknown-state" && (
          <ReadOnlyStateContent
            title="Linked alert context unavailable"
            message="Linked alert context is unavailable."
            workspaceLabel={workspaceLabel}
            onBack={onBack}
            headingRef={headingRef}
          />
        )}
        {!isLoading && errorMessage && detailState !== "access-denied" && (
          <ErrorState message={errorMessage} />
        )}
        {!isLoading && availableContext && (
          <>
            <DetailHeader
              title="Alert context"
              entityType="Alert"
              entityId={availableContext.alertId}
              workspaceLabel={workspaceLabel}
              status={availableContext.alertStatus}
              riskLevel={availableContext.riskLevel}
              actionState="Read-only alert context"
              onBack={onBack}
              headingRef={headingRef}
              headingId={`read-only-alert-context-${safeDomId(availableContext.alertId)}`}
            />
            <ReadOnlyAlertContextBanner />
            <InvestigationSectionNavigation label="Read-only alert context sections" items={[
              { id: "linked-alert-overview", label: "Overview" },
              { id: "linked-alert-risk", label: "Risk explanation" },
              { id: "linked-alert-scoring", label: "Scoring comparison" },
              { id: "linked-alert-records", label: "Linked records" }
            ]} />
            <InvestigationSection
              id="linked-alert-overview"
              title="Linked alert overview"
              eyebrow="Read-only context"
              description="Found through the source suspicious transaction. This view does not load a broader alert record."
            >
              <div className="metricGrid">
                <Metric label="Alert score" value={formatScore(availableContext.alertScore)} />
                <Metric label="Operational status" value={availableContext.alertStatus} />
                <Metric label="Recorded risk" value={availableContext.riskLevel} />
              </div>
              <EvidenceFields items={[
                { label: "Linked alert ID", value: identifierValue(availableContext.alertId) },
                { label: "Source suspicious transaction", value: identifierValue(suspiciousTransactionId) },
                { label: "Created at", value: formatDateTime(availableContext.createdAt) },
                { label: "Updated at", value: formatDateTime(availableContext.updatedAt) }
              ]} />
            </InvestigationSection>
            <InvestigationSection
              id="linked-alert-risk"
              title="Risk explanation"
              eyebrow="Recorded reason codes"
              description="These reason codes are supplied by the linked-context response; they do not establish an analyst decision or a final case outcome."
            >
              <section className="subPanel">
                <h3>Reason codes</h3>
                <div className="tagList">
                  {(availableContext.reasonCodes || []).map((reason) => (
                    <span className="tag" key={reason}>{reason}</span>
                  ))}
                  {(!availableContext.reasonCodes || availableContext.reasonCodes.length === 0) && (
                    <span className="muted">No reason codes supplied.</span>
                  )}
                </div>
              </section>
            </InvestigationSection>
            <InvestigationSection
              id="linked-alert-scoring"
              title="Scoring comparison"
              eyebrow="Bounded linked context"
              description="This route preserves the read-only linked-context contract and does not fetch the full alert record."
            >
              <RulesMlComparison comparison={presentRulesMlComparison(null,
                "The linked-context response does not include per-occurrence Rules / ML comparison values.")} />
            </InvestigationSection>
            <InvestigationSection
              id="linked-alert-records"
              title="Linked records"
              eyebrow="Linked response identifiers"
              description="Only references present in the linked-context payload are shown. No additional transaction or alert fetch is made."
            >
              <EvidenceFields items={[
                { label: "Transaction ID", value: identifierValue(availableContext.transactionId) },
                { label: "Customer ID", value: identifierValue(availableContext.customerId) },
                { label: "Account ID", value: identifierValue(availableContext.accountId) },
                { label: "Correlation ID", value: identifierValue(availableContext.correlationId) },
                { label: "Score decision ID", value: identifierValue(availableContext.scoreDecisionId) }
              ]} />
            </InvestigationSection>
          </>
        )}
      </div>
    </InvestigationLayout>
  );
}

function ReadOnlyState({ title, message, workspaceLabel, onBack, headingRef }: ReadOnlyStateProps) {
  return (
    <InvestigationLayout className="pageEnter" variant="full-width">
      <div className="panel detailsMain">
        <ReadOnlyStateContent
          title={title}
          message={message}
          workspaceLabel={workspaceLabel}
          onBack={onBack}
          headingRef={headingRef}
        />
      </div>
    </InvestigationLayout>
  );
}

interface ReadOnlyStateProps {
  title: string;
  message: string;
  workspaceLabel: string;
  onBack: () => void;
  headingRef: Ref<HTMLHeadingElement>;
}

function ReadOnlyStateContent({ title, message, workspaceLabel, onBack, headingRef }: ReadOnlyStateProps) {
  return (
    <>
      <DetailHeader
        title={title}
        entityType="Alert"
        entityId=""
        workspaceLabel={workspaceLabel}
        actionState="Read-only alert context"
        onBack={onBack}
        headingRef={headingRef}
        headingId="read-only-alert-context-state"
      />
      <EmptyState title={title} message={message} />
    </>
  );
}

function ReadOnlyAlertContextBanner() {
  return (
    <section className="subPanel" aria-label="Read-only alert context semantics">
      <p className="eyebrow">Alert context</p>
      <p className="sectionCopy">
        Alert detail is investigation context. Not confirmed fraud. Not an analyst decision.
        Not a final outcome. Not a case lifecycle action.
      </p>
    </section>
  );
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

function routeReadinessState({ suspiciousTransactionId }: { suspiciousTransactionId: string | null | undefined }): { state: "invalid" | "ready" } {
  if (!normalizeComparable(suspiciousTransactionId)) {
    return { state: "invalid" };
  }
  return { state: "ready" };
}

function getLinkedAlertContextClient(linkedAlertContextClient: unknown): LinkedAlertContextClient | null {
  if (!isLinkedAlertContextClient(linkedAlertContextClient) || Object.keys(linkedAlertContextClient).length !== 1) return null;
  return linkedAlertContextClient;
}

function stateForLinkedAlertContext(context: unknown): LinkedAlertDetailState {
  if (!isRecord(context)) return "unknown-state";
  if (context?.state === "LINKED_ALERT_AVAILABLE") {
    return "available";
  }
  if (context?.state === "NO_LINKED_ALERT") {
    return "no-linked-alert";
  }
  if (context?.state === "LINKED_ALERT_NOT_FOUND") {
    return "linked-alert-not-found";
  }
  if (context?.state === "LINKED_ALERT_RELATIONSHIP_MISMATCH") {
    return "relationship-mismatch";
  }
  if (context?.state === "TEMPORARILY_UNAVAILABLE") {
    return "temporarily-unavailable";
  }
  return "unknown-state";
}

function readOnlyFailureState(error: unknown): { state: "access-denied" | "temporarily-unavailable"; message: string } {
  const details = isRecord(error) ? error : {};
  if (details.isUnauthorized || details.isForbidden || details.status === 401 || details.status === 403) {
    return {
      state: "access-denied",
      message: "Alert detail requires alert read access."
    };
  }
  return {
    state: "temporarily-unavailable",
    message: "Alert context is temporarily unavailable."
  };
}

function normalizeComparable(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function identifierValue(value: string | null | undefined) {
  return value ? <code className="investigationIdentifier">{value}</code> : null;
}

function safeDomId(value: unknown): string {
  const safe = String(value || "unknown").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "unknown";
}

function isAvailableLinkedAlertContext(value: unknown): value is AvailableLinkedAlertContext {
  if (!isRecord(value) || value.state !== "LINKED_ALERT_AVAILABLE"
      || typeof value.alertId !== "string" || !value.alertId.trim()
      || typeof value.alertStatus !== "string" || !value.alertStatus.trim()) return false;
  const optionalTextFields = ["createdAt", "updatedAt", "correlationId", "riskLevel", "customerId", "accountId", "transactionId", "scoreDecisionId"];
  if (!optionalTextFields.every((field) => value[field] == null || typeof value[field] === "string")) return false;
  if (value.alertScore != null && (typeof value.alertScore !== "number" || !Number.isFinite(value.alertScore))) return false;
  return value.reasonCodes == null || (Array.isArray(value.reasonCodes) && value.reasonCodes.every((code: unknown) => typeof code === "string"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLinkedAlertContextClient(value: unknown): value is LinkedAlertContextClient {
  return isRecord(value) && typeof value.getSuspiciousTransactionLinkedAlertContext === "function";
}
