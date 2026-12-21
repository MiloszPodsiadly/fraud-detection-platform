package com.frauddetection.scoring.orchestration;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.scoring.engine.FraudEngineDescriptor;
import com.frauddetection.scoring.engine.FraudSignalEngine;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.availableResult;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.context;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.mlDescriptor;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.mlEngine;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.ruleDescriptor;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.ruleEngine;
import static com.frauddetection.scoring.orchestration.FraudScoringOrchestratorTestSupport.unavailableResult;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FraudScoringOrchestratorRegistryBoundaryTest {

    @Test
    void missingMlRegistrationIsDifferentFromMlUnavailable() {
        assertThatThrownBy(() -> new FraudSignalEngineRegistry(List.of(
                ruleEngine(availableResult(ruleDescriptor(), 0.82d, RiskLevel.HIGH))
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_REGISTRY_EXPECTED_ENGINE_MISSING");

        FraudScoringOrchestrationResult result = new FraudScoringOrchestrator(new FraudSignalEngineRegistry(List.of(
                ruleEngine(availableResult(ruleDescriptor(), 0.82d, RiskLevel.HIGH)),
                mlEngine(unavailableResult(mlDescriptor()))
        ))).evaluate(context());

        assertThat(result.status()).isEqualTo(FraudScoringOrchestrationStatus.PARTIAL);
        assertThat(result.engineResults().get(1).status()).isEqualTo(FraudEngineStatus.UNAVAILABLE);
    }

    @Test
    void missingRulesRegistrationIsConstructionFailure() {
        assertThatThrownBy(() -> new FraudSignalEngineRegistry(List.of(
                mlEngine(unavailableResult(mlDescriptor()))
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_REGISTRY_REQUIRED_ENGINE_MISSING");
    }

    @Test
    void oneRegistryAndCompletePolicyComposeAllCanonicalSlotsWithoutCallingCandidates() {
        List<FraudScoringOrchestratorTestSupport.FakeFraudSignalEngine> testDoubles = new ArrayList<>();
        List<FraudSignalEngine> registeredEngines = new ArrayList<>();
        for (String engineId : FraudEngineIdentityContract.engineOrder()) {
            FraudEngineType engineType = FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow();
            FraudEngineDescriptor descriptor = new FraudEngineDescriptor(
                    engineId,
                    engineType,
                    engineType == FraudEngineType.ML_MODEL ? "python" : "java",
                    "fixture-v1",
                    FraudEngineIdentityContract.isRequiredScoringExecutionEngineId(engineId)
            );
            FraudScoringOrchestratorTestSupport.FakeFraudSignalEngine testDouble =
                    new FraudScoringOrchestratorTestSupport.FakeFraudSignalEngine(descriptor, ignored -> null);
            testDoubles.add(testDouble);
            registeredEngines.add(testDouble);
        }

        FraudSignalEngineRegistry registry = new FraudSignalEngineRegistry(registeredEngines);
        try (FraudScoringOrchestrator ignored = new FraudScoringOrchestrator(registry)) {
            assertThat(registry.orderedEngines())
                    .extracting(engine -> engine.descriptor().engineId())
                    .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
        }

        assertThat(testDoubles).allSatisfy(engine -> assertThat(engine.calls()).isEmpty());
    }

    @Test
    void eachOptionalCandidateMustStayOptionalInRegistryMetadata() {
        for (String engineId : FraudEngineIdentityContract.engineOrder().stream()
                .filter(FraudEngineIdentityContract::isOptionalCandidateEngineId)
                .toList()) {
            FraudEngineType engineType = FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow();
            FraudEngineDescriptor requiredCandidate = new FraudEngineDescriptor(
                    engineId, engineType, "java", "fixture-v1", true);

            assertThatThrownBy(() -> new FraudSignalEngineRegistry(List.of(
                    ruleEngine(availableResult(ruleDescriptor(), 0.82d, RiskLevel.HIGH)),
                    mlEngine(unavailableResult(mlDescriptor())),
                    new FraudScoringOrchestratorTestSupport.FakeFraudSignalEngine(requiredCandidate, ignored -> null)
            )))
                    .as(engineId)
                    .hasMessage("ENGINE_REGISTRY_OPTIONAL_ENGINE_REQUIRED");
        }
    }
}
