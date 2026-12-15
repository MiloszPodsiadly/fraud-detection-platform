import type { WorkspaceRefreshCoordinatorState } from "./workspaceRefreshCoordinator.js";

interface WorkspaceLiveUpdateControlProps {
  state: WorkspaceRefreshCoordinatorState;
  onPauseChange: (paused: boolean) => void;
}

export function WorkspaceLiveUpdateControl({ state, onPauseChange }: WorkspaceLiveUpdateControlProps) {
  return (
    <div className="liveUpdateControl" aria-label="Live update controls">
      <button
        className="secondaryButton compactButton"
        type="button"
        aria-pressed={state.paused}
        onClick={() => onPauseChange(!state.paused)}
      >
        {state.paused ? "Resume live updates" : "Pause live updates"}
      </button>
      {state.newDataAvailable && (
        <span className="liveUpdateNotice" role="status" aria-live="polite">
          Updates may have arrived while paused.
        </span>
      )}
      {state.suspensionReason && (
        <span className="liveUpdateNotice" role="status" aria-live="polite">
          Live updates paused while {state.suspensionReason === "hidden" ? "this tab is hidden" : "offline"}.
        </span>
      )}
      {state.halted && (
        <span className="liveUpdateNotice" role="status" aria-live="polite">
          Automatic updates stopped after a permanent response. Use Refresh to try again.
        </span>
      )}
    </div>
  );
}
