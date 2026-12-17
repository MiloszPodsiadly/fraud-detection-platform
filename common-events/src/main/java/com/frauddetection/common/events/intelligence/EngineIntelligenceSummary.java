package com.frauddetection.common.events.intelligence;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;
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

@JsonPropertyOrder({"generatedAt", "engines", "comparison", "diagnosticSignals", "warnings"})
public record EngineIntelligenceSummary(
        Instant generatedAt,
        List<EngineIntelligenceEngineResult> engines,
        EngineIntelligenceComparison comparison,
        List<EngineIntelligenceDiagnosticSignal> diagnosticSignals,
        List<EngineIntelligenceWarningSummary> warnings
) {
    @JsonAnySetter
    public void rejectUnknownField(String fieldName, Object value) {
        throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
    }

    @JsonCreator
    public static EngineIntelligenceSummary fromJson(
            @JsonProperty("generatedAt") Object generatedAt,
            @JsonProperty("engines") Object engines,
            @JsonProperty("comparison") Object comparison,
            @JsonProperty("diagnosticSignals") Object diagnosticSignals,
            @JsonProperty("warnings") Object warnings
    ) {
        return new EngineIntelligenceSummary(
                parseGeneratedAt(generatedAt),
                parseEngines(engines),
                parseComparison(comparison),
                parseDiagnosticSignals(diagnosticSignals),
                parseWarnings(warnings)
        );
    }

    public EngineIntelligenceSummary {
        Objects.requireNonNull(generatedAt, "generatedAt is required");
        engines = EngineIntelligenceValuePolicy.copyBounded(
                engines, FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES, "engines");
        engines.forEach(EngineIntelligenceEngineResult::requireValid);
        requireUniqueEngineIds(engines);
        requireCanonicalEngineOrder(engines);
        Objects.requireNonNull(comparison, "comparison is required");
        diagnosticSignals = EngineIntelligenceValuePolicy.copyBounded(
                diagnosticSignals, EngineIntelligenceValuePolicy.MAX_DIAGNOSTIC_SIGNALS, "diagnosticSignals");
        diagnosticSignals.forEach(EngineIntelligenceDiagnosticSignal::requireValid);
        warnings = EngineIntelligenceValuePolicy.copyBounded(
                warnings, EngineIntelligenceValuePolicy.MAX_WARNINGS, "warnings");
        EngineIntelligenceSummarySemanticPolicy.validate(engines, comparison, diagnosticSignals);
    }

    private static Instant parseGeneratedAt(Object value) {
        if (!(value instanceof String text)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
        }
        try {
            Instant parsed = Instant.parse(text);
            if (!parsed.toString().equals(text)) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
            }
            return parsed;
        } catch (DateTimeParseException exception) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
        }
    }

    private static List<EngineIntelligenceEngineResult> parseEngines(Object value) {
        if (!(value instanceof List<?> entries)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_ENGINES_REQUIRED");
        }
        return entries.stream().map(EngineIntelligenceSummary::parseEngine).toList();
    }

    private static EngineIntelligenceEngineResult parseEngine(Object value) {
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_ENGINE_INVALID");
        requireKnownFields(fields, Set.of("engineId", "engineType", "status", "riskLevel", "scoreBucket", "reasonCodes", "modelIdentity"));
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
        MlModelIdentity modelIdentity = parseModelIdentity(fields.get("modelIdentity"));
        return new EngineIntelligenceEngineResult(engineId, engineType, status, riskLevel, scoreBucket,
                reasonCodes, modelIdentity);
    }

    private static MlModelIdentity parseModelIdentity(Object value) {
        if (value == null) return null;
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID");
        requireKnownFields(fields, Set.of("modelName", "modelVersion", "featureContractVersion"));
        return new MlModelIdentity(
                requireString(fields.get("modelName"), "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID"),
                requireString(fields.get("modelVersion"), "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID"),
                requireString(fields.get("featureContractVersion"), "ENGINE_INTELLIGENCE_MODEL_IDENTITY_INVALID")
        );
    }

    private static EngineIntelligenceComparison parseComparison(Object value) {
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_COMPARISON_REQUIRED");
        requireKnownFields(fields, Set.of("comparisonType", "comparedEngineIds", "agreementStatus",
                "riskMismatchStatus", "scoreDeltaBucket"));
        return new EngineIntelligenceComparison(
                parseComparisonType(fields.get("comparisonType")),
                parseStringList(fields.get("comparedEngineIds"), "ENGINE_INTELLIGENCE_COMPARISON_ENGINE_IDS_INVALID"),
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
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_COMPARISON_TYPE_INVALID");
        }
    }

    private static List<EngineIntelligenceDiagnosticSignal> parseDiagnosticSignals(Object value) {
        if (!(value instanceof List<?> entries)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNALS_REQUIRED");
        }
        return entries.stream().map(EngineIntelligenceSummary::parseDiagnosticSignal).toList();
    }

    private static EngineIntelligenceDiagnosticSignal parseDiagnosticSignal(Object value) {
        Map<?, ?> fields = requireObject(value, "ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL_INVALID");
        requireKnownFields(fields, Set.of("engineId", "engineType", "engineStatus", "signalCategory", "riskLevel",
                "scoreBucket", "reasonCode"));
        return new EngineIntelligenceDiagnosticSignal(
                requireString(fields.get("engineId"), "ENGINE_INTELLIGENCE_ENGINE_ID_INVALID"),
                parseEnum(fields.get("engineType"), FraudEngineType.class,
                        "ENGINE_INTELLIGENCE_ENGINE_TYPE_INVALID"),
                parseEnum(fields.get("engineStatus"), FraudEngineStatus.class,
                        "ENGINE_INTELLIGENCE_ENGINE_STATUS_INVALID"),
                parseEnum(fields.get("signalCategory"), EngineIntelligenceSignalCategory.class,
                        "ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL_CATEGORY_INVALID"),
                parseOptionalEnum(fields.get("riskLevel"), RiskLevel.class,
                        "ENGINE_INTELLIGENCE_ENGINE_RISK_LEVEL_INVALID"),
                parseEnum(fields.get("scoreBucket"), EngineIntelligenceScoreBucket.class,
                        "ENGINE_INTELLIGENCE_ENGINE_SCORE_BUCKET_INVALID"),
                requireString(fields.get("reasonCode"), "ENGINE_INTELLIGENCE_REASON_CODE_INVALID")
        );
    }

    private static List<EngineIntelligenceWarningSummary> parseWarnings(Object value) {
        if (!(value instanceof List<?> entries)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_WARNINGS_REQUIRED");
        }
        return entries.stream().map(entry -> {
            Map<?, ?> fields = requireObject(entry, "ENGINE_INTELLIGENCE_WARNING_INVALID");
            requireKnownFields(fields, Set.of("code", "count"));
            return new EngineIntelligenceWarningSummary(
                    parseEnum(fields.get("code"), EngineIntelligenceWarningCode.class,
                            "ENGINE_INTELLIGENCE_WARNING_CODE_INVALID"),
                    parseInteger(fields.get("count"), "ENGINE_INTELLIGENCE_WARNING_COUNT_INVALID")
            );
        }).toList();
    }

    private static Map<?, ?> requireObject(Object value, String errorCode) {
        if (!(value instanceof Map<?, ?> fields)
                || fields.keySet().stream().anyMatch(key -> !(key instanceof String))) {
            throw new IllegalArgumentException(errorCode);
        }
        return fields;
    }

    private static void requireKnownFields(Map<?, ?> fields, Set<String> allowedFields) {
        if (fields.keySet().stream().anyMatch(key -> !allowedFields.contains(key))) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
        }
    }

    private static String requireString(Object value, String errorCode) {
        if (!(value instanceof String text)) throw new IllegalArgumentException(errorCode);
        return text;
    }

    private static List<String> parseStringList(Object value, String errorCode) {
        if (!(value instanceof List<?> entries) || entries.stream().anyMatch(entry -> !(entry instanceof String))) {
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

    private static void requireCanonicalEngineOrder(List<EngineIntelligenceEngineResult> engines) {
        if (engines.size() < FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REQUIRED_ENGINES_MISSING");
        }
        List<String> actualOrder = engines.stream().map(EngineIntelligenceEngineResult::engineId).toList();
        if (!actualOrder.equals(FraudEngineIdentityContract.engineOrder())) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_ENGINE_ORDER_INVALID");
        }
        if (engines.stream().anyMatch(engine -> FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engine.engineId())
                && engine.status() == FraudEngineStatus.AVAILABLE)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_DEVICE_SCORE_UNCALIBRATED");
        }
    }
}
