package com.frauddetection.scoring.mapper;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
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
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class ProducerEngineIntelligenceBaseEventStabilityTest {

    private static final Instant GENERATED_AT = Instant.parse("2026-05-31T10:00:00Z");

    @Test
    void enabledDiagnosticsPreserveBaselineDecisionFieldsAndDeclareEvidenceOutcome() {
        var mapper = new TransactionScoredEventMapper();
        var request = FraudScoringRequest.from(TransactionFixtures.enrichedTransaction().build());
        var result = scoreResult();
        TransactionScoredEvent disabledEvent = mapper.toEvent(
                request, result, Optional.empty(),
                MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED, null
        );
        TransactionScoredEvent enabledEvent = mapper.toEvent(
                request, result, Optional.of(summary()),
                MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE, null
        );

        assertThat(reviewedBaselineDecisionFields(enabledEvent))
                .isEqualTo(reviewedBaselineDecisionFields(disabledEvent));
        assertThat(disabledEvent.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED);
        assertThat(enabledEvent.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE);
    }

    private ObjectNode reviewedBaselineDecisionFields(Object event) {
        ObjectNode json = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build().valueToTree(event);
        json.remove("eventId");
        json.remove("createdAt");
        json.remove("engineIntelligence");
        json.remove("mlPredictionEvidenceOmissionReason");
        return json;
    }

    private FraudScoreResult scoreResult() {
        return new FraudScoreResult(
                0.91d,
                RiskLevel.CRITICAL,
                "RULE_BASED",
                "rule-based-engine",
                "v1",
                GENERATED_AT,
                List.of("HIGH_VELOCITY"),
                Map.of("finalScore", 0.91d),
                Map.of("transactionAmount", 100.0d),
                Map.of(),
                true
        );
    }

    private EngineIntelligenceSummary summary() {
        return new EngineIntelligenceSummary(
                GENERATED_AT,
                com.frauddetection.scoring.EngineIntelligenceTestSupport.completeWithNotEvaluatedSlots(List.of(
                        new EngineIntelligenceEngineResult(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        new EngineIntelligenceEngineResult(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.TIMEOUT,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("ML_MODEL_TIMEOUT")
                        )
                )),
                new EngineIntelligenceComparison(
                        EngineIntelligenceComparisonType.RULES_VS_ML,
                        List.of("rules.primary", "ml.python.primary"),
                        EngineIntelligenceAgreementStatus.PARTIAL,
                        EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                        EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
                ),
                List.of(),
                List.of()
        );
    }
}
