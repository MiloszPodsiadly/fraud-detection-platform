package com.frauddetection.alert.consumer;

import com.frauddetection.alert.mapper.ScoredTransactionDocumentMapper;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class AlertServiceEngineIntelligencePayloadToleranceTest {

    private static final int SAFE_FIXTURE_THRESHOLD_BYTES = 8 * 1024;
    private final ScoredTransactionDocumentMapper mapper = new ScoredTransactionDocumentMapper();

    @Test
    void alertServiceToleratesFullBoundedPayloadWithoutProjectionExpansion() {
        String fixture = AlertServiceTransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson();
        TransactionScoredEvent full = AlertServiceTransactionScoredEventFixtureLoader.fullBoundedEngineIntelligence();

        assertThat(fixture.getBytes(java.nio.charset.StandardCharsets.UTF_8)).hasSizeLessThan(SAFE_FIXTURE_THRESHOLD_BYTES);
        assertThat(full.engineIntelligence()).isNotNull();
        AlertServiceBaselineProjectionAssertions.assertBaselineDecisionFieldsUnaffected(
                mapper,
                full,
                MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE
        );
        assertThat(full.engineIntelligence().toString())
                .doesNotContainIgnoringCase("rawPayload", "rawEvidence", "finalDecision", "recommendedAction");
    }

    @Test
    void fullBoundedFixtureRespectsPublicContractSemanticLimits() {
        EngineIntelligenceSummary engineIntelligence =
                AlertServiceTransactionScoredEventFixtureLoader.fullBoundedEngineIntelligence().engineIntelligence();
        var engines = engineIntelligence.engines();

        assertThat(engines).hasSize(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES);
        assertThat(engines)
                .extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
        assertThat(engines).allSatisfy(engine -> assertThat(engine.engineType())
                .isEqualTo(FraudEngineIdentityContract.expectedTypeFor(engine.engineId()).orElseThrow()));
        assertThat(engines).extracting(EngineIntelligenceEngineResult::status).containsExactly(
                FraudEngineStatus.AVAILABLE,
                FraudEngineStatus.TIMEOUT,
                FraudEngineStatus.SKIPPED,
                FraudEngineStatus.SKIPPED,
                FraudEngineStatus.SKIPPED,
                FraudEngineStatus.SKIPPED
        );
        assertThat(engines.get(0)).satisfies(rules -> {
            assertThat(rules.engineType()).isEqualTo(FraudEngineType.RULES);
            assertThat(rules.riskLevel()).isEqualTo(RiskLevel.HIGH);
            assertThat(rules.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.HIGH);
            assertThat(rules.reasonCodes()).containsExactly("HIGH_VELOCITY", "DEVICE_NOVELTY");
        });
        assertThat(engines.get(1)).satisfies(ml -> {
            assertThat(ml.engineType()).isEqualTo(FraudEngineType.ML_MODEL);
            assertThat(ml.riskLevel()).isNull();
            assertThat(ml.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
            assertThat(ml.reasonCodes()).containsExactly("ML_MODEL_TIMEOUT");
        });
        assertThat(engines.subList(2, engines.size())).allSatisfy(optional -> {
            assertThat(optional.status()).isEqualTo(FraudEngineStatus.SKIPPED);
            assertThat(optional.riskLevel()).isNull();
            assertThat(optional.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
            assertThat(optional.reasonCodes()).isEmpty();
            assertThat(optional.modelIdentity()).isNull();
        });
        assertThat(engineIntelligence.diagnosticSignals()).hasSizeLessThanOrEqualTo(5);
        assertThat(engineIntelligence.warnings()).hasSizeLessThanOrEqualTo(10);
        assertThat(engines).allSatisfy(engine -> {
            assertThat(engine.reasonCodes()).hasSizeLessThanOrEqualTo(5);
            if (engine.status() != FraudEngineStatus.AVAILABLE) {
                assertThat(engine.riskLevel()).isNull();
            }
        });
        assertThat(engineIntelligence.diagnosticSignals())
                .filteredOn(signal -> signal.engineStatus() != FraudEngineStatus.AVAILABLE)
                .allSatisfy(signal -> assertThat(signal.riskLevel()).isNull());
        assertThat(engineIntelligence.diagnosticSignals())
                .filteredOn(signal -> signal.signalCategory() == EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL)
                .allSatisfy(signal -> {
                    assertThat(signal.riskLevel()).isNull();
                    assertThat(signal.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
                });
    }
}
