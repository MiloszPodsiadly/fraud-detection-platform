import { useMemo, useState } from "react";
import {
  presentFeatureSnapshot,
  presentReasonCodes,
  presentScoreDetails
} from "../evidence/scoringEvidenceAdapters.js";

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
