package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;

import java.time.Duration;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

public record FraudScoringOrchestratorExecutionPolicy(
        List<FraudEngineExecutionPolicy> enginePolicies,
        Duration overallDeadline
) {
    private static final Set<String> ALLOWED_ENGINE_IDS = Set.copyOf(FraudEngineIdentityContract.engineOrder());
    private static final Duration DEFAULT_OVERALL_DEADLINE = Duration.ofSeconds(2);
    private static final Duration MAX_OVERALL_DEADLINE = Duration.ofSeconds(10);

    public FraudScoringOrchestratorExecutionPolicy(List<FraudEngineExecutionPolicy> enginePolicies) {
        this(enginePolicies, DEFAULT_OVERALL_DEADLINE);
    }

    public FraudScoringOrchestratorExecutionPolicy {
        Objects.requireNonNull(enginePolicies, "enginePolicies is required");
        validateOverallDeadline(overallDeadline);
        Set<String> engineIds = new HashSet<>();
        for (FraudEngineExecutionPolicy policy : enginePolicies) {
            Objects.requireNonNull(policy, "enginePolicies must not contain null entries");
            if (!ALLOWED_ENGINE_IDS.contains(policy.engineId())) {
                throw new IllegalArgumentException("ENGINE_EXECUTION_POLICY_UNKNOWN_ENGINE_ID");
            }
            if (!engineIds.add(policy.engineId())) {
                throw new IllegalArgumentException("ENGINE_EXECUTION_POLICY_DUPLICATE_ENGINE_ID");
            }
        }
        if (engineIds.size() != ALLOWED_ENGINE_IDS.size()) {
            throw new IllegalArgumentException("ENGINE_EXECUTION_POLICY_COMPLETE_INVENTORY_REQUIRED");
        }
        for (FraudEngineExecutionPolicy policy : enginePolicies) {
            boolean requiredForScoring =
                    FraudEngineIdentityContract.isRequiredScoringExecutionEngineId(policy.engineId());
            if (policy.required() && !requiredForScoring) {
                throw new IllegalArgumentException("ENGINE_EXECUTION_POLICY_OPTIONAL_ENGINE_REQUIRED");
            }
            if (!policy.required() && requiredForScoring) {
                throw new IllegalArgumentException("ENGINE_EXECUTION_POLICY_REQUIRED_ENGINE_NOT_REQUIRED");
            }
        }
        enginePolicies = enginePolicies.stream()
                .sorted(Comparator.comparingInt(policy -> FraudEngineIdentityContract.orderOf(policy.engineId())))
                .toList();
    }

    public static FraudScoringOrchestratorExecutionPolicy defaultInternalPolicy() {
        return new FraudScoringOrchestratorExecutionPolicy(List.of(
                new FraudEngineExecutionPolicy(
                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        Duration.ofMillis(250),
                        true
                ),
                new FraudEngineExecutionPolicy(
                        FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        Duration.ofSeconds(1),
                        false
                ),
                new FraudEngineExecutionPolicy(
                        FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                        Duration.ofMillis(250),
                        false
                ),
                new FraudEngineExecutionPolicy(
                        FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                        Duration.ofMillis(250),
                        false
                ),
                new FraudEngineExecutionPolicy(
                        FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                        Duration.ofMillis(250),
                        false
                ),
                new FraudEngineExecutionPolicy(
                        FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID,
                        Duration.ofMillis(250),
                        false
                )
        ), DEFAULT_OVERALL_DEADLINE);
    }

    public FraudEngineExecutionPolicy policyFor(String engineId) {
        Objects.requireNonNull(engineId, "engineId is required");
        return enginePolicies.stream()
                .filter(policy -> policy.engineId().equals(engineId))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("ENGINE_EXECUTION_POLICY_MISSING"));
    }

    public Duration remainingOverallBudget(long startedAtNanos, long nowNanos) {
        long elapsedNanos = nowNanos - startedAtNanos;
        if (elapsedNanos < 0L) {
            return Duration.ZERO;
        }
        long overallBudgetNanos = overallDeadline.toNanos();
        if (elapsedNanos >= overallBudgetNanos) {
            return Duration.ZERO;
        }
        return Duration.ofNanos(overallBudgetNanos - elapsedNanos);
    }

    private static void validateOverallDeadline(Duration overallDeadline) {
        Objects.requireNonNull(overallDeadline, "overallDeadline is required");
        if (overallDeadline.isZero() || overallDeadline.isNegative()) {
            throw new IllegalArgumentException("overallDeadline must be positive");
        }
        if (overallDeadline.compareTo(MAX_OVERALL_DEADLINE) > 0) {
            throw new IllegalArgumentException("overallDeadline exceeds bounded maximum");
        }
    }
}
