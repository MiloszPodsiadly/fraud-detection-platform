package com.frauddetection.alert.engineintelligence;

import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceReasonCodePolicy;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;
import com.frauddetection.common.events.intelligence.MlPredictionEvidence;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Pattern;

@Component
public class EngineIntelligenceProjectionPolicy {

    private static final ObjectMapper OBJECT_MAPPER = JsonMapper.builder().findAndAddModules().build();

    public static final int MAX_ENGINES = FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES;
    public static final int MAX_DIAGNOSTIC_SIGNALS = 5;
    public static final int MAX_WARNINGS = 10;
    public static final int MAX_REASON_CODES_PER_ENGINE = 5;
    public static final int MAX_STRING_LENGTH = 128;

    private static final Pattern SOURCE_IDENTIFIER_PATTERN = Pattern.compile("[A-Za-z0-9._:-]+");

    private static final Set<String> FORBIDDEN_COMPACT_TEXT = Set.of(
            "rawevidence",
            "rawcontribution",
            "featuresnapshot",
            "featurevector",
            "rawpayload",
            "payload",
            "endpoint",
            "token",
            "secret",
            "stacktrace",
            "exception",
            "internalaggregation",
            "fraudengineaggregationresult",
            "normalizedfraudengineresult",
            "scoringcontext",
            "rawmlresponse",
            "rawmodel",
            "debug"
    );

    public String validatedTransactionId(String transactionId) {
        return validatedSourceIdentifier(transactionId);
    }

    public String validatedSourceEventId(String sourceEventId) {
        return validatedSourceIdentifier(sourceEventId);
    }

    public String validatedCorrelationId(String correlationId) {
        return validatedSourceIdentifier(correlationId);
    }

    public EngineIntelligenceSummary validatedCopy(EngineIntelligenceSummary source) {
        requireShape(source);
        int contractVersion = source.contractVersion();
        int maxEngines;
        try {
            maxEngines = FraudEngineIdentityContract.maxEngineIntelligenceEngines(contractVersion);
        } catch (IllegalArgumentException exception) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION);
        }
        // Alert-service projection revalidates engine intelligence through the shared bounded public event
        // contract. This avoids maintaining a divergent second source of truth for public reason codes and
        // enum semantics while the projection adds storage-specific size and omission safeguards.
        EngineIntelligenceSummary validated = publicContract(() -> new EngineIntelligenceSummary(
                contractVersion,
                source.generatedAt(),
                copyBounded(source.engines(), maxEngines, engine -> validatedEngine(contractVersion, engine)),
                validatedComparison(source.comparison()),
                copyBounded(
                        source.diagnosticSignals(),
                        MAX_DIAGNOSTIC_SIGNALS,
                        signal -> validatedDiagnosticSignal(contractVersion, signal)
                ),
                copyBounded(source.warnings(), MAX_WARNINGS, this::validatedWarning)
        ));
        try {
            FraudEngineIdentityContract.requireEngineIntelligenceSerializedSize(OBJECT_MAPPER.writeValueAsBytes(validated).length);
        } catch (JacksonException | IllegalArgumentException exception) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED);
        }
        return validated;
    }

    public int maxEngineCount(int contractVersion) {
        try {
            return FraudEngineIdentityContract.maxEngineIntelligenceEngines(contractVersion);
        } catch (IllegalArgumentException exception) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION);
        }
    }

    public MlPredictionEvidence validatedEvidenceCopy(MlPredictionEvidence source) {
        requireShape(source);
        return publicContract(() -> new MlPredictionEvidence(
                source.mlScore(),
                source.mlRiskLevel(),
                source.modelName(),
                source.modelVersion(),
                source.featureContractVersion(),
                source.modelArtifactSha256(),
                source.sourceExecutionTimestamp()
        ));
    }

    private String validatedSourceIdentifier(String value) {
        if (value == null || value.isBlank()
                || value.length() > MAX_STRING_LENGTH
                || value.chars().anyMatch(Character::isISOControl)
                || !SOURCE_IDENTIFIER_PATTERN.matcher(value).matches()) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
        }
        return value;
    }

    private EngineIntelligenceEngineResult validatedEngine(
            int contractVersion,
            EngineIntelligenceEngineResult source
    ) {
        requireShape(source);
        return publicContract(() -> EngineIntelligenceEngineResult.forContractVersion(
                contractVersion,
                allowedEngineId(contractVersion, source.engineId()),
                boundedEnum(source.engineType(), FraudEngineType.class),
                boundedEnum(source.status(), FraudEngineStatus.class),
                boundedOptionalEnum(source.riskLevel(), RiskLevel.class),
                boundedEnum(source.scoreBucket(), EngineIntelligenceScoreBucket.class),
                copyBounded(
                        source.reasonCodes(),
                        MAX_REASON_CODES_PER_ENGINE,
                        reasonCode -> boundedPublicReasonCode(contractVersion, source.engineId(), reasonCode)
                ),
                source.modelIdentity()
        ));
    }

    private EngineIntelligenceComparison validatedComparison(EngineIntelligenceComparison source) {
        requireShape(source);
        return publicContract(() -> new EngineIntelligenceComparison(
                boundedEnum(source.comparisonType(), EngineIntelligenceComparisonType.class),
                source.comparedEngineIds(),
                boundedEnum(source.agreementStatus(), EngineIntelligenceAgreementStatus.class),
                boundedEnum(source.riskMismatchStatus(), EngineIntelligenceRiskMismatchStatus.class),
                boundedEnum(source.scoreDeltaBucket(), EngineIntelligenceScoreDeltaBucket.class)
        ));
    }

    private EngineIntelligenceDiagnosticSignal validatedDiagnosticSignal(
            int contractVersion,
            EngineIntelligenceDiagnosticSignal source
    ) {
        requireShape(source);
        return publicContract(() -> EngineIntelligenceDiagnosticSignal.forContractVersion(
                contractVersion,
                allowedEngineId(contractVersion, source.engineId()),
                boundedEnum(source.engineType(), FraudEngineType.class),
                boundedEnum(source.engineStatus(), FraudEngineStatus.class),
                boundedEnum(source.signalCategory(), EngineIntelligenceSignalCategory.class),
                boundedOptionalEnum(source.riskLevel(), RiskLevel.class),
                boundedEnum(source.scoreBucket(), EngineIntelligenceScoreBucket.class),
                boundedPublicReasonCode(contractVersion, source.engineId(), source.reasonCode())
        ));
    }

    private EngineIntelligenceWarningSummary validatedWarning(EngineIntelligenceWarningSummary source) {
        requireShape(source);
        return publicContract(() -> new EngineIntelligenceWarningSummary(
                boundedEnum(source.code(), EngineIntelligenceWarningCode.class),
                source.count()
        ));
    }

    private String allowedEngineId(int contractVersion, String engineId) {
        String safe = boundedString(engineId);
        if (!FraudEngineIdentityContract.isKnownEngineId(contractVersion, safe)) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
        }
        return safe;
    }

    private String boundedPublicReasonCode(int contractVersion, String engineId, String reasonCode) {
        if (reasonCode != null && EngineIntelligenceReasonCodePolicy.isKnownReasonCode(contractVersion, reasonCode)) {
            if (reasonCode.length() > MAX_STRING_LENGTH
                    || reasonCode.chars().anyMatch(Character::isISOControl)) {
                throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
            }
            try {
                EngineIntelligenceReasonCodePolicy.requireOwnedByEngine(contractVersion, engineId, reasonCode);
            } catch (RuntimeException exception) {
                throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED);
            }
            return reasonCode;
        }
        String safe = boundedString(reasonCode);
        try {
            EngineIntelligenceReasonCodePolicy.requireOwnedByEngine(contractVersion, engineId, safe);
        } catch (RuntimeException exception) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED);
        }
        return safe;
    }

    private <T extends Enum<T>> T boundedEnum(T value, Class<T> enumType) {
        requireShape(value);
        boundedString(value.toString());
        if (!List.of(enumType.getEnumConstants()).contains(value)) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
        }
        return value;
    }

    private <T extends Enum<T>> T boundedOptionalEnum(T value, Class<T> enumType) {
        if (value == null) {
            return null;
        }
        return boundedEnum(value, enumType);
    }

    private String boundedString(String value) {
        if (value == null || value.isBlank()
                || value.chars().anyMatch(Character::isISOControl)
                || containsForbiddenText(value)) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
        }
        if (value.length() > MAX_STRING_LENGTH) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED);
        }
        return value;
    }

    private boolean containsForbiddenText(String value) {
        String compact = value.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
        return FORBIDDEN_COMPACT_TEXT.stream().anyMatch(compact::contains);
    }

    private <T, R> List<R> copyBounded(
            List<T> source,
            int maximum,
            Function<T, R> mapper
    ) {
        requireShape(source);
        if (source.size() > maximum) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED);
        }
        return source.stream().map(mapper).toList();
    }

    private <T> T publicContract(Supplier<T> factory) {
        try {
            return factory.get();
        } catch (EngineIntelligenceProjectionValidationException exception) {
            throw exception;
        } catch (RuntimeException exception) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
        }
    }

    private void requireShape(Object value) {
        if (value == null) {
            throw validation(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
        }
    }

    private EngineIntelligenceProjectionValidationException validation(
            EngineIntelligenceProjectionOmissionReason reason
    ) {
        return new EngineIntelligenceProjectionValidationException(reason);
    }
}
