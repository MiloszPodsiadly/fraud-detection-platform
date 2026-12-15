import type { ReactNode } from "react";
import { isValidPromotionReviewReadinessReport } from "../governance/promotionReviewReadinessReportValidation.js";
import type { PromotionReviewReadinessReport } from "../governance/promotionReviewReadinessReportValidation.js";
import { LoadingPanel } from "./LoadingPanel.jsx";

const REQUIRED_PERMISSION = "promotion-readiness:read";
const INVALID_MESSAGE = "The Promotion Review Readiness response is malformed or missing required safety fields.";

const READINESS_COPY = Object.freeze({
  REVIEWABLE: [
    "Human review may begin.",
    "This is not model promotion approval."
  ],
  INSUFFICIENT_DATA: [
    "Not enough diagnostic evidence for human review."
  ],
  INCONCLUSIVE: [
    "Diagnostic evidence is present but one or more metrics are unavailable."
  ],
  NOT_REVIEWABLE: [
    "Diagnostic checks failed. Human review should not begin yet."
  ]
});

interface Props {
  report: unknown;
  isLoading: boolean;
  error: unknown;
  canReadPromotionReadiness: boolean | undefined;
  onRetry?: () => void;
}

export function PromotionReviewReadinessPanel({
  report,
  isLoading,
  error,
  canReadPromotionReadiness,
  onRetry
}: Props) {
  const validReport = isValidPromotionReviewReadinessReport(report) ? report : null;
  const hasError = Boolean(error);
  const invalid = !isLoading
    && !hasError
    && canReadPromotionReadiness === true
    && report !== null
    && report !== undefined
    && !validReport;

  return (
    <section className="panel promotionReadinessPanel" id="promotion-review-readiness">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Governance diagnostics</p>
          <h2>Promotion Review Readiness</h2>
          <p className="sectionCopy">
            Offline diagnostic aid only. REVIEWABLE means human review may begin. It does not mean promotion approval.
          </p>
        </div>
      </div>

      {canReadPromotionReadiness === false && (
        <PromotionReadinessState
          title="Access denied"
          message={`You do not have permission to read Promotion Review Readiness diagnostics. Required permission: ${REQUIRED_PERMISSION}.`}
        />
      )}
      {canReadPromotionReadiness !== false && isLoading && <LoadingPanel label="Loading Promotion Review Readiness..." />}
      {canReadPromotionReadiness !== false && !isLoading && hasError && (
        <PromotionReadinessState {...errorStateFor(error)} onRetry={onRetry} />
      )}
      {invalid && (
        <PromotionReadinessState
          title="Malformed diagnostic response"
          message={INVALID_MESSAGE}
          canRetry
          onRetry={onRetry}
        />
      )}
      {canReadPromotionReadiness !== false && !isLoading && !hasError && validReport && (
        <PromotionReadinessSuccess report={validReport} />
      )}
    </section>
  );
}

function PromotionReadinessSuccess({ report }: { report: PromotionReviewReadinessReport }) {
  return (
    <div className="shadowPerformanceStack promotionReadinessStack">
      <div className="stateBanner shadowPerformanceBanner promotionReadinessBanner" role="status">
        {displayText(report.banner)}
      </div>
      <PromotionReadinessStatus status={report.readinessStatus} />
      <div className="shadowPerformanceGrid">
        <PromotionSection title="Report context">
          <DefinitionList rows={[
            ["Report type", report.reportType],
            ["Report version", report.reportVersion],
            ["Generated", displayTimestamp(report.generatedAt)],
            ["Governance status", report.governanceStatus],
            ["Readiness status", report.readinessStatus]
          ]} />
        </PromotionSection>
        <PromotionSection title="Diagnostic boundary">
          <DefinitionList rows={[
            ["Diagnostic only", displayBoolean(report.diagnosticOnly)],
            ["Not promotion approval", displayBoolean(report.notPromotionApproval)],
            ["Not threshold recommendation", displayBoolean(report.notThresholdRecommendation)],
            ["Not production decisioning", displayBoolean(report.notProductionDecisioning)],
            ["Not payment authorization", displayBoolean(report.notPaymentAuthorization)],
            ["Not automatic decisioning", displayBoolean(report.notAutomaticDecisioning)],
            ["Not analyst recommendation", displayBoolean(report.notAnalystRecommendation)]
          ]} />
        </PromotionSection>
        <PromotionSection title="Input summary">
          <DefinitionList rows={[
            ["Shadow summary present", displayBoolean(report.inputs?.shadowPerformanceSummary?.present)],
            ["Shadow report type", report.inputs?.shadowPerformanceSummary?.reportType],
            ["Shadow summary version", report.inputs?.shadowPerformanceSummary?.summaryVersion],
            ["Shadow summary generated", displayTimestamp(report.inputs?.shadowPerformanceSummary?.generatedAt)],
            ["Minimum diagnostic evidence records", report.inputs?.minimumDiagnosticEvidenceRecords],
            ["Records evaluated", report.inputs?.recordsEvaluated]
          ]} />
        </PromotionSection>
      </div>
      <PromotionChecksTable checks={report.checks} />
      <div className="shadowPerformanceGrid">
        <PromotionList title="Reason codes" items={report.reasonCodes} emptyLabel="No reason codes reported." />
        <PromotionList title="Warnings" items={report.warnings} emptyLabel="No warnings reported." />
        <PromotionList title="Limitations" items={report.limitations} emptyLabel="No limitations reported." />
      </div>
    </div>
  );
}

function PromotionReadinessStatus({ status }: { status: PromotionReviewReadinessReport["readinessStatus"] }) {
  const copy = READINESS_COPY[status] || ["Readiness status unavailable."];
  return (
    <section className="statePanel promotionReadinessStatus" aria-label="Promotion Review Readiness status">
      <p className="eyebrow">Readiness status</p>
      <h3>{displayMachineCode(status)}</h3>
      {copy.map((line) => <p key={line}>{line}</p>)}
    </section>
  );
}

function PromotionChecksTable({ checks }: { checks: PromotionReviewReadinessReport["checks"] }) {
  return (
    <PromotionSection title="Checks">
      <div className="tableWrap">
        <table className="alertsTable promotionReadinessChecks">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Status</th>
              <th scope="col">Severity</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((check, index) => (
              <tr key={`${displayMachineCode(check?.name)}-${index}`}>
                <td>{displayMachineCode(check?.name)}</td>
                <td>{displayMachineCode(check?.status)}</td>
                <td>{displayMachineCode(check?.severity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PromotionSection>
  );
}

function PromotionList({ title, items, emptyLabel }: { title: string; items: readonly string[]; emptyLabel: string }) {
  return (
    <PromotionSection title={title}>
      {Array.isArray(items) && items.length > 0 ? (
        <ul className="shadowPerformanceList">
          {items.map((item, index) => <li key={`${displayMachineCode(item)}-${index}`}>{displayMachineCode(item)}</li>)}
        </ul>
      ) : (
        <p className="sectionCopy">{emptyLabel}</p>
      )}
    </PromotionSection>
  );
}

function PromotionSection({ title, children }: { title: string; children: ReactNode }) {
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

function PromotionReadinessState({ title, message, canRetry = false, onRetry }: {
  title: string;
  message: string;
  canRetry?: boolean;
  onRetry?: () => void;
}) {
  return (
    <div className="statePanel warningPanel" role="alert">
      <h3>{title}</h3>
      <p>{message}</p>
      {canRetry && onRetry && (
        <button className="secondaryButton" type="button" onClick={onRetry}>
          Retry diagnostics
        </button>
      )}
    </div>
  );
}

function errorStateFor(error: unknown) {
  const record = isRecord(error) ? error : {};
  if (record.status === 401) {
    return {
      title: "Session required",
      message: "You are not authenticated.",
      canRetry: false
    };
  }
  if (record.status === 403) {
    return {
      title: "Access denied",
      message: "You do not have permission to read Promotion Review Readiness diagnostics.",
      canRetry: false
    };
  }
  if (record.status === 404) {
    return {
      title: "No current diagnostic report",
      message: "No current Promotion Review Readiness report is configured. Generate and expose the diagnostic report first.",
      canRetry: true
    };
  }
  if (record.status === 503) {
    return {
      title: "Diagnostic report unavailable",
      message: "Promotion Review Readiness report is unavailable or invalid. Do not use this report for assessment.",
      canRetry: true
    };
  }
  if (record.state === "invalid-response") {
    return {
      title: "Malformed diagnostic response",
      message: INVALID_MESSAGE,
      canRetry: true
    };
  }
  return {
    title: "Unable to load diagnostics",
    message: "Could not reach the Promotion Review Readiness API.",
    canRetry: true
  };
}

function displayTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return displayText(value);
  }
  return date.toLocaleString();
}

function displayBoolean(value: boolean): string {
  return value ? "Yes" : "No";
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "Unavailable";
  }
  return displayText(value);
}

function displayText(value: unknown): string {
  const text = String(value ?? "").trim();
  return text || "Unavailable";
}

function displayMachineCode(value: unknown): string {
  return displayText(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
