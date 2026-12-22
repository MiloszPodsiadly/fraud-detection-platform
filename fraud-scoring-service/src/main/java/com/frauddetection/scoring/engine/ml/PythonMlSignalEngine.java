package com.frauddetection.scoring.engine.ml;

import com.frauddetection.common.events.engine.FraudEngineConfidence;
import com.frauddetection.common.events.engine.FraudEngineContribution;
import com.frauddetection.common.events.engine.FraudEngineContributionDirection;
import com.frauddetection.common.events.engine.FraudEngineEvidence;
import com.frauddetection.common.events.engine.FraudEngineEvidenceStatus;
import com.frauddetection.common.events.engine.FraudEngineEvidenceType;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.reason.ReasonCode;
import com.frauddetection.scoring.context.ScoringContext;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.engine.FraudEngineDescriptor;
import com.frauddetection.scoring.engine.FraudSignalEngine;
import com.frauddetection.scoring.engine.FraudSignalEvaluation;
import com.frauddetection.scoring.service.MlFraudScoringEngine;
import org.springframework.web.client.RestClientException;

import java.net.ConnectException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.concurrent.TimeoutException;

public final class PythonMlSignalEngine implements FraudSignalEngine {

    private static final String ENGINE_ID = FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID;
    private static final String ENGINE_LANGUAGE = "python";
    private static final String ENGINE_VERSION = "1.0.0";
    private static final String EVIDENCE_SOURCE = "ML_MODEL";

    private final MlFraudScoringEngine mlSource;

    public PythonMlSignalEngine(MlFraudScoringEngine mlSource) {
        this.mlSource = Objects.requireNonNull(mlSource, "mlSource is required");
    }

    @Override
    public FraudSignalEvaluation evaluate(ScoringContext context) {
        Objects.requireNonNull(context, "context is required");
        var reused = context.occurrenceResults().reusableMlForDiagnostic(context, mlSource);
        if (reused.isPresent()) {
            return mapSourceResult(reused.orElseThrow());
        }
        return context.occurrenceResults().evaluateDiagnosticMl(context, this);
    }

    /** Performs one actual model adapter invocation; the occurrence session owns memoization. */
    public FraudSignalEvaluation evaluateWithoutReuse(ScoringContext context) {
        Objects.requireNonNull(context, "context is required");
        FraudScoreResult sourceResult;
        try {
            sourceResult = mlSource.score(new FraudScoringRequest(
                    context.transaction(),
                    context.featureSnapshot(),
                    context.sourceLineage(),
                    context.runId()
            ));
        } catch (RuntimeException exception) {
            if (isTimeout(exception)) {
                return unavailableResult(FraudEngineStatus.TIMEOUT, PythonMlSignalReasonCode.ML_MODEL_TIMEOUT);
            }
            if (isKnownClientFailure(exception)) {
                return unavailableResult(FraudEngineStatus.UNAVAILABLE, PythonMlSignalReasonCode.ML_CLIENT_ERROR);
            }
            throw exception;
        }
        return mapSourceResult(sourceResult);
    }

    @Override
    public FraudEngineDescriptor descriptor() {
        return new FraudEngineDescriptor(ENGINE_ID, FraudEngineType.ML_MODEL, ENGINE_LANGUAGE, ENGINE_VERSION, false);
    }

    private FraudSignalEvaluation mapSourceResult(FraudScoreResult sourceResult) {
        if (sourceResult == null) {
            return degradedResult(PythonMlSignalReasonCode.ML_MODEL_INVALID_RESPONSE);
        }
        if (modelIdentityValidationFailed(sourceResult)) {
            return degradedResult(PythonMlSignalReasonCode.ML_MODEL_METADATA_MISSING);
        }
        ModelAvailabilityStatus availabilityStatus = modelAvailabilityStatus(sourceResult);
        if (availabilityStatus == ModelAvailabilityStatus.UNAVAILABLE) {
            return unavailableResult(FraudEngineStatus.UNAVAILABLE, PythonMlSignalReasonCode.ML_MODEL_UNAVAILABLE);
        }
        if (availabilityStatus == ModelAvailabilityStatus.MISSING) {
            return degradedResult(PythonMlSignalReasonCode.ML_AVAILABILITY_METADATA_MISSING);
        }
        if (availabilityStatus == ModelAvailabilityStatus.INVALID) {
            return degradedResult(PythonMlSignalReasonCode.ML_AVAILABILITY_METADATA_INVALID);
        }
        if (sourceResult.inferenceTimestamp() == null) {
            return degradedResult(PythonMlSignalReasonCode.ML_INFERENCE_TIMESTAMP_MISSING);
        }
        if (missingModelMetadata(sourceResult)) {
            return degradedResult(PythonMlSignalReasonCode.ML_MODEL_METADATA_MISSING);
        }
        if (sourceResult.fraudScore() == null) {
            return degradedResult(PythonMlSignalReasonCode.ML_SCORE_MISSING);
        }
        if (!Double.isFinite(sourceResult.fraudScore()) || sourceResult.fraudScore() < 0.0d || sourceResult.fraudScore() > 1.0d) {
            return degradedResult(PythonMlSignalReasonCode.ML_SCORE_OUT_OF_RANGE);
        }
        if (sourceResult.riskLevel() == null) {
            return degradedResult(PythonMlSignalReasonCode.ML_MODEL_INVALID_RESPONSE);
        }
        return availableResult(sourceResult);
    }

    private boolean modelIdentityValidationFailed(FraudScoreResult sourceResult) {
        return sourceResult.explanationMetadata() != null
                && Boolean.TRUE.equals(sourceResult.explanationMetadata().get(
                        MlFraudScoringEngine.MODEL_IDENTITY_VALIDATION_FAILED
                ));
    }

    private ModelAvailabilityStatus modelAvailabilityStatus(FraudScoreResult sourceResult) {
        if (sourceResult.explanationMetadata() == null) {
            return ModelAvailabilityStatus.MISSING;
        }
        if (!sourceResult.explanationMetadata().containsKey("modelAvailable")) {
            return ModelAvailabilityStatus.MISSING;
        }
        Object value = sourceResult.explanationMetadata().get("modelAvailable");
        if (!(value instanceof Boolean available)) {
            return ModelAvailabilityStatus.INVALID;
        }
        return available ? ModelAvailabilityStatus.AVAILABLE : ModelAvailabilityStatus.UNAVAILABLE;
    }

    private boolean missingModelMetadata(FraudScoreResult sourceResult) {
        return sourceResult.modelName() == null
                || sourceResult.modelName().isBlank()
                || sourceResult.modelVersion() == null
                || sourceResult.modelVersion().isBlank()
                || sourceResult.featureContractVersion() == null
                || sourceResult.featureContractVersion().isBlank()
                || sourceResult.modelArtifactSha256() == null
                || sourceResult.modelArtifactSha256().isBlank();
    }

    private FraudSignalEvaluation availableResult(FraudScoreResult sourceResult) {
        List<String> reasonCodes = boundedReasonCodes(sourceResult);
        return new FraudSignalEvaluation(
                FraudEngineStatus.AVAILABLE,
                sourceResult.fraudScore(),
                sourceResult.riskLevel(),
                FraudEngineConfidence.UNKNOWN,
                reasonCodes,
                contributions(reasonCodes),
                evidence(reasonCodes, FraudEngineEvidenceStatus.AVAILABLE),
                sourceResult.modelName(),
                sourceResult.modelVersion(),
                sourceResult.featureContractVersion(),
                null,
                sourceResult.inferenceTimestamp(),
                sourceResult.modelArtifactSha256()
        );
    }

    private List<String> boundedReasonCodes(FraudScoreResult sourceResult) {
        List<String> reasonCodes = ReasonCode.supportedWireValues(
                ReasonCode.parseInputList(sourceResult.reasonCodes())
        );
        return reasonCodes.isEmpty()
                ? List.of(PythonMlSignalReasonCode.ML_MODEL_SIGNAL.wireValue())
                : reasonCodes;
    }

    private FraudSignalEvaluation unavailableResult(
            FraudEngineStatus status,
            PythonMlSignalReasonCode reasonCode
    ) {
        return new FraudSignalEvaluation(
                status,
                null,
                null,
                FraudEngineConfidence.UNKNOWN,
                List.of(reasonCode.wireValue()),
                List.of(),
                evidence(reasonCode, FraudEngineEvidenceStatus.UNAVAILABLE),
                null,
                null,
                null,
                reasonCode.wireValue()
        );
    }

    private FraudSignalEvaluation degradedResult(PythonMlSignalReasonCode reasonCode) {
        return new FraudSignalEvaluation(
                FraudEngineStatus.DEGRADED,
                null,
                null,
                FraudEngineConfidence.UNKNOWN,
                List.of(reasonCode.wireValue()),
                List.of(),
                evidence(reasonCode, FraudEngineEvidenceStatus.PARTIAL),
                null,
                null,
                null,
                reasonCode.wireValue()
        );
    }

    private List<FraudEngineContribution> contributions(List<String> reasonCodes) {
        return reasonCodes.stream()
                .map(reasonCode -> new FraudEngineContribution(
                        reasonCode,
                        null,
                        null,
                        FraudEngineContributionDirection.UNKNOWN
                ))
                .toList();
    }

    private List<FraudEngineEvidence> evidence(
            PythonMlSignalReasonCode reasonCode,
            FraudEngineEvidenceStatus status
    ) {
        return evidence(List.of(reasonCode.wireValue()), status);
    }

    private List<FraudEngineEvidence> evidence(
            List<String> reasonCodes,
            FraudEngineEvidenceStatus status
    ) {
        return reasonCodes.stream()
                .map(reasonCode -> new FraudEngineEvidence(
                        evidenceType(status),
                        reasonCode,
                        title(status),
                        "Bounded ML adapter signal.",
                        EVIDENCE_SOURCE,
                        status
                ))
                .toList();
    }

    private FraudEngineEvidenceType evidenceType(FraudEngineEvidenceStatus status) {
        return status == FraudEngineEvidenceStatus.AVAILABLE
                ? FraudEngineEvidenceType.MODEL_EXPLANATION
                : FraudEngineEvidenceType.OPERATIONAL_FALLBACK;
    }

    private String title(FraudEngineEvidenceStatus status) {
        return status == FraudEngineEvidenceStatus.AVAILABLE ? "ML signal" : "ML status";
    }

    private boolean isTimeout(Throwable throwable) {
        for (Throwable current = throwable; current != null; current = current.getCause()) {
            if (current instanceof TimeoutException || current instanceof SocketTimeoutException) {
                return true;
            }
            if (current.getClass().getSimpleName().toLowerCase(Locale.ROOT).contains("timeout")) {
                return true;
            }
        }
        return false;
    }

    private boolean isKnownClientFailure(Throwable throwable) {
        for (Throwable current = throwable; current != null; current = current.getCause()) {
            if (current instanceof RestClientException
                    || current instanceof ConnectException
                    || current instanceof SocketException) {
                return true;
            }
            String simpleName = current.getClass().getSimpleName().toLowerCase(Locale.ROOT);
            if (simpleName.contains("connect") || simpleName.contains("client")) {
                return true;
            }
        }
        return false;
    }

    private enum ModelAvailabilityStatus {
        AVAILABLE,
        UNAVAILABLE,
        MISSING,
        INVALID
    }
}
