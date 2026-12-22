package com.frauddetection.common.events.engine;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/** Canonical immutable identity, role, phase, data-basis and influence catalog. */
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
            List.of(
                    baseline(RULES_PRIMARY_ENGINE_ID, FraudEngineType.RULES,
                            Set.of(ContributionMethod.BASELINE_RESULT, ContributionMethod.CATEGORICAL_EVIDENCE)),
                    baseline(PYTHON_ML_PRIMARY_ENGINE_ID, FraudEngineType.ML_MODEL,
                            Set.of(ContributionMethod.BASELINE_RESULT, ContributionMethod.CALIBRATED_NUMERIC,
                                    ContributionMethod.CATEGORICAL_EVIDENCE)),
                    supplemental(VELOCITY_PRIMARY_ENGINE_ID, FraudEngineType.VELOCITY,
                            InformationTimeBasis.PRE_SCORE_SNAPSHOT),
                    supplemental(DEVICE_PRIMARY_ENGINE_ID, FraudEngineType.DEVICE_RISK,
                            InformationTimeBasis.POST_PUBLICATION_OWNER_EVIDENCE),
                    supplemental(MERCHANT_PRIMARY_ENGINE_ID, FraudEngineType.MERCHANT_RISK,
                            InformationTimeBasis.POST_PUBLICATION_OWNER_EVIDENCE),
                    supplemental(GRAPH_PRIMARY_ENGINE_ID, FraudEngineType.GRAPH_RISK,
                            InformationTimeBasis.POST_PUBLICATION_OWNER_EVIDENCE)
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
        return CANONICAL.engineDefinitionFor(engineId).isPresent();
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
        return CANONICAL.engineDefinitionFor(engineId).map(EngineDefinition::engineType);
    }

    public static Optional<EngineDefinition> engineDefinitionFor(String engineId) {
        return CANONICAL.engineDefinitionFor(engineId);
    }

    public static boolean hasExpectedType(String engineId, FraudEngineType engineType) {
        return CANONICAL.hasExpectedType(engineId, engineType);
    }

    public static int orderOf(String engineId) {
        return CANONICAL.orderOf(engineId);
    }

    private static EngineDefinition baseline(
            String engineId,
            FraudEngineType engineType,
            Set<ContributionMethod> contributionMethods
    ) {
        return new EngineDefinition(
                engineId,
                engineType,
                EngineRole.BASELINE,
                ExecutionPhase.PRE_SCORE,
                InformationTimeBasis.PRE_SCORE_SNAPSHOT,
                Set.of(PermittedInfluence.PRIMARY_SCORE, PermittedInfluence.DIAGNOSTIC_OUTPUT,
                        PermittedInfluence.LATER_RISK_ASSESSMENT),
                contributionMethods
        );
    }

    private static EngineDefinition supplemental(
            String engineId,
            FraudEngineType engineType,
            InformationTimeBasis informationTimeBasis
    ) {
        return new EngineDefinition(
                engineId,
                engineType,
                EngineRole.SUPPLEMENTAL,
                ExecutionPhase.POST_PUBLICATION,
                informationTimeBasis,
                Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT, PermittedInfluence.LATER_RISK_ASSESSMENT),
                Set.of(ContributionMethod.CATEGORICAL_EVIDENCE)
        );
    }

    public enum EngineRole {
        BASELINE,
        SUPPLEMENTAL
    }

    public enum ExecutionPhase {
        PRE_SCORE,
        POST_PUBLICATION
    }

    public enum InformationTimeBasis {
        PRE_SCORE_SNAPSHOT,
        POST_PUBLICATION_OWNER_EVIDENCE
    }

    public enum PermittedInfluence {
        PRIMARY_SCORE,
        DIAGNOSTIC_OUTPUT,
        LATER_RISK_ASSESSMENT
    }

    public enum ContributionMethod {
        BASELINE_RESULT,
        CALIBRATED_NUMERIC,
        CATEGORICAL_EVIDENCE
    }

    public record EngineDefinition(
            String engineId,
            FraudEngineType engineType,
            EngineRole role,
            ExecutionPhase executionPhase,
            InformationTimeBasis informationTimeBasis,
            Set<PermittedInfluence> supportedInfluences,
            Set<ContributionMethod> supportedContributionMethods
    ) {
        public EngineDefinition {
            Objects.requireNonNull(engineId, "ENGINE_CATALOG_ID_REQUIRED");
            Objects.requireNonNull(engineType, "ENGINE_CATALOG_TYPE_REQUIRED");
            Objects.requireNonNull(role, "ENGINE_CATALOG_ROLE_REQUIRED");
            Objects.requireNonNull(executionPhase, "ENGINE_CATALOG_PHASE_REQUIRED");
            Objects.requireNonNull(informationTimeBasis, "ENGINE_CATALOG_INFORMATION_BASIS_REQUIRED");
            supportedInfluences = Set.copyOf(supportedInfluences);
            supportedContributionMethods = Set.copyOf(supportedContributionMethods);
            if (supportedInfluences.isEmpty()
                    || (role == EngineRole.BASELINE) != (executionPhase == ExecutionPhase.PRE_SCORE)
                    || (executionPhase == ExecutionPhase.PRE_SCORE
                    && informationTimeBasis != InformationTimeBasis.PRE_SCORE_SNAPSHOT)
                    || (supportedInfluences.contains(PermittedInfluence.PRIMARY_SCORE)
                    && role != EngineRole.BASELINE)
                    || supportedContributionMethods.isEmpty()
                    == supportedInfluences.contains(PermittedInfluence.LATER_RISK_ASSESSMENT)) {
                throw new IllegalArgumentException("ENGINE_CATALOG_POLICY_INVALID");
            }
        }
    }

    /** One immutable catalog carries identity and execution semantics; comparison remains a separate pair. */
    public record Definition(List<EngineDefinition> engines, List<String> comparisonEngineIds) {
        public Definition {
            engines = List.copyOf(engines);
            comparisonEngineIds = List.copyOf(comparisonEngineIds);
            Map<String, EngineDefinition> byId = new LinkedHashMap<>();
            for (EngineDefinition engine : engines) {
                if (byId.putIfAbsent(engine.engineId(), engine) != null) {
                    throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REGISTRY_DEFINITION_INVALID");
                }
            }
            if (engines.size() != MAX_ENGINE_INTELLIGENCE_ENGINES
                    || comparisonEngineIds.size() != 2
                    || !comparisonEngineIds.equals(List.of(RULES_PRIMARY_ENGINE_ID, PYTHON_ML_PRIMARY_ENGINE_ID))
                    || !byId.keySet().containsAll(comparisonEngineIds)) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REGISTRY_DEFINITION_INVALID");
            }
        }

        public List<String> engineOrder() {
            return engines.stream().map(EngineDefinition::engineId).toList();
        }

        public Map<String, FraudEngineType> engineTypes() {
            Map<String, FraudEngineType> types = new LinkedHashMap<>();
            for (EngineDefinition engine : engines) {
                types.put(engine.engineId(), engine.engineType());
            }
            return Collections.unmodifiableMap(types);
        }

        public Optional<EngineDefinition> engineDefinitionFor(String engineId) {
            return engines.stream().filter(engine -> engine.engineId().equals(engineId)).findFirst();
        }

        public Optional<FraudEngineType> expectedTypeFor(String engineId) {
            return engineDefinitionFor(engineId).map(EngineDefinition::engineType);
        }

        public boolean hasExpectedType(String engineId, FraudEngineType engineType) {
            return engineType != null && expectedTypeFor(engineId).map(expected -> expected == engineType).orElse(false);
        }

        public List<String> requiredScoringExecutionEngineIds() {
            return List.of(RULES_PRIMARY_ENGINE_ID);
        }

        public int orderOf(String engineId) {
            int index = engineOrder().indexOf(engineId);
            return index >= 0 ? index : Integer.MAX_VALUE;
        }
    }
}
