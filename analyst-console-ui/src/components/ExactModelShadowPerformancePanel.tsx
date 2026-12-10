import { useEffect, useMemo, useRef } from "react";
import { LoadingPanel } from "./LoadingPanel.jsx";
import { isValidModelCard } from "../governance/modelCardValidation.js";
import type { ModelCard } from "../governance/modelCardValidation.js";
import type { ExactModelShadowPerformance, ModelEvidenceSelector } from "../governance/exactModelShadowPerformanceValidation.js";
import { useExactModelShadowPerformance } from "../workspace/useExactModelShadowPerformance.js";

type State = ReturnType<typeof useExactModelShadowPerformance>;
type EvaluationSummary = ExactModelShadowPerformance["evaluationSummary"];
type PredictionMetrics = EvaluationSummary["supportedMetrics"]["mlPredictionMetrics"];
type MetricValue = { available: boolean; value?: number | null; reason?: string | null };

interface Props {
  state: State;
  canRead: boolean | undefined;
  modelCard: unknown;
}

export function ExactModelShadowPerformancePanel({
  state,
  canRead,
  modelCard
}: Props) {
  const validModelCard: ModelCard | null = isValidModelCard(modelCard) ? modelCard : null;
  const selector = useMemo(() => selectorForCurrentCard(validModelCard), [validModelCard]);
  const selectorKey = selector === null ? null : JSON.stringify(selector);
  const lastRequest = useRef<{ selectorKey: string; load: State["load"] } | null>(null);

  useEffect(() => {
    if (canRead !== true) {
      state.clear?.();
      lastRequest.current = null;
      return;
    }
    if (selector === null || selectorKey === null) {
      if (lastRequest.current !== null) state.clear?.();
      lastRequest.current = null;
      return;
    }
    if (lastRequest.current?.selectorKey === selectorKey && lastRequest.current.load === state.load) return;
    lastRequest.current = { selectorKey, load: state.load };
    void state.load(selector);
  }, [canRead, selector, selectorKey, state.clear, state.load]);

  const selectionIsCurrent = selector !== null && sameSelector(state.selector, selector);
  const visibleSummary = selectionIsCurrent ? state.summary : null;
  const visibleError = selectionIsCurrent ? state.error : null;
  const currentCardHasEvaluation = validModelCard?.evaluationEvidence.status === "AVAILABLE"
    && validModelCard.evaluationSummary !== null;

  return (
    <section className="panel modelCardPanel" id="exact-model-shadow-performance">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Exact artifact evidence</p>
          <h2>Model Shadow Performance</h2>
        </div>
      </div>
      {canRead === false && <State title="Access denied" message="Required permission: model-shadow-performance:read." />}
      {canRead === undefined && <State title="Checking access" message="Exact model evidence loads after the read permission is confirmed." />}
      {canRead === true && !validModelCard && (
        <State
          title="No trusted current model"
          message="A validated current Model Card is required to identify an exact model artifact. Review the Model Card status above; this workspace has no candidate catalog to guess from."
        />
      )}
      {canRead === true && validModelCard && !currentCardHasEvaluation && (
        <State
          title="Model evaluation is not configured"
          message="The current Model Card verifies the model artifact, but provides no supported evaluation window. Exact shadow evidence was not requested."
        />
      )}
      {canRead === true && validModelCard && selector && (
        <>
          <div className="stateBanner shadowPerformanceBanner" role="status">
            Exact artifact selection comes from the configured current Model Card and its verified evaluation window. This read is diagnostic only; it does not select a promotion environment or intended use.
          </div>
          <details className="shadowPerformanceSubpanel modelCardSelectorDetails">
            <summary>Show exact model identity and evidence window</summary>
            <dl className="evidenceDefinitionList">
              <div><dt>Source</dt><dd>Configured current Model Card</dd></div>
              <div><dt>Card generated</dt><dd>{validModelCard.generatedAt}</dd></div>
              <div><dt>Artifact verification</dt><dd>{validModelCard.modelArtifactVerification.status}</dd></div>
              <div><dt>Model name</dt><dd><code>{selector.modelName}</code></dd></div>
              <div><dt>Model version</dt><dd><code>{selector.modelVersion}</code></dd></div>
              <div><dt>Feature contract</dt><dd><code>{selector.featureContractVersion}</code></dd></div>
              <div><dt>Artifact SHA-256</dt><dd><code>{selector.modelArtifactSha256}</code></dd></div>
              <div><dt>Evidence time basis</dt><dd>{validModelCard.evaluationSummary?.evaluationWindow.timeBasis}</dd></div>
              <div><dt>Window from (UTC)</dt><dd>{display(validModelCard.evaluationSummary?.evaluationWindow.fromInclusive)}</dd></div>
              <div><dt>Window to (UTC)</dt><dd>{display(validModelCard.evaluationSummary?.evaluationWindow.toInclusive)}</dd></div>
            </dl>
          </details>
          {(!selectionIsCurrent || state.isLoading) && <LoadingPanel label="Loading exact model evidence..." />}
          {selectionIsCurrent && !state.isLoading && visibleError && <ErrorState error={visibleError} onRetry={state.refresh} />}
          {selectionIsCurrent && !state.isLoading && !visibleError && visibleSummary && <Summary summary={visibleSummary} />}
        </>
      )}
    </section>
  );
}

function Summary({ summary }: { summary: ExactModelShadowPerformance }) {
  const evaluation = summary.evaluationSummary;
  const subject = evaluation.evaluationSubject;
  const source = evaluation.sourceDataset;
  const population = evaluation.population;
  const metrics = evaluation.supportedMetrics.mlPredictionMetrics;
  const disagreement = evaluation.supportedMetrics.rulesVsMlDisagreement;
  const sourceTruncated = summary.coverage.sourcePopulationStatus === "BOUNDED_SOURCE_TRUNCATED";
  return (
    <div className="shadowPerformanceStack">
      <div className="stateBanner shadowPerformanceBanner" role="status">
        Returned cohort: {summary.coverage.returnedCohortStatus}. Source population: {summary.coverage.sourcePopulationStatus}.
        Diagnostic evidence only; production authority: NONE.
      </div>
      {sourceTruncated && (
        <div className="statePanel warningPanel" role="status">
          <h3>Bounded source truncated</h3>
          <p>The returned cohort does not establish completeness of the source population.</p>
        </div>
      )}
      <ProvenanceExplanation sourceEvaluation={summary.sourceEvaluation} />
      <div className="shadowPerformanceGrid">
        <EvidenceSection title="Report identity" rows={[
          ["Schema", summary.schemaVersion],
          ["Report type", summary.reportType],
          ["Generated at", summary.generatedAt],
          ["Population type", summary.populationType]
        ]} />
        <EvidenceSection title="Exact model identity" rows={[
          ["Model", subject.modelName],
          ["Version", subject.modelVersion],
          ["Feature contract", subject.featureContractVersion],
          ["Artifact SHA-256", subject.modelArtifactSha256],
          ["Identity completeness", subject.identityCompleteness]
        ]} />
        <EvidenceSection title="Evaluation window" rows={[
          ["Time basis", evaluation.evaluationWindow.timeBasis],
          ["From", display(evaluation.evaluationWindow.fromInclusive)],
          ["To", display(evaluation.evaluationWindow.toInclusive)],
          ["Metric basis", evaluation.metricBasis]
        ]} />
        <EvidenceSection title="Cohort eligibility" rows={[
          ["Policy", summary.cohortEligibility.policy],
          ["Eligible labels", summary.cohortEligibility.eligibleLabels.join(", ")],
          ["Exact model prediction evidence required", summary.cohortEligibility.requiresExactModelPredictionEvidence ? "YES" : "NO"],
          ["Maximum records", summary.cohortEligibility.maximumRecords]
        ]} />
        <EvidenceSection title="Evaluation provenance" rows={[
          ["Source report", summary.sourceEvaluation.reportType],
          ["Artifact set", summary.sourceEvaluation.artifactSetVersion],
          ["Report generated", summary.sourceEvaluation.reportGeneratedAt],
          ["Manifest SHA-256", summary.sourceEvaluation.manifestSha256],
          ["Runtime artifact verification", summary.sourceEvaluation.artifactIntegrityVerification],
          ["Source dataset verification at publication", summary.sourceEvaluation.sourceDatasetVerificationLevel],
          ["External attestation", summary.sourceEvaluation.externalAttestation],
          ["Immutable storage guarantee", summary.sourceEvaluation.immutableStorageGuarantee]
        ]} />
        <EvidenceSection title="Evaluated population" rows={[
          ["Records considered", population.recordsConsidered],
          ["Records evaluated", population.recordsEvaluated],
          ["Records with prediction evidence", population.recordsWithPredictionEvidence],
          ["Positive class", evaluation.classBalance.positiveClassCount],
          ["Negative class", evaluation.classBalance.negativeClassCount],
          ["Returned cohort", summary.coverage.returnedCohortStatus],
          ["Source population", summary.coverage.sourcePopulationStatus]
        ]} />
        <EvidenceSection title="Population exclusions" rows={[
          ["Identity mismatch", population.recordsExcludedIdentityMismatch],
          ["Source identity mismatch", population.recordsExcludedSourceIdentityMismatch],
          ["Missing prediction evidence", population.recordsExcludedMissingPredictionEvidence],
          ["Unexpected evidence loss", population.recordsExcludedUnexpectedMissingPredictionEvidence],
          ["Invalid prediction evidence", population.recordsExcludedInvalidPredictionEvidence]
        ]} />
        <EvidenceSection title="Source-data quality" rows={[
          ["Dataset version", source.datasetVersion],
          ["Dataset SHA-256", source.sha256],
          ["Raw rows read", source.rawRowsRead],
          ["Records returned", source.recordsReturned],
          ["Unresolved excluded", source.excludedUnresolvedCount],
          ["Governance review excluded", source.excludedGovernanceReviewCount],
          ["Missing required fields skipped", source.skippedMissingRequiredFieldCount],
          ["Invalid source rows skipped", source.skippedInvalidSourceRecordCount]
        ]} />
        <EvidenceSection title="Prediction metrics" rows={[
          ["Availability", availability(metrics)],
          ["Precision", metric(metrics.precision)],
          ["Recall", metric(metrics.recall)],
          ["True positive rate", metric(metrics.truePositiveRate)],
          ["False positive rate", metric(metrics.falsePositiveRate)],
          ["False negative rate", metric(metrics.falseNegativeRate)],
          ["Classification policy", display(metrics.classificationPolicy)]
        ]} />
        <EvidenceSection title="Confusion matrix" rows={[
          ["True positive", display(metrics.truePositive)],
          ["False positive", display(metrics.falsePositive)],
          ["True negative", display(metrics.trueNegative)],
          ["False negative", display(metrics.falseNegative)]
        ]} />
        <EvidenceSection title="Rules vs ML" rows={[
          ["Availability", availability(disagreement)],
          ["Classification policy", display(disagreement.classificationPolicy)],
          ["Records with exact ML evidence", display(disagreement.recordsWithExactMlEvidence)],
          ["Records compared", disagreement.recordsCompared],
          ["Disagreement rate", metric(disagreement.disagreementRate)],
          ["Rules evidence unavailable", disagreement.recordsExcludedRulesEvidenceUnavailable],
          ["Analyst fraud records compared", disagreement.analystLabeledFraudRecordsCompared],
          ["Analyst fraud rules evidence unavailable", disagreement.analystLabeledFraudRecordsExcludedRulesEvidenceUnavailable],
          ["ML high, Rules low", disagreement.categoryCounts.ML_HIGH_RULES_LOW],
          ["Rules high, ML low", disagreement.categoryCounts.RULES_HIGH_ML_LOW],
          ["Both high", disagreement.categoryCounts.BOTH_HIGH],
          ["Both low", disagreement.categoryCounts.BOTH_LOW]
        ]} />
        <EvidenceSection title="Analyst-labeled fraud by disagreement category" rows={Object.entries(
          disagreement.analystLabeledFraudByCategory
        )} />
        <EvidenceSection title="Operational diagnostics" rows={[
          ["ML latency p95", unavailable(summary.operationalDiagnostics.mlLatencyP95)],
          ["Fallback rate", unavailable(summary.operationalDiagnostics.fallbackRate)],
          ["Reason codes", unavailable(summary.operationalDiagnostics.mlReasonCodeDistribution)]
        ]} />
        <EvidenceSection title="Governance boundary" rows={[
          ["Diagnostic only", summary.governance.diagnosticOnly ? "YES" : "NO"],
          ["Runtime decision authority", summary.governance.runtimeDecisionAuthority],
          ["Promotion authority", summary.governance.promotionAuthority],
          ["Threshold authority", summary.governance.thresholdChangeAuthority],
          ["Payment authority", summary.governance.paymentAuthorizationAuthority],
          ["Workflow authority", summary.governance.workflowAuthority]
        ]} />
        <EvidenceList title="Warnings" items={evaluation.warnings} empty="No evaluation warnings reported." />
        <EvidenceList title="Limitations" items={evaluation.limitations} empty="No limitations reported." />
      </div>
      <RankingMetrics precisionAtK={metrics.precisionAtK} recallAtK={metrics.recallAtK} />
    </div>
  );
}

function ProvenanceExplanation({ sourceEvaluation }: { sourceEvaluation: ExactModelShadowPerformance["sourceEvaluation"] }) {
  const sourceMeaning = sourceEvaluation.sourceDatasetVerificationLevel === "VERIFIED_AGAINST_SOURCE_BYTES"
    ? "Source dataset bytes were verified at the upstream evaluation validation and publication boundary."
    : "The upstream artifact contains a source dataset identity claim. Source dataset bytes were not independently checked during exact-model Shadow Performance generation.";
  return (
    <div>
      <p className="sectionCopy">{sourceMeaning}</p>
      <p className="sectionCopy">
        The Java runtime verifies the local published artifact and manifest. It does not re-read the upstream
        evaluation artifact. The local manifest SHA-256 is an integrity check, not an external attestation or
        immutable-storage guarantee. External attestation remains {sourceEvaluation.externalAttestation}; immutable
        storage remains {sourceEvaluation.immutableStorageGuarantee}.
      </p>
    </div>
  );
}

type DisplayScalar = string | number | boolean | null | undefined;

function EvidenceSection({ title, rows }: { title: string; rows: readonly (readonly [string, DisplayScalar])[] }) {
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>{title}</h3>
      <dl className="shadowPerformanceDefinitionList">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}
      </dl>
    </section>
  );
}

function EvidenceList({ title, items, empty }: { title: string; items: readonly string[]; empty: string }) {
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>{title}</h3>
      {items.length > 0
        ? <ul className="shadowPerformanceList">{items.map((item) => <li key={item}>{item}</li>)}</ul>
        : <p className="sectionCopy">{empty}</p>}
    </section>
  );
}

function RankingMetrics({ precisionAtK, recallAtK }: {
  precisionAtK: PredictionMetrics["precisionAtK"];
  recallAtK: PredictionMetrics["recallAtK"];
}) {
  const keys = Object.keys(precisionAtK).sort((left, right) => Number(left) - Number(right));
  return (
    <section className="shadowPerformanceSubpanel">
      <h3>Ranking metrics</h3>
      <div className="tableShell">
        <table className="dataTable">
          <thead><tr><th scope="col">K</th><th scope="col">Actual K</th><th scope="col">Precision at K</th><th scope="col">Recall at K</th></tr></thead>
          <tbody>{keys.map((key) => {
            const precision = precisionAtK[key];
            const recall = recallAtK[key];
            return precision && recall ? (
              <tr key={key}>
                <th scope="row">{precision.requestedK}</th>
                <td>{precision.actualK}</td>
                <td>{metric(precision.value)}</td>
                <td>{metric(recall.value)}</td>
              </tr>
            ) : null;
          })}</tbody>
        </table>
      </div>
    </section>
  );
}

function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const states: Readonly<Record<number, readonly [string, string]>> = {
    400: ["Invalid selector", "The exact artifact selector is malformed."],
    401: ["Session required", "You are not authenticated."],
    403: ["Access denied", "Required permission: model-shadow-performance:read."],
    404: ["Artifact not found", "No artifact matches the complete selector."],
    503: ["Artifact unavailable", "The selected artifact is corrupt or unavailable."]
  };
  const failure = isRecord(error) ? error : {};
  const [title, message] = failure.state === "invalid-response"
    ? ["Unsupported contract", "The response does not match the exact-artifact contract."]
    : (typeof failure.status === "number" ? states[failure.status] : undefined)
      || ["Unable to load evidence", "The exact-artifact API could not be reached."];
  return <State title={title} message={message} onRetry={onRetry} />;
}

function State({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div className="statePanel warningPanel" role="alert">
      <h3>{title}</h3><p>{message}</p>
      {onRetry && <button className="secondaryButton" type="button" onClick={onRetry}>Retry</button>}
    </div>
  );
}

function metric(value: MetricValue): string {
  return value.available && typeof value.value === "number"
    ? `${(value.value * 100).toFixed(2)}%`
    : `UNAVAILABLE: ${value.reason || "Not reported"}`;
}

function unavailable(value: MetricValue): string {
  return value.available ? "AVAILABLE" : `UNAVAILABLE: ${value.reason}`;
}

function availability(value: MetricValue): string {
  return value.available ? "AVAILABLE" : `UNAVAILABLE: ${value.reason}`;
}

function display(value: DisplayScalar): string | number | boolean {
  return value === null || value === undefined || value === "" ? "UNAVAILABLE" : value;
}

function selectorForCurrentCard(card: ModelCard | null): ModelEvidenceSelector | null {
  if (card === null || card.evaluationEvidence.status !== "AVAILABLE" || card.evaluationSummary === null) {
    return null;
  }
  const { evaluationWindow } = card.evaluationSummary;
  return {
    modelName: card.subject.modelName,
    modelVersion: card.subject.modelVersion,
    featureContractVersion: card.subject.featureContractVersion,
    modelArtifactSha256: card.subject.modelArtifactSha256,
    fromInclusive: evaluationWindow.fromInclusive,
    toInclusive: evaluationWindow.toInclusive
  };
}

function sameSelector(left: ModelEvidenceSelector | null, right: ModelEvidenceSelector | null): boolean {
  return left !== null && right !== null
    && left.modelName === right.modelName
    && left.modelVersion === right.modelVersion
    && left.featureContractVersion === right.featureContractVersion
    && left.modelArtifactSha256 === right.modelArtifactSha256
    && left.fromInclusive === right.fromInclusive
    && left.toInclusive === right.toInclusive;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
