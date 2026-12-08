import type { Ref } from "react";

interface WorkQueueErrorPanelProps {
  refTarget: Ref<HTMLDivElement>;
  error: unknown;
  invalidCursor: boolean;
  onRetry: () => void;
}

export function WorkQueueErrorPanel({ refTarget, error, invalidCursor, onRetry }: WorkQueueErrorPanelProps) {
  const message = messageForWorkQueueError(error, invalidCursor);
  const status = readErrorStatus(error);
  const isAlert = status === 403 || status === 503 || invalidCursor;
  const buttonLabel = invalidCursor ? "Refresh from first slice" : "Try again";
  return (
    <div
      className={status === 401 ? "statePanel workQueueSessionPanel" : "statePanel errorPanel"}
      role={isAlert ? "alert" : undefined}
      tabIndex={-1}
      ref={refTarget}
    >
      <h3>{message.title}</h3>
      <p>{message.body}</p>
      <button
        className="secondaryButton"
        type="button"
        onClick={onRetry}
        aria-label={invalidCursor ? "Refresh fraud case work queue from first slice" : "Retry fraud case work queue"}
      >
        {buttonLabel}
      </button>
    </div>
  );
}

function messageForWorkQueueError(error: unknown, invalidCursor: boolean): { title: string; body: string } {
  const status = readErrorStatus(error);
  if (status === 401) {
    return {
      title: "Session required",
      body: "No analyst session is currently active. Sign in with the configured provider, then retry this workspace."
    };
  }
  if (status === 403) {
    return { title: "Access denied", body: "Your session does not include FRAUD_CASE_READ." };
  }
  if (status === 503) {
    return { title: "Work queue temporarily unavailable", body: "Sensitive-read audit is fail-closed. Try again after the service recovers." };
  }
  if (invalidCursor) {
    return { title: "Queue position expired", body: "Refresh from the first slice to continue with the latest results." };
  }
  if (status === 400) {
    return { title: "Invalid work queue request", body: errorMessage(error) || "Adjust the filter or sort selection and retry." };
  }
  return { title: "Unable to load work queue", body: errorMessage(error) || "Network error while loading the fraud case work queue." };
}

function readErrorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}

function errorMessage(error: unknown): string | undefined {
  if (error instanceof Error) return error.message;
  if (typeof error !== "object" || error === null || !("message" in error)) return undefined;
  return typeof error.message === "string" ? error.message : undefined;
}
