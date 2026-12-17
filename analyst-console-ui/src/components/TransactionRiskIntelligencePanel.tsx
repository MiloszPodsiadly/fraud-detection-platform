import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createAlertsApiClient } from "../api/alertsApi.js";
import type {
  EngineComparison, EngineDiagnosticSignal, EngineIntelligenceContractVersion, EngineResult, EngineWarning
} from "../engineIntelligence/engineIntelligenceContractTypes.js";
import type { ScoredTransactionDetail } from "../transactions/transactionDetailContract.js";
import type { FraudFeedbackLabel } from "../transactions/fraudFeedbackValidation.js";
import { formatAmount, formatDateTime, formatScore } from "../utils/format.js";
import { AnalystRecommendationPanel } from "./AnalystRecommendationPanel.jsx";
import {
  BoundedEngineResultsView,
  DiagnosticComparisonView,
  VELOCITY_SEVERITY_COPY,
  WarningListView,
  engineStatusLabel,
  listText
} from "./EngineIntelligenceDiagnosticView.jsx";
import { useScoredTransactionDetail } from "../transactions/useScoredTransactionDetail.js";
import { useFraudFeedback } from "../transactions/useFraudFeedback.js";
import { transactionRiskIntelligencePanelId } from "../transactions/transactionRiskIntelligencePanelId.js";
import { isScoringOccurrenceToken } from "../transactions/transactionOccurrence.js";
import { merchantDisplayValue } from "../transactions/merchantDisplay.js";
import { alertRecommendationPresentation } from "../transactions/alertRecommendationPresentation.js";
import { EvidenceFields, InvestigationSection, InvestigationSectionNavigation } from "./InvestigationPresentation.jsx";
import { presentRulesMlComparison } from "../evidence/scoringEvidenceAdapters.js";
import { RulesMlComparison } from "./AlertScoringEvidence.jsx";
import { GraphInvestigationWorkspace } from "../graphInvestigation/GraphInvestigationWorkspace.js";

const STATUS_COPY: Readonly<Record<EngineStatus, string>> = {
  AVAILABLE: "Engine Intelligence is available for this transaction.",
  ABSENT: "No Engine Intelligence projection exists for this scored transaction. This can happen for older transactions or when Engine Intelligence was not emitted.",
  UNAVAILABLE: "The scored transaction was found, but Engine Intelligence could not be safely read. The transaction detail remains available, but diagnostics are unavailable.",
  DEGRADED: "Engine Intelligence is available with limitations. Review the warnings section for diagnostic constraints."
};

const MERCHANT_DISPLAY_FIELDS = [
  ["Merchant name", "merchantName"],
  ["Merchant ID", "merchantId"],
  ["Merchant category code", "merchantCategoryCode"],
  ["Merchant category", "merchantCategory"],
  ["Channel", "channel"],
  ["Acquiring country", "acquiringCountryCode"]
] as const;

type ApiClient = NonNullable<ReturnType<typeof createAlertsApiClient>>;
type EngineStatus = ScoredTransactionDetail["engineIntelligence"]["status"];

interface TransactionRiskIntelligencePanelProps {
  transactionId?: string | null;
  scoringOccurrenceToken?: string | null;
  enabled?: boolean;
  apiClient?: ApiClient | null;
  onRefreshTransactions?: () => void | Promise<unknown>;
  panelId?: string;
}

interface PanelError {
  message?: unknown;
  name?: unknown;
  code?: unknown;
  status?: unknown;
  reasonCode?: unknown;
}

interface DetailProps {
  detail: ScoredTransactionDetail;
  apiClient?: ApiClient | null;
  onRefreshTransactions?: () => void | Promise<unknown>;
  requiresOccurrenceReview: boolean;
  sectionIdPrefix: string;
  onConfirmOccurrenceReview: () => void;
}

export function TransactionRiskIntelligencePanel({
  transactionId,
  scoringOccurrenceToken,
  enabled = true,
  apiClient,
  onRefreshTransactions,
  panelId
}: TransactionRiskIntelligencePanelProps) {
  const shouldFetch = Boolean(enabled && transactionId);
  const safePanelId = panelId || transactionRiskIntelligencePanelId(transactionId);
  const titleId = `${safePanelId}-title`;
  const expectedOccurrenceToken = isScoringOccurrenceToken(scoringOccurrenceToken) ? scoringOccurrenceToken : null;
  const [reviewConfirmation, setReviewConfirmation] = useState(() => ({ token: expectedOccurrenceToken, confirmed: true }));
  const requiresOccurrenceReview = reviewConfirmation.token !== expectedOccurrenceToken || !reviewConfirmation.confirmed;
  const { detail, isLoading, error } = useScoredTransactionDetail({
    transactionId,
    expectedScoringOccurrenceToken: expectedOccurrenceToken,
    enabled: shouldFetch,
    apiClient
  });

  return (
    <section className="transactionRiskIntelligencePanel" id={safePanelId} aria-labelledby={titleId}>
      <div className="detailSection transactionRiskIntelligenceHeader">
        <p className="eyebrow">Transaction diagnostics</p>
        <h3 id={titleId}>Transaction Risk Intelligence</h3>
        <DiagnosticBoundaryBanner />
      </div>

      {!enabled && <p className="emptyStateMessage">Transaction risk intelligence is not available without transaction read permission.</p>}
      {enabled && !transactionId && <p className="emptyStateMessage">No transaction selected.</p>}
      {shouldFetch && isLoading && <p className="loadingText">Loading transaction risk intelligence...</p>}
      {shouldFetch && !isLoading && Boolean(error) && (
        errorField(error, "code") === "SCORING_OCCURRENCE_CHANGED" ? (
          <div className="formError" role="alert">
            <p>The scored transaction changed after this row was loaded. Refresh the transaction list to review the current occurrence.</p>
            {typeof onRefreshTransactions === "function" && (
              <button className="secondaryButton compactButton" type="button" onClick={onRefreshTransactions}>
                Refresh scored transactions
              </button>
            )}
          </div>
        ) : <p className="formError">{errorMessage(error)}</p>
      )}
      {shouldFetch && !isLoading && !error && detail && (
        <TransactionRiskIntelligenceDetail
          detail={detail}
          apiClient={apiClient}
          onRefreshTransactions={onRefreshTransactions}
          requiresOccurrenceReview={requiresOccurrenceReview}
          sectionIdPrefix={safePanelId}
          onConfirmOccurrenceReview={() => setReviewConfirmation({ token: expectedOccurrenceToken, confirmed: true })}
        />
      )}
    </section>
  );
}

function TransactionRiskIntelligenceDetail({
  detail, apiClient, onRefreshTransactions, requiresOccurrenceReview, sectionIdPrefix, onConfirmOccurrenceReview
}: DetailProps) {
  const intelligence = detail.engineIntelligence;
  const alertRecommendation = alertRecommendationPresentation(detail.alertRecommended);
  const sectionIds = {
    overview: `${sectionIdPrefix}-overview`,
    signals: `${sectionIdPrefix}-risk-signals`,
    scoring: `${sectionIdPrefix}-scoring-comparison`,
    merchant: `${sectionIdPrefix}-merchant-context`,
    graph: `${sectionIdPrefix}-graph-investigation`,
    evidence: `${sectionIdPrefix}-evidence`,
    feedback: `${sectionIdPrefix}-feedback`
  };
  return (
    <>
      <InvestigationSectionNavigation items={[
        { id: sectionIds.overview, label: "Overview" },
        { id: sectionIds.signals, label: "Risk signals" },
        { id: sectionIds.scoring, label: "Scoring comparison" },
        { id: sectionIds.merchant, label: "Merchant context" },
        { id: sectionIds.graph, label: "Transaction connections" },
        { id: sectionIds.evidence, label: "Evidence" },
        { id: sectionIds.feedback, label: "Feedback" }
      ]} label="Transaction investigation sections" />

      <InvestigationSection id={sectionIds.overview} title="Transaction Summary" eyebrow="Scored occurrence">
        <div className="metricGrid transactionOccurrenceSummary">
          <div className="metricCard"><strong>{formatScore(detail.fraudScore)}</strong><span>Recorded score (0–1)</span></div>
          <div className="metricCard"><strong>{detail.riskLevel || "Unknown"}</strong><span>Recorded risk level</span></div>
          <div className="metricCard"><strong>{alertRecommendation.label}</strong><span>Alert recommendation</span></div>
          <div className="metricCard"><strong>{formatAmount(detail.transactionAmount)}</strong><span>Transaction amount</span></div>
        </div>
        <EvidenceFields items={[
          { label: "Transaction ID", value: detail.transactionId },
          { label: "Customer ID", value: detail.customerId },
          { label: "Correlation ID", value: detail.correlationId },
          { label: "Alert recommendation flag", value: detail.alertRecommended === null || detail.alertRecommended === undefined ? null : String(detail.alertRecommended) },
          { label: "Transaction event time", value: timestampValue(detail.transactionTimestamp) },
          { label: "Scored at", value: timestampValue(detail.scoredAt) },
          { label: "Reason codes", value: listText(detail.reasonCodes) }
        ]} emptyLabel="Not available" />
        <p className="sectionCopy">The score is a normalized risk-severity signal, not a calibrated fraud probability. The alert recommendation is a scored transaction field, not a final payment decision.</p>
      </InvestigationSection>

      <InvestigationSection id={sectionIds.signals} title="Risk Signals" eyebrow="Recorded and diagnostic evidence">
        <section className={`detailSection transactionRiskStatus transactionRiskStatus${statusClass(intelligence.status)}`} aria-label="Engine Intelligence Status">
          <h4>Engine Intelligence Status</h4>
          <EvidenceFields items={[
            { label: "Status", value: intelligence.status },
            { label: "Contract version", value: nullableText(intelligence.contractVersion) },
            { label: "Generated at", value: timestampValue(intelligence.generatedAt) }
          ]} emptyLabel="Not available" />
          <p className="sectionCopy">{STATUS_COPY[intelligence.status] || STATUS_COPY.UNAVAILABLE}</p>
        </section>
        <ComparisonSummary comparison={intelligence.comparison} />
        <AnalystRecommendationPanel recommendation={detail.analystRecommendation} />
        <EngineResults engines={intelligence.engines} contractVersion={intelligence.contractVersion} />
        <DiagnosticSignals diagnosticSignals={intelligence.diagnosticSignals} />
        <Warnings warnings={intelligence.warnings} />
      </InvestigationSection>

      <InvestigationSection id={sectionIds.scoring} title="Scoring comparison" eyebrow="Exact model diagnostics">
        <RulesMlComparison comparison={presentRulesMlComparison(null,
          "This transaction detail response does not expose per-occurrence Rules / ML comparison values.")} />
      </InvestigationSection>

      <MerchantInvestigationSection detail={detail} id={sectionIds.merchant} />

      <InvestigationSection id={sectionIds.graph} title="Transaction connections" eyebrow="Read-only availability">
        <GraphInvestigationWorkspace state={{ status: "not-enabled" }} />
      </InvestigationSection>

      <InvestigationSection id={sectionIds.evidence} title="Evidence and provenance" eyebrow="Exact source references">
        <details className="technicalEvidenceDisclosure">
          <summary>Inspect technical evidence</summary>
          <EvidenceFields items={[
            { label: "Scoring occurrence token", value: <code className="detailEntityId">{detail.scoringOccurrenceToken}</code> },
            { label: "Transaction event time", value: timestampValue(detail.transactionTimestamp) },
            { label: "Scored at", value: timestampValue(detail.scoredAt) },
            { label: "Engine contract version", value: nullableText(intelligence.contractVersion) },
            { label: "Engine evidence generated at", value: timestampValue(intelligence.generatedAt) }
          ]} emptyLabel="Not available" />
        </details>
      </InvestigationSection>

      <AnalystFeedbackSection
        sectionId={sectionIds.feedback}
        transactionId={detail.transactionId}
        scoringOccurrenceToken={detail.scoringOccurrenceToken}
        apiClient={apiClient}
        onRefreshTransactions={onRefreshTransactions}
        requiresOccurrenceReview={requiresOccurrenceReview}
        onConfirmOccurrenceReview={onConfirmOccurrenceReview}
      />
    </>
  );
}

function MerchantInvestigationSection({ detail, id }: { detail: ScoredTransactionDetail; id: string }) {
  const merchantFields = MERCHANT_DISPLAY_FIELDS.map(([label, key]): [string, string | null | undefined] => [label, merchantDisplayValue(detail.merchantInfo, key)])
    .filter(([, value]) => value !== null);
  const hasMerchantContext = merchantFields.length > 0;
  const localContextRows = [
    {
      context: "Transaction",
      relationship: "Selected transaction occurrence",
      source: "Transaction detail response",
      value: detail.transactionId
    },
    ...(detail.correlationId ? [{
      context: "Correlation reference",
      relationship: "Reference supplied with this occurrence; no identity or network edge is inferred",
      source: "Transaction detail response",
      value: detail.correlationId
    }] : []),
    ...merchantFields.map(([context, value]) => ({
      context,
      relationship: "Merchant field supplied with this occurrence; identity is not independently verified",
      source: "Transaction detail merchantInfo",
      value: value || "Not reported"
    }))
  ];

  return (
    <section className="detailSection investigationSection" id={id} aria-label="Merchant Investigation">
      <h2>Merchant and device context</h2>
      <p className="sectionCopy">
        Merchant details supplied with this transaction are context only. They do not establish independently verified merchant identity or merchant risk.
      </p>
      <p className="sectionCopy">
        This bounded evidence table shows direct context returned for this transaction record. It does not search for connections or reveal relationships across customers.
      </p>
      <div className="tableWrap investigationTableViewport" role="region" aria-label="Direct transaction context" tabIndex={0}>
        <table className="alertTable">
          <caption>Direct context for the selected transaction occurrence</caption>
          <thead>
            <tr>
              <th scope="col">Context</th>
              <th scope="col">Relationship</th>
              <th scope="col">Evidence source</th>
              <th scope="col">Reference</th>
            </tr>
          </thead>
          <tbody>
            {localContextRows.map((row) => (
              <tr key={`${row.context}-${row.source}`}>
                <th scope="row">{row.context}</th>
                <td>{row.relationship}</td>
                <td>{row.source}</td>
                <td>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!hasMerchantContext && <p className="emptyStateMessage">No displayable transaction merchant details are available.</p>}
      <p className="sectionCopy">No device context is supplied with this transaction occurrence.</p>
      <p className="sectionCopy">
        Verified Merchant Risk history is not provided by this transaction detail. The current implementation does not connect an independently admitted merchant evidence source. Absence of evidence is not evidence of low risk.
      </p>
    </section>
  );
}

const FEEDBACK_OPTIONS = [
  {
    feedbackLabel: "CONFIRMED_FRAUD",
    analystDecision: "MARKED_FRAUD",
    label: "Mark as confirmed fraud",
    reasonCode: "ANALYST_CONFIRMED_FRAUD",
    copy: "Confirmed fraud records the analyst review outcome only. It does not automatically block the transaction or create a case."
  },
  {
    feedbackLabel: "CONFIRMED_LEGITIMATE",
    analystDecision: "MARKED_LEGITIMATE",
    label: "Mark as confirmed legitimate",
    reasonCode: "ANALYST_CONFIRMED_LEGITIMATE",
    copy: "Confirmed legitimate records the analyst review outcome only. It is not payment approval or transaction authorization."
  },
  {
    feedbackLabel: "INCONCLUSIVE",
    analystDecision: "MARKED_INCONCLUSIVE",
    label: "Mark as inconclusive",
    reasonCode: "ANALYST_INCONCLUSIVE",
    copy: "This feedback is not a positive or negative training label."
  },
  {
    feedbackLabel: "NEEDS_MORE_INFO",
    analystDecision: "REQUESTED_MORE_INFO",
    label: "Needs more information",
    reasonCode: "ANALYST_NEEDS_MORE_INFO",
    copy: "This feedback is not a positive or negative training label."
  }
] as const satisfies readonly {
  feedbackLabel: FraudFeedbackLabel;
  analystDecision: string;
  label: string;
  reasonCode: string;
  copy: string;
}[];

interface AnalystFeedbackSectionProps {
  sectionId: string;
  transactionId: string;
  scoringOccurrenceToken: string;
  apiClient?: ApiClient | null;
  onRefreshTransactions?: () => void | Promise<unknown>;
  requiresOccurrenceReview: boolean;
  onConfirmOccurrenceReview: () => void;
}

function AnalystFeedbackSection({
  sectionId, transactionId, scoringOccurrenceToken, apiClient, onRefreshTransactions,
  requiresOccurrenceReview, onConfirmOccurrenceReview
}: AnalystFeedbackSectionProps) {
  const {
    feedback,
    isLoading,
    error,
    canReadFeedback = true,
    canCreateFeedback = true,
    submitState,
    submitError,
    reconciliationState,
    reconciliationError,
    checkRecordedFeedback,
    submit
  } = useFraudFeedback({ transactionId, scoringOccurrenceToken, enabled: Boolean(transactionId), apiClient });
  const [selectedLabel, setSelectedLabel] = useState<FraudFeedbackLabel>("CONFIRMED_FRAUD");
  const [notes, setNotes] = useState("");
  const selectedOption = FEEDBACK_OPTIONS.find((option) => option.feedbackLabel === selectedLabel) ?? FEEDBACK_OPTIONS[0]!;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit({
      analystDecision: selectedOption.analystDecision,
      feedbackLabel: selectedOption.feedbackLabel,
      scoringOccurrenceToken,
      decisionReasonCodes: [selectedOption.reasonCode],
      notes: notes.trim() === "" ? null : notes.trim()
    });
  };
  const feedbackRuntimeAvailable = canReadFeedback && canCreateFeedback;
  const hasScoringOccurrenceToken = isScoringOccurrenceToken(scoringOccurrenceToken);

  return (
    <section className="detailSection analystFeedbackSection investigationSection" id={sectionId} aria-label="Analyst Feedback">
      <h4>Analyst Feedback</h4>
      <p className="sectionCopy">
        Feedback records analyst review outcome only. It does not authorize payment, approve, decline, block,
        change scoring, update recommendations, create cases, trigger workflow, train models, promote models, or
        change thresholds.
      </p>
      {!canReadFeedback && <p className="emptyStateMessage">Analyst feedback is not available in this runtime.</p>}
      {canReadFeedback && requiresOccurrenceReview && (
        <div className="summaryCard" role="status">
          <p className="sectionCopy">Scoring changed while this transaction was expanded. Review the current scoring before recording feedback.</p>
          <button className="secondaryButton compactButton" type="button" onClick={onConfirmOccurrenceReview}>
            I reviewed the current scoring
          </button>
        </div>
      )}
      {canReadFeedback && isLoading && <p className="loadingText">Loading analyst feedback...</p>}
      {canReadFeedback && !isLoading && Boolean(error) && <p className="formError">{feedbackErrorMessage(error)}</p>}
      {canReadFeedback && !isLoading && !error && feedback && (
        <ExistingFeedback feedback={feedback} reconciled={submitState === "reconciled"} />
      )}
      {canReadFeedback && submitState === "submitting" && !isLoading && !feedback && (
        <p className="loadingText" role="status">Feedback submission is in progress...</p>
      )}
      {canReadFeedback && submitState === "duplicate" && !isLoading && !error && !feedback && (
        <p className="sectionCopy" role="status">Feedback already exists for this transaction.</p>
      )}
      {canReadFeedback && submitState === "outcome-unknown" && !feedback && (
        <div className="summaryCard" role="status">
          <p className="sectionCopy">
            The server may have recorded this feedback, but its response was not confirmed. Check the recorded feedback before taking any further action.
          </p>
          {reconciliationState === "checking" && (
            <p className="loadingText">Checking recorded feedback...</p>
          )}
          {reconciliationState === "not-found" && (
            <p className="sectionCopy">No record is visible yet. The earlier write outcome is still unknown; check again later.</p>
          )}
          {reconciliationState === "unresolved" && (
            <p className="sectionCopy">The recorded feedback could not be confirmed. Do not submit again yet; check again later.</p>
          )}
          {reconciliationState === "access-blocked" && (
            <p className="sectionCopy">Feedback status cannot be checked with the current access. The write outcome remains unknown.</p>
          )}
          {reconciliationState !== "checking" && reconciliationState !== "access-blocked" && (
            <button
              className="secondaryButton compactButton"
              type="button"
              onClick={() => { void checkRecordedFeedback(); }}
            >
              Check recorded feedback
            </button>
          )}
        </div>
      )}
      {canReadFeedback && !canCreateFeedback && !isLoading && !error && !feedback && (
        submitState !== "outcome-unknown" && submitState !== "duplicate" && submitState !== "submitting" &&
        <p className="emptyStateMessage">
          {hasScoringOccurrenceToken
            ? "Analyst feedback is not available in this runtime."
            : "Refresh transaction details before recording feedback."}
        </p>
      )}
      {feedbackRuntimeAvailable && submitState === "stale-occurrence" && (
        <div className="formError" role="alert">
          <p>Scoring changed after review. Refresh the transaction list and review the current occurrence before recording feedback.</p>
          {typeof onRefreshTransactions === "function" && (
            <button className="secondaryButton compactButton" type="button" onClick={onRefreshTransactions}>
              Refresh scored transactions
            </button>
          )}
        </div>
      )}
      {feedbackRuntimeAvailable && !requiresOccurrenceReview && submitState !== "stale-occurrence"
        && submitState !== "outcome-unknown"
        && !isLoading && !error && !feedback && (
        <form className="analystFeedbackForm" onSubmit={onSubmit}>
          <fieldset disabled={submitState === "submitting"}>
            <legend>Review outcome</legend>
            <div className="feedbackOptionGrid">
              {FEEDBACK_OPTIONS.map((option) => (
                <label className="feedbackOption" key={option.feedbackLabel}>
                  <input
                    type="radio"
                    name="fraudFeedbackLabel"
                    value={option.feedbackLabel}
                    checked={selectedLabel === option.feedbackLabel}
                    onChange={() => setSelectedLabel(option.feedbackLabel)}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className="sectionCopy">{selectedOption.copy}</p>
          <label className="feedbackNotesField">
            <span>Notes</span>
            <textarea
              maxLength={500}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={3}
            />
          </label>
          {submitState === "validation-error" && <p className="formError">Feedback request is invalid.</p>}
          {submitState === "duplicate" && <p className="formError">Feedback already exists for this transaction.</p>}
          {submitState === "error" && <p className="formError">{feedbackErrorMessage(submitError)}</p>}
          {submitState === "success" && <p className="formSuccess">Feedback recorded.</p>}
          <button type="submit" disabled={submitState === "submitting"}>
            {submitState === "submitting" ? "Recording..." : "Record feedback"}
          </button>
        </form>
      )}
    </section>
  );
}

function ExistingFeedback({ feedback, reconciled = false }: {
  feedback: NonNullable<ReturnType<typeof useFraudFeedback>["feedback"]>;
  reconciled?: boolean;
}) {
  const relationCopy = feedback.scoringOccurrenceRelation === "CURRENT"
    ? "This feedback snapshot matched the scoring occurrence when checked."
    : feedback.scoringOccurrenceRelation === "PRIOR"
      ? "This feedback belongs to a prior scoring occurrence and does not cover the current scoring."
      : "The scoring occurrence for this historical feedback could not be verified.";
  return (
    <article className="summaryCard">
      <h5>{reconciled ? "Feedback record found" : "Feedback recorded"}</h5>
      <dl>
        <Field label="Feedback label" value={feedback.feedbackLabel} />
        <Field label="Analyst decision" value={feedback.analystDecision} />
        <Field label="Label source" value={feedback.labelSource} />
        <Field label="Status" value={feedback.feedbackStatus} />
        {feedback.createdBy && <Field label="Created by" value={feedback.createdBy} />}
        <Field label="Created at" value={formatDateTime(feedback.createdAt)} />
        <Field label="Reason codes" value={listText(feedback.decisionReasonCodes)} />
        <Field label="Notes" value={feedback.notesPresent ? "Present" : "None"} />
      </dl>
      <p className="sectionCopy">{relationCopy}</p>
      <p className="sectionCopy">One active feedback record is already present for this transaction.</p>
    </article>
  );
}

function ComparisonSummary({ comparison }: { comparison: EngineComparison | null }) {
  return (
    <DiagnosticComparisonView
      comparison={comparison}
      sectionClassName="detailSection"
      headingId="transaction-risk-projected-comparison-heading"
      headingLevel={4}
      title="Projected Comparison"
      emptyCopy="Projected engine comparison is not available for this transaction."
      FieldComponent={Field}
      comparedEnginesText={listText}
      includeBoundaryCopy
      ariaLabel="Projected Comparison"
    />
  );
}

function EngineResults({ engines, contractVersion }: {
  engines: readonly EngineResult[];
  contractVersion: EngineIntelligenceContractVersion | null;
}) {
  return (
    <BoundedEngineResultsView
      engines={engines}
      sectionClassName="detailSection"
      cardClassName="summaryCard"
      headingId="transaction-risk-engine-results-heading"
      headingLevel={4}
      title="Engine Results"
      emptyCopy="No bounded engine results are available in the projected diagnostics."
      FieldComponent={Field}
      ReasonCodesComponent={() => null}
      contractVersion={contractVersion}
      ariaLabel="Engine Results"
    />
  );
}

function DiagnosticSignals({ diagnosticSignals }: { diagnosticSignals: readonly EngineDiagnosticSignal[] }) {
  return (
    <section className="detailSection" aria-label="Diagnostic Signals">
      <h4>Diagnostic Signals</h4>
      <p className="sectionCopy">Displayed as diagnostics only.</p>
      {diagnosticSignals.length === 0 && <p className="sectionCopy">No bounded diagnostic signals are available.</p>}
      {diagnosticSignals.map((signal, index) => (
        <article className="summaryCard" key={`${signal.engineId}-${signal.reasonCode || index}`}>
          <dl>
            <Field label="Engine ID" value={signal.engineId} />
            <Field label="Engine type" value={signal.engineType} />
            <Field label="Engine status" value={engineStatusLabel(signal.engineStatus)} />
            <Field label="Signal category" value={signal.signalCategory} />
            <Field label="Risk level" value={signal.riskLevel || "Not available"} />
            <Field label="Score bucket" value={signal.scoreBucket || "Not available"} />
            <Field label="Reason code" value={signal.reasonCode || "Not available"} />
          </dl>
        </article>
      ))}
    </section>
  );
}

function Warnings({ warnings }: { warnings: readonly EngineWarning[] }) {
  return (
    <WarningListView
      warnings={warnings}
      sectionClassName="detailSection"
      cardClassName="summaryCard"
      headingId="transaction-risk-warnings-heading"
      headingLevel={4}
      title="Warnings and Limitations"
      emptyCopy="No warnings are present in the projected diagnostics."
      FieldComponent={Field}
      ariaLabel="Warnings and Limitations"
    />
  );
}

function DiagnosticBoundaryBanner() {
  return (
    <section className="diagnosticBoundaryBanner" aria-label="Diagnostic Boundary">
      <h4>Diagnostic Boundary</h4>
      <p>
        Transaction diagnostics are read-only. Analyst Feedback is a separate bounded review-outcome record.
        It does not approve, decline, block, authorize payment, create cases, trigger workflow, change scoring,
        update recommendations, train models, promote models, or change thresholds.
      </p>
      <p>{VELOCITY_SEVERITY_COPY}</p>
    </section>
  );
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  const isMissing = value === null || value === undefined || value === "";
  return (
    <>
      <dt>{label}</dt>
      <dd>{isMissing ? "Not available" : value}</dd>
    </>
  );
}

function timestampValue(value: string | null | undefined): ReactNode {
  if (!value) return null;
  if (formatDateTime(value) === "Not available") return "Not available";
  const date = new Date(value);
  const formatted = new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short"
  }).format(date);
  return <time dateTime={value}>{formatted}</time>;
}

function nullableText(value: unknown): string {
  return value === null || value === undefined ? "Not available" : String(value);
}

function statusClass(status: unknown): string {
  return typeof status === "string" ? status.charAt(0) + status.slice(1).toLowerCase() : "Unavailable";
}

function errorMessage(error: unknown): string {
  if (errorField(error, "message") === "INVALID_TRANSACTION_RISK_INTELLIGENCE_RESPONSE") {
    return "The transaction risk intelligence response is malformed or missing required safety fields.";
  }
  if (errorField(error, "name") === "AbortError" || errorField(error, "code") === "ABORT_ERR") {
    return "Transaction risk intelligence loading was interrupted before diagnostics could be displayed.";
  }
  if (errorField(error, "status") === 400) {
    return "This transaction identifier is invalid.";
  }
  if (errorField(error, "status") === 401 || errorField(error, "status") === 403) {
    return "You do not have permission to read this transaction risk intelligence.";
  }
  if (errorField(error, "status") === 404) {
    return "Scored transaction not found.";
  }
  return "Transaction risk intelligence is temporarily unavailable.";
}

function feedbackErrorMessage(error: unknown): string {
  if (errorField(error, "status") === 400) {
    return "Feedback request failed validation.";
  }
  if (errorField(error, "status") === 401 || errorField(error, "status") === 403) {
    return "You do not have permission to read or record analyst feedback.";
  }
  if (errorField(error, "status") === 404) {
    return "Scored transaction or feedback was not found.";
  }
  if (errorField(error, "status") === 409 && errorField(error, "reasonCode") === "FRAUD_FEEDBACK_ALREADY_RECORDED") {
    return "Feedback already exists for this transaction.";
  }
  if (errorField(error, "status") === 409) {
    return "Feedback could not be recorded because transaction state changed. Refresh the transaction list and review the current scoring.";
  }
  if (errorField(error, "status") === 503) {
    return "Analyst feedback is temporarily unavailable.";
  }
  return "Analyst feedback could not be loaded or recorded.";
}

function errorField(error: unknown, key: keyof PanelError): unknown {
  if (typeof error !== "object" || error === null || Array.isArray(error)) return undefined;
  return (error as PanelError)[key];
}
