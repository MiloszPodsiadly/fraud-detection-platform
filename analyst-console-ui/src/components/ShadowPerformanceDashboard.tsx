import type { ComponentProps, ReactNode } from "react";
import { LoadingPanel } from "./LoadingPanel.jsx";
import {
  isValidShadowPerformanceSummary, REQUIRED_SHADOW_PERFORMANCE_BANNER
} from "../governance/shadowPerformanceSummaryValidation.js";
import type { DiagnosticMetric, DiagnosticRates, ShadowPerformanceSummary } from "../governance/shadowPerformanceSummaryValidation.js";

const REQUIRED_PERMISSION = "shadow-performance:read";
const MALFORMED_SUMMARY = {
  title: "Malformed Shadow Performance Summary",
  message: "Shadow Performance Summary response was malformed. Do not use this view for model assessment."
};

const METRIC_FIELDS: readonly (readonly [keyof DiagnosticRates, string, "percent"])[] = [
  ["alertRecommendedPrecision", "Alert-recommended precision", "percent"],
  ["alertRecommendedRecall", "Alert-recommended recall", "percent"],
  ["falsePositiveRate", "Offline false-positive rate", "percent"],
  ["falseNegativeRate", "Offline false-negative rate", "percent"]
];

interface Props {
  summary: unknown;
  isLoading: boolean;
  error: unknown;
  canReadShadowPerformance: boolean | undefined;
  onRetry?: () => void;
  headingProps?: ComponentProps<"h2">;
}

export function ShadowPerformanceDashboard({
  summary,
  isLoading,
  error,
  canReadShadowPerformance,
  onRetry,
  headingProps = {}
}: Props) {
  const validSummary = isValidShadowPerformanceSummary(summary) ? summary : null;
  const hasError = Boolean(error);
  const malformed = !isLoading && !hasError && canReadShadowPerformance === true
    && summary !== null && summary !== undefined && !validSummary;

  return (
    <section className="panel shadowPerformancePanel" id="shadow-performance-summary">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Shadow diagnostics</p>
          <h2 {...headingProps}>Shadow Performance Summary</h2>
          <p className="sectionCopy">
          Current read-only diagnostic summary from the v2 governance endpoint.
          </p>
        </div>
      </div>

      {canReadShadowPerformance === false && (
        <ShadowPerformanceState
          title="Access denied"
          message={`You do not have permission to view Shadow Performance Summary. Required permission: ${REQUIRED_PERMISSION}.`}
        />
      )}
      {canReadShadowPerformance !== false && isLoading && <LoadingPanel label="Loading Shadow Performance Summary..." />}
      {canReadShadowPerformance !== false && !isLoading && errorStatus(error) === 404 && (
        <ShadowPerformanceNoCurrentSummary onRetry={onRetry} />
      )}
      {canReadShadowPerformance !== false && !isLoading && hasError && errorStatus(error) !== 404 && (
        <ShadowPerformanceState {...errorStateFor(error)} onRetry={onRetry} />
      )}
      {malformed && (
        <ShadowPerformanceState {...MALFORMED_SUMMARY} onRetry={onRetry} />
      )}
      {canReadShadowPerformance !== false && !isLoading && !hasError && validSummary && (
        <ShadowPerformanceSuccess summary={validSummary} />
      )}
    </section>
  );
}

function ShadowPerformanceSuccess({ summary }: { summary: ShadowPerformanceSummary }) {
  return (
    <div className="shadowPerformanceStack">
      <ShadowPerformanceDiagnosticBanner banner={summary.banner} />
      <div className="shadowPerformanceMeta" aria-label="Shadow summary context">
        <span>Report type {displayValue(summary.reportType)}</span>
        <span>Version {displayValue(summary.summaryVersion)}</span>
        <span>Generated {formatTimestamp(summary.generatedAt)}</span>
      </div>
      <div className="shadowPerformanceGrid">
        <ShadowPerformanceSubjectPanel subject={summary.evaluationSubject} />
        <ShadowPerformanceGovernancePanel governance={summary.governance} />
        <ShadowPerformanceEvaluationPanel evaluation={summary.evaluation} />
      </div>
      <div className="shadowPerformanceMetricsBand" aria-label="Shadow performance metrics with evaluation population context">
        <ShadowPerformancePopulationPanel population={summary.evaluationPopulation} />
        <ShadowPerformanceMetricsPanel metrics={summary.metrics} />
      </div>
      <div className="shadowPerformanceGrid">
        <ShadowPerformanceWarningsPanel warnings={summary.warnings} />
        <ShadowPerformanceLimitationsPanel limitations={summary.limitations} />
      </div>
    </div>
  );
}

function ShadowPerformanceDiagnosticBanner({ banner }: { banner?: string }) {
  return (
    <div className="stateBanner shadowPerformanceBanner" role="status">
      {banner || REQUIRED_SHADOW_PERFORMANCE_BANNER}
    </div>
  );
}

function ShadowPerformanceSubjectPanel({ subject }: { subject: ShadowPerformanceSummary["evaluationSubject"] }) {
  return (
    <ShadowSection title="Evaluation subject">
      <DefinitionList rows={[
        ["Subject type", subject.subjectType],
        ["Source component", subject.sourceComponent],
        ["Source version", subject.sourceVersion],
        ["Feature contract version", subject.featureContractVersion],
        ["Model identity", subject.modelIdentity],
        ["Model artifact SHA-256", subject.modelArtifactSha256],
        ["Identity completeness", subject.identityCompleteness]
      ]} />
    </ShadowSection>
  );
}

function ShadowPerformanceGovernancePanel({ governance }: { governance: ShadowPerformanceSummary["governance"] }) {
  return (
    <ShadowSection title="Governance context">
      <DefinitionList rows={[
        ["Governance status", governance.governanceStatus],
        ["Diagnostic only", booleanValue(governance.diagnosticOnly)],
        ["Not production approval", booleanValue(governance.notProductionApproval)],
        ["Not promotion approval", booleanValue(governance.notPromotionApproval)],
        ["Not threshold recommendation", booleanValue(governance.notThresholdRecommendation)],
        ["Not payment authorization", booleanValue(governance.notPaymentAuthorization)],
        ["Not automatic decisioning", booleanValue(governance.notAutomaticDecisioning)]
      ]} />
    </ShadowSection>
  );
}

function ShadowPerformanceEvaluationPanel({ evaluation }: { evaluation: ShadowPerformanceSummary["evaluation"] }) {
  return (
    <ShadowSection title="Evaluation context">
      <DefinitionList rows={[
        ["Evaluation card type", evaluation.evaluationCardType],
        ["Evaluation card version", evaluation.evaluationCardVersion],
        ["Evaluation purpose", evaluation.evaluationPurpose],
        ["Evaluation report type", evaluation.evaluationReportType],
        ["Evaluation report version", evaluation.evaluationReportVersion],
        ["Evaluation report generated", evaluation.evaluationReportGeneratedAt],
        ["Evaluation card generated", evaluation.evaluationCardGeneratedAt],
        ["Metric basis", summaryMetricBasis()],
        ["Dataset time basis", evaluation.datasetTimeBasis],
        ["Dataset version", evaluation.datasetVersion],
        ["Source manifest SHA-256", evaluation.sourceManifestSha256],
        ["Evaluation card manifest SHA-256", evaluation.sourceEvaluationCardManifestSha256]
      ]} />
    </ShadowSection>
  );
}

function ShadowPerformancePopulationPanel({ population }: { population: ShadowPerformanceSummary["evaluationPopulation"] }) {
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>Evaluation population</h3>
      <p className="sectionCopy">
        Metrics are shown with evaluation population context to avoid overclaiming performance on small samples.
      </p>
      <div className="analyticsGrid shadowPerformancePopulationGrid">
        <MetricCard label="Records evaluated" value={population.recordsEvaluated} />
        <MetricCard label="Positive class count" value={population.positiveClassCount} />
        <MetricCard label="Negative class count" value={population.negativeClassCount} />
      </div>
    </section>
  );
}

function ShadowPerformanceMetricsPanel({ metrics }: { metrics: DiagnosticRates }) {
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>Metrics</h3>
      <div className="analyticsGrid">
        {METRIC_FIELDS.map(([field, label, format]) => (
          <MetricCard key={field} label={label} value={formatMetric(metrics[field], format)} />
        ))}
      </div>
    </section>
  );
}

function ShadowPerformanceWarningsPanel({ warnings }: { warnings: readonly string[] }) {
  return <ShadowListSection title="Warnings" items={warnings} emptyLabel="No warnings reported by the current summary." />;
}

function ShadowPerformanceLimitationsPanel({ limitations }: { limitations: readonly string[] }) {
  return <ShadowListSection title="Limitations" items={limitations} emptyLabel="No limitations reported by the current summary." />;
}

function ShadowListSection({ title, items, emptyLabel }: { title: string; items: readonly string[]; emptyLabel: string }) {
  return (
    <ShadowSection title={title}>
      {items.length > 0 ? (
        <ul className="shadowPerformanceList">
          {items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      ) : (
        <p className="sectionCopy">{emptyLabel}</p>
      )}
    </ShadowSection>
  );
}

function ShadowSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function DefinitionList({ rows }: { rows: readonly (readonly [string, unknown])[] }) {
  return (
    <dl className="shadowPerformanceDefinitionList">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{displayValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function MetricCard({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="metricCard">
      <strong>{displayValue(value)}</strong>
      <span>{label}</span>
    </div>
  );
}

function ShadowPerformanceState({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div className="statePanel warningPanel" role="alert">
      <h3>{title}</h3>
      <p>{message}</p>
      {onRetry && <button className="secondaryButton" type="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

function ShadowPerformanceNoCurrentSummary({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="statePanel warningPanel shadowPerformanceEmptyState" role="alert">
      <ShadowPerformanceDiagnosticBanner />
      <div className="shadowPerformanceEmptyIntro">
        <p className="eyebrow">v2 current summary</p>
        <h3>No current Shadow Performance Summary</h3>
        <p>
          The dashboard reached the authorized v2 read API, but no current validated Shadow Performance Summary is available.
        </p>
        <p>
          This is not a model quality result and it is not a failure of the dashboard. The UI does not display fake, zero, sample, fallback, or stale metrics when the API returns 404.
        </p>
        <p>
          Shadow performance metrics will appear here only after a valid Shadow Performance Summary v2 is available through the v2 endpoint.
        </p>
        <p>
          This 404 state is not production approval, not promotion readiness, not threshold recommendation, not payment authorization, not automatic decisioning, and not analyst recommendation logic.
        </p>
      </div>
      <ShadowSection title="Technical context">
        <DefinitionList rows={[
          ["Endpoint", "GET /api/v2/governance/shadow-performance/summary/current"],
          ["Status", "404 Not Found"],
          ["Data source", "Authorized Shadow Performance Summary v2 read API"],
          ["Current summary", "Unavailable"],
          ["Fallback metrics", "Disabled"],
          ["Demo/sample metrics", "Disabled"],
          ["Mode", "Read-only diagnostic view"]
        ]} />
      </ShadowSection>
      <ShadowSection title="What this means">
        <ul className="shadowPerformanceList">
          <li>The Shadow Performance dashboard route is working.</li>
          <li>The authorized v2 endpoint was reached.</li>
          <li>No current validated Shadow Performance Summary is configured yet.</li>
          <li>No metrics are shown because showing fake or zero metrics would be misleading.</li>
          <li>Missing summary does not mean the model is approved, rejected, production-ready, or unsafe.</li>
        </ul>
      </ShadowSection>
      <ShadowSection title="What needs to happen next">
        <p className="sectionCopy">
          To display metrics, the backend environment must provide a current validated Shadow Performance Summary produced from the governed artifact chain:
        </p>
        <ol className="shadowPerformanceChain">
          <li>bounded feedback dataset</li>
          <li>feedback dataset evaluation artifact set</li>
          <li>Platform Recommendation Evaluation Card v1 artifact set</li>
          <li>Shadow Performance Summary v2</li>
          <li>Authorized v2 read API</li>
          <li>Analyst Console diagnostic dashboard</li>
        </ol>
      </ShadowSection>
      {onRetry && <button className="secondaryButton" type="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

function errorStateFor(error: unknown) {
  const record = isRecord(error) ? error : {};
  if (record.state === "invalid-response") {
    return MALFORMED_SUMMARY;
  }
  if (record.status === 401) {
    return {
      title: "Session required",
      message: "You must be signed in to view Shadow Performance Summary."
    };
  }
  if (record.status === 403) {
    return {
      title: "Access denied",
      message: `You do not have permission to view Shadow Performance Summary. Required permission: ${REQUIRED_PERMISSION}.`
    };
  }
  if (record.status === 404) {
    return {
      title: "No current summary",
      message: "No current Shadow Performance Summary is available. This is not a model quality result."
    };
  }
  if (record.status === 503) {
    return {
      title: "Summary unavailable",
      message: "Shadow Performance Summary is currently unavailable or failed validation. Do not use this view for model assessment."
    };
  }
  return {
    title: "Unable to load Shadow Performance Summary",
    message: "Shadow Performance Summary could not be loaded. Retry the diagnostic read."
  };
}

function formatMetric(value: DiagnosticMetric, format: string): string | number {
  if (!value.available) return `Unavailable: ${value.reason}`;
  const number = value.value;
  if (format === "percent") {
    return `${(number * 100).toFixed(1)}%`;
  }
  return number;
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return displayValue(value);
  }
  return date.toLocaleString();
}

function booleanValue(value: boolean): string {
  return value ? "Yes" : "No";
}

function listValue(value: readonly string[]): string {
  return value.join(", ");
}

function summaryMetricBasis() {
  return "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK";
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "Unavailable";
  }
  return String(value);
}

function errorStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
