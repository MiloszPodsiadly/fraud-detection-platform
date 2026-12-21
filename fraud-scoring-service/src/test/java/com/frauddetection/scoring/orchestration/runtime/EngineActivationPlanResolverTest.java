package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineActivationPlanResolverTest {
    private static final Instant NOW = Instant.parse("2026-12-21T12:00:00Z");
    private final EngineActivationPlanResolver resolver = new EngineActivationPlanResolver();

    @Test
    void deniesCompleteLocalSimulationPlanWithoutOwnerVerifiedFixture() {
        EngineActivationPlan plan = simulationPlan();

        EngineActivationPlanResolver.Resolution resolution =
                resolver.resolve(plan, plan.executionBinding(), null, NOW);

        assertDenied(resolution, EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
    }

    @Test
    void deniesCurrentExecutionBindingMismatchBeforeLookingForAuthority() {
        EngineActivationPlan plan = simulationPlan();
        EngineActivationPlan.ExecutionBinding wrongCurrentExecution = new EngineActivationPlan.ExecutionBinding(
                plan.engineId(), plan.engineType(),
                new EngineActivationPlan.Scope("institution-a", "source-b", "epoch-1",
                        EngineActivationPlan.Environment.LOCAL_SIMULATION),
                plan.purpose(), plan.informationTimeBasis(), plan.engineIdentity(), plan.policyEvidence(),
                plan.resourceRequirements());

        assertDenied(resolver.resolve(plan, wrongCurrentExecution, null, NOW),
                EngineActivationPlanResolver.DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);
    }

    @Test
    void requiresCanonicalEngineIdentityAndSupportedResourceBudget() {
        EngineActivationPlan plan = simulationPlan();

        assertThatThrownBy(() -> new EngineActivationPlan(
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineType.MERCHANT_RISK,
                plan.scope(), plan.purpose(), plan.informationTimeBasis(), plan.engineIdentity(),
                plan.policyEvidence(), plan.approvalReference(), plan.validFrom(), plan.validUntil(),
                plan.permittedInfluence(), plan.resourceRequirements()))
                .hasMessage("ACTIVATION_ENGINE_IDENTITY_INVALID");
        assertThatThrownBy(() -> new EngineActivationPlan.ResourceRequirements(
                Duration.ofSeconds(2), Duration.ofMillis(500), 3, 1))
                .hasMessage("ACTIVATION_RESOURCE_REQUIREMENTS_UNSUPPORTED");
    }

    @Test
    void diagnosticPlanCannotCarryNumericalScoreInfluenceAndPlanIsImmutable() {
        EngineActivationPlan plan = simulationPlan();
        Set<EngineActivationPlan.PermittedInfluence> mutableInfluence =
                EnumSet.of(EngineActivationPlan.PermittedInfluence.DIAGNOSTIC_OUTPUT);
        EngineActivationPlan diagnostic = new EngineActivationPlan(
                plan.engineId(), plan.engineType(), plan.scope(), EngineActivationPlan.ExecutionPurpose.DIAGNOSTIC,
                plan.informationTimeBasis(), plan.engineIdentity(), plan.policyEvidence(), plan.approvalReference(),
                plan.validFrom(), plan.validUntil(), mutableInfluence, plan.resourceRequirements());

        mutableInfluence.clear();

        assertThat(diagnostic.permittedInfluence())
                .containsExactly(EngineActivationPlan.PermittedInfluence.DIAGNOSTIC_OUTPUT);
        assertThatThrownBy(() -> new EngineActivationPlan(
                plan.engineId(), plan.engineType(), plan.scope(), EngineActivationPlan.ExecutionPurpose.DIAGNOSTIC,
                plan.informationTimeBasis(), plan.engineIdentity(), plan.policyEvidence(), plan.approvalReference(),
                plan.validFrom(), plan.validUntil(),
                EnumSet.of(EngineActivationPlan.PermittedInfluence.DIAGNOSTIC_OUTPUT,
                        EngineActivationPlan.PermittedInfluence.PRIMARY_SCORE),
                plan.resourceRequirements()))
                .hasMessage("ACTIVATION_DIAGNOSTIC_SCORE_INFLUENCE_FORBIDDEN");
    }

    private static void assertDenied(
            EngineActivationPlanResolver.Resolution resolution,
            EngineActivationPlanResolver.DenialReason expectedReason
    ) {
        assertThat(resolution.eligible()).isFalse();
        assertThat(resolution.effectivePlan()).isEmpty();
        assertThat(resolution.denialReason()).isEqualTo(expectedReason);
    }

    private static EngineActivationPlan simulationPlan() {
        return new EngineActivationPlan(
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineType.DEVICE_RISK,
                new EngineActivationPlan.Scope("institution-a", "source-a", "epoch-1",
                        EngineActivationPlan.Environment.LOCAL_SIMULATION),
                EngineActivationPlan.ExecutionPurpose.DIAGNOSTIC,
                EngineActivationPlan.InformationTimeBasis.PRE_SCORE_SNAPSHOT,
                new EngineActivationPlan.EngineIdentity("build-7", "artifact-a", "features-a"),
                new EngineActivationPlan.PolicyEvidence("policy-a", "revision-2", "evaluator-a", "revision-3",
                        "snapshot-a"),
                "approval-a",
                NOW.minusSeconds(30),
                NOW.plusSeconds(30),
                EnumSet.of(EngineActivationPlan.PermittedInfluence.DIAGNOSTIC_OUTPUT),
                new EngineActivationPlan.ResourceRequirements(Duration.ofSeconds(2), Duration.ofMillis(500), 1, 1)
        );
    }
}
