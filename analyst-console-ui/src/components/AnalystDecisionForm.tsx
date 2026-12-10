import { useEffect, useRef, useState } from "react";
import type { FormEvent, MutableRefObject } from "react";
import { isAbortError } from "../api/alertsApi.js";
import { AUTHORITIES } from "../auth/session.js";
import { createIdempotencyKey } from "../utils/idempotencyKey.js";
import { formatScore } from "../utils/format.js";
import { PermissionNotice } from "./SecurityStatePanels.jsx";
import { RiskBadge } from "./RiskBadge.jsx";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.js";

const DECISIONS = [
  "CONFIRMED_FRAUD",
  "MARKED_LEGITIMATE",
  "REQUIRE_MORE_EVIDENCE",
  "ESCALATED"
] as const;
const SECURE_REQUEST_ID_ERROR = "Secure request identifier could not be generated. Reload the page and try again.";
type Decision = (typeof DECISIONS)[number];
type DecisionApiClient = NonNullable<WorkspaceRuntime["apiClient"]>;

interface DecisionSummary {
  riskLevel?: string | null;
  transactionId?: string | null;
  fraudScore?: number | null;
}

interface AnalystDecisionFormProps {
  alertId: string;
  summary?: DecisionSummary | null;
  session: WorkspaceRuntime["session"];
  apiClient: DecisionApiClient;
  canSubmit: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onSubmitted?: () => unknown;
}

interface SubmitContext {
  alertId: string;
  apiClient: DecisionApiClient;
}

export function AnalystDecisionForm({ alertId, summary, session, apiClient, canSubmit, disabled, disabledReason, onSubmitted }: AnalystDecisionFormProps) {
  const [decision, setDecision] = useState<Decision>("REQUIRE_MORE_EVIDENCE");
  const [decisionReason, setDecisionReason] = useState("");
  const [tags, setTags] = useState("manual-review");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<unknown>(null);
  const [postSubmitWarning, setPostSubmitWarning] = useState("");
  const mountedRef = useRef(false);
  const submitSeqRef = useRef(0);
  const submitAbortRef = useRef<AbortController | null>(null);
  const currentContextRef = useRef<SubmitContext>({ alertId, apiClient });
  const actionDisabled = disabled || isSubmitting || !canSubmit;
  const analystId = session?.userId || "";

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      submitAbortRef.current?.abort();
      submitSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    currentContextRef.current = { alertId, apiClient };
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    submitSeqRef.current += 1;
    setIsSubmitting(false);
    setError("");
    setResult(null);
    setPostSubmitWarning("");
  }, [alertId, apiClient]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionDisabled) {
      return;
    }
    submitAbortRef.current?.abort();
    const abortController = new AbortController();
    submitAbortRef.current = abortController;
    const submitSeq = submitSeqRef.current + 1;
    submitSeqRef.current = submitSeq;
    const currentAlertId = alertId;
    const currentApiClient = apiClient;
    setIsSubmitting(true);
    setError("");
    setResult(null);
    setPostSubmitWarning("");

    try {
      let idempotencyKey;
      try {
        idempotencyKey = createIdempotencyKey("alert-decision");
      } catch {
        setError(SECURE_REQUEST_ID_ERROR);
        return;
      }
      // Abort only protects the frontend request lifecycle; an unsafe request that reached the server may still complete.
      const response = await currentApiClient.submitAnalystDecision(currentAlertId, {
        analystId,
        decision,
        decisionReason: decisionReason.trim(),
        tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
        decisionMetadata: {
          source: "analyst-console-ui"
        }
      }, {
        idempotencyKey,
        signal: abortController.signal
      });
      if (!isCurrentSubmit(submitSeq, currentAlertId, currentApiClient, abortController.signal, submitSeqRef, mountedRef, currentContextRef)) {
        return;
      }
      setResult(response);
      let refreshFailed = false;
      try {
        const postSubmitResult = await onSubmitted?.();
        const status = recordField(postSubmitResult, "status");
        refreshFailed = Boolean(status) && status !== "loaded";
      } catch {
        refreshFailed = true;
      }
      if (isCurrentSubmit(submitSeq, currentAlertId, currentApiClient, abortController.signal, submitSeqRef, mountedRef, currentContextRef) && refreshFailed) {
        setPostSubmitWarning("Decision saved. Dashboard refresh failed; retry refresh.");
      }
    } catch (apiError) {
      if (!isCurrentSubmit(submitSeq, currentAlertId, currentApiClient, abortController.signal, submitSeqRef, mountedRef, currentContextRef)) {
        return;
      }
      if (isAbortError(apiError)) {
        setIsSubmitting(false);
        return;
      }
      setError(errorMessage(apiError));
    } finally {
      if (submitSeqRef.current === submitSeq) {
        setIsSubmitting(false);
        if (submitAbortRef.current === abortController) {
          submitAbortRef.current = null;
        }
      }
    }
  }

  return (
    <form className="decisionForm" onSubmit={handleSubmit} aria-busy={isSubmitting}>
      <div>
        <p className="eyebrow">Authorized review</p>
        <h2>Analyst decision</h2>
        <p className="sectionCopy">This records an analyst decision; it does not execute a payment action.</p>
      </div>

      {!canSubmit && (
        <PermissionNotice
          session={session}
          authority={AUTHORITIES.ALERT_DECISION_SUBMIT}
          action="submitting an analyst decision"
        />
      )}

      {summary && (
        <div className="caseMiniCard">
          <RiskBadge riskLevel={summary.riskLevel} />
          <strong>{summary.transactionId}</strong>
          <span>{formatScore(summary.fraudScore)} fraud score</span>
        </div>
      )}

      {canSubmit && disabledReason && (
        <p className="formWarning" id="decision-disabled-reason" role="status">
          {disabledReason}
        </p>
      )}

      <label>
        Analyst ID
        <input value={analystId} readOnly disabled />
      </label>

      <label>
        Decision
        <select value={decision} onChange={(event) => setDecision(decisionFor(event.target.value))} disabled={actionDisabled}>
          {DECISIONS.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      </label>

      <label>
        Reason
        <textarea
          value={decisionReason}
          onChange={(event) => setDecisionReason(event.target.value)}
          disabled={actionDisabled}
          placeholder="Document the evidence behind this decision."
          required
          minLength={3}
          rows={5}
        />
      </label>

      <label>
        Tags
        <input
          value={tags}
          onChange={(event) => setTags(event.target.value)}
          disabled={actionDisabled}
          placeholder="manual-review, account-takeover"
        />
      </label>

      {error && <p className="formError" role="alert" aria-live="assertive">{error}</p>}
      {Boolean(result) && <p className="formSuccess" role="status" aria-live="polite">Decision saved. Status: {resultingStatus(result)}</p>}
      {postSubmitWarning && <p className="formWarning" role="status" aria-live="polite">{postSubmitWarning}</p>}

      <button
        className="primaryButton"
        type="submit"
        disabled={actionDisabled}
        aria-describedby={canSubmit && disabledReason ? "decision-disabled-reason" : undefined}
        aria-busy={isSubmitting}
      >
        {isSubmitting ? "Submitting..." : "Submit decision"}
      </button>
    </form>
  );
}

function isCurrentSubmit(
  submitSeq: number,
  alertId: string,
  apiClient: DecisionApiClient,
  signal: AbortSignal,
  submitSeqRef: MutableRefObject<number>,
  mountedRef: MutableRefObject<boolean>,
  currentContextRef: MutableRefObject<SubmitContext>
): boolean {
  return mountedRef.current
    && submitSeqRef.current === submitSeq
    && currentContextRef.current.alertId === alertId
    && currentContextRef.current.apiClient === apiClient
    && !signal.aborted;
}

function resultingStatus(value: unknown): string {
  if (value !== null && typeof value === "object" && "resultingStatus" in value
      && typeof value.resultingStatus === "string") {
    return value.resultingStatus;
  }
  return "Unavailable";
}

function decisionFor(value: string): Decision {
  return DECISIONS.find((decisionOption) => decisionOption === value) || "REQUIRE_MORE_EVIDENCE";
}

function recordField(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

function errorMessage(value: unknown): string {
  const message = recordField(value, "message");
  return typeof message === "string" && message.trim() ? message : "The decision could not be completed.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
