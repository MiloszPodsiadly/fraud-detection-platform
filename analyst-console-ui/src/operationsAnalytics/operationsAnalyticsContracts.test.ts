import { describe, expect, it } from "vitest";
import {
  createOperationsAnalyticsQuery,
  isValidOperationsAlertAnalytics,
  isValidOperationsFraudCaseLifecycleAnalytics,
  isValidOperationsSuspiciousSignalAnalytics,
  isValidOperationsTransactionAnalytics
} from "./operationsAnalyticsContracts.js";

const FROM = "2026-01-01T00:00:00.000Z";
const TO = "2026-01-01T00:10:00.000Z";
const GENERATED_AT = "2026-01-02T00:00:00.000Z";
const window = {
  from: FROM,
  to: TO,
  bucketSeconds: 300,
  intervalSemantics: "UTC_HALF_OPEN",
  timezone: "UTC",
  completenessSemantics: "COMPLETE_CLOSED_BUCKETS_ONLY"
} as const;

describe("operations analytics response contracts", () => {
  it("creates a UTC window ending at the last closed bucket", () => {
    expect(createOperationsAnalyticsQuery(new Date("2026-01-01T00:12:34.000Z"), 300, 2)).toEqual({
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-01-01T00:10:00.000Z",
      bucketSeconds: 300
    });
  });

  it("accepts internally consistent transaction counts and exact 0/1 histogram edges", () => {
    expect(isValidOperationsTransactionAnalytics(transactionAnalytics())).toBe(true);
  });

  it("rejects inconsistent populations, unsafe counts and an incorrectly open final score bin", () => {
    const inconsistent = transactionAnalytics();
    inconsistent.scoreRecordsInWindow = Number.MAX_SAFE_INTEGER + 1;
    expect(isValidOperationsTransactionAnalytics(inconsistent)).toBe(false);

    const openTopBin = transactionAnalytics();
    openTopBin.scoreHistogram[4]!.includesOne = false;
    expect(isValidOperationsTransactionAnalytics(openTopBin)).toBe(false);

    const brokenActivity = transactionAnalytics();
    brokenActivity.activity[1]!.from = FROM;
    expect(isValidOperationsTransactionAnalytics(brokenActivity)).toBe(false);
  });

  it("validates alert and suspicious populations as separate bounded series", () => {
    const alertResponse = {
      generatedAt: GENERATED_AT,
      window,
      populationSemantics: "PERSISTED_ALERT_RECORDS_BY_ALERT_OCCURRENCE_TIMESTAMP",
      coverageSemantics: "PERSISTED_ALERTS_WITH_ALERT_TIMESTAMP_ONLY; MISSING_ALERT_TIMESTAMPS_EXCLUDED",
      alertRecords: 1,
      activity: [bucket(FROM, "2026-01-01T00:05:00.000Z", 1), bucket("2026-01-01T00:05:00.000Z", TO, 0)],
      riskDistribution: riskCounts([0, 0, 1, 0, 0])
    };
    const suspiciousResponse = {
      ...alertResponse,
      populationSemantics: "PERSISTED_SUSPICIOUS_TRANSACTION_RECORDS_BY_DETECTION_TIMESTAMP",
      coverageSemantics: "PERSISTED_SIGNALS_WITH_DETECTION_TIMESTAMP_ONLY; MISSING_DETECTION_TIMESTAMPS_EXCLUDED",
      alertRecords: undefined,
      signalRecords: 1,
      activity: [bucket(FROM, "2026-01-01T00:05:00.000Z", 0), bucket("2026-01-01T00:05:00.000Z", TO, 1)],
      riskDistribution: riskCounts([0, 0, 0, 1, 0])
    };

    expect(isValidOperationsAlertAnalytics(alertResponse)).toBe(true);
    expect(isValidOperationsSuspiciousSignalAnalytics(suspiciousResponse)).toBe(true);
  });

  it("validates the fraud-case response as a current status snapshot", () => {
    const statuses = ["OPEN", "IN_REVIEW", "ESCALATED", "RESOLVED", "REOPENED", "CONFIRMED_FRAUD", "FALSE_POSITIVE", "CLOSED", "UNKNOWN"];
    const response = {
      generatedAt: GENERATED_AT,
      populationSemantics: "CURRENT_PERSISTED_CASES_BY_CURRENT_LIFECYCLE_STATUS",
      coverageSemantics: "CURRENT_STATUS_SNAPSHOT; NOT_STATUS_TRANSITION_HISTORY",
      currentCases: 2,
      statusDistribution: statuses.map((category, index) => ({ category, count: index === 0 ? 1 : index === 8 ? 1 : 0 })),
      caseAgingAsOf: GENERATED_AT,
      caseAgingDistribution: ["LESS_THAN_24_HOURS", "1_TO_7_DAYS", "7_TO_30_DAYS", "MORE_THAN_30_DAYS", "UNKNOWN"]
        .map((category, index) => ({ category, count: index === 4 ? 1 : 0 }))
    };
    expect(isValidOperationsFraudCaseLifecycleAnalytics(response)).toBe(true);
    expect(isValidOperationsFraudCaseLifecycleAnalytics({ ...response, currentCases: 1 })).toBe(false);
    expect(isValidOperationsFraudCaseLifecycleAnalytics({ ...response, caseAgingAsOf: "2026-01-02T00:00:01.000Z" })).toBe(false);
    expect(isValidOperationsFraudCaseLifecycleAnalytics({
      ...response,
      caseAgingDistribution: response.caseAgingDistribution.map((item, index) => ({ ...item, count: index === 4 ? 0 : item.count }))
    })).toBe(false);
  });
});

function transactionAnalytics() {
  return {
    generatedAt: GENERATED_AT,
    window,
    populationSemantics: "CURRENT_LATEST_SCORE_RECORDS_BY_SCORED_AT_NOT_ALL_SCORING_OCCURRENCES",
    coverageSemantics: "CURRENT_SCORE_PROJECTION_WITH_SCORED_AT_ONLY; RESCORING_HISTORY_AND_MISSING_TIMESTAMPS_NOT_INCLUDED",
    scoreRecordsInWindow: 4,
    validScoreRecords: 4,
    unknownOrInvalidScoreRecords: 0,
    unknownRiskRecords: 0,
    reviewRecommendationEligibleRecords: 3,
    reviewRecommendedRecords: 2,
    reviewRecommendationUnknownOrExcludedRecords: 1,
    activity: [bucket(FROM, "2026-01-01T00:05:00.000Z", 2), bucket("2026-01-01T00:05:00.000Z", TO, 2)],
    riskDistribution: riskCounts([1, 1, 1, 1, 0]),
    channelDistribution: ["ECOMMERCE", "POS", "OTHER", "UNKNOWN"].map((category, index) => ({
      category,
      count: [2, 1, 1, 0][index] ?? 0
    })),
    currencyValueDistribution: [
      { currency: "EUR", records: 2, recordsWithKnownAmount: 2, recordsWithUnknownAmount: 0, totalAmount: "12.30" },
      { currency: "GBP", records: 1, recordsWithKnownAmount: 0, recordsWithUnknownAmount: 1, totalAmount: "0" },
      { currency: "PLN", records: 0, recordsWithKnownAmount: 0, recordsWithUnknownAmount: 0, totalAmount: "0" },
      { currency: "USD", records: 0, recordsWithKnownAmount: 0, recordsWithUnknownAmount: 0, totalAmount: "0" },
      { currency: "UNKNOWN", records: 1, recordsWithKnownAmount: 0, recordsWithUnknownAmount: 1, totalAmount: "0" }
    ],
    scoreHistogram: [
      scoreBin("0.00–0.20", 0, 0.2, false, 1),
      scoreBin("0.20–0.40", 0.2, 0.4, false, 1),
      scoreBin("0.40–0.60", 0.4, 0.6, false, 1),
      scoreBin("0.60–0.80", 0.6, 0.8, false, 0),
      scoreBin("0.80–1.00", 0.8, 1, true, 1)
    ]
  };
}

function bucket(from: string, to: string, count: number) {
  return { from, to, count };
}

function riskCounts(counts: readonly number[]) {
  return ["LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN"].map((category, index) => ({
    category,
    count: counts[index] ?? 0
  }));
}

function scoreBin(label: string, lowerInclusive: number, upperExclusive: number, includesOne: boolean, count: number) {
  return { label, lowerInclusive, upperExclusive, includesOne, count };
}
