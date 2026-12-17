package com.frauddetection.common.events.intelligence;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;

import java.math.BigInteger;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EngineIntelligenceSummary(
        int contractVersion,
        Instant generatedAt,
        List<EngineIntelligenceEngineResult> engines,
        EngineIntelligenceComparison comparison,
        List<EngineIntelligenceDiagnosticSignal> diagnosticSignals,
        List<EngineIntelligenceWarningSummary> warnings
) {
    public static final int CONTRACT_VERSION = FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION;

    @JsonCreator
    public static EngineIntelligenceSummary fromJson(
            @JsonProperty("contractVersion") Object contractVersion,
            @JsonProperty("generatedAt") Object generatedAt,
            @JsonProperty("engines") Object engines,
            @JsonProperty("comparison") Object comparison,
            @JsonProperty("diagnosticSignals") Object diagnosticSignals,
            @JsonProperty("warnings") Object warnings
    ) {
        int version = parseContractVersion(contractVersion);
        return new EngineIntelligenceSummary(
                version,
                parseGeneratedAt(generatedAt),
                parseEngines(engines, version),
                parseComparison(comparison, version),
                parseDiagnosticSignals(diagnosticSignals, version),
                parseWarnings(warnings, version)
        );
    }

    public EngineIntelligenceSummary {
        FraudEngineIdentityContract.definitionForVersion(contractVersion);
        Objects.requireNonNull(generatedAt, "generatedAt is required");
        FraudEngineIdentityContract.Definition definition = FraudEngineIdentityContract.definitionForVersion(contractVersion);
        engines = EngineIntelligenceValuePolicy.copyBounded(
                engines,
                definition.maxEngineCount(),
                "engines"
        );
        for (EngineIntelligenceEngineResult engine : engines) {
            engine.requireValidForContractVersion(contractVersion);
        }
        requireUniqueEngineIds(engines);
        requireCanonicalEngineOrder(engines, contractVersion);
        requireEngineSemantics(engines);
        Objects.requireNonNull(comparison, "comparison is required");
        diagnosticSignals = EngineIntelligenceValuePolicy.copyBounded(
                diagnosticSignals,
                EngineIntelligenceValuePolicy.MAX_DIAGNOSTIC_SIGNALS,
                "diagnosticSignals"
        );
        for (EngineIntelligenceDiagnosticSignal signal : diagnosticSignals) {
            signal.requireValidForContractVersion(contractVersion);
        }
        warnings = EngineIntelligenceValuePolicy.copyBounded(
                warnings,
                EngineIntelligenceValuePolicy.MAX_WARNINGS,
                "warnings"
        );
        EngineIntelligenceSummarySemanticPolicy.validate(contractVersion, engines, comparison, diagnosticSignals);
    }

    private static int parseContractVersion(Object value) {
        if (value == null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION");
        }
        int version;
        try {
            if (value instanceof Integer integer) {
                version = integer;
            } else if (value instanceof Long longValue) {
                version = Math.toIntExact(longValue);
            } else if (value instanceof Short shortValue) {
                version = shortValue.intValue();
            } else if (value instanceof Byte byteValue) {
                version = byteValue.intValue();
            } else if (value instanceof BigInteger bigInteger) {
                version = bigInteger.intValueExact();
            } else {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CONTRACT_VERSION_INVALID");
            }
        } catch (ArithmeticException exception) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CONTRACT_VERSION_INVALID");
        }
        FraudEngineIdentityContract.definitionForVersion(version);
        return version;
    }

    private static Instant parseGeneratedAt(Object value) {
        if (!(value instanceof String text)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
        }
        try {
            return Instant.parse(text);
        } catch (DateTimeParseException exception) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
        }
    }

    private static List<EngineIntelligenceEngineResult> parseEngines(Object value, int version) {
        if (!(value instanceof List<?> entries)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_ENGINES_REQUIRED");
        }
        return entries.stream().map(entry -> parseEngine(entry, version)).toList();
    }

    private static EngineIntelligenceEngineResult parseEngine(Object value, int version) {
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_ENGINE_INVALID");
        requireKnownFields(fields, Set.of("engineId", "engineType", "status", "riskLevel", "scoreBucket", "reasonCodes", "modelIdentity"), version);
        String engineId = requireString(fields.get("engineId"), "ENGINE_INTELLIGENCE_ENGINE_ID_INVALID");
        FraudEngineType engineType = parseEnum(fields.get("engineType"), FraudEngineType.class,
                "ENGINE_INTELLIGENCE_ENGINE_TYPE_INVALID");
        FraudEngineStatus status = parseEnum(fields.get("status"), FraudEngineStatus.class,
                "ENGINE_INTELLIGENCE_ENGINE_STATUS_INVALID");
        RiskLevel riskLevel = parseOptionalEnum(fields.get("riskLevel"), RiskLevel.class,
                "ENGINE_INTELLIGENCE_ENGINE_RISK_LEVEL_INVALID");
        EngineIntelligenceScoreBucket scoreBucket = parseEnum(fields.get("scoreBucket"), EngineIntelligenceScoreBucket.class,
                "ENGINE_INTELLIGENCE_ENGINE_SCORE_BUCKET_INVALID");
        List<String> reasonCodes = parseStringList(fields.get("reasonCodes"), "ENGINE_INTELLIGENCE_REASON_CODES_INVALID");
        MlModelIdentity modelIdentity = parseModelIdentity(fields.get("modelIdentity"), version);
        if (version == CONTRACT_VERSION) {
            return new EngineIntelligenceEngineResult(engineId, engineType, status, riskLevel, scoreBucket, reasonCodes,
                    modelIdentity);
        }
        return EngineIntelligenceEngineResult.forContractVersion(version, engineId, engineType, status,
                riskLevel, scoreBucket, reasonCodes, modelIdentity);
    }

    private static MlModelIdentity parseModelIdentity(Object value, int version) {
        if (value == null) return null;
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID");
        requireKnownFields(fields, Set.of("modelName", "modelVersion", "featureContractVersion"), version);
        return new MlModelIdentity(
                requireString(fields.get("modelName"), "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID"),
                requireString(fields.get("modelVersion"), "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID"),
                requireString(fields.get("featureContractVersion"), "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID")
        );
    }

    private static EngineIntelligenceComparison parseComparison(Object value, int version) {
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_COMPARISON_REQUIRED");
        requireKnownFields(fields, Set.of("comparisonType", "comparedEngineIds", "agreementStatus",
                "riskMismatchStatus", "scoreDeltaBucket"), version);
        return new EngineIntelligenceComparison(
                parseComparisonType(Objects.requireNonNull(fields.get("comparisonType"), "comparisonType is required")),
                parseStringList(Objects.requireNonNull(fields.get("comparedEngineIds"), "comparedEngineIds is required"),
                        "ENGINE_INTELLIGENCE_COMPARISON_ENGINE_IDS_INVALID"),
                parseEnum(fields.get("agreementStatus"), EngineIntelligenceAgreementStatus.class,
                        "ENGINE_INTELLIGENCE_COMPARISON_AGREEMENT_INVALID"),
                parseEnum(fields.get("riskMismatchStatus"), EngineIntelligenceRiskMismatchStatus.class,
                        "ENGINE_INTELLIGENCE_COMPARISON_RISK_MISMATCH_INVALID"),
                parseEnum(fields.get("scoreDeltaBucket"), EngineIntelligenceScoreDeltaBucket.class,
                        "ENGINE_INTELLIGENCE_COMPARISON_DELTA_INVALID")
        );
    }

    private static EngineIntelligenceComparisonType parseComparisonType(Object value) {
        String name = requireString(value, "ENGINE_INTELLIGENCE_COMPARISON_TYPE_INVALID");
        try {
            return EngineIntelligenceComparisonType.valueOf(name);
        } catch (IllegalArgumentException exception) {
            String safeValue = name.matches("[A-Z0-9_]{1,64}") ? ": " + name : "";
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_COMPARISON_TYPE_INVALID" + safeValue);
        }
    }

    private static List<EngineIntelligenceDiagnosticSignal> parseDiagnosticSignals(Object value, int version) {
        if (!(value instanceof List<?> entries)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNALS_REQUIRED");
        }
        return entries.stream().map(entry -> parseDiagnosticSignal(entry, version)).toList();
    }

    private static EngineIntelligenceDiagnosticSignal parseDiagnosticSignal(Object value, int version) {
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL_INVALID");
        requireKnownFields(fields, Set.of("engineId", "engineType", "engineStatus", "signalCategory", "riskLevel",
                "scoreBucket", "reasonCode"), version);
        String engineId = requireString(fields.get("engineId"), "ENGINE_INTELLIGENCE_ENGINE_ID_INVALID");
        FraudEngineType engineType = parseEnum(fields.get("engineType"), FraudEngineType.class,
                "ENGINE_INTELLIGENCE_ENGINE_TYPE_INVALID");
        FraudEngineStatus engineStatus = parseEnum(fields.get("engineStatus"), FraudEngineStatus.class,
                "ENGINE_INTELLIGENCE_ENGINE_STATUS_INVALID");
        EngineIntelligenceSignalCategory category = parseEnum(fields.get("signalCategory"),
                EngineIntelligenceSignalCategory.class, "ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL_CATEGORY_INVALID");
        RiskLevel riskLevel = parseOptionalEnum(fields.get("riskLevel"), RiskLevel.class,
                "ENGINE_INTELLIGENCE_ENGINE_RISK_LEVEL_INVALID");
        EngineIntelligenceScoreBucket scoreBucket = parseEnum(fields.get("scoreBucket"), EngineIntelligenceScoreBucket.class,
                "ENGINE_INTELLIGENCE_ENGINE_SCORE_BUCKET_INVALID");
        String reasonCode = requireString(fields.get("reasonCode"), "ENGINE_INTELLIGENCE_REASON_CODE_INVALID");
        if (version == CONTRACT_VERSION) {
            return new EngineIntelligenceDiagnosticSignal(engineId, engineType, engineStatus, category,
                    riskLevel, scoreBucket, reasonCode);
        }
        return EngineIntelligenceDiagnosticSignal.forContractVersion(version, engineId, engineType, engineStatus,
                category, riskLevel, scoreBucket, reasonCode);
    }

    private static List<EngineIntelligenceWarningSummary> parseWarnings(Object value, int version) {
        if (!(value instanceof List<?> entries)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_WARNINGS_REQUIRED");
        }
        return entries.stream().map(entry -> {
            Map<?, ?> fields = requireObject(entry, "ENGINE_INTELLIGENCE_WARNING_INVALID");
            requireKnownFields(fields, Set.of("code", "count"), version);
            return new EngineIntelligenceWarningSummary(
                    parseEnum(fields.get("code"), EngineIntelligenceWarningCode.class,
                            "ENGINE_INTELLIGENCE_WARNING_CODE_INVALID"),
                    parseInteger(fields.get("count"), "ENGINE_INTELLIGENCE_WARNING_COUNT_INVALID")
            );
        }).toList();
    }

    private static Map<?, ?> requireObject(Object value, String errorCode) {
        if (!(value instanceof Map<?, ?> fields)) {
            throw new IllegalArgumentException(errorCode);
        }
        if (fields.keySet().stream().anyMatch(key -> !(key instanceof String))) {
            throw new IllegalArgumentException(errorCode);
        }
        return fields;
    }

    private static void requireKnownFields(Map<?, ?> fields, Set<String> allowedFields, int version) {
        if (version == FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION
                && fields.keySet().stream().anyMatch(key -> !allowedFields.contains(key))) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
        }
    }

    private static String requireString(Object value, String errorCode) {
        if (!(value instanceof String text)) throw new IllegalArgumentException(errorCode);
        return text;
    }

    private static List<String> parseStringList(Object value, String errorCode) {
        if (!(value instanceof List<?> entries)) throw new IllegalArgumentException(errorCode);
        if (entries.stream().anyMatch(entry -> !(entry instanceof String))) {
            throw new IllegalArgumentException(errorCode);
        }
        return entries.stream().map(String.class::cast).toList();
    }

    private static int parseInteger(Object value, String errorCode) {
        try {
            if (value instanceof Integer integer) return integer;
            if (value instanceof Long longValue) return Math.toIntExact(longValue);
            if (value instanceof Short shortValue) return shortValue.intValue();
            if (value instanceof Byte byteValue) return byteValue.intValue();
            if (value instanceof BigInteger bigInteger) return bigInteger.intValueExact();
        } catch (ArithmeticException exception) {
            throw new IllegalArgumentException(errorCode);
        }
        throw new IllegalArgumentException(errorCode);
    }

    private static <E extends Enum<E>> E parseEnum(Object value, Class<E> enumType, String errorCode) {
        String name = requireString(value, errorCode);
        try {
            return Enum.valueOf(enumType, name);
        } catch (IllegalArgumentException exception) {
            throw new IllegalArgumentException(errorCode);
        }
    }

    private static <E extends Enum<E>> E parseOptionalEnum(Object value, Class<E> enumType, String errorCode) {
        return value == null ? null : parseEnum(value, enumType, errorCode);
    }

    private static void requireUniqueEngineIds(List<EngineIntelligenceEngineResult> engines) {
        Set<String> engineIds = new HashSet<>();
        for (EngineIntelligenceEngineResult engine : engines) {
            if (!engineIds.add(engine.engineId())) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_DUPLICATE_ENGINE_ID");
            }
        }
    }

    private static void requireCanonicalEngineOrder(List<EngineIntelligenceEngineResult> engines, int version) {
        int previousOrder = -1;
        for (EngineIntelligenceEngineResult engine : engines) {
            int currentOrder = FraudEngineIdentityContract.orderOf(version, engine.engineId());
            if (currentOrder == Integer.MAX_VALUE) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNKNOWN_ENGINE_ID");
            }
            if (currentOrder <= previousOrder) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_ENGINE_ORDER_INVALID");
            }
            previousOrder = currentOrder;
        }
    }

    private static void requireEngineSemantics(List<EngineIntelligenceEngineResult> engines) {
        for (EngineIntelligenceEngineResult engine : engines) {
            boolean device = FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engine.engineId());
            if (device && engine.status() == FraudEngineStatus.AVAILABLE) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_DEVICE_SCORE_UNCALIBRATED");
            }
        }
    }
}
