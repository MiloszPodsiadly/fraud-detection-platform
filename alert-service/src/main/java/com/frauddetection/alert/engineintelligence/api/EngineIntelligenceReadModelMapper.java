package com.frauddetection.alert.engineintelligence.api;

import com.frauddetection.alert.engineintelligence.EngineIntelligenceDiagnosticSignalProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceEngineProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjectionPolicy;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceWarningProjection;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Objects;

@Component
public class EngineIntelligenceReadModelMapper {

    private final EngineIntelligenceReadModelPolicy policy;

    public EngineIntelligenceReadModelMapper() {
        this(new EngineIntelligenceReadModelPolicy());
    }

    EngineIntelligenceReadModelMapper(EngineIntelligenceReadModelPolicy policy) {
        this.policy = Objects.requireNonNull(policy, "policy is required");
    }

    public EngineIntelligenceReadModel map(EngineIntelligenceProjection projection) {
        try {
            return mapValidated(projection);
        } catch (EngineIntelligenceProjectionReadUnavailableException exception) {
            throw exception;
        } catch (RuntimeException exception) {
            throw new EngineIntelligenceProjectionReadUnavailableException();
        }
    }

    private EngineIntelligenceReadModel mapValidated(EngineIntelligenceProjection projection) {
        EngineIntelligenceProjection source = Objects.requireNonNull(projection, "projection is required");
        policy.validate(source);
        int maxEngines = policy.maxEngineCount(source.getContractVersion());
        List<EngineIntelligenceEngineReadModel> engines = bounded(
                source.getEngines(),
                maxEngines,
                "engine summaries"
        ).stream().map(engine -> mapEngine(source.getContractVersion(), engine)).toList();
        List<EngineIntelligenceDiagnosticSignalReadModel> diagnosticSignals = bounded(
                source.getDiagnosticSignals(),
                EngineIntelligenceProjectionPolicy.MAX_DIAGNOSTIC_SIGNALS,
                "diagnostic signals"
        ).stream().map(signal -> mapDiagnosticSignal(source.getContractVersion(), signal)).toList();
        List<EngineIntelligenceWarningReadModel> warnings = bounded(
                source.getWarnings(),
                EngineIntelligenceProjectionPolicy.MAX_WARNINGS,
                "warnings"
        ).stream().map(this::mapWarning).toList();

        return EngineIntelligenceReadModel.projected(
                source.getTransactionId(),
                source.getContractVersion(),
                source.getGeneratedAt(),
                new EngineIntelligenceComparisonReadModel(
                        source.getComparisonType(),
                        source.getComparedEngineIds(),
                        source.getComparisonStatus(),
                        source.getRiskMismatchStatus(),
                        source.getScoreDeltaBucket()
                ),
                engines,
                diagnosticSignals,
                warnings
        );
    }

    private EngineIntelligenceEngineReadModel mapEngine(
            int contractVersion,
            EngineIntelligenceEngineProjection engine
    ) {
        return new EngineIntelligenceEngineReadModel(
                engine.engineId(),
                engine.engineType(),
                engine.status(),
                engine.riskLevel(),
                engine.scoreBucket(),
                bounded(
                        engine.reasonCodes(),
                        EngineIntelligenceProjectionPolicy.MAX_REASON_CODES_PER_ENGINE,
                        "engine reason codes"
                ),
                engine.modelIdentity(),
                contractVersion
        );
    }

    private EngineIntelligenceDiagnosticSignalReadModel mapDiagnosticSignal(
            int contractVersion,
            EngineIntelligenceDiagnosticSignalProjection signal
    ) {
        return new EngineIntelligenceDiagnosticSignalReadModel(
                signal.engineId(),
                signal.engineType(),
                signal.engineStatus(),
                signal.signalCategory(),
                signal.riskLevel(),
                signal.scoreBucket(),
                signal.reasonCode(),
                contractVersion
        );
    }

    private EngineIntelligenceWarningReadModel mapWarning(EngineIntelligenceWarningProjection warning) {
        return new EngineIntelligenceWarningReadModel(warning.warningCode(), warning.count());
    }

    private <T> List<T> bounded(List<T> values, int maximum, String field) {
        List<T> safeValues = List.copyOf(Objects.requireNonNull(values, field + " are required"));
        if (safeValues.size() > maximum) {
            throw new IllegalStateException(field + " exceed the bounded API limit");
        }
        return safeValues;
    }
}
