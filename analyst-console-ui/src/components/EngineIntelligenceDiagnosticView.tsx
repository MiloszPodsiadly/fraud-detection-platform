import type { ComponentType, ReactNode } from "react";
import type {
  EngineComparison, EngineDiagnosticSignal, EngineResult, EngineWarning
} from "../engineIntelligence/engineIntelligenceContractTypes.js";

export const VELOCITY_SEVERITY_COPY = "Velocity score is a deterministic normalized risk-severity signal. It is not a calibrated fraud probability and must not be interpreted as model confidence.";

export const ENGINE_STATUS_COPY: Readonly<Record<string, string>> = {
  AVAILABLE: "Engine result available",
  UNAVAILABLE: "Engine result unavailable",
  TIMEOUT: "Engine timed out",
  DEGRADED: "Engine result degraded",
  FALLBACK_USED: "Fallback result used",
  SKIPPED: "Not evaluated",
  NOT_APPLICABLE: "Not evaluated"
};

export const RULES_VS_ML_DIAGNOSTIC_COPY = "Agreement status describes the Rules vs ML diagnostic comparison only.";
export const VELOCITY_OUTSIDE_COMPARISON_COPY = "Velocity remains an independent diagnostic signal and is not part of the Rules vs ML score delta.";
export const SCORE_DELTA_BOUNDARY_COPY = "Score delta bucket is diagnostic and not a threshold recommendation.";
export const WARNING_LIMITATION_COPY = "Warnings describe limitations in the projected diagnostic data.";
export const WARNING_NOT_OPERATIONAL_COPY = "Warnings are not operational instructions.";

const OPERATIONAL_STATUSES = new Set(["TIMEOUT", "UNAVAILABLE", "DEGRADED"]);

interface FieldProps {
  label: string;
  value: ReactNode;
}

interface DiagnosticComparisonViewProps {
  comparison: EngineComparison | null;
  sectionClassName: string;
  headingId: string;
  headingLevel?: 3 | 4;
  title: string;
  emptyCopy?: string;
  FieldComponent: ComponentType<FieldProps>;
  comparedEnginesText: (engineIds: readonly string[]) => string;
  includeBoundaryCopy?: boolean;
  ariaLabel?: string;
}

export function DiagnosticComparisonView({
  comparison,
  sectionClassName,
  headingId,
  headingLevel = 3,
  title,
  emptyCopy,
  FieldComponent,
  comparedEnginesText,
  includeBoundaryCopy = false,
  ariaLabel
}: DiagnosticComparisonViewProps) {
  const Heading = headingTag(headingLevel);
  return (
    <section className={sectionClassName} aria-labelledby={headingId} aria-label={ariaLabel}>
      <Heading id={headingId}>{title}</Heading>
      {!comparison && emptyCopy && <p className="sectionCopy">{emptyCopy}</p>}
      {comparison && (
        <>
          <dl className={sectionClassName === "engineIntelligenceBlock" ? "engineIntelligenceFields" : undefined}>
            <FieldComponent label="Comparison type" value={comparison.comparisonType} />
            <FieldComponent label="Compared engines" value={comparedEnginesText(comparison.comparedEngineIds)} />
            <FieldComponent label="Rules vs ML agreement" value={comparison.agreementStatus} />
            <FieldComponent label={sectionClassName === "engineIntelligenceBlock" ? "Risk mismatch" : "Risk mismatch status"} value={comparison.riskMismatchStatus} />
            <FieldComponent label={sectionClassName === "engineIntelligenceBlock" ? "Score delta" : "Score delta bucket"} value={comparison.scoreDeltaBucket} />
          </dl>
          {includeBoundaryCopy && (
            <>
              <p className="sectionCopy">{RULES_VS_ML_DIAGNOSTIC_COPY}</p>
              <p className="sectionCopy">{VELOCITY_OUTSIDE_COMPARISON_COPY}</p>
              <p className="sectionCopy">{SCORE_DELTA_BOUNDARY_COPY}</p>
            </>
          )}
        </>
      )}
    </section>
  );
}

interface BoundedEngineResultsViewProps {
  engines: readonly EngineResult[];
  sectionClassName: string;
  cardClassName: string;
  headingId: string;
  headingLevel?: 3 | 4;
  title: string;
  emptyCopy: string;
  FieldComponent: ComponentType<FieldProps>;
  ReasonCodesComponent: ComponentType<{ reasonCodes: readonly string[] }>;
  showDisplayName?: boolean;
  hideRiskForOperationalStatus?: boolean;
  ariaLabel?: string;
}

export function BoundedEngineResultsView({
  engines,
  sectionClassName,
  cardClassName,
  headingId,
  headingLevel = 3,
  title,
  emptyCopy,
  FieldComponent,
  ReasonCodesComponent,
  showDisplayName = false,
  hideRiskForOperationalStatus = false,
  ariaLabel
}: BoundedEngineResultsViewProps) {
  const Heading = headingTag(headingLevel);
  return (
    <section className={sectionClassName} aria-labelledby={headingId} aria-label={ariaLabel}>
      <Heading id={headingId}>{title}</Heading>
      {engines.length === 0 && <p className={sectionClassName === "engineIntelligenceBlock" ? "muted" : "sectionCopy"}>{emptyCopy}</p>}
      {engines.length > 0 && sectionClassName === "engineIntelligenceBlock" && (
        <div className="engineIntelligenceCards">
          {engines.map((engine) => (
            <article className={cardClassName} key={engine.engineId}>
              <EngineCardHeader engine={engine} showDisplayName={showDisplayName} />
              {engine.status === "NOT_APPLICABLE" || engine.status === "SKIPPED"
                ? <p className="sectionCopy" role="note">Not evaluated. No risk or score is reported.</p>
                : isUncalibratedCandidate(engine.engineId) && (
                  <p className="sectionCopy" role="note">Diagnostic-only candidate. No calibrated risk or score is reported.</p>
                )}
              <dl>
                <FieldComponent label="Status" value={engineStatusLabel(engine.status)} />
                <FieldComponent label="Score bucket" value={engine.scoreBucket} />
                {(!hideRiskForOperationalStatus || !isOperationalStatus(engine.status)) && engine.riskLevel && (
                  <FieldComponent label="Risk level" value={engine.riskLevel} />
                )}
              </dl>
              <ReasonCodesComponent reasonCodes={engine.reasonCodes} />
            </article>
          ))}
        </div>
      )}
      {engines.length > 0 && sectionClassName !== "engineIntelligenceBlock" && engines.map((engine) => (
        <article className={cardClassName} key={`${engine.engineId}-${engine.engineType}`}>
          <h5>{showDisplayName ? engineDisplayName(engine) : engine.engineId}</h5>
          {engine.status === "NOT_APPLICABLE" || engine.status === "SKIPPED"
            ? <p className="sectionCopy" role="note">Not evaluated. No risk or score is reported.</p>
            : isUncalibratedCandidate(engine.engineId) && (
              <p className="sectionCopy" role="note">Diagnostic-only candidate. No calibrated risk or score is reported.</p>
            )}
          <dl>
            <FieldComponent label="Engine type" value={engine.engineType} />
            <FieldComponent label="Status" value={engineStatusLabel(engine.status)} />
            <FieldComponent label="Risk level" value={engine.riskLevel || "Not available"} />
            <FieldComponent label="Score bucket" value={engine.scoreBucket || "Not available"} />
            <FieldComponent label="Reason codes" value={listText(engine.reasonCodes)} />
          </dl>
        </article>
      ))}
    </section>
  );
}

interface WarningListViewProps {
  warnings: readonly EngineWarning[];
  sectionClassName: string;
  cardClassName: string;
  headingId: string;
  headingLevel?: 3 | 4;
  title: string;
  emptyCopy: string;
  FieldComponent: ComponentType<FieldProps>;
  compact?: boolean;
  ariaLabel?: string;
}

export function WarningListView({
  warnings,
  sectionClassName,
  cardClassName,
  headingId,
  headingLevel = 3,
  title,
  emptyCopy,
  FieldComponent,
  compact = false,
  ariaLabel
}: WarningListViewProps) {
  const Heading = headingTag(headingLevel);
  return (
    <section className={sectionClassName} aria-labelledby={headingId} aria-label={ariaLabel}>
      <Heading id={headingId}>{title}</Heading>
      {!compact && (
        <>
          <p className="sectionCopy">{WARNING_LIMITATION_COPY}</p>
          <p className="sectionCopy">{WARNING_NOT_OPERATIONAL_COPY}</p>
        </>
      )}
      {warnings.length === 0 && <p className={compact ? "muted" : "sectionCopy"}>{emptyCopy}</p>}
      {warnings.length > 0 && compact && (
        <ul className="engineIntelligenceWarningList">
          {warnings.map((warning) => (
            <li key={warning.warningCode}>
              <span>{warning.warningCode}</span>
              <strong>{warning.count}</strong>
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && !compact && warnings.map((warning) => (
        <article className={cardClassName} key={warning.warningCode}>
          <dl>
            <FieldComponent label="Warning code" value={warning.warningCode} />
            <FieldComponent label="Count" value={String(warning.count)} />
          </dl>
        </article>
      ))}
    </section>
  );
}

export function engineStatusLabel(status: string | null | undefined): string {
  return status ? ENGINE_STATUS_COPY[status] || status : "UNKNOWN";
}

export function engineDisplayName(engine: Pick<EngineResult | EngineDiagnosticSignal, "engineId" | "engineType"> | null | undefined): string {
  if (engine?.engineId === "velocity.primary") {
    return "Velocity";
  }
  if (engine?.engineId === "rules.primary") {
    return "Rules";
  }
  if (engine?.engineId === "ml.python.primary") {
    return "ML model";
  }
  if (engine?.engineId === "merchant.primary") {
    return "Merchant diagnostic";
  }
  if (engine?.engineId === "graph.primary") {
    return "Graph diagnostic";
  }
  return engine?.engineId || "Engine";
}

function isUncalibratedCandidate(engineId: string): boolean {
  return engineId === "merchant.primary" || engineId === "graph.primary";
}

export function isOperationalStatus(status: string | null | undefined): boolean {
  return typeof status === "string" && OPERATIONAL_STATUSES.has(status);
}

export function listText(values: readonly string[] | null | undefined): string {
  return Array.isArray(values) && values.length > 0 ? values.join(", ") : "None";
}

function EngineCardHeader({ engine, showDisplayName }: { engine: EngineResult; showDisplayName: boolean }) {
  return (
    <div className="engineIntelligenceCardHeader">
      <strong>{showDisplayName ? engineDisplayName(engine) : engine.engineId}</strong>
      <span>{engine.engineId} / {engine.engineType}</span>
    </div>
  );
}

function headingTag(level: 3 | 4): "h3" | "h4" {
  return level === 4 ? "h4" : "h3";
}
