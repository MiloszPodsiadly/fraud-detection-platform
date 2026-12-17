package com.frauddetection.common.events.engine;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/** Canonical immutable engine identity definitions for each supported nested contract. */
public final class FraudEngineIdentityContract {
    public static final int ENGINE_INTELLIGENCE_CONTRACT_VERSION = 2;
    public static final int EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION = 3;
    public static final String RULES_PRIMARY_ENGINE_ID = "rules.primary";
    public static final String PYTHON_ML_PRIMARY_ENGINE_ID = "ml.python.primary";
    public static final String VELOCITY_PRIMARY_ENGINE_ID = "velocity.primary";
    public static final String DEVICE_PRIMARY_ENGINE_ID = "device.primary";
    public static final String MERCHANT_PRIMARY_ENGINE_ID = "merchant.primary";
    public static final String GRAPH_PRIMARY_ENGINE_ID = "graph.primary";
    public static final int MAX_ENGINE_INTELLIGENCE_ENGINES = 4;
    public static final int MAX_EXPANDED_ENGINE_INTELLIGENCE_ENGINES = 6;
    public static final int MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES = 16_384;

    private static final List<String> RULES_VS_ML_COMPARISON_ENGINE_IDS = List.of(
            RULES_PRIMARY_ENGINE_ID,
            PYTHON_ML_PRIMARY_ENGINE_ID
    );
    private static final Definition VERSION_2 = new Definition(
            ENGINE_INTELLIGENCE_CONTRACT_VERSION,
            List.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID,
                    VELOCITY_PRIMARY_ENGINE_ID, DEVICE_PRIMARY_ENGINE_ID),
            Map.of(
                    RULES_PRIMARY_ENGINE_ID, FraudEngineType.RULES,
                    PYTHON_ML_PRIMARY_ENGINE_ID, FraudEngineType.ML_MODEL,
                    VELOCITY_PRIMARY_ENGINE_ID, FraudEngineType.VELOCITY,
                    DEVICE_PRIMARY_ENGINE_ID, FraudEngineType.DEVICE_RISK
            ),
            Set.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID),
            MAX_ENGINE_INTELLIGENCE_ENGINES,
            RULES_VS_ML_COMPARISON_ENGINE_IDS
    );
    private static final Definition VERSION_3 = new Definition(
            EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION,
            List.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID,
                    VELOCITY_PRIMARY_ENGINE_ID, DEVICE_PRIMARY_ENGINE_ID,
                    MERCHANT_PRIMARY_ENGINE_ID, GRAPH_PRIMARY_ENGINE_ID),
            Map.of(
                    RULES_PRIMARY_ENGINE_ID, FraudEngineType.RULES,
                    PYTHON_ML_PRIMARY_ENGINE_ID, FraudEngineType.ML_MODEL,
                    VELOCITY_PRIMARY_ENGINE_ID, FraudEngineType.VELOCITY,
                    DEVICE_PRIMARY_ENGINE_ID, FraudEngineType.DEVICE_RISK,
                    MERCHANT_PRIMARY_ENGINE_ID, FraudEngineType.MERCHANT_RISK,
                    GRAPH_PRIMARY_ENGINE_ID, FraudEngineType.GRAPH_RISK
            ),
            Set.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID),
            MAX_EXPANDED_ENGINE_INTELLIGENCE_ENGINES,
            RULES_VS_ML_COMPARISON_ENGINE_IDS
    );

    private FraudEngineIdentityContract() {
    }

    /** Returns the immutable definition for an explicitly selected nested contract version. */
    public static Definition definitionForVersion(int version) {
        return switch (version) {
            case ENGINE_INTELLIGENCE_CONTRACT_VERSION -> VERSION_2;
            case EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION -> VERSION_3;
            default -> throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION");
        };
    }

    public static void requireReadableEngineIntelligenceVersion(int version) {
        definitionForVersion(version);
    }

    /** Legacy API: the shipping writer and all unversioned callers remain bound to v2. */
    public static List<String> engineOrder() {
        return VERSION_2.engineOrder();
    }

    public static List<String> engineOrder(int version) {
        return definitionForVersion(version).engineOrder();
    }

    /** Legacy API: the shipping writer remains bounded to four v2 engine entries. */
    public static int maxEngineIntelligenceEngines() {
        return MAX_ENGINE_INTELLIGENCE_ENGINES;
    }

    public static int maxEngineIntelligenceEngines(int version) {
        return definitionForVersion(version).maxEngineCount();
    }

    /** Legacy API: only v2 is considered the current producer contract. */
    public static void requireSupportedEngineIntelligenceVersion(int version) {
        if (version != ENGINE_INTELLIGENCE_CONTRACT_VERSION) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION");
        }
    }

    /** Enforce the bounded nested summary size on serialized ingress or egress. */
    public static void requireEngineIntelligenceSerializedSize(int bytes) {
        if (bytes < 1 || bytes > MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_PAYLOAD_BYTES_INVALID");
        }
    }

    public static List<String> rulesVsMlComparisonEngineIds() {
        return RULES_VS_ML_COMPARISON_ENGINE_IDS;
    }

    public static List<String> rulesVsMlComparisonEngineIds(int version) {
        return definitionForVersion(version).comparisonEngineIds();
    }

    /** Legacy API: unversioned identity checks preserve the v2 allowlist. */
    public static boolean isKnownEngineId(String engineId) {
        return VERSION_2.expectedTypeFor(engineId).isPresent();
    }

    public static boolean isKnownEngineId(int version, String engineId) {
        return definitionForVersion(version).expectedTypeFor(engineId).isPresent();
    }

    public static Optional<FraudEngineType> expectedTypeFor(String engineId) {
        return VERSION_2.expectedTypeFor(engineId);
    }

    public static Optional<FraudEngineType> expectedTypeFor(int version, String engineId) {
        return definitionForVersion(version).expectedTypeFor(engineId);
    }

    public static boolean hasExpectedType(String engineId, FraudEngineType engineType) {
        return hasExpectedType(ENGINE_INTELLIGENCE_CONTRACT_VERSION, engineId, engineType);
    }

    public static boolean hasExpectedType(int version, String engineId, FraudEngineType engineType) {
        return expectedTypeFor(version, engineId)
                .map(expected -> expected == engineType)
                .orElse(false);
    }

    public static int orderOf(String engineId) {
        return orderOf(ENGINE_INTELLIGENCE_CONTRACT_VERSION, engineId);
    }

    public static int orderOf(int version, String engineId) {
        int index = definitionForVersion(version).engineOrder().indexOf(engineId);
        return index >= 0 ? index : Integer.MAX_VALUE;
    }

    /** Version-scoped, immutable view of all identity and cardinality rules. */
    public record Definition(
            int contractVersion,
            List<String> engineOrder,
            Map<String, FraudEngineType> engineTypes,
            Set<String> requiredEngineIds,
            int maxEngineCount,
            List<String> comparisonEngineIds
    ) {
        public Definition {
            engineOrder = List.copyOf(engineOrder);
            engineTypes = Collections.unmodifiableMap(new LinkedHashMap<>(engineTypes));
            requiredEngineIds = Set.copyOf(requiredEngineIds);
            comparisonEngineIds = List.copyOf(comparisonEngineIds);
            if (engineOrder.size() != engineTypes.size() || maxEngineCount != engineOrder.size()
                    || !engineTypes.keySet().containsAll(requiredEngineIds)
                    || !engineTypes.keySet().containsAll(comparisonEngineIds)) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REGISTRY_DEFINITION_INVALID");
            }
        }

        public Optional<FraudEngineType> expectedTypeFor(String engineId) {
            return Optional.ofNullable(engineTypes.get(engineId));
        }

        public boolean hasExpectedType(String engineId, FraudEngineType engineType) {
            return expectedTypeFor(engineId).map(expected -> expected == engineType).orElse(false);
        }

        public int orderOf(String engineId) {
            int index = engineOrder.indexOf(engineId);
            return index >= 0 ? index : Integer.MAX_VALUE;
        }
    }
}
