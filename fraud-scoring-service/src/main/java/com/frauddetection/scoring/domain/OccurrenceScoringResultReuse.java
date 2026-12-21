package com.frauddetection.scoring.domain;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.features.FeatureSnapshotWireValueNormalizer;
import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.scoring.config.ScoringMode;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

/** Holds raw engine results for one immutable scoring occurrence and run only. */
public final class OccurrenceScoringResultReuse {

    public enum Purpose {
        RULES_PRIMARY(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID),
        RULES_FALLBACK(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID),
        RULES_SHADOW(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID),
        RULES_COMPARISON(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID),
        ML_PRIMARY(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID),
        ML_SHADOW(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID),
        ML_COMPARISON(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID);

        private final String engineId;

        Purpose(String engineId) {
            this.engineId = engineId;
        }

        String engineId() {
            return engineId;
        }
    }

    private final TransactionEnrichedEvent event;
    private final Map<String, Object> featureSnapshot;
    private final SourceLineage sourceLineage;
    private final String runId;
    private final Map<String, Entry> entries = new HashMap<>();

    public OccurrenceScoringResultReuse(
            TransactionEnrichedEvent event,
            Map<String, Object> featureSnapshot,
            SourceLineage sourceLineage,
            String runId
    ) {
        this.event = Objects.requireNonNull(event, "event is required");
        this.featureSnapshot = FeatureSnapshotWireValueNormalizer.normalize(
                Objects.requireNonNull(featureSnapshot, "featureSnapshot is required")
        );
        this.sourceLineage = Objects.requireNonNull(sourceLineage, "sourceLineage is required")
                .forEnriched(event, this.featureSnapshot);
        this.runId = requireRunId(runId);
    }

    public synchronized void record(
            String engineId,
            ScoringMode mode,
            Purpose purpose,
            FraudScoreResult result
    ) {
        Objects.requireNonNull(engineId, "engineId is required");
        Objects.requireNonNull(mode, "mode is required");
        Objects.requireNonNull(purpose, "purpose is required");
        Objects.requireNonNull(result, "result is required");
        if (!purpose.engineId().equals(engineId) || !Objects.equals(featureSnapshot, result.featureSnapshot())) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_BINDING_MISMATCH");
        }
        if (entries.putIfAbsent(engineId, new Entry(mode, purpose, result)) != null) {
            throw new IllegalStateException("SCORING_RESULT_REUSE_DUPLICATE_ENGINE_RESULT");
        }
    }

    public synchronized Optional<FraudScoreResult> reusableForDiagnostic(
            String engineId,
            ScoringMode mode,
            TransactionEnrichedEvent candidateEvent,
            Map<String, Object> candidateFeatureSnapshot,
            SourceLineage candidateSourceLineage,
            String candidateRunId
    ) {
        Objects.requireNonNull(engineId, "engineId is required");
        Objects.requireNonNull(mode, "mode is required");
        if (!matches(candidateEvent, candidateFeatureSnapshot, candidateSourceLineage, candidateRunId)) {
            return Optional.empty();
        }
        Entry entry = entries.get(engineId);
        if (entry == null || entry.mode() != mode || !supportsDiagnosticProjection(engineId, mode, entry.purpose())) {
            return Optional.empty();
        }
        return Optional.of(entry.result());
    }

    public boolean isBoundTo(
            TransactionEnrichedEvent candidateEvent,
            Map<String, Object> candidateFeatureSnapshot,
            SourceLineage candidateSourceLineage,
            String candidateRunId
    ) {
        return matches(candidateEvent, candidateFeatureSnapshot, candidateSourceLineage, candidateRunId);
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof OccurrenceScoringResultReuse candidate)) {
            return false;
        }
        return matches(candidate.event, candidate.featureSnapshot, candidate.sourceLineage, candidate.runId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(
                System.identityHashCode(event),
                featureSnapshot,
                sourceLineage.state(),
                sourceLineage.receiptId(),
                sourceLineage.source(),
                sourceLineage.eventCommitment(),
                runId
        );
    }

    private boolean matches(
            TransactionEnrichedEvent candidateEvent,
            Map<String, Object> candidateFeatureSnapshot,
            SourceLineage candidateSourceLineage,
            String candidateRunId
    ) {
        return event == candidateEvent
                && Objects.equals(featureSnapshot, candidateFeatureSnapshot)
                && sameLineage(sourceLineage, candidateSourceLineage)
                && Objects.equals(runId, candidateRunId);
    }

    private boolean sameLineage(SourceLineage left, SourceLineage right) {
        return left == right || right != null
                && left.state() == right.state()
                && Objects.equals(left.receiptId(), right.receiptId())
                && Objects.equals(left.source(), right.source())
                && Objects.equals(left.eventCommitment(), right.eventCommitment());
    }

    private boolean supportsDiagnosticProjection(String engineId, ScoringMode mode, Purpose purpose) {
        if (FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID.equals(engineId)) {
            return switch (mode) {
                case RULE_BASED -> purpose == Purpose.RULES_PRIMARY;
                case ML -> purpose == Purpose.RULES_FALLBACK;
                case SHADOW -> purpose == Purpose.RULES_SHADOW;
                case COMPARE -> purpose == Purpose.RULES_COMPARISON;
            };
        }
        if (FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID.equals(engineId)) {
            return switch (mode) {
                case RULE_BASED -> false;
                case ML -> purpose == Purpose.ML_PRIMARY;
                case SHADOW -> purpose == Purpose.ML_SHADOW;
                case COMPARE -> purpose == Purpose.ML_COMPARISON;
            };
        }
        return false;
    }

    private static String requireRunId(String value) {
        if (value == null || !(MongoSourceOccurrenceStore.INITIAL_RUN.equals(value)
                || value.matches("rescore:[A-Za-z0-9._:-]{1,119}"))) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_RUN_REQUIRED");
        }
        return value;
    }

    private record Entry(ScoringMode mode, Purpose purpose, FraudScoreResult result) {
    }
}
