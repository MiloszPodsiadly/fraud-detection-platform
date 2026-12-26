package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FraudEngineExecutionPolicyTest {

    @Test
    void enginePolicyRequiresBoundedIdAndDeadline() {
        assertThatThrownBy(() -> new FraudEngineExecutionPolicy(null, Duration.ofMillis(1), true))
                .isInstanceOf(NullPointerException.class)
                .hasMessage("engineId is required");
        assertThatThrownBy(() -> new FraudEngineExecutionPolicy("INVALID ID", Duration.ofMillis(1), true))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("engineId must be bounded");
        assertThatThrownBy(() -> new FraudEngineExecutionPolicy("rules.primary", null, true))
                .isInstanceOf(NullPointerException.class)
                .hasMessage("deadline is required");
        assertThatThrownBy(() -> new FraudEngineExecutionPolicy("rules.primary", Duration.ZERO, true))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("deadline must be positive");
        assertThatThrownBy(() -> new FraudEngineExecutionPolicy("rules.primary", Duration.ofSeconds(6), true))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("deadline exceeds bounded maximum");
    }

    @Test
    void orchestratorPolicyDefensivelyCopiesEntries() {
        List<FraudEngineExecutionPolicy> entries = new ArrayList<>(defaultEntries());
        FraudScoringOrchestratorExecutionPolicy policy = new FraudScoringOrchestratorExecutionPolicy(entries);

        entries.clear();

        assertThat(policy.enginePolicies()).hasSize(FraudEngineIdentityContract.engineOrder().size());
        assertThatThrownBy(() -> policy.enginePolicies().clear())
                .isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void orchestratorPolicyRejectsNullDuplicateAndMissingEntries() {
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(null))
                .isInstanceOf(NullPointerException.class)
                .hasMessage("enginePolicies is required");
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(Arrays.asList(
                defaultEntries().get(0),
                null,
                defaultEntries().get(1)
        )))
                .isInstanceOf(NullPointerException.class)
                .hasMessage("enginePolicies must not contain null entries");
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(List.of(
                defaultEntries().get(0),
                defaultEntries().get(0),
                defaultEntries().get(1)
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_EXECUTION_POLICY_DUPLICATE_ENGINE_ID");
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(List.of(defaultEntries().get(0))))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_EXECUTION_POLICY_COMPLETE_INVENTORY_REQUIRED");
    }

    @Test
    void orchestratorPolicyRejectsUnknownEnginePolicyEntry() {
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(List.of(
                defaultEntries().get(0),
                defaultEntries().get(1),
                new FraudEngineExecutionPolicy("merchant.experimental.raw", Duration.ofMillis(10), false)
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_EXECUTION_POLICY_UNKNOWN_ENGINE_ID")
                .hasMessageNotContaining("merchant")
                .hasMessageNotContaining("experimental")
                .hasMessageNotContaining("raw");
    }

    @Test
    void orchestratorPolicyRequiresBoundedPositiveOverallDeadline() {
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(defaultEntries(), null))
                .isInstanceOf(NullPointerException.class)
                .hasMessage("overallDeadline is required");
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(defaultEntries(), Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("overallDeadline must be positive");
        assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(defaultEntries(), Duration.ofSeconds(11)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("overallDeadline exceeds bounded maximum");
    }

    @Test
    void remainingOverallBudgetNeverResetsAndFailsClosedOnBackwardTicker() {
        FraudScoringOrchestratorExecutionPolicy policy =
                new FraudScoringOrchestratorExecutionPolicy(defaultEntries(), Duration.ofMillis(60));

        assertThat(policy.remainingOverallBudget(1_000L, 1_000L)).isEqualTo(Duration.ofMillis(60));
        assertThat(policy.remainingOverallBudget(1_000L, 50_001_000L)).isEqualTo(Duration.ofMillis(10));
        assertThat(policy.remainingOverallBudget(1_000L, 60_001_000L)).isZero();
        assertThat(policy.remainingOverallBudget(1_000L, 999L)).isZero();
    }

    @Test
    void allFourCandidatePoliciesMustRemainOptional() {
        for (String engineId : FraudEngineIdentityContract.engineOrder().stream()
                .filter(FraudEngineIdentityContract::isOptionalCandidateEngineId)
                .toList()) {
            List<FraudEngineExecutionPolicy> entries = new ArrayList<>(defaultEntries());
            int index = FraudEngineIdentityContract.orderOf(engineId);
            FraudEngineExecutionPolicy current = entries.get(index);
            entries.set(index, new FraudEngineExecutionPolicy(engineId, current.deadline(), true));

            assertThatThrownBy(() -> new FraudScoringOrchestratorExecutionPolicy(entries))
                    .as(engineId)
                    .hasMessage("ENGINE_EXECUTION_POLICY_OPTIONAL_ENGINE_REQUIRED");
        }
    }

    @Test
    void orchestratorPolicyAcceptsOnlyKnownEnginePolicies() {
        FraudScoringOrchestratorExecutionPolicy policy =
                new FraudScoringOrchestratorExecutionPolicy(defaultEntries());

        assertThat(policy.enginePolicies())
                .extracting(FraudEngineExecutionPolicy::engineId)
                .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
    }

    @Test
    void lookupFailsFastWithoutExposingRequestedValue() {
        FraudScoringOrchestratorExecutionPolicy policy =
                FraudScoringOrchestratorExecutionPolicy.defaultInternalPolicy();

        assertThatThrownBy(() -> policy.policyFor("unknown.raw.value"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_EXECUTION_POLICY_MISSING")
                .hasMessageNotContaining("unknown.raw.value");
    }

    @Test
    void defaultPolicyUsesExplicitRequiredMetadataAndLargerMlDeadline() {
        FraudScoringOrchestratorExecutionPolicy policy =
                FraudScoringOrchestratorExecutionPolicy.defaultInternalPolicy();

        FraudEngineExecutionPolicy rules = policy.policyFor(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID);
        FraudEngineExecutionPolicy ml = policy.policyFor(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID);
        FraudEngineExecutionPolicy velocity = policy.policyFor(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        FraudEngineExecutionPolicy device = policy.policyFor(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        FraudEngineExecutionPolicy merchant = policy.policyFor(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID);
        FraudEngineExecutionPolicy graph = policy.policyFor(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID);

        assertThat(rules.required()).isTrue();
        assertThat(ml.required()).isFalse();
        assertThat(velocity.required()).isFalse();
        assertThat(device.required()).isFalse();
        assertThat(merchant.required()).isFalse();
        assertThat(graph.required()).isFalse();
        assertThat(ml.deadline()).isGreaterThan(rules.deadline());
        assertThat(velocity.deadline()).isEqualTo(rules.deadline());
        assertThat(device.deadline()).isEqualTo(rules.deadline());
        assertThat(merchant.deadline()).isEqualTo(rules.deadline());
        assertThat(graph.deadline()).isEqualTo(rules.deadline());
    }

    private List<FraudEngineExecutionPolicy> defaultEntries() {
        return FraudScoringOrchestratorExecutionPolicy.defaultInternalPolicy().enginePolicies();
    }
}
