import type { SetStateAction } from "react";
import { isGovernanceAnalytics } from "./governanceReadContracts.js";
import type { GovernanceAnalytics } from "./governanceReadContracts.js";
import { useGovernanceRead } from "./useGovernanceRead.js";
import type { GovernanceReadClient, GovernanceReadOptions } from "./useGovernanceRead.js";

type AnalyticsMethod = "getGovernanceAdvisoryAnalytics";
const INITIAL_WINDOW_DAYS = 7;
const INITIAL_ANALYTICS: GovernanceAnalytics = {
  status: "UNAVAILABLE",
  window: { from: null, to: null, days: INITIAL_WINDOW_DAYS },
  totals: { advisories: 0, reviewed: 0, open: 0 },
  decision_distribution: {},
  lifecycle_distribution: {},
  reporting_metadata: {
    generated_at: null,
    advisory_sample_count: 0,
    audit_sample_count: 0,
    review_timeliness_sample_count: 0,
    interval_semantics: "UTC_HALF_OPEN",
    display_timezone: "UTC",
    source_freshness: "UNKNOWN",
    freshness_reason_code: "SOURCE_WATERMARK_NOT_REPORTED"
  },
  review_timeliness: {
    status: "LOW_CONFIDENCE",
    time_to_first_review_p50_minutes: 0,
    time_to_first_review_p95_minutes: 0
  }
};

export function useGovernanceAnalytics(options: GovernanceReadOptions<AnalyticsMethod> = {}) {
  const { query, data, updateQuery, isLoading, error, refresh, refreshForPolling } = useGovernanceRead(options, {
    initialQuery: INITIAL_WINDOW_DAYS, initialData: INITIAL_ANALYTICS, read: readAnalytics
  });
  const analytics = data.window.days === query ? data : { ...data, window: { ...data.window, days: query } };
  return {
    analytics,
    windowDays: query,
    isLoading,
    error,
    setWindowDays: (update: SetStateAction<number>) => updateQuery((previous) =>
      typeof update === "function" ? update(previous) : update),
    refresh,
    refreshForPolling
  };
}

async function readAnalytics(client: GovernanceReadClient<AnalyticsMethod>, windowDays: number, signal: AbortSignal) {
  const analytics = await client.getGovernanceAdvisoryAnalytics({ windowDays }, { signal });
  if (!isGovernanceAnalytics(analytics, windowDays)) {
    throw new Error("The governance analytics response is malformed or has an unexpected reporting window.");
  }
  return analytics;
}
