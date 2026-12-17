import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createAlertsApiClient } from "../api/alertsApi.js";
import { isAbortError } from "../api/apiErrors.js";
import type {
  EngineComparison, EngineIntelligenceContractVersion, EngineResult, EngineWarning
} from "../engineIntelligence/engineIntelligenceContractTypes.js";
import {
  BoundedEngineResultsView,
  DiagnosticComparisonView,
  VELOCITY_SEVERITY_COPY,
  WarningListView,
  engineDisplayName,
  engineStatusLabel
} from "./EngineIntelligenceDiagnosticView.jsx";
import { EngineIntelligenceFeedbackPanel } from "./EngineIntelligenceFeedbackPanel.jsx";
import { LoadingPanel } from "./LoadingPanel.jsx";

const TEMPORARILY_UNAVAILABLE = "Engine intelligence is temporarily unavailable.";
const NOT_PROJECTED = "Engine intelligence is not available for this transaction.";
const NOT_PROJECTED_HELPER = "This may happen for older transactions or periods when diagnostic emission was disabled.";
const NON_AVAILABLE_STATES = new Set(["not-projected", "unauthorized", "not-found", "unavailable"]);
type ApiClient = NonNullable<ReturnType<typeof createAlertsApiClient>>;
type EnginePanelResult = Awaited<ReturnType<ApiClient["getEngineIntelligence"]>>;
type AvailableEnginePanelResult = Extract<EnginePanelResult, { state: "available" }>;
type DisplayDiagnosticSignal = AvailableEnginePanelResult["diagnosticSignals"][number];

interface EngineIntelligencePanelProps {
  transactionId: string;
  getEngineIntelligence?: ApiClient["getEngineIntelligence"];
  submitEngineIntelligenceFeedback?: ApiClient["submitEngineIntelligenceFeedback"];
  canSubmitFeedback?: boolean;
  className?: string;
}

interface EnginePanelState {
  isLoading: boolean;
  result: EnginePanelResult | null;
  error: boolean;
}

export function EngineIntelligencePanel({
  transactionId,
  getEngineIntelligence,
  submitEngineIntelligenceFeedback,
  canSubmitFeedback = false,
  className = ""
}: EngineIntelligencePanelProps) {
  const [state, setState] = useState<EnginePanelState>({
    isLoading: Boolean(transactionId && getEngineIntelligence),
    result: null,
    error: false
  });
  const requestSeqRef = useRef(0);
  const headingId = `engine-intelligence-heading-${safeDomId(transactionId)}`;

  useEffect(() => {
    if (!transactionId || typeof getEngineIntelligence !== "function") {
      setState({ isLoading: false, result: unavailableResult(transactionId), error: true });
      return undefined;
    }

    const abortController = new AbortController();
    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setState({ isLoading: true, result: null, error: false });

    getEngineIntelligence(transactionId, { signal: abortController.signal })
      .then((result: unknown) => {
        if (requestSeqRef.current === requestSeq && !abortController.signal.aborted) {
          setState({ isLoading: false, result: normalizePanelResult(result, transactionId), error: false });
        }
      })
      .catch((error: unknown) => {
        if (requestSeqRef.current === requestSeq && !abortController.signal.aborted && !isAbortError(error)) {
          setState({ isLoading: false, result: unavailableResult(transactionId), error: true });
        }
      });

    return () => {
      abortController.abort();
      requestSeqRef.current += 1;
    };
  }, [getEngineIntelligence, transactionId]);

  const sectionClassName = ["subPanel", "engineIntelligencePanel", className].filter(Boolean).join(" ");

  return (
    <section className={sectionClassName} data-testid="engine-intelligence-panel" aria-labelledby={headingId}>
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Engine diagnostics</p>
          <h2 id={headingId}>Engine intelligence</h2>
          <p className="sectionCopy">Diagnostic engine output for this transaction.</p>
          <p className="sectionCopy">Diagnostic only. Operational statuses and disagreement are investigation context.</p>
          <p className="sectionCopy">{VELOCITY_SEVERITY_COPY}</p>
          <p className="sectionCopy">Device Risk is not production-ready: evidence admission is not independently authenticated, and score calibration is unavailable. History coverage is not fraud confidence. It does not change Rules/ML decisions.</p>
        </div>
      </div>

      {state.isLoading && <LoadingPanel label="Loading engine intelligence..." />}
      {!state.isLoading && state.error && <EngineIntelligenceNotice message={TEMPORARILY_UNAVAILABLE} />}
      {!state.isLoading && !state.error && <EngineIntelligenceContent result={state.result} />}
      {!state.isLoading && !state.error && typeof submitEngineIntelligenceFeedback === "function" && shouldRenderFeedback(state.result) && (
        <EngineIntelligenceFeedbackPanel
          transactionId={transactionId}
          engineIntelligenceAvailable={state.result?.state === "available"}
          submitEngineIntelligenceFeedback={submitEngineIntelligenceFeedback}
          canSubmitFeedback={canSubmitFeedback}
          disabled={state.result?.state === "unauthorized" || state.result?.state === "not-found"}
        />
      )}
    </section>
  );
}

function shouldRenderFeedback(result: EnginePanelResult | null): boolean {
  return !!result && ["available", "not-projected"].includes(result.state);
}

function EngineIntelligenceContent({ result }: { result: EnginePanelResult | null }) {
  if (result?.state === "not-projected") {
    return (
      <EngineIntelligenceNotice message={NOT_PROJECTED}>
        <span>{NOT_PROJECTED_HELPER}</span>
      </EngineIntelligenceNotice>
    );
  }

  if (result?.state === "unauthorized") {
    return <EngineIntelligenceNotice message="Engine intelligence access denied." />;
  }

  if (result?.state === "not-found") {
    return <EngineIntelligenceNotice message="Engine intelligence transaction was not found." />;
  }

  if (result?.state !== "available") {
    return <EngineIntelligenceNotice message={TEMPORARILY_UNAVAILABLE} />;
  }

  return (
    <div className="engineIntelligenceBody">
      <ComparisonSection comparison={result.comparison} />
      <EngineResultList engines={result.engines} contractVersion={result.contractVersion} />
      <DiagnosticSignalList signals={result.diagnosticSignals} />
      <EngineIntelligenceWarningList warnings={result.warnings} />
    </div>
  );
}

function ComparisonSection({ comparison }: { comparison: EngineComparison }) {
  return (
    <DiagnosticComparisonView
      comparison={comparison}
      sectionClassName="engineIntelligenceBlock"
      headingId="engine-intelligence-comparison-heading"
      title="Diagnostic comparison"
      FieldComponent={Field}
      comparedEnginesText={(engineIds) => engineIds.join(" vs ")}
    />
  );
}

function EngineResultList({ engines, contractVersion }: {
  engines: readonly EngineResult[];
  contractVersion: EngineIntelligenceContractVersion;
}) {
  return (
    <BoundedEngineResultsView
      engines={engines}
      sectionClassName="engineIntelligenceBlock"
      cardClassName="engineIntelligenceCard"
      headingId="engine-intelligence-engines-heading"
      title="Engine results"
      emptyCopy="No engine results"
      FieldComponent={Field}
      ReasonCodesComponent={ReasonCodes}
      showDisplayName
      hideRiskForOperationalStatus
      contractVersion={contractVersion}
    />
  );
}

function DiagnosticSignalList({ signals }: { signals: readonly DisplayDiagnosticSignal[] }) {
  return (
    <section className="engineIntelligenceBlock" aria-labelledby="engine-intelligence-signals-heading">
      <h3 id="engine-intelligence-signals-heading">Diagnostic signals</h3>
      {signals.length === 0 ? <p className="muted">No diagnostic signals</p> : (
        <div className="engineIntelligenceCards">
          {signals.map((signal, index) => (
            <article className="engineIntelligenceCard" key={`${signal.signalCategory}-${signal.reasonCodes.join("-")}-${index}`}>
              <div className="engineIntelligenceCardHeader">
                <strong>{signal.signalCategory}</strong>
                {signal.engineType && <span>{engineDisplayName(signal)} / {signal.engineId}</span>}
              </div>
              {signal.signalCategory === "DIAGNOSTIC_SIGNAL" && (
                <p className="sectionCopy" role="note">Diagnostic-only candidate signal. It is not a calibrated risk or score.</p>
              )}
              <dl>
                {signal.engineStatus && <Field label="Status" value={engineStatusLabel(signal.engineStatus)} />}
                <Field label="Score bucket" value={signal.scoreBucket} />
                {signal.riskLevel && signal.signalCategory !== "OPERATIONAL_SIGNAL" && <Field label="Risk level" value={signal.riskLevel} />}
              </dl>
              <ReasonCodes reasonCodes={signal.reasonCodes} />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function EngineIntelligenceWarningList({ warnings }: { warnings: readonly EngineWarning[] }) {
  return (
    <WarningListView
      warnings={warnings}
      sectionClassName="engineIntelligenceBlock"
      cardClassName="engineIntelligenceCard"
      headingId="engine-intelligence-warnings-heading"
      title="Warnings"
      emptyCopy="No warnings"
      FieldComponent={Field}
      compact
    />
  );
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value || "Not reported"}</dd>
    </div>
  );
}

function ReasonCodes({ reasonCodes }: { reasonCodes: readonly string[] }) {
  return (
    <div className="engineIntelligenceReasons">
      <span>Reason codes</span>
      {reasonCodes.length === 0 ? <p>No reason codes</p> : (
        <ul>
          {reasonCodes.map((reasonCode) => <li key={reasonCode}>{reasonCode}</li>)}
        </ul>
      )}
    </div>
  );
}

function EngineIntelligenceNotice({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <div className="engineIntelligenceNotice" role="status">
      <p>{message}</p>
      {children}
    </div>
  );
}

function normalizePanelResult(result: unknown, transactionId: string): EnginePanelResult {
  if (!isRecord(result)) {
    return unavailableResult(transactionId);
  }
  if (result.state !== "available") {
    return NON_AVAILABLE_STATES.has(String(result.state)) ? result as EnginePanelResult : unavailableResult(transactionId);
  }
  if (!isValidAvailablePanelResult(result)) {
    return unavailableResult(transactionId);
  }
  return result as EnginePanelResult;
}

function unavailableResult(transactionId: string): EnginePanelResult {
  return { state: "unavailable", available: false, transactionId };
}

function isValidAvailablePanelResult(result: Record<string, unknown>): boolean {
  const comparison = result.comparison as Record<string, unknown> | null | undefined;
  return Boolean(
    comparison
      && typeof comparison === "object"
      && comparison.comparisonType
      && Array.isArray(comparison.comparedEngineIds)
      && comparison.agreementStatus
      && comparison.riskMismatchStatus
      && comparison.scoreDeltaBucket
      && Array.isArray(result.engines)
      && Array.isArray(result.diagnosticSignals)
      && Array.isArray(result.warnings)
  );
}

function safeDomId(value: unknown): string {
  const safe = String(value || "unknown").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "unknown";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
