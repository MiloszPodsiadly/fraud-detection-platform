package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceEngineResultTest {

    @Test
    void rejectsTimeoutEngineResultWithRiskLevel() {
        assertOperationalRiskRejected(FraudEngineStatus.TIMEOUT, RiskLevel.LOW);
    }

    @Test
    void rejectsUnavailableEngineResultWithRiskLevel() {
        assertOperationalRiskRejected(FraudEngineStatus.UNAVAILABLE, RiskLevel.LOW);
    }

    @Test
    void rejectsDegradedEngineResultWithRiskLevel() {
        assertOperationalRiskRejected(FraudEngineStatus.DEGRADED, RiskLevel.LOW);
    }

    @Test
    void acceptsTimeoutEngineResultWithNullRiskAndUnavailableScoreBucket() {
        assertThat(engine(FraudEngineStatus.TIMEOUT, null, EngineIntelligenceScoreBucket.UNAVAILABLE).riskLevel()).isNull();
    }

    @Test
    void acceptsAvailableEngineResultWithRiskLevel() {
        assertThat(engine(FraudEngineStatus.AVAILABLE, RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH).riskLevel())
                .isEqualTo(RiskLevel.HIGH);
    }

    @Test
    void acceptsAvailableMlEngineResultWithModelIdentity() {
        EngineIntelligenceEngineResult engine = new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                List.of("MODEL_HIGH_RISK"),
                EngineIntelligenceTestSupport.mlIdentity()
        );

        assertThat(engine.modelIdentity()).isEqualTo(EngineIntelligenceTestSupport.mlIdentity());
    }

    @Test
    void rejectsCleanSkippedRequiredRulesAndMlEngineResults() {
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.SKIPPED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of()
        )).hasMessage("ENGINE_INTELLIGENCE_REQUIRED_ENGINE_SKIPPED");

        assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.SKIPPED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of(),
                null
        )).hasMessage("ENGINE_INTELLIGENCE_REQUIRED_ENGINE_SKIPPED");
    }

    @Test
    void acceptsBoundedMissingInferenceTimestampReasonForDegradedMlEngine() {
        EngineIntelligenceEngineResult engine = new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.DEGRADED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("ML_INFERENCE_TIMESTAMP_MISSING")
        );

        assertThat(engine.reasonCodes()).containsExactly("ML_INFERENCE_TIMESTAMP_MISSING");
    }

    @Test
    void rejectsAvailableMlEngineResultWithoutModelIdentity() {
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                List.of("MODEL_HIGH_RISK")
        )).hasMessage("ENGINE_INTELLIGENCE_AVAILABLE_ML_MODEL_IDENTITY_REQUIRED");
    }

    @Test
    void rejectsModelIdentityForRulesAndVelocityEngines() {
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                List.of("RAPID_TRANSFER_PATTERN_MATCHED"),
                EngineIntelligenceTestSupport.mlIdentity()
        )).hasMessage("ENGINE_INTELLIGENCE_NON_ML_MODEL_IDENTITY_INVALID");
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                "velocity.primary",
                FraudEngineType.VELOCITY,
                FraudEngineStatus.UNAVAILABLE,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("VELOCITY_FEATURES_UNAVAILABLE"),
                EngineIntelligenceTestSupport.mlIdentity()
        )).hasMessage("ENGINE_INTELLIGENCE_NON_ML_MODEL_IDENTITY_INVALID");
    }

    @Test
    void rejectsModelIdentityForOperationalMlEngineResult() {
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.TIMEOUT,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("ML_MODEL_TIMEOUT"),
                EngineIntelligenceTestSupport.mlIdentity()
        )).hasMessage("ENGINE_INTELLIGENCE_OPERATIONAL_ML_MODEL_IDENTITY_INVALID");
    }

    @Test
    void rejectsAvailableEngineResultWithoutRiskLevel() {
        assertThatThrownBy(() -> engine(FraudEngineStatus.AVAILABLE, null, EngineIntelligenceScoreBucket.HIGH))
                .hasMessage("ENGINE_INTELLIGENCE_AVAILABLE_STATUS_RISK_LEVEL_REQUIRED");
    }

    @Test
    void rejectsAvailableEngineResultWithUnavailableScoreBucket() {
        assertAvailableScoreBucketRejected(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void rejectsAvailableEngineResultWithNoneScoreBucket() {
        assertAvailableScoreBucketRejected(EngineIntelligenceScoreBucket.NONE);
    }

    @Test
    void rejectsOperationalStatusWithHighRiskLevel() {
        assertOperationalRiskRejected(FraudEngineStatus.SKIPPED, RiskLevel.HIGH);
    }

    @Test
    void errorMessageIsBounded() {
        assertThatThrownBy(() -> engine(FraudEngineStatus.TIMEOUT, RiskLevel.LOW, EngineIntelligenceScoreBucket.UNAVAILABLE))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_OPERATIONAL_STATUS_RISK_LEVEL_INVALID")
                .message()
                .doesNotContain("TIMEOUT", "LOW");
    }

    private void assertOperationalRiskRejected(FraudEngineStatus status, RiskLevel riskLevel) {
        assertThatThrownBy(() -> engine(status, riskLevel, EngineIntelligenceScoreBucket.UNAVAILABLE))
                .hasMessage("ENGINE_INTELLIGENCE_OPERATIONAL_STATUS_RISK_LEVEL_INVALID");
    }

    private void assertAvailableScoreBucketRejected(EngineIntelligenceScoreBucket scoreBucket) {
        assertThatThrownBy(() -> engine(FraudEngineStatus.AVAILABLE, RiskLevel.HIGH, scoreBucket))
                .hasMessage("ENGINE_INTELLIGENCE_AVAILABLE_STATUS_SCORE_BUCKET_INVALID");
    }

    private EngineIntelligenceEngineResult engine(
            FraudEngineStatus status,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket
    ) {
        return new EngineIntelligenceEngineResult(
                "rules.primary",
                FraudEngineType.RULES,
                status,
                riskLevel,
                scoreBucket,
                List.of("HIGH_VELOCITY")
        );
    }
}
