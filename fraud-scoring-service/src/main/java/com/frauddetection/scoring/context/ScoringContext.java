package com.frauddetection.scoring.context;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.features.FeatureSnapshotWireValueNormalizer;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.domain.OccurrenceScoringResultReuse;

import java.time.Instant;
import java.util.Map;
import java.util.Objects;

public record ScoringContext(
        @JsonIgnore TransactionEnrichedEvent transaction,
        @JsonIgnore Map<String, Object> featureSnapshot,
        ScoringMode mode,
        String correlationId,
        Instant receivedAt,
        @JsonIgnore SourceLineage sourceLineage,
        @JsonIgnore String runId,
        @JsonIgnore OccurrenceScoringResultReuse occurrenceResults
) {
    public ScoringContext(TransactionEnrichedEvent transaction, Map<String, Object> featureSnapshot, ScoringMode mode,
                          String correlationId, Instant receivedAt) {
        this(transaction, featureSnapshot, mode, correlationId, receivedAt,
                SourceLineage.unavailable(SourceLineage.State.UNVERIFIED), SourceOccurrenceRunId.INITIAL_RUN, null);
    }

    public ScoringContext(TransactionEnrichedEvent transaction, Map<String, Object> featureSnapshot, ScoringMode mode,
                          String correlationId, Instant receivedAt, SourceLineage sourceLineage) {
        this(transaction, featureSnapshot, mode, correlationId, receivedAt, sourceLineage,
                SourceOccurrenceRunId.INITIAL_RUN, null);
    }

    public ScoringContext {
        transaction = Objects.requireNonNull(transaction, "transaction is required");
        featureSnapshot = copyFeatureSnapshot(featureSnapshot);
        mode = Objects.requireNonNull(mode, "mode is required");
        correlationId = ScoringContextValuePolicy.requireCorrelationId(correlationId);
        receivedAt = Objects.requireNonNull(receivedAt, "receivedAt is required");
        sourceLineage = Objects.requireNonNull(sourceLineage, "sourceLineage is required").forEnriched(transaction, featureSnapshot);
        runId = SourceOccurrenceRunId.require(runId);
        occurrenceResults = occurrenceResults == null
                ? new OccurrenceScoringResultReuse(transaction, featureSnapshot, sourceLineage, runId)
                : occurrenceResults;
        if (!occurrenceResults.isBoundTo(transaction, featureSnapshot, sourceLineage, runId)) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_BINDING_MISMATCH");
        }
    }

    private static Map<String, Object> copyFeatureSnapshot(Map<String, Object> source) {
        return FeatureSnapshotWireValueNormalizer.normalize(
                Objects.requireNonNull(source, "featureSnapshot is required")
        );
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof ScoringContext candidate)) {
            return false;
        }
        return transaction.equals(candidate.transaction)
                && featureSnapshot.equals(candidate.featureSnapshot)
                && mode == candidate.mode
                && correlationId.equals(candidate.correlationId)
                && receivedAt.equals(candidate.receivedAt)
                && sourceLineage == candidate.sourceLineage
                && runId.equals(candidate.runId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(transaction, featureSnapshot, mode, correlationId, receivedAt,
                System.identityHashCode(sourceLineage), runId);
    }

    @Override
    public String toString() {
        return "ScoringContext[mode=" + mode + ", receivedAt=" + receivedAt + "]";
    }
}
