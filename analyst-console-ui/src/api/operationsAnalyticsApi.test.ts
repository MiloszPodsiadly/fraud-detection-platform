import { afterEach, describe, expect, it, vi } from "vitest";
import { createDemoAuthProvider } from "../auth/authProvider.js";
import { createOperationsAnalyticsQuery } from "../operationsAnalytics/operationsAnalyticsContracts.js";
import { createAlertsApiClient } from "./alertsApi.js";

const query = createOperationsAnalyticsQuery(new Date("2026-01-02T00:02:34.000Z"), 300, 2);
const generatedAt = "2026-01-02T00:02:34.000Z";

describe("operations analytics API client", () => {
  afterEach(() => vi.restoreAllMocks());

  it("requests and validates transaction analytics through the shared authenticated transport", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(transactionResponse()));
    const api = createAlertsApiClient({ authProvider: createDemoAuthProvider() });
    const signal = new AbortController().signal;

    const response = await api.getOperationsTransactionAnalytics(query, { signal });

    const params = new URLSearchParams({
      from: query.from,
      to: query.to,
      bucketSeconds: String(query.bucketSeconds)
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/operations/analytics/transactions?${params.toString()}`,
      expect.objectContaining({ signal })
    );
    expect(response.scoreRecordsInWindow).toBe(0);
  });

  it("uses separate alert and suspicious-signal sources and validates lifecycle snapshots", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(alertResponse()))
      .mockResolvedValueOnce(jsonResponse(suspiciousResponse()))
      .mockResolvedValueOnce(jsonResponse(caseResponse()));
    const api = createAlertsApiClient({ authProvider: createDemoAuthProvider() });

    await expect(api.getOperationsAlertAnalytics(query)).resolves.toMatchObject({ alertRecords: 1 });
    await expect(api.getOperationsSuspiciousSignalAnalytics(query)).resolves.toMatchObject({ signalRecords: 2 });
    await expect(api.getOperationsFraudCaseLifecycleAnalytics()).resolves.toMatchObject({ currentCases: 1 });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `/api/v1/operations/analytics/alerts?${new URLSearchParams({
        from: query.from, to: query.to, bucketSeconds: String(query.bucketSeconds)
      }).toString()}`,
      `/api/v1/operations/analytics/suspicious-signals?${new URLSearchParams({
        from: query.from, to: query.to, bucketSeconds: String(query.bucketSeconds)
      }).toString()}`,
      "/api/v1/operations/analytics/fraud-cases"
    ]);
  });

  it("rejects malformed or internally inconsistent aggregate responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({
      ...transactionResponse(),
      scoreRecordsInWindow: 2
    }));
    const api = createAlertsApiClient({ authProvider: createDemoAuthProvider() });

    await expect(api.getOperationsTransactionAnalytics(query))
      .rejects.toThrow("transaction analytics response is malformed");
  });
});

function transactionResponse() {
  return {
    generatedAt,
    window: responseWindow(),
    populationSemantics: "CURRENT_LATEST_SCORE_RECORDS_BY_SCORED_AT_NOT_ALL_SCORING_OCCURRENCES",
    coverageSemantics: "CURRENT_SCORE_PROJECTION_WITH_SCORED_AT_ONLY; RESCORING_HISTORY_AND_MISSING_TIMESTAMPS_NOT_INCLUDED",
    scoreRecordsInWindow: 0,
    validScoreRecords: 0,
    unknownOrInvalidScoreRecords: 0,
    unknownRiskRecords: 0,
    reviewRecommendationEligibleRecords: 0,
    reviewRecommendedRecords: 0,
    reviewRecommendationUnknownOrExcludedRecords: 0,
    activity: activity([0, 0]),
    riskDistribution: riskCounts([0, 0, 0, 0, 0]),
    channelDistribution: ["ECOMMERCE", "POS", "OTHER", "UNKNOWN"].map((category) => ({ category, count: 0 })),
    currencyValueDistribution: ["EUR", "GBP", "PLN", "USD", "UNKNOWN"].map((currency) => ({
      currency, records: 0, recordsWithKnownAmount: 0, recordsWithUnknownAmount: 0, totalAmount: "0"
    })),
    scoreHistogram: [
      { label: "0.00–0.20", lowerInclusive: 0, upperExclusive: 0.2, includesOne: false, count: 0 },
      { label: "0.20–0.40", lowerInclusive: 0.2, upperExclusive: 0.4, includesOne: false, count: 0 },
      { label: "0.40–0.60", lowerInclusive: 0.4, upperExclusive: 0.6, includesOne: false, count: 0 },
      { label: "0.60–0.80", lowerInclusive: 0.6, upperExclusive: 0.8, includesOne: false, count: 0 },
      { label: "0.80–1.00", lowerInclusive: 0.8, upperExclusive: 1, includesOne: true, count: 0 }
    ]
  };
}

function alertResponse() {
  return {
    generatedAt,
    window: responseWindow(),
    populationSemantics: "PERSISTED_ALERT_RECORDS_BY_ALERT_OCCURRENCE_TIMESTAMP",
    coverageSemantics: "PERSISTED_ALERTS_WITH_ALERT_TIMESTAMP_ONLY; MISSING_ALERT_TIMESTAMPS_EXCLUDED",
    alertRecords: 1,
    activity: activity([1, 0]),
    riskDistribution: riskCounts([0, 0, 1, 0, 0])
  };
}

function suspiciousResponse() {
  return {
    generatedAt,
    window: responseWindow(),
    populationSemantics: "PERSISTED_SUSPICIOUS_TRANSACTION_RECORDS_BY_DETECTION_TIMESTAMP",
    coverageSemantics: "PERSISTED_SIGNALS_WITH_DETECTION_TIMESTAMP_ONLY; MISSING_DETECTION_TIMESTAMPS_EXCLUDED",
    signalRecords: 2,
    activity: activity([0, 2]),
    riskDistribution: riskCounts([0, 0, 0, 2, 0])
  };
}

function caseResponse() {
  const statuses = ["OPEN", "IN_REVIEW", "ESCALATED", "RESOLVED", "REOPENED", "CONFIRMED_FRAUD", "FALSE_POSITIVE", "CLOSED", "UNKNOWN"];
  return {
    generatedAt,
    populationSemantics: "CURRENT_PERSISTED_CASES_BY_CURRENT_LIFECYCLE_STATUS",
    coverageSemantics: "CURRENT_STATUS_SNAPSHOT; NOT_STATUS_TRANSITION_HISTORY",
    currentCases: 1,
    statusDistribution: statuses.map((category, index) => ({ category, count: index === 0 ? 1 : 0 })),
    caseAgingAsOf: generatedAt,
    caseAgingDistribution: ["LESS_THAN_24_HOURS", "1_TO_7_DAYS", "7_TO_30_DAYS", "MORE_THAN_30_DAYS", "UNKNOWN"]
      .map((category, index) => ({ category, count: index === 4 ? 1 : 0 }))
  };
}

function responseWindow() {
  return {
    from: query.from,
    to: query.to,
    bucketSeconds: query.bucketSeconds,
    intervalSemantics: "UTC_HALF_OPEN",
    timezone: "UTC",
    completenessSemantics: "COMPLETE_CLOSED_BUCKETS_ONLY"
  };
}

function activity(counts: readonly number[]) {
  return counts.map((count, index) => {
    const from = Date.parse(query.from) + index * query.bucketSeconds * 1_000;
    return {
      from: new Date(from).toISOString(),
      to: new Date(from + query.bucketSeconds * 1_000).toISOString(),
      count
    };
  });
}

function riskCounts(counts: readonly number[]) {
  return ["LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN"].map((category, index) => ({
    category,
    count: counts[index] ?? 0
  }));
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}
