import type {
  EngineComparison, EngineDiagnosticSignal, EngineIntelligenceContractVersion, EngineResult, EngineWarning
} from "../engineIntelligence/engineIntelligenceContractTypes.js";
import type { CanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";
import type { MoneyResponse } from "./moneyResponse.js";
import type { ScoringOccurrenceToken } from "./transactionOccurrence.js";

type MerchantField = "merchantId" | "merchantName" | "merchantCategoryCode" | "merchantCategory" | "channel" | "acquiringCountryCode";
export type NonDecisioningFlag = "notPaymentAuthorization" | "notAutomaticDecisioning" | "notCaseAction"
  | "notWorkflowAction" | "notModelPromotion" | "notThresholdRecommendation";

export type AnalystRecommendationStatus = "AVAILABLE" | "DEGRADED" | "ABSENT" | "NOT_APPLICABLE"
  | "INSUFFICIENT_DATA" | "UNAVAILABLE";
export type AnalystRecommendationValue = "RECOMMEND_REVIEW" | "RECOMMEND_CASE_CREATION"
  | "RECOMMEND_STEP_UP_REVIEW" | "RECOMMEND_MONITOR" | "RECOMMEND_NO_ACTION";
export type AnalystRecommendationConfidence = "UNKNOWN" | "LOW" | "MEDIUM";
export type AnalystRecommendationSource = "RULES_RISK" | "ENGINE_COMPARISON" | "RISK_MISMATCH"
  | "ENGINE_INTELLIGENCE_ABSENT" | "ENGINE_INTELLIGENCE_DEGRADED" | "ENGINE_INTELLIGENCE_UNAVAILABLE"
  | "NOT_APPLICABLE";

export interface AnalystRecommendation {
  status: AnalystRecommendationStatus;
  recommendation?: AnalystRecommendationValue | null;
  recommendationVersion: string;
  generatedAt?: CanonicalUtcTimestamp | null;
  confidence: AnalystRecommendationConfidence;
  source: AnalystRecommendationSource;
  reasonCodes: readonly string[];
  warnings: readonly EngineWarning[];
  nonDecisioning: Readonly<Record<NonDecisioningFlag, true>>;
}

export interface ScoredTransactionDetail {
  transactionId: string;
  customerId?: string | null;
  correlationId?: string | null;
  transactionTimestamp?: string | null;
  scoredAt?: string | null;
  scoringOccurrenceToken: ScoringOccurrenceToken;
  transactionAmount?: MoneyResponse | null;
  merchantInfo?: Partial<Record<MerchantField, string | null>> | null;
  fraudScore?: number | null;
  riskLevel?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  alertRecommended?: boolean | null;
  reasonCodes: readonly string[];
  engineIntelligence: {
    status: "AVAILABLE" | "ABSENT" | "UNAVAILABLE" | "DEGRADED";
    contractVersion: EngineIntelligenceContractVersion | null;
    generatedAt: CanonicalUtcTimestamp | null;
    comparison: EngineComparison | null;
    engines: readonly EngineResult[];
    diagnosticSignals: readonly EngineDiagnosticSignal[];
    warnings: readonly EngineWarning[];
  };
  analystRecommendation: AnalystRecommendation;
}

export type TransactionRiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type TransactionMerchantInfo = Partial<Record<MerchantField, string | null>>;

export interface ScoredTransactionRow {
  transactionId: string;
  customerId?: string | null;
  merchantInfo?: TransactionMerchantInfo | null;
  riskLevel?: TransactionRiskLevel | null;
  fraudScore?: number | null;
  alertRecommended?: boolean | null;
  scoringOccurrenceToken?: ScoringOccurrenceToken | null;
  scoredAt?: string | null;
  transactionAmount?: MoneyResponse | null;
}

export type TransactionDetailValidation =
  | Readonly<{ valid: true; detail: ScoredTransactionDetail }>
  | Readonly<{ valid: false; reason: string }>;
