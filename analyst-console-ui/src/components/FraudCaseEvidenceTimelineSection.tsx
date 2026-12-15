import { useEffect, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { LoadingPanel } from "./LoadingPanel.jsx";
import { safeTimelineArray, safeTruncationReason, toTimelineEvent } from "./fraudCaseTimelineDisplay.js";
import { timelineStateNotice } from "./fraudCaseTimelineCopy.js";
import { formatDateTime } from "../utils/format.js";

export const EVIDENCE_TIMELINE_HELPER_TEXT = "Evidence timeline is read-only investigation chronology. It is not an audit trail, not complete case history, not confirmed fraud, not an analyst decision, not a final outcome, and not legal proof.";
const MAX_TIMELINE_EVENTS_RENDERED = 100;
const CAP_NOTICE = "Timeline display capped. Only the bounded timeline window is shown.";

type EvidenceTimelineLoader = (caseId: string, options?: { signal?: AbortSignal }) => Promise<unknown>;

interface FraudCaseEvidenceTimelineSectionProps {
  caseId: string | null | undefined;
  getFraudCaseEvidenceTimeline?: EvidenceTimelineLoader | null;
  className?: string;
  heading?: string;
}

interface EvidenceTimelineState {
  isLoading: boolean;
  timeline: unknown;
  error: boolean;
}

export function FraudCaseEvidenceTimelineSection({
  caseId,
  getFraudCaseEvidenceTimeline,
  className = "",
  heading = "Evidence timeline"
}: FraudCaseEvidenceTimelineSectionProps) {
  const [state, setState] = useState<EvidenceTimelineState>({
    isLoading: Boolean(caseId && getFraudCaseEvidenceTimeline),
    timeline: null,
    error: false
  });
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!caseId || typeof getFraudCaseEvidenceTimeline !== "function") {
      setState({ isLoading: false, timeline: null, error: true });
      return undefined;
    }

    const abortController = new AbortController();
    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setState({ isLoading: true, timeline: null, error: false });

    getFraudCaseEvidenceTimeline(caseId, { signal: abortController.signal })
      .then((timeline) => {
        if (requestSeqRef.current === requestSeq && !abortController.signal.aborted) {
          setState({ isLoading: false, timeline, error: false });
        }
      })
      .catch((error) => {
        if (requestSeqRef.current === requestSeq && !abortController.signal.aborted && !isAbortError(error)) {
          setState({ isLoading: false, timeline: null, error: true });
        }
      });

    return () => {
      abortController.abort();
      requestSeqRef.current += 1;
    };
  }, [caseId, getFraudCaseEvidenceTimeline]);

  const sectionClassName = ["subPanel", "evidenceTimelineSection", className].filter(Boolean).join(" ");

  return (
    <section className={sectionClassName} data-testid="fraud-case-evidence-timeline-section" aria-labelledby="fraud-case-evidence-timeline-heading">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Investigation chronology</p>
          <h2 id="fraud-case-evidence-timeline-heading">{heading}</h2>
          <p className="sectionCopy">{EVIDENCE_TIMELINE_HELPER_TEXT}</p>
        </div>
      </div>

      {state.isLoading && <LoadingPanel label="Loading evidence timeline..." />}
      {!state.isLoading && state.error && <TimelineNotice message={timelineStateNotice("unavailable")} />}
      {!state.isLoading && !state.error && <EvidenceTimelineContent timeline={state.timeline} />}
    </section>
  );
}

function EvidenceTimelineContent({ timeline }: { timeline: unknown }) {
  const record = asRecord(timeline);
  const provenance = <p className="sectionCopy">Timeline snapshot generated at: {formatDateTime(record.generatedAt)}</p>;
  const events = safeTimelineArray(record.events).map(toTimelineEvent);
  const displayedEvents = events.slice(0, MAX_TIMELINE_EVENTS_RENDERED);
  const isCapped = events.length > MAX_TIMELINE_EVENTS_RENDERED;
  const isPartial = record.partial === true;
  const isTruncated = record.truncated === true;

  if (events.length === 0) {
    return (
      <div className="evidenceTimelineBody">
        {provenance}
        <TimelineStateNotices
          isPartial={isPartial}
          isTruncated={isTruncated}
          truncationReason={record.truncationReason}
        />
        <TimelineNotice message={timelineStateNotice("empty")} />
      </div>
    );
  }

  return (
    <div className="evidenceTimelineBody">
      {provenance}
      <TimelineStateNotices
        isPartial={isPartial}
        isTruncated={isTruncated}
        truncationReason={record.truncationReason}
      />
      {isCapped && <TimelineNotice message={CAP_NOTICE} compact />}

      <ol className="evidenceTimelineList">
        {displayedEvents.map((event, index) => (
          <li className="evidenceTimelineItem" key={`${event.renderKey}-${index}`}>
            <article>
              <div className="evidenceTimelineItemHeader">
                <strong>{event.title}</strong>
                <span>Event time: {event.time.label}</span>
              </div>
              {event.time.qualifier && <p className="evidenceTimelineQualifier">{event.time.qualifier}</p>}
              <p>{event.description}</p>
              <dl>
                <div>
                  <dt>Event type</dt>
                  <dd>{event.eventType}</dd>
                </div>
                <div>
                  <dt>Source</dt>
                  <dd>{event.source}</dd>
                </div>
                <div>
                  <dt>Evidence status</dt>
                  <dd>{event.evidenceStatus}</dd>
                </div>
                <div>
                  <dt>Linked entity type</dt>
                  <dd>{event.linkedEntityType}</dd>
                </div>
              </dl>
            </article>
          </li>
        ))}
      </ol>
    </div>
  );
}

function TimelineStateNotices({ isPartial, isTruncated, truncationReason }: {
  isPartial: boolean; isTruncated: boolean; truncationReason: unknown;
}) {
  return (
    <div className="evidenceTimelineNotices" aria-live="polite">
      {isPartial && <TimelineNotice message={timelineStateNotice("partial")} compact />}
      {isTruncated && <TimelineNotice message={timelineStateNotice("truncated")} compact />}
      {isTruncated && Boolean(truncationReason) && (
        <TimelineNotice message={safeTruncationReason(truncationReason)} compact />
      )}
    </div>
  );
}

function TimelineNotice({ message, compact = false }: { message: string; compact?: boolean }) {
  return (
    <div className={compact ? "evidenceTimelineNotice evidenceTimelineNoticeCompact" : "evidenceTimelineNotice"} role="status">
      {message}
    </div>
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
