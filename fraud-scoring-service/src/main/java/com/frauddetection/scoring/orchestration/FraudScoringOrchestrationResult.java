package com.frauddetection.scoring.orchestration;

import com.frauddetection.common.events.engine.FraudEngineResult;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

public record FraudScoringOrchestrationResult(
        FraudScoringOrchestrationStatus status,
        List<FraudEngineResult> engineResults,
        List<String> registeredEngineIds,
        List<FraudScoringExecutionWarning> executionWarnings,
        Instant generatedAt
) {
    public FraudScoringOrchestrationResult {
        Objects.requireNonNull(status, "status is required");
        Objects.requireNonNull(engineResults, "engineResults is required");
        Objects.requireNonNull(generatedAt, "generatedAt is required");
        for (FraudEngineResult engineResult : engineResults) {
            Objects.requireNonNull(engineResult, "engineResults must not contain null entries");
        }
        engineResults = List.copyOf(engineResults);
        Objects.requireNonNull(registeredEngineIds, "registeredEngineIds is required");
        for (String engineId : registeredEngineIds) {
            Objects.requireNonNull(engineId, "registeredEngineIds must not contain null entries");
            if (!FraudEngineIdentityContract.isKnownEngineId(engineId)) {
                throw new IllegalArgumentException("FRAUD_SCORING_REGISTERED_ENGINE_UNKNOWN");
            }
        }
        if (registeredEngineIds.stream().distinct().count() != registeredEngineIds.size()) {
            throw new IllegalArgumentException("FRAUD_SCORING_REGISTERED_ENGINE_DUPLICATE");
        }
        registeredEngineIds = List.copyOf(registeredEngineIds);
        executionWarnings = copyWarnings(executionWarnings);
    }

    private static List<FraudScoringExecutionWarning> copyWarnings(List<FraudScoringExecutionWarning> source) {
        if (source == null) {
            return List.of();
        }
        for (FraudScoringExecutionWarning warning : source) {
            Objects.requireNonNull(warning, "executionWarnings must not contain null entries");
        }
        return List.copyOf(source);
    }
}
