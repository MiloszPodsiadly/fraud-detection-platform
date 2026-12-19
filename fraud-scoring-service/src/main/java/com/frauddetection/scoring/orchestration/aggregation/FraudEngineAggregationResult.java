package com.frauddetection.scoring.orchestration.aggregation;

import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineAgreementStatus;
import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineRiskMismatch;
import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineScoreDelta;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

public record FraudEngineAggregationResult(
        List<NormalizedFraudEngineResult> normalizedEngineResults,
        List<String> registeredEngineIds,
        FraudEngineAgreementStatus agreementStatus,
        FraudEngineScoreDelta scoreDelta,
        FraudEngineRiskMismatch riskMismatch,
        List<FraudEngineStrongestSignal> strongestSignals,
        List<FraudEngineAggregationWarning> warnings,
        Instant generatedAt
) {
    private static final int MAX_NORMALIZED_ENGINE_RESULTS = 16;
    private static final int MAX_STRONGEST_SIGNALS = 16;
    private static final int MAX_WARNINGS = 64;

    public FraudEngineAggregationResult {
        normalizedEngineResults = copy(normalizedEngineResults, "normalizedEngineResults");
        registeredEngineIds = copy(registeredEngineIds, "registeredEngineIds");
        if (registeredEngineIds.stream().anyMatch(id -> !FraudEngineIdentityContract.isKnownEngineId(id))) {
            throw new IllegalArgumentException("AGGREGATION_UNKNOWN_REGISTERED_ENGINE_ID");
        }
        if (registeredEngineIds.stream().distinct().count() != registeredEngineIds.size()) {
            throw new IllegalArgumentException("AGGREGATION_DUPLICATE_REGISTERED_ENGINE_ID");
        }
        if (!FraudEngineIdentityContract.engineOrder().containsAll(registeredEngineIds)
                || !registeredEngineIds.equals(registeredEngineIds.stream()
                .sorted(java.util.Comparator.comparingInt(FraudEngineIdentityContract::orderOf)).toList())) {
            throw new IllegalArgumentException("AGGREGATION_REGISTERED_ENGINE_ORDER_INVALID");
        }
        java.util.Set<String> registered = java.util.Set.copyOf(registeredEngineIds);
        java.util.Set<String> normalizedIds = new java.util.HashSet<>();
        for (NormalizedFraudEngineResult result : normalizedEngineResults) {
            if (!registered.contains(result.engineId())) {
                throw new IllegalArgumentException("AGGREGATION_UNREGISTERED_ENGINE_RESULT");
            }
            if (!normalizedIds.add(result.engineId())) {
                throw new IllegalArgumentException("AGGREGATION_DUPLICATE_ENGINE_ID");
            }
        }
        Objects.requireNonNull(agreementStatus, "agreementStatus is required");
        Objects.requireNonNull(scoreDelta, "scoreDelta is required");
        Objects.requireNonNull(riskMismatch, "riskMismatch is required");
        strongestSignals = copy(strongestSignals, "strongestSignals");
        warnings = copy(warnings, "warnings");
        Objects.requireNonNull(generatedAt, "generatedAt is required");
        requireSize(normalizedEngineResults, MAX_NORMALIZED_ENGINE_RESULTS, "NORMALIZED_ENGINE_RESULTS");
        requireSize(registeredEngineIds, FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES, "REGISTERED_ENGINE_IDS");
        requireSize(strongestSignals, MAX_STRONGEST_SIGNALS, "STRONGEST_SIGNALS");
        requireSize(warnings, MAX_WARNINGS, "WARNINGS");
    }

    private static <T> List<T> copy(List<T> source, String fieldName) {
        Objects.requireNonNull(source, fieldName + " is required");
        for (T item : source) {
            Objects.requireNonNull(item, fieldName + " must not contain null entries");
        }
        return List.copyOf(source);
    }

    private static void requireSize(List<?> source, int maximum, String fieldName) {
        if (source.size() > maximum) {
            throw new IllegalArgumentException("AGGREGATION_" + fieldName + "_LIMIT_EXCEEDED");
        }
    }
}
