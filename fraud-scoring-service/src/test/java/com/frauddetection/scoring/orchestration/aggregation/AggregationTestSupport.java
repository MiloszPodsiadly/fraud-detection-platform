package com.frauddetection.scoring.orchestration.aggregation;

import com.frauddetection.common.events.engine.FraudEngineConfidence;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineContribution;
import com.frauddetection.common.events.engine.FraudEngineEvidence;
import com.frauddetection.common.events.engine.FraudEngineResult;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.scoring.orchestration.FraudScoringOrchestrationResult;
import com.frauddetection.scoring.orchestration.FraudScoringOrchestrationStatus;

import java.time.Instant;
import java.util.List;

final class AggregationTestSupport {
    static final Instant GENERATED_AT = Instant.parse("2026-05-31T10:00:00Z");
    static final Instant SOURCE_INFERENCE_AT = Instant.parse("2026-05-31T09:59:58Z");

    private AggregationTestSupport() {
    }

    static NormalizedFraudEngineResult normalized(
            String engineId,
            FraudEngineStatus status,
            Double score,
            RiskLevel riskLevel,
            String... reasonCodes
    ) {
        return new NormalizedFraudEngineResult(
                engineId,
                engineType(engineId),
                status,
                score,
                riskLevel,
                confidenceFor(engineType(engineId), status),
                List.of(reasonCodes),
                List.of(),
                List.of(),
                0L,
                modelIdentity(engineType(engineId), status),
                isAvailableMl(engineType(engineId), status) ? "a".repeat(64) : null,
                isAvailableMl(engineType(engineId), status) ? SOURCE_INFERENCE_AT : null
        );
    }

    static FraudEngineResult raw(
            String engineId,
            FraudEngineStatus status,
            Double score,
            RiskLevel riskLevel,
            List<String> reasonCodes,
            List<FraudEngineContribution> contributions,
            List<FraudEngineEvidence> evidence
    ) {
        return raw(engineId, engineType(engineId), status, score, riskLevel, reasonCodes, contributions, evidence);
    }

    static FraudEngineResult raw(
            String engineId,
            FraudEngineType engineType,
            FraudEngineStatus status,
            Double score,
            RiskLevel riskLevel,
            List<String> reasonCodes,
            List<FraudEngineContribution> contributions,
            List<FraudEngineEvidence> evidence
    ) {
        return new FraudEngineResult(
                engineId,
                engineType,
                engineId.equals("ml.python.primary") ? "python" : "java",
                status,
                score,
                riskLevel,
                confidenceFor(engineType, status),
                reasonCodes,
                contributions,
                evidence,
                0L,
                modelName(engineType, status),
                modelVersion(engineType, status),
                featureContractVersion(engineType, status),
                status == FraudEngineStatus.AVAILABLE ? null
                        : reasonCodes.isEmpty() ? "ENGINE_NOT_EVALUATED" : reasonCodes.getFirst(),
                GENERATED_AT,
                isAvailableMl(engineType, status) ? SOURCE_INFERENCE_AT : null,
                isAvailableMl(engineType, status) ? "a".repeat(64) : null
        );
    }

    static FraudEngineResult available(String engineId, double score, RiskLevel riskLevel, String... reasonCodes) {
        return raw(engineId, FraudEngineStatus.AVAILABLE, score, riskLevel, List.of(reasonCodes), List.of(), List.of());
    }

    static FraudEngineResult unavailable(String engineId, FraudEngineStatus status, String reasonCode) {
        return raw(engineId, status, null, null,
                status == FraudEngineStatus.SKIPPED ? List.of() : List.of(reasonCode), List.of(), List.of());
    }

    static FraudScoringOrchestrationResult orchestration(FraudEngineResult... results) {
        return new FraudScoringOrchestrationResult(
                FraudScoringOrchestrationStatus.COMPLETE,
                List.of(results),
                FraudEngineIdentityContract.engineOrder().stream()
                        .filter(engineId -> java.util.Arrays.stream(results)
                                .anyMatch(result -> engineId.equals(result.engineId())))
                        .toList(),
                List.of(),
                GENERATED_AT
        );
    }

    private static FraudEngineType engineType(String engineId) {
        return switch (engineId) {
            case "rules.primary" -> FraudEngineType.RULES;
            case "ml.python.primary" -> FraudEngineType.ML_MODEL;
            case "velocity.primary" -> FraudEngineType.VELOCITY;
            case "device.primary" -> FraudEngineType.DEVICE_RISK;
            default -> FraudEngineType.ML_MODEL;
        };
    }

    private static FraudEngineConfidence confidenceFor(FraudEngineType engineType, FraudEngineStatus status) {
        if (status != FraudEngineStatus.AVAILABLE
                || engineType == FraudEngineType.VELOCITY || engineType == FraudEngineType.DEVICE_RISK) {
            return FraudEngineConfidence.UNKNOWN;
        }
        return FraudEngineConfidence.MEDIUM;
    }

    private static String modelName(FraudEngineType engineType, FraudEngineStatus status) {
        return isAvailableMl(engineType, status) ? "python-logistic-fraud-model" : null;
    }

    private static String modelVersion(FraudEngineType engineType, FraudEngineStatus status) {
        return isAvailableMl(engineType, status) ? "2026-05-30.v1" : null;
    }

    private static String featureContractVersion(FraudEngineType engineType, FraudEngineStatus status) {
        return isAvailableMl(engineType, status) ? "2026-05-30.feature-contract.v1" : null;
    }

    private static boolean isAvailableMl(FraudEngineType engineType, FraudEngineStatus status) {
        return engineType == FraudEngineType.ML_MODEL && status == FraudEngineStatus.AVAILABLE;
    }

    private static MlModelIdentity modelIdentity(FraudEngineType engineType, FraudEngineStatus status) {
        return isAvailableMl(engineType, status)
                ? new MlModelIdentity(
                        modelName(engineType, status),
                        modelVersion(engineType, status),
                        featureContractVersion(engineType, status)
                )
                : null;
    }
}
