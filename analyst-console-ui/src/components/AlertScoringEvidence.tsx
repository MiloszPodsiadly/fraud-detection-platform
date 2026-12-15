import { useMemo, useState } from "react";
import {
  presentFeatureSnapshot,
  presentReasonCodes,
  presentScoreDetails
} from "../evidence/scoringEvidenceAdapters.js";
import type { RulesMlComparisonPresentation } from "../evidence/scoringEvidenceAdapters.js";

export function AlertScoringEvidence({
  featureSnapshot,
  scoreDetails
}: {
  featureSnapshot: unknown;
  scoreDetails: unknown;
}) {
  const features = presentFeatureSnapshot(featureSnapshot);
  const score = presentScoreDetails(scoreDetails);

  return (
    <div className="alertScoringEvidence">
      <section className="subPanel" aria-labelledby="feature-snapshot-heading">
        <p className="eyebrow">Observed inputs</p>
        <h3 id="feature-snapshot-heading">Feature snapshot</h3>
        <p className="sectionCopy">{features.note}</p>
        {features.state === "available" && features.groups.length === 0 ? (
          <p className="muted">No current-contract feature fields are recognized.</p>
        ) : features.state === "available" ? (
          <div className="scoringEvidenceGroupGrid">
            {features.groups.map((group) => (
              <EvidenceGroup key={group.id} id={group.id} title={group.title} fields={group.fields} />
            ))}
          </div>
        ) : null}
        {features.transactionIds && (
          <TransactionReferences
            items={features.transactionIds.items}
            count={features.transactionIds.count}
            truncated={features.transactionIds.truncated}
            state={features.transactionIds.state}
          />
        )}
        <RawPayloadDisclosure title="Feature snapshot" value={featureSnapshot} />
      </section>

      <section className="subPanel" aria-labelledby="score-details-heading">
        <p className="eyebrow">Recorded scoring output</p>
        <h3 id="score-details-heading">Score details</h3>
        <p className="sectionCopy">{score.note}</p>
        <RulesMlComparison comparison={score.comparison} />
        {score.groups.length > 0 ? (
          <div className="scoringEvidenceGroupGrid">
            {score.groups.map((group) => (
              <EvidenceGroup key={group.id} id={group.id} title={group.title} fields={group.fields} />
            ))}
          </div>
        ) : null}
        <RawPayloadDisclosure title="Score details" value={scoreDetails} />
      </section>
    </div>
  );
}

export function RulesMlComparison({ comparison }: { comparison: RulesMlComparisonPresentation }) {
  if (comparison.state === "missing") {
    return (
      <section className="rulesMlComparison" aria-labelledby="rules-ml-comparison-heading" data-state="missing">
        <p className="eyebrow">Recorded model comparison</p>
        <h4 id="rules-ml-comparison-heading">Rules vs ML</h4>
        <p className="muted">{comparison.note} No Rules or ML comparison values or bars are available for this view.</p>
      </section>
    );
  }

  if (comparison.state === "invalid") {
    return (
      <section className="rulesMlComparison" aria-labelledby="rules-ml-comparison-heading" data-state="invalid">
        <p className="eyebrow">Recorded model comparison</p>
        <h4 id="rules-ml-comparison-heading">Rules vs ML</h4>
        <p className="muted" role="status">{comparison.note} The values are not visualized as scores.</p>
      </section>
    );
  }

  const unavailable = comparison.state === "unavailable";
  return (
    <section className="rulesMlComparison" aria-labelledby="rules-ml-comparison-heading" data-state={comparison.state}>
      <div className="rulesMlComparisonHeader">
        <div>
          <p className="eyebrow">{comparison.mode === "SHADOW" ? "Shadow diagnostics" : "Recorded model comparison"}</p>
          <h4 id="rules-ml-comparison-heading">Rules vs ML</h4>
        </div>
        <span className={`rulesMlAvailability ${unavailable ? "is-unavailable" : "is-available"}`}>
          {unavailable ? "ML unavailable" : "Both results available"}
        </span>
      </div>

      <div className="rulesMlScoreGrid">
        <ScoreEvidenceCard
          title="Rules engine"
          score={comparison.rulesScore}
          risk={comparison.rulesRiskLevel}
          unavailable={false}
        />
        <ScoreEvidenceCard
          title={comparison.modelName ? `ML model: ${comparison.modelName}` : "ML model"}
          score={comparison.mlScore}
          risk={comparison.mlRiskLevel}
          unavailable={unavailable}
        />
      </div>

      <dl className="rulesMlMetadata">
        <EvidenceValue label="Model mode" value={modelModeLabel(comparison.mode)} />
        <EvidenceValue label="Model availability" value={unavailable ? "Unavailable" : "Available"} />
        {comparison.modelName && <EvidenceValue label="Model name" value={comparison.modelName} />}
        {comparison.modelVersion && <EvidenceValue label="Model version" value={comparison.modelVersion} />}
        <EvidenceValue label="Final recorded decision source" value={decisionSourceLabel(comparison.finalDecisionSource)} />
        <EvidenceValue
          label="Recorded score difference (Rules minus ML)"
          value={unavailable ? "Not available" : formatSignedScore(comparison.scoreDelta)}
        />
        <EvidenceValue
          label="Recorded decision disagreement"
          value={unavailable ? "Not comparable — ML result unavailable" : comparison.decisionDisagreement ? "Yes" : "No"}
        />
        <EvidenceValue
          label="Recorded risk-level mismatch"
          value={unavailable ? "Not comparable — ML result unavailable" : comparison.riskLevelMismatch ? "Yes" : "No"}
        />
      </dl>
      <p className="sectionCopy">{comparison.note}</p>
    </section>
  );
}

function ScoreEvidenceCard({ title, score, risk, unavailable }: {
  title: string;
  score: number | null;
  risk: string | null;
  unavailable: boolean;
}) {
  const scoreText = score === null ? null : formatExactScore(score);
  return (
    <article className="rulesMlScoreCard">
      <div className="rulesMlScoreCardHeader">
        <h5>{title}</h5>
        <span>{humanizeRisk(risk)}</span>
      </div>
      {score !== null ? (
        <>
          <div className="rulesMlScoreReading">
            <strong>{scoreText}</strong>
            <span>recorded score / 1</span>
          </div>
          <div
            className="rulesMlScoreMeter"
            role="meter"
            aria-label={`${title} recorded score`}
            aria-valuemin={0}
            aria-valuemax={1}
            aria-valuenow={score}
            aria-valuetext={`${scoreText} out of 1`}
          >
            <span style={{ width: `${score * 100}%` }} />
          </div>
        </>
      ) : (
        <p className="muted">{unavailable ? "No ML score was recorded for this occurrence." : "Score not supplied."}</p>
      )}
    </article>
  );
}

function EvidenceValue({ label, value }: { label: string; value: string }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}

function modelModeLabel(mode: string | null): string {
  switch (mode) {
    case "RULE_BASED": return "Rules only";
    case "ML": return "Machine learning";
    case "SHADOW": return "Shadow comparison";
    case "COMPARE": return "Rules and ML comparison";
    default: return `Unmapped recorded mode: ${mode || "unknown"}`;
  }
}

function decisionSourceLabel(source: string | null): string {
  switch (source) {
    case "RULE_BASED": return "Rules engine";
    case "ML": return "ML model";
    default: return `Unmapped recorded source: ${source || "unknown"}`;
  }
}

function humanizeRisk(risk: string | null): string {
  return risk ? risk.charAt(0) + risk.slice(1).toLowerCase() : "Classification not supplied";
}

function formatExactScore(score: number): string {
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 8 }).format(score);
}

function formatSignedScore(score: number | null): string {
  if (score === null) return "Not supplied";
  const sign = score > 0 ? "+" : score < 0 ? "−" : "";
  return `${sign}${formatExactScore(Math.abs(score))}`;
}

export function ReasonCodeReference({ reasonCodes }: { reasonCodes: readonly string[] }) {
  const presentation = presentReasonCodes(reasonCodes);

  return (
    <div className="reasonCodeReference">
      {presentation.items.length === 0 ? (
        <p className="muted">No reason codes supplied.</p>
      ) : (
        <ul className="reasonCodeReferenceList" aria-label="Recorded reason-code descriptions">
          {presentation.items.map((reason, index) => (
            <li className="reasonCodeReferenceItem" key={`${reason.code}-${index}`}>
              <div className="reasonCodeReferenceHeader">
                <strong>{reason.title}</strong>
                <span className="tag">{reason.category}</span>
              </div>
              <code className="investigationIdentifier">{reason.code}</code>
              <p>{reason.description}</p>
            </li>
          ))}
        </ul>
      )}
      {presentation.truncated && (
        <p className="muted" role="status">
          Showing the first {presentation.items.length} of {presentation.total} reason codes. The full authorized payload is available in the raw evidence below.
        </p>
      )}
      <p className="sectionCopy">Reason codes describe recorded scoring signals. They do not confirm fraud or determine an analyst decision or case outcome.</p>
    </div>
  );
}

function EvidenceGroup({
  id,
  title,
  fields
}: {
  id: string;
  title: string;
  fields: readonly { key: string; label: string; value: string; state: "available" | "not-supplied" | "invalid"; note?: string }[];
}) {
  return (
    <section className="scoringEvidenceGroup" aria-labelledby={`scoring-${id}-heading`}>
      <h4 id={`scoring-${id}-heading`}>{title}</h4>
      <dl className="scoringEvidenceFields">
        {fields.map((field) => (
          <div className="scoringEvidenceField" data-state={field.state} key={field.key}>
            <dt>{field.label}</dt>
            <dd>{field.state === "available" ? field.value : field.state === "invalid" ? "Invalid value" : "Not supplied"}</dd>
            {field.note && <small>{field.note}</small>}
          </div>
        ))}
      </dl>
    </section>
  );
}

function TransactionReferences({
  items,
  count,
  truncated,
  state
}: {
  items: readonly string[];
  count: number;
  truncated: boolean;
  state: "available" | "not-supplied" | "invalid";
}) {
  return (
    <section className="transactionReferenceEvidence" aria-labelledby="transaction-reference-heading">
      <h4 id="transaction-reference-heading">Transaction references supplied with this snapshot</h4>
      {state === "invalid" ? (
        <p className="muted">Transaction references are malformed and are not displayed.</p>
      ) : (
        <>
          <p className="sectionCopy">These identifiers are supplied evidence. No transaction link or relationship is inferred.</p>
          <ul className="transactionReferenceList">
            {items.map((item, index) => <li key={`${item}-${index}`}><code>{item}</code></li>)}
          </ul>
          {count === 0 && <p className="muted">No transaction identifiers supplied.</p>}
          {truncated && <p className="muted">Showing {items.length} of {count} supplied identifiers. The complete snapshot is retained in the raw payload.</p>}
        </>
      )}
    </section>
  );
}

function RawPayloadDisclosure({ title, value }: { title: string; value: unknown }) {
  const [isOpen, setIsOpen] = useState(false);
  const rawJson = useMemo(() => isOpen ? serializeJson(value) : null, [isOpen, value]);

  return (
    <details className="rawEvidenceDisclosure" onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary>Technical evidence / Raw payload — {title}</summary>
      {rawJson === null ? null : (
        <pre className="jsonBlock rawEvidencePayload" tabIndex={0} aria-label={`${title} raw JSON`}>
          {rawJson}
        </pre>
      )}
    </details>
  );
}

function serializeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "null";
  } catch {
    return "Raw payload could not be serialized as JSON.";
  }
}
