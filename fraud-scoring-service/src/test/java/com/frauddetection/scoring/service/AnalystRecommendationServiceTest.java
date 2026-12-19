package com.frauddetection.scoring.service;

import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.common.events.recommendation.AnalystRecommendation;
import com.frauddetection.common.events.recommendation.AnalystRecommendationConfidence;
import com.frauddetection.common.events.recommendation.AnalystRecommendationSource;
import com.frauddetection.common.events.recommendation.AnalystRecommendationStatus;
import com.frauddetection.scoring.domain.FraudScoreResult;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class AnalystRecommendationServiceTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-06-19T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private final AnalystRecommendationService service = new AnalystRecommendationService(FIXED_CLOCK);

    @Test
    void absentEngineIntelligenceMapsToAbsentWithoutNoActionRecommendation() {
        var result = service.recommend(scoreResult(RiskLevel.CRITICAL), Optional.empty());

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.ABSENT);
        assertThat(result.recommendation()).isNull();
        assertThat(result.source()).isEqualTo(AnalystRecommendationSource.ENGINE_INTELLIGENCE_ABSENT);
        assertThat(result.recommendationVersion()).isEqualTo("analyst-recommendation-v1");
        assertThat(result.generatedAt()).isEqualTo(FIXED_INSTANT);
    }

    @Test
    void rulesHighRiskProducesAdvisoryReviewRecommendation() {
        var result = service.recommend(scoreResult(RiskLevel.HIGH), Optional.of(summary(
                rules(RiskLevel.HIGH, "HIGH_VELOCITY")
        )));

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.AVAILABLE);
        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_REVIEW);
        assertThat(result.confidence()).isEqualTo(AnalystRecommendationConfidence.LOW);
        assertThat(result.source()).isEqualTo(AnalystRecommendationSource.RULES_RISK);
        assertThat(result.recommendationVersion()).isEqualTo("analyst-recommendation-v1");
        assertThat(result.generatedAt()).isEqualTo(FIXED_INSTANT);
        assertThat(result.reasonCodes()).containsExactly("RULES_HIGH_RISK");
        assertThat(result.nonDecisioning().notPaymentAuthorization()).isTrue();
        assertThat(result.nonDecisioning().notAutomaticDecisioning()).isTrue();
        assertThat(result.nonDecisioning().notCaseAction()).isTrue();
    }

    @Test
    void rapidTransferHighRiskProducesAdvisoryCaseCreationRecommendationOnly() {
        var result = service.recommend(scoreResult(RiskLevel.CRITICAL), Optional.of(summary(
                rules(RiskLevel.CRITICAL, "RAPID_PLN_20K_BURST")
        )));

        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_CASE_CREATION);
        assertThat(result.reasonCodes()).containsExactly("RAPID_TRANSFER_PATTERN", "RULES_HIGH_RISK");
        assertThat(result.nonDecisioning().notCaseAction()).isTrue();
        assertThat(result.nonDecisioning().notWorkflowAction()).isTrue();
    }

    @Test
    void mlHighRiskWithRulesLowerRiskProducesRiskMismatchReview() {
        var result = service.recommend(scoreResult(RiskLevel.MEDIUM), Optional.of(summary(
                rules(RiskLevel.MEDIUM, "COUNTRY_MISMATCH"),
                ml(RiskLevel.HIGH, "MODEL_HIGH_RISK")
        )));

        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_REVIEW);
        assertThat(result.confidence()).isEqualTo(AnalystRecommendationConfidence.LOW);
        assertThat(result.source()).isEqualTo(AnalystRecommendationSource.RISK_MISMATCH);
        assertThat(result.reasonCodes()).containsExactly("ML_HIGH_RISK_RULES_LOWER_RISK", "ENGINE_RISK_DISAGREEMENT");
    }

    @Test
    void bothLowRiskProducesNoActionOnlyWhenEngineIntelligenceIsPresent() {
        var result = service.recommend(scoreResult(RiskLevel.LOW), Optional.of(summary(
                rules(RiskLevel.LOW, "COUNTRY_MISMATCH"),
                ml(RiskLevel.LOW, "LOW_MODEL_RISK")
        )));

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.AVAILABLE);
        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_NO_ACTION);
        assertThat(result.reasonCodes()).containsExactly("BOTH_ENGINES_LOW_RISK", "LOW_RISK_DIAGNOSTIC_CONTEXT");
    }

    @Test
    void recommendNoActionKeepsNonDecisioningBoundary() {
        var result = service.recommend(scoreResult(RiskLevel.LOW), Optional.of(summary(
                rules(RiskLevel.LOW, "COUNTRY_MISMATCH"),
                ml(RiskLevel.LOW, "LOW_MODEL_RISK")
        )));

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.AVAILABLE);
        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_NO_ACTION);
        assertThat(result.reasonCodes()).containsAnyOf("BOTH_ENGINES_LOW_RISK", "LOW_RISK_DIAGNOSTIC_CONTEXT");
        assertThat(result.nonDecisioning().notPaymentAuthorization()).isTrue();
        assertThat(result.nonDecisioning().notAutomaticDecisioning()).isTrue();
        assertThat(result.nonDecisioning().notCaseAction()).isTrue();
        assertThat(result.nonDecisioning().notWorkflowAction()).isTrue();
        assertThat(result.nonDecisioning().notModelPromotion()).isTrue();
        assertThat(result.nonDecisioning().notThresholdRecommendation()).isTrue();
    }

    @Test
    void degradedEngineIntelligenceKeepsVisibleDegradedStatusWithoutEscalatingSeverity() {
        var result = service.recommend(scoreResult(RiskLevel.HIGH), Optional.of(summary(
                List.of(new EngineIntelligenceWarningSummary(EngineIntelligenceWarningCode.REASON_CODE_LIMIT_APPLIED, 1)),
                rules(RiskLevel.HIGH, "HIGH_VELOCITY")
        )));

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.DEGRADED);
        assertThat(result.source()).isEqualTo(AnalystRecommendationSource.ENGINE_INTELLIGENCE_DEGRADED);
        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_REVIEW);
        assertThat(result.recommendationVersion()).isEqualTo("analyst-recommendation-v1");
        assertThat(result.generatedAt()).isEqualTo(FIXED_INSTANT);
        assertThat(result.warnings()).singleElement()
                .satisfies(warning -> assertThat(warning.warningCode()).isEqualTo("ENGINE_INTELLIGENCE_DEGRADED"));
    }

    @Test
    void velocityUnavailableDoesNotChangeRulesMlRecommendation() {
        var result = service.recommend(scoreResult(RiskLevel.LOW), Optional.of(summary(
                rules(RiskLevel.LOW, "COUNTRY_MISMATCH"),
                ml(RiskLevel.LOW, "LOW_MODEL_RISK"),
                velocity(FraudEngineStatus.UNAVAILABLE, null, "VELOCITY_FEATURES_UNAVAILABLE")
        )));

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.AVAILABLE);
        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_NO_ACTION);
        assertThat(result.source()).isEqualTo(AnalystRecommendationSource.ENGINE_COMPARISON);
        assertThat(result.reasonCodes()).containsExactly("BOTH_ENGINES_LOW_RISK", "LOW_RISK_DIAGNOSTIC_CONTEXT");
    }

    @Test
    void velocityDegradedDoesNotBecomeRecommendationSourceOrSeverityInput() {
        var result = service.recommend(scoreResult(RiskLevel.HIGH), Optional.of(summary(
                rules(RiskLevel.HIGH, "HIGH_VELOCITY"),
                ml(RiskLevel.LOW, "LOW_MODEL_RISK"),
                velocity(FraudEngineStatus.DEGRADED, null, "VELOCITY_FEATURE_VALUE_INVALID")
        )));

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.AVAILABLE);
        assertThat(result.recommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_REVIEW);
        assertThat(result.source()).isEqualTo(AnalystRecommendationSource.RULES_RISK);
        assertThat(result.warnings()).isEmpty();
    }

    @Test
    void unavailableMlEngineAloneDoesNotIncreaseRecommendationSeverity() {
        var result = service.recommend(scoreResult(RiskLevel.LOW), Optional.of(summary(
                new EngineIntelligenceEngineResult(
                        "ml.python.primary",
                        FraudEngineType.ML_MODEL,
                        FraudEngineStatus.UNAVAILABLE,
                        null,
                        EngineIntelligenceScoreBucket.UNAVAILABLE,
                        List.of("ML_MODEL_UNAVAILABLE")
                )
        )));

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.INSUFFICIENT_DATA);
        assertThat(result.recommendation()).isNull();
    }

    @Test
    void unavailableFactoryProducesUnavailableWithoutRecommendation() {
        var result = service.unavailable();

        assertThat(result.status()).isEqualTo(AnalystRecommendationStatus.UNAVAILABLE);
        assertThat(result.recommendation()).isNull();
        assertThat(result.source()).isEqualTo(AnalystRecommendationSource.ENGINE_INTELLIGENCE_UNAVAILABLE);
        assertThat(result.recommendationVersion()).isEqualTo("analyst-recommendation-v1");
        assertThat(result.generatedAt()).isEqualTo(FIXED_INSTANT);
    }

    private FraudScoreResult scoreResult(RiskLevel riskLevel) {
        return new FraudScoreResult(
                0.5d,
                riskLevel,
                "RULE_BASED",
                "rule-based-engine",
                "v1",
                Instant.parse("2026-06-19T10:00:00Z"),
                List.of(),
                Map.of(),
                Map.of(),
                Map.of(),
                riskLevel == RiskLevel.HIGH || riskLevel == RiskLevel.CRITICAL
        );
    }

    private EngineIntelligenceSummary summary(EngineIntelligenceEngineResult... engines) {
        return summary(List.of(), engines);
    }

    private EngineIntelligenceSummary summary(
            List<EngineIntelligenceWarningSummary> warnings,
            EngineIntelligenceEngineResult... engines
    ) {
        List<EngineIntelligenceEngineResult> completedEngines = completedRequiredEngines(List.of(engines));
        return new EngineIntelligenceSummary(
                Instant.parse("2026-06-19T10:00:01Z"),
                completedEngines,
                comparisonFor(completedEngines),
                List.of(),
                warnings
        );
    }

    private EngineIntelligenceEngineResult rules(RiskLevel riskLevel, String reasonCode) {
        return new EngineIntelligenceEngineResult(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                riskLevel,
                scoreBucket(riskLevel),
                List.of(reasonCode)
        );
    }

    private EngineIntelligenceEngineResult ml(RiskLevel riskLevel, String reasonCode) {
        return new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.AVAILABLE,
                riskLevel,
                scoreBucket(riskLevel),
                List.of(reasonCode),
                new MlModelIdentity("python-logistic-fraud-model", "model-X", "feature-contract-v2")
        );
    }

    private EngineIntelligenceEngineResult velocity(
            FraudEngineStatus status,
            RiskLevel riskLevel,
            String reasonCode
    ) {
        return new EngineIntelligenceEngineResult(
                "velocity.primary",
                FraudEngineType.VELOCITY,
                status,
                riskLevel,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of(reasonCode)
        );
    }

    private List<EngineIntelligenceEngineResult> completedRequiredEngines(List<EngineIntelligenceEngineResult> engines) {
        List<EngineIntelligenceEngineResult> completed = new ArrayList<>(engines);
        if (engine(completed, "rules.primary") == null) {
            completed.add(0, rules(RiskLevel.LOW, "COUNTRY_MISMATCH"));
        }
        if (engine(completed, "ml.python.primary") == null) {
            RiskLevel rulesRisk = Optional.ofNullable(engine(completed, "rules.primary"))
                    .map(EngineIntelligenceEngineResult::riskLevel)
                    .orElse(RiskLevel.LOW);
            completed.add(ml(rulesRisk, rulesRisk == RiskLevel.LOW ? "LOW_MODEL_RISK" : "MODEL_HIGH_RISK"));
        }
        return com.frauddetection.scoring.EngineIntelligenceTestSupport.completeWithNotEvaluatedSlots(completed);
    }

    private EngineIntelligenceComparison comparisonFor(List<EngineIntelligenceEngineResult> engines) {
        EngineIntelligenceEngineResult rules = engine(engines, "rules.primary");
        EngineIntelligenceEngineResult ml = engine(engines, "ml.python.primary");
        if (rules.status() != FraudEngineStatus.AVAILABLE) {
            return new EngineIntelligenceComparison(
                    EngineIntelligenceComparisonType.RULES_VS_ML,
                    List.of("rules.primary", "ml.python.primary"),
                    EngineIntelligenceAgreementStatus.REQUIRED_ENGINE_NOT_COMPARABLE,
                    EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                    EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
            );
        }
        if (ml.status() != FraudEngineStatus.AVAILABLE) {
            return new EngineIntelligenceComparison(
                    EngineIntelligenceComparisonType.RULES_VS_ML,
                    List.of("rules.primary", "ml.python.primary"),
                    EngineIntelligenceAgreementStatus.PARTIAL,
                    EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                    EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
            );
        }
        EngineIntelligenceRiskMismatchStatus riskMismatch = riskMismatch(rules.riskLevel(), ml.riskLevel());
        return new EngineIntelligenceComparison(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                agreement(riskMismatch),
                riskMismatch,
                deltaBucket(rules.scoreBucket(), ml.scoreBucket())
        );
    }

    private EngineIntelligenceEngineResult engine(List<EngineIntelligenceEngineResult> engines, String engineId) {
        return engines.stream()
                .filter(engine -> engineId.equals(engine.engineId()))
                .findFirst()
                .orElse(null);
    }

    private EngineIntelligenceRiskMismatchStatus riskMismatch(RiskLevel rules, RiskLevel ml) {
        int distance = Math.abs(severity(rules) - severity(ml));
        if (distance == 0) {
            return EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL;
        }
        if (distance == 1) {
            return EngineIntelligenceRiskMismatchStatus.ADJACENT_RISK_LEVEL;
        }
        return EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH;
    }

    private EngineIntelligenceAgreementStatus agreement(EngineIntelligenceRiskMismatchStatus riskMismatch) {
        return switch (riskMismatch) {
            case SAME_RISK_LEVEL -> EngineIntelligenceAgreementStatus.AGREEMENT;
            case ADJACENT_RISK_LEVEL -> EngineIntelligenceAgreementStatus.ADJACENT_RISK_VARIANCE;
            case MATERIAL_RISK_MISMATCH -> EngineIntelligenceAgreementStatus.DISAGREEMENT;
            case NOT_COMPARABLE -> EngineIntelligenceAgreementStatus.REQUIRED_ENGINE_NOT_COMPARABLE;
        };
    }

    private EngineIntelligenceScoreDeltaBucket deltaBucket(
            EngineIntelligenceScoreBucket rules,
            EngineIntelligenceScoreBucket ml
    ) {
        return switch (Math.abs(scoreBucketSeverity(rules) - scoreBucketSeverity(ml))) {
            case 0 -> EngineIntelligenceScoreDeltaBucket.NONE;
            case 1 -> EngineIntelligenceScoreDeltaBucket.SMALL;
            case 2 -> EngineIntelligenceScoreDeltaBucket.MEDIUM;
            case 3 -> EngineIntelligenceScoreDeltaBucket.LARGE;
            default -> EngineIntelligenceScoreDeltaBucket.UNAVAILABLE;
        };
    }

    private EngineIntelligenceScoreBucket scoreBucket(RiskLevel riskLevel) {
        return switch (riskLevel) {
            case LOW -> EngineIntelligenceScoreBucket.LOW;
            case MEDIUM -> EngineIntelligenceScoreBucket.MEDIUM;
            case HIGH -> EngineIntelligenceScoreBucket.HIGH;
            case CRITICAL -> EngineIntelligenceScoreBucket.VERY_HIGH;
        };
    }

    private int severity(RiskLevel riskLevel) {
        return switch (riskLevel) {
            case LOW -> 1;
            case MEDIUM -> 2;
            case HIGH -> 3;
            case CRITICAL -> 4;
        };
    }

    private int scoreBucketSeverity(EngineIntelligenceScoreBucket bucket) {
        return switch (bucket) {
            case LOW -> 0;
            case MEDIUM -> 1;
            case HIGH -> 2;
            case VERY_HIGH -> 3;
            case NONE, UNAVAILABLE -> -1;
        };
    }
}
