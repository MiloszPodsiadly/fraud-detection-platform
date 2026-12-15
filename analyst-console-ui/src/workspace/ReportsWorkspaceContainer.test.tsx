import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReportsWorkspaceContainer } from "./ReportsWorkspaceContainer.tsx";

describe("ReportsWorkspaceContainer", () => {
  it("renders only reports analytics presentation", () => {
    const { container } = render(
      <ReportsWorkspaceContainer
        analyticsState={{
          analytics: {
            status: "AVAILABLE",
            window: { days: 7 },
            totals: { advisories: 0, reviewed: 0, open: 0 },
            decision_distribution: {},
            lifecycle_distribution: {},
            reporting_metadata: {
              generated_at: "2026-04-26T12:00:00Z",
              advisory_sample_count: 0,
              audit_sample_count: 0,
              review_timeliness_sample_count: 0,
              interval_semantics: "UTC_HALF_OPEN",
              display_timezone: "UTC",
              source_freshness: "UNKNOWN",
              freshness_reason_code: "SOURCE_WATERMARK_NOT_REPORTED"
            },
            review_timeliness: { status: "LOW_CONFIDENCE" }
          },
          windowDays: 7,
          isLoading: false,
          error: null,
          setWindowDays: vi.fn(),
          refresh: vi.fn()
        }}
      />
    );

    expect(screen.getByRole("heading", { name: "Review visibility" })).toBeInTheDocument();
    expect(screen.getByText("Reports show the last loaded analytics snapshot and refresh when this workspace is opened or retried.")).toBeInTheDocument();
    expect(container.querySelector("[data-workspace-heading]")).toHaveTextContent("Review visibility");
    expect(screen.queryByRole("heading", { name: "Governance review queue" })).not.toBeInTheDocument();
  });
});
