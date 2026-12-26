package com.frauddetection.scoring.engine.velocity;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecord;
import com.frauddetection.scoring.context.ScoringContext;
import com.frauddetection.scoring.engine.FraudEngineDescriptor;
import com.frauddetection.scoring.engine.FraudSignalEngine;
import com.frauddetection.scoring.engine.FraudSignalEvaluation;
import com.frauddetection.scoring.features.FeatureSnapshotReaderFactory;

import java.util.Objects;
import java.time.Instant;
import java.util.List;

public final class VelocitySignalEngine implements FraudSignalEngine {
    private static final String ENGINE_LANGUAGE = "java";

    private final VelocityFeatureReader featureReader;
    private final VelocityInputValidator inputValidator;
    private final VelocityResultFactory resultFactory;

    public VelocitySignalEngine(FeatureSnapshotReaderFactory readerFactory) {
        this(
                new VelocityFeatureReader(readerFactory),
                new VelocityInputValidator(),
                new VelocityResultFactory()
        );
    }

    VelocitySignalEngine(
            VelocityFeatureReader featureReader,
            VelocityInputValidator inputValidator,
            VelocityResultFactory resultFactory
    ) {
        this.featureReader = Objects.requireNonNull(featureReader, "featureReader is required");
        this.inputValidator = Objects.requireNonNull(inputValidator, "inputValidator is required");
        this.resultFactory = Objects.requireNonNull(resultFactory, "resultFactory is required");
    }

    @Override
    public FraudSignalEvaluation evaluate(ScoringContext context) {
        Objects.requireNonNull(context, "context is required");
        return evaluateInputs(featureReader.read(context));
    }

    /** Evaluates only the sealed pre-score snapshot, after durable publication has been acknowledged. */
    PostPublicationSnapshotEvaluation evaluatePostPublicationSnapshot(
            PrivateBaselineEvaluationRecord baseline,
            Instant publicationAcknowledgedAt,
            Instant evaluationStartedAt,
            Instant evaluatedAt
    ) {
        Objects.requireNonNull(baseline, "VELOCITY_BASELINE_REQUIRED");
        Objects.requireNonNull(publicationAcknowledgedAt, "VELOCITY_PUBLICATION_ACK_REQUIRED");
        Objects.requireNonNull(evaluationStartedAt, "VELOCITY_EVALUATION_START_REQUIRED");
        Objects.requireNonNull(evaluatedAt, "VELOCITY_EVALUATION_TIME_REQUIRED");
        Instant cutoffAt = baseline.scoredCreatedAt();
        if (baseline.schemaVersion() != PrivateBaselineEvaluationRecord.CURRENT_SCHEMA_VERSION
                || baseline.velocityInputSnapshot() == null
                || publicationAcknowledgedAt.isBefore(cutoffAt)
                || evaluationStartedAt.isBefore(publicationAcknowledgedAt)
                || evaluatedAt.isBefore(evaluationStartedAt)
                || baseline.inputAvailableAt().isAfter(cutoffAt)) {
            throw new IllegalArgumentException("VELOCITY_POSTPUBLICATION_SNAPSHOT_BINDING_INVALID");
        }
        VelocityInputValidation validation = inputValidator.validate(featureReader.read(baseline.velocityInputSnapshot()));
        if (validation.readiness() != VelocityInputReadiness.READY) {
            PostPublicationSnapshotStatus status = validation.readiness() == VelocityInputReadiness.UNAVAILABLE
                    ? PostPublicationSnapshotStatus.UNAVAILABLE : PostPublicationSnapshotStatus.INSUFFICIENT;
            return PostPublicationSnapshotEvaluation.unavailable(baseline, publicationAcknowledgedAt,
                    evaluationStartedAt, evaluatedAt, status, validation.reasonCode().wireValue());
        }
        ValidatedVelocityInputs inputs = validation.validated();
        VelocitySignalPolicy.VelocityDecision decision = VelocitySignalPolicy.decide(
                new VelocitySignalPolicy.VelocityFacts(inputs.recentTransactionCount(),
                        inputs.recentAmountSumPln(), inputs.transactionVelocityPerMinute()));
        return PostPublicationSnapshotEvaluation.available(baseline, publicationAcknowledgedAt,
                evaluationStartedAt, evaluatedAt, PostPublicationSnapshotCategory.from(decision), decision.reasonCodes());
    }

    private FraudSignalEvaluation evaluateInputs(VelocityInputs values) {
        VelocityInputValidation validation = inputValidator.validate(values);
        if (validation.readiness() != VelocityInputReadiness.READY) {
            return resultFactory.operationalResult(validation);
        }
        ValidatedVelocityInputs inputs = validation.validated();
        VelocitySignalPolicy.VelocityDecision decision = VelocitySignalPolicy.decide(
                new VelocitySignalPolicy.VelocityFacts(
                        inputs.recentTransactionCount(),
                        inputs.recentAmountSumPln(),
                        inputs.transactionVelocityPerMinute()
                )
        );
        return resultFactory.availableResult(decision);
    }

    enum PostPublicationSnapshotStatus { AVAILABLE, INSUFFICIENT, UNAVAILABLE }

    enum PostPublicationSnapshotCategory {
        RAPID_BURST_AND_HIGH_RATE, RAPID_BURST, HIGH_RATE, HIGH_AMOUNT, STANDARD_ACTIVITY;

        static PostPublicationSnapshotCategory from(VelocitySignalPolicy.VelocityDecision decision) {
            if (decision.rapidBurst()) {
                return decision.highRate() ? RAPID_BURST_AND_HIGH_RATE : RAPID_BURST;
            }
            if (decision.highRate()) { return HIGH_RATE; }
            return decision.highAmount() ? HIGH_AMOUNT : STANDARD_ACTIVITY;
        }
    }

    record PostPublicationSnapshotEvaluation(
            String runId,
            String scoredFingerprint,
            String inputSnapshotCommitment,
            Instant inputAvailableAt,
            Instant cutoffAt,
            Instant publicationAcknowledgedAt,
            Instant evaluationStartedAt,
            Instant evaluatedAt,
            PostPublicationSnapshotStatus status,
            PostPublicationSnapshotCategory category,
            List<String> reasonCodes,
            String statusReason
    ) {
        PostPublicationSnapshotEvaluation {
            if (!SourceOccurrenceRunId.isInitial(runId) || !hash(scoredFingerprint)
                    || !hash(inputSnapshotCommitment) || inputAvailableAt == null || cutoffAt == null
                    || publicationAcknowledgedAt == null || evaluationStartedAt == null || evaluatedAt == null
                    || status == null || reasonCodes == null || reasonCodes.size() > 8
                    || (status == PostPublicationSnapshotStatus.AVAILABLE) != (category != null)
                    || (status == PostPublicationSnapshotStatus.AVAILABLE) != (statusReason == null)
                    || inputAvailableAt.isAfter(cutoffAt)
                    || cutoffAt.isAfter(publicationAcknowledgedAt)
                    || publicationAcknowledgedAt.isAfter(evaluationStartedAt)
                    || evaluationStartedAt.isAfter(evaluatedAt)) {
                throw new IllegalArgumentException("VELOCITY_POSTPUBLICATION_RESULT_INVALID");
            }
            reasonCodes = List.copyOf(reasonCodes);
        }

        private static PostPublicationSnapshotEvaluation available(PrivateBaselineEvaluationRecord baseline,
                Instant acknowledgedAt, Instant startedAt, Instant evaluatedAt,
                PostPublicationSnapshotCategory category, List<String> reasonCodes) {
            return new PostPublicationSnapshotEvaluation(baseline.runId(), baseline.scoredFingerprint(),
                    baseline.inputSnapshotCommitment(), baseline.inputAvailableAt(), baseline.scoredCreatedAt(),
                    acknowledgedAt, startedAt, evaluatedAt, PostPublicationSnapshotStatus.AVAILABLE,
                    category, reasonCodes, null);
        }

        private static PostPublicationSnapshotEvaluation unavailable(PrivateBaselineEvaluationRecord baseline,
                Instant acknowledgedAt, Instant startedAt, Instant evaluatedAt,
                PostPublicationSnapshotStatus status, String reason) {
            return new PostPublicationSnapshotEvaluation(baseline.runId(), baseline.scoredFingerprint(),
                    baseline.inputSnapshotCommitment(), baseline.inputAvailableAt(), baseline.scoredCreatedAt(),
                    acknowledgedAt, startedAt, evaluatedAt, status, null, List.of(reason), reason);
        }

        private static boolean hash(String value) { return value != null && value.matches("[0-9a-f]{64}"); }

        @Override public String toString() { return "VelocityPostPublicationSnapshotEvaluation[redacted]"; }
    }

    @Override
    public FraudEngineDescriptor descriptor() {
        return new FraudEngineDescriptor(
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                FraudEngineType.VELOCITY,
                ENGINE_LANGUAGE,
                VelocitySignalPolicy.ENGINE_VERSION,
                false
        );
    }
}
