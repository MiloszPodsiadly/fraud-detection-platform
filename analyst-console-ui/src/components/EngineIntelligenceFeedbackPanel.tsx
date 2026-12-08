import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createIdempotencyKey } from "../utils/idempotencyKey.js";

const USEFULNESS_OPTIONS = [
  ["HELPFUL", "Helpful"],
  ["SOMEWHAT_HELPFUL", "Somewhat helpful"],
  ["NOT_HELPFUL", "Not helpful"],
  ["NOT_SURE", "Not sure"]
] as const;

const ACCURACY_OPTIONS = [
  ["SIGNALS_LOOK_CORRECT", "Signals looked correct"],
  ["SIGNALS_LOOK_PARTIALLY_CORRECT", "Signals looked partially correct"],
  ["SIGNALS_LOOK_INCORRECT", "Signals looked incorrect"],
  ["NOT_ENOUGH_INFORMATION", "Not enough information"],
  ["OPERATIONAL_ISSUE_AFFECTED_REVIEW", "Operational issue affected review"]
] as const;

type Usefulness = (typeof USEFULNESS_OPTIONS)[number][0];
type AccuracyAssessment = (typeof ACCURACY_OPTIONS)[number][0];
type FeedbackType = "MISSING_INTELLIGENCE_REVIEW" | "OPERATIONAL_STATUS_REVIEW" | "ENGINE_INTELLIGENCE_USEFULNESS";

interface FeedbackPayload {
  feedbackType: FeedbackType;
  usefulness: Usefulness;
  accuracyAssessment: AccuracyAssessment;
  engineIntelligenceAvailable: boolean;
  selectedReasonCodes: readonly string[];
}

interface SubmissionResult {
  state?: string;
}

interface Props {
  transactionId: string;
  engineIntelligenceAvailable: boolean;
  submitEngineIntelligenceFeedback?: (
    transactionId: string,
    feedback: FeedbackPayload,
    options: { idempotencyKey: string }
  ) => Promise<SubmissionResult | void>;
  canSubmitFeedback?: boolean;
  disabled?: boolean;
}

interface FeedbackState {
  isSubmitting: boolean;
  success: string;
  error: string;
}

const SECURE_REQUEST_ID_ERROR = "Feedback could not be saved. Please try again.";

export function EngineIntelligenceFeedbackPanel({
  transactionId,
  engineIntelligenceAvailable,
  submitEngineIntelligenceFeedback,
  canSubmitFeedback = false,
  disabled = false
}: Props) {
  const [usefulness, setUsefulness] = useState<Usefulness | "">("");
  const [accuracyAssessment, setAccuracyAssessment] = useState<AccuracyAssessment | "">("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [state, setState] = useState<FeedbackState>({ isSubmitting: false, success: "", error: "" });
  const formId = useMemo(() => `engine-intelligence-feedback-${safeDomId(transactionId)}`, [transactionId]);
  const actionDisabled = disabled
    || state.isSubmitting
    || !canSubmitFeedback
    || typeof submitEngineIntelligenceFeedback !== "function"
    || !usefulness
    || !accuracyAssessment;

  function changeUsefulness(value: Usefulness) {
    setUsefulness(value);
    setIdempotencyKey("");
    setState({ isSubmitting: false, success: "", error: "" });
  }

  function changeAccuracy(value: AccuracyAssessment) {
    setAccuracyAssessment(value);
    setIdempotencyKey("");
    setState({ isSubmitting: false, success: "", error: "" });
  }

  async function submitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionDisabled) {
      return;
    }
    let nextIdempotencyKey = idempotencyKey;
    try {
      nextIdempotencyKey = nextIdempotencyKey || createIdempotencyKey("engine-intelligence-feedback");
    } catch {
      setState({ isSubmitting: false, success: "", error: SECURE_REQUEST_ID_ERROR });
      return;
    }
    setIdempotencyKey(nextIdempotencyKey);
    setState({ isSubmitting: true, success: "", error: "" });
    if (!submitEngineIntelligenceFeedback || !usefulness || !accuracyAssessment) {
      setState({ isSubmitting: false, success: "", error: "Feedback could not be saved. Please try again." });
      return;
    }
    const result = await submitEngineIntelligenceFeedback(transactionId, {
      feedbackType: feedbackTypeFor({ engineIntelligenceAvailable, usefulness, accuracyAssessment }),
      usefulness,
      accuracyAssessment,
      engineIntelligenceAvailable: engineIntelligenceAvailable === true,
      selectedReasonCodes: []
    }, { idempotencyKey: nextIdempotencyKey });

    if (result?.state === "saved") {
      setIdempotencyKey("");
      setState({ isSubmitting: false, success: "Feedback saved.", error: "" });
      return;
    }
    setState({ isSubmitting: false, success: "", error: "Feedback could not be saved. Please try again." });
  }

  return (
    <section className="engineIntelligenceFeedbackPanel" aria-labelledby={`${formId}-heading`}>
      <div className="panelHeader compactPanelHeader">
        <div>
          <p className="eyebrow">Analyst feedback</p>
          <h3 id={`${formId}-heading`}>Was this engine intelligence useful?</h3>
        </div>
      </div>
      {!canSubmitFeedback && (
        <p className="formWarning">Feedback requires engine intelligence feedback write authority.</p>
      )}
      <form className="engineIntelligenceFeedbackForm" onSubmit={submitFeedback}>
        <fieldset disabled={state.isSubmitting || disabled || !canSubmitFeedback}>
          <legend>Was this engine intelligence useful?</legend>
          <div className="segmentedOptions">
            {USEFULNESS_OPTIONS.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`${formId}-usefulness`}
                  value={value}
                  checked={usefulness === value}
                  onChange={() => changeUsefulness(value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={state.isSubmitting || disabled || !canSubmitFeedback}>
          <legend>What best describes your feedback?</legend>
          <div className="segmentedOptions verticalOptions">
            {ACCURACY_OPTIONS.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`${formId}-accuracy`}
                  value={value}
                  checked={accuracyAssessment === value}
                  onChange={() => changeAccuracy(value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {state.success && <p className="formSuccess">{state.success}</p>}
        {state.error && <p className="formError">{state.error}</p>}
        <button className="secondaryButton" type="submit" disabled={actionDisabled}>
          {state.isSubmitting ? "Submitting..." : "Submit feedback"}
        </button>
      </form>
    </section>
  );
}

function feedbackTypeFor({
  engineIntelligenceAvailable,
  accuracyAssessment
}: Pick<Props, "engineIntelligenceAvailable"> & Pick<FeedbackPayload, "usefulness" | "accuracyAssessment">): FeedbackType {
  if (engineIntelligenceAvailable !== true) {
    return "MISSING_INTELLIGENCE_REVIEW";
  }
  if (accuracyAssessment === "OPERATIONAL_ISSUE_AFFECTED_REVIEW") {
    return "OPERATIONAL_STATUS_REVIEW";
  }
  return "ENGINE_INTELLIGENCE_USEFULNESS";
}

function safeDomId(value: string): string {
  const safe = String(value || "unknown").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "unknown";
}
