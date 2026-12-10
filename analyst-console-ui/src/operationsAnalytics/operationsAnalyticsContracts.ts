export const OPERATIONS_ANALYTICS_BUCKETS = [300, 3_600, 21_600, 86_400] as const;

export type OperationsAnalyticsBucketSeconds = (typeof OPERATIONS_ANALYTICS_BUCKETS)[number];

export interface OperationsAnalyticsQuery {
  from: string;
  to: string;
  bucketSeconds: OperationsAnalyticsBucketSeconds;
}

export interface OperationsAnalyticsWindow {
  from: string;
  to: string;
  bucketSeconds: OperationsAnalyticsBucketSeconds;
  intervalSemantics: "UTC_HALF_OPEN";
  timezone: "UTC";
  completenessSemantics: "COMPLETE_CLOSED_BUCKETS_ONLY";
}

export interface OperationsAnalyticsTimeBucket {
  from: string;
  to: string;
  count: number;
}

export interface OperationsAnalyticsCategoryCount {
  category: string;
  count: number;
}

export interface OperationsAnalyticsScoreBin {
  label: string;
  lowerInclusive: number;
  upperExclusive: number;
  includesOne: boolean;
  count: number;
}

export interface OperationsTransactionAnalytics {
  generatedAt: string;
  window: OperationsAnalyticsWindow;
  populationSemantics: string;
  coverageSemantics: string;
  scoreRecordsInWindow: number;
  validScoreRecords: number;
  unknownOrInvalidScoreRecords: number;
  unknownRiskRecords: number;
  activity: OperationsAnalyticsTimeBucket[];
  riskDistribution: OperationsAnalyticsCategoryCount[];
  scoreHistogram: OperationsAnalyticsScoreBin[];
}

export interface OperationsAlertAnalytics {
  generatedAt: string;
  window: OperationsAnalyticsWindow;
  populationSemantics: string;
  coverageSemantics: string;
  alertRecords: number;
  activity: OperationsAnalyticsTimeBucket[];
  riskDistribution: OperationsAnalyticsCategoryCount[];
}

export interface OperationsSuspiciousSignalAnalytics {
  generatedAt: string;
  window: OperationsAnalyticsWindow;
  populationSemantics: string;
  coverageSemantics: string;
  signalRecords: number;
  activity: OperationsAnalyticsTimeBucket[];
  riskDistribution: OperationsAnalyticsCategoryCount[];
}

export interface OperationsFraudCaseLifecycleAnalytics {
  generatedAt: string;
  populationSemantics: string;
  coverageSemantics: string;
  currentCases: number;
  statusDistribution: OperationsAnalyticsCategoryCount[];
}

const RISK_CATEGORIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN"] as const;
const FRAUD_CASE_STATUSES = [
  "OPEN", "IN_REVIEW", "ESCALATED", "RESOLVED", "REOPENED", "CONFIRMED_FRAUD", "FALSE_POSITIVE", "CLOSED", "UNKNOWN"
] as const;
const SCORE_BOUNDS = [0, 0.2, 0.4, 0.6, 0.8, 1] as const;
const MAX_ANALYTICS_BUCKETS = 300;
const MAX_ANALYTICS_RANGE_SECONDS = 30 * 24 * 60 * 60;

export function isValidOperationsAnalyticsQuery(value: unknown): value is OperationsAnalyticsQuery {
  if (!isRecord(value) || !isUtcInstant(value.from) || !isUtcInstant(value.to)
      || !isBucketSize(value.bucketSeconds)) {
    return false;
  }
  const from = Date.parse(value.from);
  const to = Date.parse(value.to);
  const rangeSeconds = (to - from) / 1_000;
  return Number.isFinite(from) && Number.isFinite(to) && to > from
    && from % (value.bucketSeconds * 1_000) === 0
    && to % (value.bucketSeconds * 1_000) === 0
    && rangeSeconds <= MAX_ANALYTICS_RANGE_SECONDS
    && rangeSeconds / value.bucketSeconds <= MAX_ANALYTICS_BUCKETS;
}

export function isValidOperationsTransactionAnalytics(value: unknown): value is OperationsTransactionAnalytics {
  if (!isRecord(value) || !isUtcInstant(value.generatedAt) || !isBoundedText(value.populationSemantics)
      || !isBoundedText(value.coverageSemantics) || !isAnalyticsWindow(value.window, value.generatedAt)
      || !isSafeCount(value.scoreRecordsInWindow) || !isSafeCount(value.validScoreRecords)
      || !isSafeCount(value.unknownOrInvalidScoreRecords) || !isSafeCount(value.unknownRiskRecords)
      || value.validScoreRecords + value.unknownOrInvalidScoreRecords !== value.scoreRecordsInWindow
      || !isTimeBuckets(value.activity, value.window)
      || !isCategoryCounts(value.riskDistribution, RISK_CATEGORIES)
      || !isScoreHistogram(value.scoreHistogram)) {
    return false;
  }
  return sumCounts(value.activity) === value.scoreRecordsInWindow
    && sumCounts(value.riskDistribution) === value.scoreRecordsInWindow
    && categoryCount(value.riskDistribution, "UNKNOWN") === value.unknownRiskRecords
    && sumCounts(value.scoreHistogram) === value.validScoreRecords;
}

export function isValidOperationsAlertAnalytics(value: unknown): value is OperationsAlertAnalytics {
  return isRecord(value) && isUtcInstant(value.generatedAt) && isBoundedText(value.populationSemantics)
    && isBoundedText(value.coverageSemantics) && isAnalyticsWindow(value.window, value.generatedAt)
    && isSafeCount(value.alertRecords) && isTimeBuckets(value.activity, value.window)
    && isCategoryCounts(value.riskDistribution, RISK_CATEGORIES)
    && sumCounts(value.activity) === value.alertRecords
    && sumCounts(value.riskDistribution) === value.alertRecords;
}

export function isValidOperationsSuspiciousSignalAnalytics(value: unknown): value is OperationsSuspiciousSignalAnalytics {
  return isRecord(value) && isUtcInstant(value.generatedAt) && isBoundedText(value.populationSemantics)
    && isBoundedText(value.coverageSemantics) && isAnalyticsWindow(value.window, value.generatedAt)
    && isSafeCount(value.signalRecords) && isTimeBuckets(value.activity, value.window)
    && isCategoryCounts(value.riskDistribution, RISK_CATEGORIES)
    && sumCounts(value.activity) === value.signalRecords
    && sumCounts(value.riskDistribution) === value.signalRecords;
}

export function isValidOperationsFraudCaseLifecycleAnalytics(value: unknown): value is OperationsFraudCaseLifecycleAnalytics {
  return isRecord(value) && isUtcInstant(value.generatedAt) && isBoundedText(value.populationSemantics)
    && isBoundedText(value.coverageSemantics) && isSafeCount(value.currentCases)
    && isCategoryCounts(value.statusDistribution, FRAUD_CASE_STATUSES)
    && sumCounts(value.statusDistribution) === value.currentCases;
}

export function createOperationsAnalyticsQuery(
  now: Date = new Date(),
  bucketSeconds: OperationsAnalyticsBucketSeconds = 3_600,
  buckets = 24
): OperationsAnalyticsQuery {
  if (!isBucketSize(bucketSeconds) || !Number.isSafeInteger(buckets) || buckets < 1
      || buckets > MAX_ANALYTICS_BUCKETS || buckets * bucketSeconds > MAX_ANALYTICS_RANGE_SECONDS) {
    throw new RangeError("Operations analytics window exceeds the supported range.");
  }
  const nowMillis = now.getTime();
  if (!Number.isFinite(nowMillis)) {
    throw new TypeError("Operations analytics clock value is invalid.");
  }
  const bucketMillis = bucketSeconds * 1_000;
  const toMillis = Math.floor(nowMillis / bucketMillis) * bucketMillis;
  const fromMillis = toMillis - buckets * bucketMillis;
  return {
    from: new Date(fromMillis).toISOString(),
    to: new Date(toMillis).toISOString(),
    bucketSeconds
  };
}

function isAnalyticsWindow(value: unknown, generatedAt: string): value is OperationsAnalyticsWindow {
  return isRecord(value) && isValidOperationsAnalyticsQuery(value)
    && value.intervalSemantics === "UTC_HALF_OPEN"
    && value.timezone === "UTC"
    && value.completenessSemantics === "COMPLETE_CLOSED_BUCKETS_ONLY"
    && Date.parse(generatedAt) >= Date.parse(value.to);
}

function isTimeBuckets(value: unknown, window: OperationsAnalyticsWindow): value is OperationsAnalyticsTimeBucket[] {
  if (!Array.isArray(value)) {
    return false;
  }
  const bucketCount = (Date.parse(window.to) - Date.parse(window.from)) / (window.bucketSeconds * 1_000);
  if (value.length !== bucketCount || value.length > MAX_ANALYTICS_BUCKETS) {
    return false;
  }
  const fromMillis = Date.parse(window.from);
  return value.every((bucket, index) => isRecord(bucket)
    && isUtcInstant(bucket.from) && isUtcInstant(bucket.to) && isSafeCount(bucket.count)
    && Date.parse(bucket.from) === fromMillis + index * window.bucketSeconds * 1_000
    && Date.parse(bucket.to) === fromMillis + (index + 1) * window.bucketSeconds * 1_000);
}

function isCategoryCounts(value: unknown, categories: readonly string[]): value is OperationsAnalyticsCategoryCount[] {
  return Array.isArray(value) && value.length === categories.length
    && value.every((item, index) => isRecord(item) && item.category === categories[index] && isSafeCount(item.count));
}

function isScoreHistogram(value: unknown): value is OperationsAnalyticsScoreBin[] {
  return Array.isArray(value) && value.length === SCORE_BOUNDS.length - 1
    && value.every((item, index) => {
      const lowerBound = SCORE_BOUNDS[index];
      const upperBound = SCORE_BOUNDS[index + 1];
      return lowerBound !== undefined && upperBound !== undefined
        && isRecord(item) && isBoundedText(item.label)
        && isFiniteNumber(item.lowerInclusive) && isFiniteNumber(item.upperExclusive)
        && closeTo(item.lowerInclusive, lowerBound)
        && closeTo(item.upperExclusive, upperBound)
        && item.includesOne === (index === SCORE_BOUNDS.length - 2)
        && isSafeCount(item.count);
    });
}

function isBucketSize(value: unknown): value is OperationsAnalyticsBucketSeconds {
  return OPERATIONS_ANALYTICS_BUCKETS.some((candidate) => candidate === value);
}

function isUtcInstant(value: unknown): value is string {
  return typeof value === "string" && value.endsWith("Z") && Number.isFinite(Date.parse(value));
}

function isBoundedText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function closeTo(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) < 1e-9;
}

function sumCounts(items: readonly { count: number }[]): number {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return Number.isSafeInteger(total) ? total : Number.NaN;
}

function categoryCount(items: readonly OperationsAnalyticsCategoryCount[], category: string): number {
  return items.find((item) => item.category === category)?.count ?? 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
