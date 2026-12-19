package com.frauddetection.scoring.orchestration;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceReasonCodePolicy;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;
import com.frauddetection.common.events.reason.ReasonCode;
import com.frauddetection.common.events.device.policy.DeviceRiskSignalReasonCode;
import com.frauddetection.scoring.orchestration.aggregation.FraudEngineAggregationPolicy;
import com.frauddetection.scoring.orchestration.aggregation.FraudEngineAggregationService;
import com.frauddetection.scoring.orchestration.aggregation.PublicEngineIntelligenceMapper;
import com.frauddetection.scoring.engine.ml.PythonMlSignalReasonCode;
import com.frauddetection.scoring.engine.rules.RuleBasedSignalReasonCode;
import com.frauddetection.scoring.engine.velocity.VelocitySignalReasonCode;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.context;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.throwingMlEngine;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.throwingRuleEngine;

class FraudEngineReasonCodeOwnershipProducerTest {

    @Test
    void actualProducerReasonCodesAreAllowedForTheirEmittingEngine() {
        assertOwnedBy(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID, Stream.concat(
                Arrays.stream(RuleBasedSignalReasonCode.values()).map(RuleBasedSignalReasonCode::wireValue),
                Stream.of(
                        ReasonCode.DEVICE_NOVELTY,
                        ReasonCode.COUNTRY_MISMATCH,
                        ReasonCode.PROXY_OR_VPN,
                        ReasonCode.MERCHANT_CONCENTRATION,
                        ReasonCode.HIGH_VELOCITY,
                        ReasonCode.HIGH_AMOUNT_ACTIVITY,
                        ReasonCode.RAPID_PLN_20K_BURST,
                        ReasonCode.HIGH_TRANSACTION_AMOUNT
                ).map(ReasonCode::wireValue)
        ));

        assertOwnedBy(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, Stream.concat(
                Arrays.stream(PythonMlSignalReasonCode.values()).map(PythonMlSignalReasonCode::wireValue),
                Stream.of(
                        // Keep aligned with ml-inference-service/app/inference/model_runtime.py.
                        "RECENT_TRANSACTION_SPIKE",
                        "RECENT_AMOUNT_ACCUMULATION",
                        "TRANSACTION_VELOCITY",
                        "MERCHANT_CONCENTRATION",
                        "DEVICE_NOVELTY",
                        "COUNTRY_MISMATCH",
                        "PROXY_OR_VPN",
                        "MODEL_HIGH_RISK",
                        "RAPID_PLN_20K_BURST"
                )
        ));

        assertOwnedBy(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, Stream.concat(
                Arrays.stream(VelocitySignalReasonCode.values()).map(VelocitySignalReasonCode::wireValue),
                Stream.of(
                        ReasonCode.RAPID_PLN_20K_BURST,
                        ReasonCode.TRANSACTION_VELOCITY,
                        ReasonCode.RECENT_AMOUNT_ACCUMULATION
                ).map(ReasonCode::wireValue)
        ));

        assertOwnedBy(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                Arrays.stream(DeviceRiskSignalReasonCode.values()).map(DeviceRiskSignalReasonCode::wireValue));

        // EngineIntelligenceRuntimeConfig registers Rules and ML, and may register Velocity.
        // Device enum ownership stays covered above, but Device is currently absent at runtime;
        // Merchant and Graph are catalog candidates only.
        List<String> runtimeEmitterIds = List.of("rules.primary", "ml.python.primary", "velocity.primary");
        for (OrchestrationFailureReasonCode reasonCode : OrchestrationFailureReasonCode.values()) {
            for (String engineId : runtimeEmitterIds) {
                assertThat(EngineIntelligenceReasonCodePolicy.isAllowedForEngine(engineId, reasonCode.wireValue()))
                        .as("%s is owned by active runtime emitter %s because the orchestrator publishes failures under the registered descriptor id",
                                reasonCode, engineId)
                        .isTrue();
            }
        }
    }

    @Test
    void orchestrationPublishesGenericFailureAndPublicMapperFailsClosedWithWarning() {
        FraudScoringOrchestrationResult result = new FraudScoringOrchestrator(new FraudSignalEngineRegistry(List.of(
                throwingRuleEngine(new IllegalStateException("private rule failure")),
                throwingMlEngine(new IllegalStateException("private model failure"))
        ))).evaluate(context());

        assertThat(result.registeredEngineIds()).containsExactly("rules.primary", "ml.python.primary");
        assertThat(result.engineResults()).extracting(engine -> engine.engineId())
                .containsExactly("rules.primary", "ml.python.primary");
        assertThat(result.engineResults()).allSatisfy(engine -> {
            assertThat(engine.reasonCodes()).containsExactly("ORCHESTRATOR_ENGINE_EXCEPTION");
            assertThat(EngineIntelligenceReasonCodePolicy.isAllowedForEngine(engine.engineId(),
                    engine.reasonCodes().getFirst()))
                    .as("the actual publication factory emits an owner-approved generic failure for %s", engine.engineId())
                    .isTrue();
        });

        var summary = new PublicEngineIntelligenceMapper().map(
                new FraudEngineAggregationService(FraudEngineAggregationPolicy.defaultInternalPolicy())
                        .aggregate(result)
        );
        // Ownership permits the reason for Rules and ML, but the public safety filter rejects
        // this token and its operational evidence because the text contains "exception". The
        // bounded warnings make the fail-closed omission visible rather than silently dropping it.
        assertThat(summary.engines().get(0).reasonCodes()).isEmpty();
        assertThat(summary.engines().get(1).reasonCodes()).isEmpty();
        assertThat(summary.diagnosticSignals()).isEmpty();
        assertThat(summary.warnings()).containsExactly(new EngineIntelligenceWarningSummary(
                EngineIntelligenceWarningCode.REASON_CODE_UNSUPPORTED_DROPPED,
                2
        ), new EngineIntelligenceWarningSummary(
                EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED,
                2
        ));
        assertThat(summary.engines()).extracting(engine -> engine.status())
                .containsExactly(FraudEngineStatus.DEGRADED, FraudEngineStatus.DEGRADED,
                        FraudEngineStatus.SKIPPED, FraudEngineStatus.SKIPPED,
                        FraudEngineStatus.SKIPPED, FraudEngineStatus.SKIPPED);
    }

    @Test
    void candidateOwnedReasonsPassWhileGenericAndForeignObservationReasonsFailClosed() {
        var merchantCandidate = new EngineIntelligenceEngineResult(
                "merchant.primary",
                FraudEngineType.MERCHANT_RISK,
                FraudEngineStatus.DEGRADED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW")
        );
        var graphCandidate = new EngineIntelligenceEngineResult(
                "graph.primary",
                FraudEngineType.GRAPH_RISK,
                FraudEngineStatus.DEGRADED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED", "GRAPH_SIGNAL_NOT_CALIBRATED")
        );
        assertThat(merchantCandidate.reasonCodes()).containsExactly("MERCHANT_FIRST_OBSERVED_IN_WINDOW");
        assertThat(graphCandidate.reasonCodes()).containsExactly(
                "GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED", "GRAPH_SIGNAL_NOT_CALIBRATED");

        assertCandidateRejects("merchant.primary", FraudEngineType.MERCHANT_RISK,
                "ORCHESTRATOR_ENGINE_EXCEPTION", "GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED");
        assertCandidateRejects("graph.primary", FraudEngineType.GRAPH_RISK,
                "ORCHESTRATOR_ENGINE_TIMEOUT", "MERCHANT_FIRST_OBSERVED_IN_WINDOW");
        assertThat(EngineIntelligenceReasonCodePolicy.isAllowedForEngine("merchant.primary", "HIGH_VELOCITY"))
                .as("Merchant cannot claim a Rules observation reason")
                .isFalse();
        assertThat(EngineIntelligenceReasonCodePolicy.isAllowedForEngine("graph.primary", "ML_MODEL_TIMEOUT"))
                .as("Graph cannot claim an ML observation reason")
                .isFalse();
    }

    private void assertOwnedBy(String engineId, Stream<String> emittedReasonCodes) {
        emittedReasonCodes.forEach(reasonCode -> assertThat(
                EngineIntelligenceReasonCodePolicy.isAllowedForEngine(engineId, reasonCode)
        ).as("%s is allowed for its producer %s", reasonCode, engineId).isTrue());
    }

    private void assertCandidateRejects(
            String engineId,
            FraudEngineType engineType,
            String genericReason,
            String foreignCandidateReason
    ) {
        for (String rejectedReason : Set.of(genericReason, foreignCandidateReason)) {
            assertThat(EngineIntelligenceReasonCodePolicy.isAllowedForEngine(engineId, rejectedReason))
                    .as("inactive candidate %s does not own generic or foreign reason %s", engineId, rejectedReason)
                    .isFalse();
            assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                    engineId,
                    engineType,
                    FraudEngineStatus.DEGRADED,
                    null,
                    EngineIntelligenceScoreBucket.UNAVAILABLE,
                    List.of(rejectedReason)
            )).hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        }
    }
}
