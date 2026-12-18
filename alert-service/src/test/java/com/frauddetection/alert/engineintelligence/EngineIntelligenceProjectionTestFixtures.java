package com.frauddetection.alert.engineintelligence;

import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class EngineIntelligenceProjectionTestFixtures {

    static final Instant GENERATED_AT = Instant.parse("2026-06-01T06:00:01Z");

    private EngineIntelligenceProjectionTestFixtures() {
    }

    static ScoringOccurrenceOwnership occurrence() {
        return new ScoringOccurrenceOwnership(
                "event-engine-intelligence-fixture",
                GENERATED_AT.minusSeconds(1),
                "a".repeat(64)
        );
    }

    static EngineIntelligenceSummary minimalSummary() {
        return summary(
                availableRules(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                timeoutMl(),
                comparison(
                        EngineIntelligenceAgreementStatus.PARTIAL,
                        EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                        EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
                ),
                List.of(),
                List.of()
        );
    }

    static EngineIntelligenceSummary fullSummary() {
        return new EngineIntelligenceSummary(
                GENERATED_AT,
                sixEngines(
                        availableRules(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                        timeoutMl()
                ),
                comparison(
                        EngineIntelligenceAgreementStatus.PARTIAL,
                        EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                        EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
                ),
                List.of(
                        new EngineIntelligenceDiagnosticSignal(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                "HIGH_VELOCITY"
                        ),
                        operationalMlSignal()
                ),
                List.of(
                        new EngineIntelligenceWarningSummary(EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED, 1),
                        new EngineIntelligenceWarningSummary(EngineIntelligenceWarningCode.REASON_CODE_LIMIT_APPLIED, 1)
                )
        );
    }

    static EngineIntelligenceSummary candidatesNotEvaluatedSummary() {
        EngineIntelligenceEngineResult rules = new EngineIntelligenceEngineResult(
                "rules.primary", FraudEngineType.RULES, FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH, List.of("HIGH_VELOCITY"));
        EngineIntelligenceEngineResult ml = new EngineIntelligenceEngineResult(
                "ml.python.primary", FraudEngineType.ML_MODEL, FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH, List.of("MODEL_HIGH_RISK"),
                new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2"));
        return new EngineIntelligenceSummary(
                GENERATED_AT,
                sixEngines(rules, ml),
                comparison(
                        EngineIntelligenceAgreementStatus.AGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                        EngineIntelligenceScoreDeltaBucket.NONE
                ),
                List.of(),
                List.of()
        );
    }

    static EngineIntelligenceSummary mlOperationalSummary(FraudEngineStatus status) {
        EngineIntelligenceSummary full = fullSummary();
        List<EngineIntelligenceEngineResult> engines = new ArrayList<>(full.engines());
        engines.set(1, new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                status,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("ML_MODEL_TIMEOUT")
        ));
        return new EngineIntelligenceSummary(
                full.generatedAt(),
                engines,
                full.comparison(),
                List.of(full.diagnosticSignals().getFirst()),
                full.warnings()
        );
    }

    static EngineIntelligenceSummary disagreementSummary() {
        EngineIntelligenceEngineResult rules = availableRules(RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW);
        EngineIntelligenceEngineResult ml = new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.VERY_HIGH,
                List.of("ML_MODEL_SIGNAL"),
                new MlModelIdentity("python-logistic-fraud-model", "2026-05-30.v1", "feature-contract-v2")
        );
        return summary(
                rules,
                ml,
                comparison(
                        EngineIntelligenceAgreementStatus.DISAGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                        EngineIntelligenceScoreDeltaBucket.LARGE
                ),
                List.of(),
                List.of()
        );
    }

    private static EngineIntelligenceSummary summary(
            EngineIntelligenceEngineResult rules,
            EngineIntelligenceEngineResult ml,
            EngineIntelligenceComparison comparison,
            List<EngineIntelligenceDiagnosticSignal> signals,
            List<EngineIntelligenceWarningSummary> warnings
    ) {
        return new EngineIntelligenceSummary(GENERATED_AT, sixEngines(rules, ml), comparison, signals, warnings);
    }

    private static List<EngineIntelligenceEngineResult> sixEngines(
            EngineIntelligenceEngineResult rules,
            EngineIntelligenceEngineResult ml
    ) {
        return List.of(
                rules,
                ml,
                notEvaluated("velocity.primary", FraudEngineType.VELOCITY),
                notEvaluated("device.primary", FraudEngineType.DEVICE_RISK),
                notEvaluated("merchant.primary", FraudEngineType.MERCHANT_RISK),
                notEvaluated("graph.primary", FraudEngineType.GRAPH_RISK)
        );
    }

    private static EngineIntelligenceEngineResult notEvaluated(String engineId, FraudEngineType engineType) {
        return new EngineIntelligenceEngineResult(
                engineId,
                engineType,
                FraudEngineStatus.SKIPPED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of(),
                null
        );
    }

    static EngineIntelligenceEngineResult availableRules(RiskLevel riskLevel, EngineIntelligenceScoreBucket scoreBucket) {
        return new EngineIntelligenceEngineResult(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                riskLevel,
                scoreBucket,
                List.of("HIGH_VELOCITY", "DEVICE_NOVELTY")
        );
    }

    static EngineIntelligenceEngineResult timeoutMl() {
        return new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.TIMEOUT,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("ML_MODEL_TIMEOUT")
        );
    }

    static EngineIntelligenceDiagnosticSignal operationalMlSignal() {
        return new EngineIntelligenceDiagnosticSignal(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.TIMEOUT,
                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                "ML_MODEL_TIMEOUT"
        );
    }

    static EngineIntelligenceComparison comparison(
            EngineIntelligenceAgreementStatus agreementStatus,
            EngineIntelligenceRiskMismatchStatus riskMismatchStatus,
            EngineIntelligenceScoreDeltaBucket scoreDeltaBucket
    ) {
        return new EngineIntelligenceComparison(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                agreementStatus,
                riskMismatchStatus,
                scoreDeltaBucket
        );
    }

    static TransactionScoredEvent oldEvent() {
        return event(null);
    }

    static TransactionScoredEvent event(EngineIntelligenceSummary engineIntelligence) {
        return new TransactionScoredEvent(
                "evt-fdp95-001",
                "txn-fdp95-001",
                "corr-fdp95-001",
                "cust-fdp95-001",
                "acct-fdp95-001",
                GENERATED_AT.minusSeconds(1),
                GENERATED_AT.minusSeconds(2),
                null,
                null,
                null,
                null,
                null,
                0.82d,
                RiskLevel.HIGH,
                "RULE_BASED",
                "rule-based-engine",
                "v2",
                GENERATED_AT,
                List.of("HIGH_VELOCITY"),
                Map.of(),
                Map.of(),
                true,
                List.of(),
                engineIntelligence,
                null,
                omissionReason(engineIntelligence),
                null
        );
    }

    private static MlPredictionEvidenceOmissionReason omissionReason(
            EngineIntelligenceSummary engineIntelligence
    ) {
        if (engineIntelligence == null) {
            return MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED;
        }
        return engineIntelligence.engines().stream()
                .filter(engine -> "ml.python.primary".equals(engine.engineId()))
                .findFirst()
                .map(engine -> engine.status() == FraudEngineStatus.AVAILABLE
                        ? MlPredictionEvidenceOmissionReason.PREDICTION_NOT_ACCEPTED
                        : MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE)
                .orElse(MlPredictionEvidenceOmissionReason.EVIDENCE_SOURCE_INTEGRITY_FAILURE);
    }
}
