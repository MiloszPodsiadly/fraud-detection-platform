package com.frauddetection.alert.engineintelligence.api;

import com.frauddetection.alert.engineintelligence.EngineIntelligenceDiagnosticSignalProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceEngineProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjectionPolicy;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceWarningProjection;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;

import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;

final class EngineIntelligenceReadModelPolicy {

    private static final Pattern TRANSACTION_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]+$");

    private final EngineIntelligenceProjectionPolicy projectionPolicy;

    EngineIntelligenceReadModelPolicy() {
        this(new EngineIntelligenceProjectionPolicy());
    }

    EngineIntelligenceReadModelPolicy(EngineIntelligenceProjectionPolicy projectionPolicy) {
        this.projectionPolicy = Objects.requireNonNull(projectionPolicy, "projectionPolicy is required");
    }

    int maxEngineCount(int contractVersion) {
        return projectionPolicy.maxEngineCount(contractVersion);
    }

    void validate(EngineIntelligenceProjection projection) {
        // Revalidate stored projections before API exposure as defense-in-depth against stale or corrupted Mongo
        // documents. Reusing the public/projection path avoids a third enum
        // and reason-code source of truth.
        EngineIntelligenceProjection source = Objects.requireNonNull(projection, "projection is required");
        String transactionId = projectionPolicy.validatedTransactionId(source.getTransactionId());
        if (!TRANSACTION_ID_PATTERN.matcher(transactionId).matches()) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_TRANSACTION_ID_INVALID");
        }
        int contractVersion = source.getContractVersion();
        int maxEngines = projectionPolicy.maxEngineCount(contractVersion);

        projectionPolicy.validatedCopy(new EngineIntelligenceSummary(
                contractVersion,
                source.getGeneratedAt(),
                bounded(source.getEngines(), maxEngines).stream()
                        .map(engine -> engine(contractVersion, engine))
                        .toList(),
                new EngineIntelligenceComparison(
                        source.getComparisonType(),
                        source.getComparedEngineIds(),
                        source.getComparisonStatus(),
                        source.getRiskMismatchStatus(),
                        source.getScoreDeltaBucket()
                ),
                bounded(source.getDiagnosticSignals(), EngineIntelligenceProjectionPolicy.MAX_DIAGNOSTIC_SIGNALS)
                        .stream()
                        .map(signal -> diagnosticSignal(contractVersion, signal))
                        .toList(),
                bounded(source.getWarnings(), EngineIntelligenceProjectionPolicy.MAX_WARNINGS).stream()
                        .map(this::warning)
                        .toList()
        ));
    }

    private EngineIntelligenceEngineResult engine(
            int contractVersion,
            EngineIntelligenceEngineProjection source
    ) {
        Objects.requireNonNull(source, "engine summary is required");
        return EngineIntelligenceEngineResult.forContractVersion(
                contractVersion,
                source.engineId(),
                source.engineType(),
                source.status(),
                source.riskLevel(),
                source.scoreBucket(),
                bounded(source.reasonCodes(), EngineIntelligenceProjectionPolicy.MAX_REASON_CODES_PER_ENGINE),
                source.modelIdentity()
        );
    }

    private EngineIntelligenceDiagnosticSignal diagnosticSignal(
            int contractVersion,
            EngineIntelligenceDiagnosticSignalProjection source
    ) {
        Objects.requireNonNull(source, "diagnostic signal is required");
        return EngineIntelligenceDiagnosticSignal.forContractVersion(
                contractVersion,
                source.engineId(),
                source.engineType(),
                source.engineStatus(),
                source.signalCategory(),
                source.riskLevel(),
                source.scoreBucket(),
                source.reasonCode()
        );
    }

    private EngineIntelligenceWarningSummary warning(EngineIntelligenceWarningProjection source) {
        Objects.requireNonNull(source, "warning is required");
        return new EngineIntelligenceWarningSummary(source.warningCode(), source.count());
    }

    private <T> List<T> bounded(List<T> values, int maximum) {
        List<T> safeValues = List.copyOf(Objects.requireNonNull(values, "bounded values are required"));
        if (safeValues.size() > maximum) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_READ_MODEL_LIMIT_EXCEEDED");
        }
        return safeValues;
    }
}
