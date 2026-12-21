package com.frauddetection.common.events.engine;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Canonical immutable identity and ordering rules for Engine Intelligence engines. */
public final class FraudEngineIdentityContract {
    public static final String RULES_PRIMARY_ENGINE_ID = "rules.primary";
    public static final String PYTHON_ML_PRIMARY_ENGINE_ID = "ml.python.primary";
    public static final String VELOCITY_PRIMARY_ENGINE_ID = "velocity.primary";
    public static final String DEVICE_PRIMARY_ENGINE_ID = "device.primary";
    public static final String MERCHANT_PRIMARY_ENGINE_ID = "merchant.primary";
    public static final String GRAPH_PRIMARY_ENGINE_ID = "graph.primary";
    public static final int MAX_ENGINE_INTELLIGENCE_ENGINES = 6;
    public static final int MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES = 16_384;

    private static final Definition CANONICAL = new Definition(
            List.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID, VELOCITY_PRIMARY_ENGINE_ID,
                    DEVICE_PRIMARY_ENGINE_ID, MERCHANT_PRIMARY_ENGINE_ID, GRAPH_PRIMARY_ENGINE_ID),
            Map.of(
                    RULES_PRIMARY_ENGINE_ID, FraudEngineType.RULES,
                    PYTHON_ML_PRIMARY_ENGINE_ID, FraudEngineType.ML_MODEL,
                    VELOCITY_PRIMARY_ENGINE_ID, FraudEngineType.VELOCITY,
                    DEVICE_PRIMARY_ENGINE_ID, FraudEngineType.DEVICE_RISK,
                    MERCHANT_PRIMARY_ENGINE_ID, FraudEngineType.MERCHANT_RISK,
                    GRAPH_PRIMARY_ENGINE_ID, FraudEngineType.GRAPH_RISK
            ),
            List.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID)
    );

    private FraudEngineIdentityContract() {
    }

    public static Definition definition() {
        return CANONICAL;
    }

    public static List<String> engineOrder() {
        return CANONICAL.engineOrder();
    }

    public static int maxEngineIntelligenceEngines() {
        return MAX_ENGINE_INTELLIGENCE_ENGINES;
    }

    public static void requireEngineIntelligenceSerializedSize(int bytes) {
        if (bytes < 1 || bytes > MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_PAYLOAD_BYTES_INVALID");
        }
    }

    public static List<String> rulesVsMlComparisonEngineIds() {
        return CANONICAL.comparisonEngineIds();
    }

    public static boolean isKnownEngineId(String engineId) {
        return CANONICAL.expectedTypeFor(engineId).isPresent();
    }

    public static boolean isRequiredRuntimeEngineId(String engineId) {
        return CANONICAL.comparisonEngineIds().contains(engineId);
    }

    public static boolean isRequiredScoringExecutionEngineId(String engineId) {
        return CANONICAL.requiredScoringExecutionEngineIds().contains(engineId);
    }

    public static boolean isOptionalCandidateEngineId(String engineId) {
        return isKnownEngineId(engineId) && !isRequiredRuntimeEngineId(engineId);
    }

    public static Optional<FraudEngineType> expectedTypeFor(String engineId) {
        return CANONICAL.expectedTypeFor(engineId);
    }

    public static boolean hasExpectedType(String engineId, FraudEngineType engineType) {
        return CANONICAL.hasExpectedType(engineId, engineType);
    }

    public static int orderOf(String engineId) {
        return CANONICAL.orderOf(engineId);
    }

    /** One immutable definition contains the complete required inventory and its comparison pair. */
    public record Definition(
            List<String> engineOrder,
            Map<String, FraudEngineType> engineTypes,
            List<String> comparisonEngineIds
    ) {
        public Definition {
            engineOrder = List.copyOf(engineOrder);
            Map<String, FraudEngineType> orderedTypes = new LinkedHashMap<>();
            for (String engineId : engineOrder) {
                FraudEngineType type = engineTypes.get(engineId);
                if (type == null) {
                    throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REGISTRY_DEFINITION_INVALID");
                }
                orderedTypes.put(engineId, type);
            }
            if (engineOrder.size() != MAX_ENGINE_INTELLIGENCE_ENGINES
                    || orderedTypes.size() != engineTypes.size()
                    || comparisonEngineIds.size() != 2
                    || !comparisonEngineIds.equals(List.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID))) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REGISTRY_DEFINITION_INVALID");
            }
            engineTypes = Collections.unmodifiableMap(orderedTypes);
            comparisonEngineIds = List.copyOf(comparisonEngineIds);
        }

        public Optional<FraudEngineType> expectedTypeFor(String engineId) {
            return Optional.ofNullable(engineTypes.get(engineId));
        }

        public boolean hasExpectedType(String engineId, FraudEngineType engineType) {
            return expectedTypeFor(engineId).map(expected -> expected == engineType).orElse(false);
        }

        public List<String> requiredScoringExecutionEngineIds() {
            return List.of(RULES_PRIMARY_ENGINE_ID);
        }

        public int orderOf(String engineId) {
            int index = engineOrder.indexOf(engineId);
            return index >= 0 ? index : Integer.MAX_VALUE;
        }
    }
}
