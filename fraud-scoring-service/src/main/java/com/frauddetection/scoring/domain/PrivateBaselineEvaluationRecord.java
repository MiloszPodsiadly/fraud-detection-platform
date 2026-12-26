package com.frauddetection.scoring.domain;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.features.FraudFeatureContract;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.evidence.ScoringEvidenceItem;
import com.frauddetection.common.events.ml.MlModelIdentityPolicy;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.scoring.features.FeatureSnapshotValue;
import com.frauddetection.scoring.features.FeatureSnapshotValueStatus;
import com.frauddetection.scoring.config.ScoringMode;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** Encrypted scoring-owned capture of actual baseline outputs for one exact initial occurrence. */
public record PrivateBaselineEvaluationRecord(
        int schemaVersion,
        String runId,
        String receiptId,
        String enrichedCommitment,
        SourceScope source,
        String scoredEventId,
        Instant scoredCreatedAt,
        String scoredFingerprint,
        String inputSnapshotCommitment,
        VelocityInputSnapshot velocityInputSnapshot,
        Instant inputAvailableAt,
        Instant capturedAt,
        ScoringMode scoringMode,
        String selectedEngineId,
        BaselineOutput selectedBaseline,
        List<EngineEvaluation> engineEvaluations
) {
    public static final int CURRENT_SCHEMA_VERSION = 2;
    public static final int MAX_PAYLOAD_BYTES = 131_072;

    public PrivateBaselineEvaluationRecord {
        if ((schemaVersion != 1 && schemaVersion != CURRENT_SCHEMA_VERSION)
                || (schemaVersion == CURRENT_SCHEMA_VERSION) != (velocityInputSnapshot != null)
                || !SourceOccurrenceRunId.isInitial(runId)
                || !hash(receiptId) || !hash(enrichedCommitment) || source == null
                || !reference(scoredEventId) || scoredCreatedAt == null || !hash(scoredFingerprint)
                || !hash(inputSnapshotCommitment) || inputAvailableAt == null || capturedAt == null
                || inputAvailableAt.isAfter(scoredCreatedAt) || capturedAt.isBefore(inputAvailableAt) || scoringMode == null
                || !knownBaselineEngine(selectedEngineId) || selectedBaseline == null
                || !selectedEngineId.equals(selectedEngineFor(selectedBaseline)) || engineEvaluations == null
                || engineEvaluations.size() != 2) {
            throw new IllegalArgumentException("PRIVATE_BASELINE_RECORD_INVALID");
        }
        engineEvaluations = List.copyOf(engineEvaluations);
        if (!engineEvaluations.stream().map(EngineEvaluation::engineId).toList().equals(List.of(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID))
                || engineEvaluations.stream().anyMatch(value -> !knownBaselineEngine(value.engineId())
                || !inputSnapshotCommitment.equals(value.inputSnapshotCommitment())
                || value.evaluationStartedAt() != null && value.evaluationStartedAt().isBefore(inputAvailableAt)
                || value.evaluatedAt() != null && value.evaluatedAt().isAfter(capturedAt))) {
            throw new IllegalArgumentException("PRIVATE_BASELINE_ENGINE_SCOPE_INVALID");
        }
    }

    public static PrivateBaselineEvaluationRecord capture(
            String runId,
            SourceLineage sourceLineage,
            TransactionScoredEvent event,
            String inputSnapshotCommitment,
            Instant inputAvailableAt,
            Instant capturedAt,
            ScoringMode mode,
            String selectedEngineId,
            BaselineOutput selectedBaseline,
            List<EngineEvaluation> engineEvaluations
    ) {
        if (sourceLineage == null || sourceLineage.state() != SourceLineage.State.VERIFIED || event == null) {
            throw new IllegalArgumentException("PRIVATE_BASELINE_SOURCE_BINDING_REQUIRED");
        }
        if (!selectedBaseline.matches(event)) {
            throw new IllegalArgumentException("PRIVATE_BASELINE_SELECTED_RESULT_MISMATCH");
        }
        return new PrivateBaselineEvaluationRecord(CURRENT_SCHEMA_VERSION, runId, sourceLineage.receiptId(),
                sourceLineage.eventCommitment(), sourceLineage.source(), event.eventId(), event.createdAt(),
                SourceScoredOccurrence.fingerprint(event), inputSnapshotCommitment,
                VelocityInputSnapshot.capture(event.featureSnapshot()), inputAvailableAt, capturedAt, mode,
                selectedEngineId, selectedBaseline, engineEvaluations);
    }

    /** Minimal immutable pre-score values needed by the later Velocity diagnostic. */
    public record VelocityInputSnapshot(
            VelocityField<Integer> recentTransactionCount,
            VelocityField<String> recentTransactionCountWindow,
            VelocityField<BigDecimal> recentAmountSumPln,
            VelocityField<Double> transactionVelocityPerMinute
    ) {
        public VelocityInputSnapshot {
            Objects.requireNonNull(recentTransactionCount, "VELOCITY_COUNT_SNAPSHOT_REQUIRED");
            Objects.requireNonNull(recentTransactionCountWindow, "VELOCITY_WINDOW_SNAPSHOT_REQUIRED");
            Objects.requireNonNull(recentAmountSumPln, "VELOCITY_AMOUNT_SNAPSHOT_REQUIRED");
            Objects.requireNonNull(transactionVelocityPerMinute, "VELOCITY_RATE_SNAPSHOT_REQUIRED");
        }

        public static VelocityInputSnapshot capture(Map<String, Object> featureSnapshot) {
            Objects.requireNonNull(featureSnapshot, "VELOCITY_FEATURE_SNAPSHOT_REQUIRED");
            return new VelocityInputSnapshot(
                    VelocityField.capture(featureSnapshot, FraudFeatureContract.RECENT_TRANSACTION_COUNT, Integer.class),
                    VelocityField.capture(featureSnapshot, FraudFeatureContract.RECENT_TRANSACTION_COUNT_WINDOW, String.class),
                    VelocityField.capture(featureSnapshot, FraudFeatureContract.RECENT_AMOUNT_SUM_PLN, BigDecimal.class),
                    VelocityField.capture(featureSnapshot, FraudFeatureContract.TRANSACTION_VELOCITY_PER_MINUTE, Double.class));
        }

        public boolean matches(Map<String, Object> featureSnapshot) {
            try { return equals(capture(featureSnapshot)); }
            catch (RuntimeException invalid) { return false; }
        }
    }

    public record VelocityField<T>(VelocityFieldStatus status, T value, String actualType) {
        public VelocityField {
            Objects.requireNonNull(status, "VELOCITY_FIELD_STATUS_REQUIRED");
            if (status == VelocityFieldStatus.PRESENT && (value == null || actualType != null)
                    || status == VelocityFieldStatus.MISSING && (value != null || actualType != null)
                    || status == VelocityFieldStatus.INVALID_TYPE && (value != null || actualType == null
                        || !actualType.matches("[A-Za-z0-9_$.-]{1,64}"))) {
                throw new IllegalArgumentException("VELOCITY_FIELD_SNAPSHOT_INVALID");
            }
        }

        private static <T> VelocityField<T> capture(Map<String, Object> features, String key, Class<T> expectedType) {
            if (!features.containsKey(key)) { return new VelocityField<>(VelocityFieldStatus.MISSING, null, null); }
            Object value = features.get(key);
            return value != null && value.getClass() == expectedType
                    ? new VelocityField<>(VelocityFieldStatus.PRESENT, expectedType.cast(value), null)
                    : new VelocityField<>(VelocityFieldStatus.INVALID_TYPE, null,
                        value == null ? "null" : value.getClass().getSimpleName());
        }

        public FeatureSnapshotValue<T> asFeatureValue(String key) {
            return switch (status) {
                case PRESENT -> FeatureSnapshotValue.present(key, value);
                case MISSING -> FeatureSnapshotValue.missing(key);
                case INVALID_TYPE -> new FeatureSnapshotValue<>(key, FeatureSnapshotValueStatus.INVALID_TYPE, null, actualType);
            };
        }
    }

    public enum VelocityFieldStatus { PRESENT, MISSING, INVALID_TYPE }

    private static boolean knownBaselineEngine(String engineId) {
        return FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID.equals(engineId)
                || FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID.equals(engineId);
    }

    private static String selectedEngineFor(BaselineOutput output) {
        return "ML".equals(output.scoringStrategy())
                ? FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID
                : FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID;
    }

    private static boolean reference(String value) {
        return value != null && value.matches("[A-Za-z0-9._:-]{1,128}");
    }

    private static boolean hash(String value) {
        return value != null && value.matches("[0-9a-f]{64}");
    }

    @Override public String toString() { return "PrivateBaselineEvaluationRecord[redacted]"; }

    public record EngineEvaluation(
            String engineId,
            FraudEngineType engineType,
            ScoringMode scoringMode,
            OccurrenceScoringResultReuse.Purpose purpose,
            String implementationId,
            String inputSnapshotCommitment,
            EvaluationStatus status,
            Instant evaluationStartedAt,
            Instant evaluatedAt,
            BaselineOutput output
    ) {
        public EngineEvaluation {
            if (!knownBaselineEngine(engineId) || engineType == null || !purposeMatches(engineId, engineType)
                    || scoringMode == null || !hash(inputSnapshotCommitment) || status == null) {
                throw new IllegalArgumentException("PRIVATE_BASELINE_ENGINE_RESULT_INVALID");
            }
            if (status == EvaluationStatus.NOT_EXECUTED) {
                if (purpose != null || implementationId != null || evaluationStartedAt != null
                        || evaluatedAt != null || output != null) {
                    throw new IllegalArgumentException("PRIVATE_BASELINE_ENGINE_RESULT_INVALID");
                }
            } else if (purpose != expectedPurpose(engineId, scoringMode) || !validImplementation(implementationId)
                    || evaluationStartedAt == null || evaluatedAt == null || evaluatedAt.isBefore(evaluationStartedAt)
                    || (status == EvaluationStatus.FAILED || status == EvaluationStatus.UNAVAILABLE) && output != null
                    || status == EvaluationStatus.EVALUATED && output == null) {
                throw new IllegalArgumentException("PRIVATE_BASELINE_ENGINE_RESULT_INVALID");
            }
        }

        private static boolean purposeMatches(String engineId, FraudEngineType type) {
            return FraudEngineIdentityContract.expectedTypeFor(engineId).orElse(null) == type;
        }

        private static OccurrenceScoringResultReuse.Purpose expectedPurpose(String engineId, ScoringMode mode) {
            if (FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID.equals(engineId)) {
                return switch (mode) {
                    case RULE_BASED -> OccurrenceScoringResultReuse.Purpose.RULES_PRIMARY;
                    case ML -> OccurrenceScoringResultReuse.Purpose.RULES_FALLBACK;
                    case SHADOW -> OccurrenceScoringResultReuse.Purpose.RULES_SHADOW;
                    case COMPARE -> OccurrenceScoringResultReuse.Purpose.RULES_COMPARISON;
                };
            }
            return switch (mode) {
                case RULE_BASED -> OccurrenceScoringResultReuse.Purpose.ML_BASELINE_EVALUATION;
                case ML -> OccurrenceScoringResultReuse.Purpose.ML_PRIMARY;
                case SHADOW -> OccurrenceScoringResultReuse.Purpose.ML_SHADOW;
                case COMPARE -> OccurrenceScoringResultReuse.Purpose.ML_COMPARISON;
            };
        }

        private static boolean validImplementation(String value) {
            return value != null && value.matches("[A-Za-z0-9_$.-]{1,256}");
        }

        @Override public String toString() { return "BaselineEngineEvaluation[" + status + ",redacted]"; }
    }

    public enum EvaluationStatus { EVALUATED, NOT_EXECUTED, FAILED, UNAVAILABLE }

    /** Bounded decision output projection; excludes feature snapshots, explanations and arbitrary score detail maps. */
    public record BaselineOutput(
            Double score,
            RiskLevel riskLevel,
            String scoringStrategy,
            String modelName,
            String modelVersion,
            String featureContractVersion,
            String modelArtifactSha256,
            Instant inferenceTimestamp,
            List<String> reasonCodes,
            Boolean alertRecommended,
            List<ScoringEvidenceItem> scoringEvidence
    ) {
        public BaselineOutput {
            modelName = MlModelIdentityPolicy.optionalModelName(modelName, "modelName");
            modelVersion = MlModelIdentityPolicy.optionalModelVersion(modelVersion, "modelVersion");
            featureContractVersion = MlModelIdentityPolicy.optionalFeatureContractVersion(
                    featureContractVersion, "featureContractVersion");
            modelArtifactSha256 = MlModelIdentityPolicy.optionalArtifactSha256(modelArtifactSha256, "modelArtifactSha256");
            if (score != null && (!Double.isFinite(score) || score < 0 || score > 1)
                    || scoringStrategy == null || scoringStrategy.isBlank() || scoringStrategy.length() > 64
                    || reasonCodes == null || reasonCodes.size() > 64 || scoringEvidence == null || scoringEvidence.size() > 64) {
                throw new IllegalArgumentException("PRIVATE_BASELINE_OUTPUT_INVALID");
            }
            if ("ML".equals(scoringStrategy)) {
                MlModelIdentityPolicy.requireAtomicArtifactIdentity(modelName, modelVersion, featureContractVersion,
                        modelArtifactSha256);
            } else if (featureContractVersion != null || modelArtifactSha256 != null) {
                throw new IllegalArgumentException("PRIVATE_BASELINE_OUTPUT_INVALID");
            }
            reasonCodes = List.copyOf(reasonCodes);
            scoringEvidence = List.copyOf(scoringEvidence);
        }

        static BaselineOutput from(FraudScoreResult result) {
            Objects.requireNonNull(result);
            return new BaselineOutput(result.fraudScore(), result.riskLevel(), result.scoringStrategy(), result.modelName(),
                    result.modelVersion(), result.featureContractVersion(), result.modelArtifactSha256(), result.inferenceTimestamp(),
                    result.reasonCodes() == null ? List.of() : result.reasonCodes(), result.alertRecommended(), result.scoringEvidence());
        }

        boolean matches(TransactionScoredEvent event) {
            return event != null && Objects.equals(score, event.fraudScore()) && riskLevel == event.riskLevel()
                    && Objects.equals(scoringStrategy, event.scoringStrategy()) && Objects.equals(modelName, event.modelName())
                    && Objects.equals(modelVersion, event.modelVersion())
                    && Objects.equals(inferenceTimestamp, event.inferenceTimestamp())
                    && Objects.equals(reasonCodes, event.reasonCodes())
                    && Objects.equals(alertRecommended, event.alertRecommended())
                    && Objects.equals(scoringEvidence, event.scoringEvidence());
        }

        @Override public String toString() { return "BaselineOutput[scorePresent=" + (score != null) + ",redacted]"; }
    }
}
