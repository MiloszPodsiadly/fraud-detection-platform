import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceLiveUpdateControl } from "./WorkspaceLiveUpdateControl.js";
import type { WorkspaceRefreshCoordinatorState } from "./workspaceRefreshCoordinator.js";

describe("WorkspaceLiveUpdateControl", () => {
  it("exposes pause and resume and announces possibly new data", () => {
    const onPauseChange = vi.fn();
    const state: WorkspaceRefreshCoordinatorState = {
      paused: true,
      suspensionReason: null,
      newDataAvailable: true,
      halted: false,
      consecutiveFailures: 0,
      requestCount: 3,
      lastLatencyMs: 41,
      lastCompletedAt: 1_000,
      nextRefreshAt: null
    };
    render(<WorkspaceLiveUpdateControl state={state} onPauseChange={onPauseChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Resume live updates" }));

    expect(onPauseChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole("status")).toHaveTextContent("Updates may have arrived while paused.");
    expect(screen.getByRole("button", { name: "Resume live updates" })).toHaveAttribute("aria-pressed", "true");
  });
});
