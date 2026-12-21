package com.frauddetection.scoring.context;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.features.FeatureSnapshotWireValueNormalizer;
import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.domain.OccurrenceScoringResultReuse;

import java.time.Instant;
import java.util.Map;
import java.util.Objects;

public record ScoringContext(
        TransactionEnrichedEvent transaction,
        Map<String, Object> featureSnapshot,
        ScoringMode mode,
        String correlationId,
        Instant receivedAt,
        SourceLineage sourceLineage,
        String runId,
        OccurrenceScoringResultReuse occurrenceResults
) {
    public ScoringContext(TransactionEnrichedEvent transaction, Map<String, Object> featureSnapshot, ScoringMode mode,
                          String correlationId, Instant receivedAt) {
        this(transaction, featureSnapshot, mode, correlationId, receivedAt,
                SourceLineage.unavailable(SourceLineage.State.UNVERIFIED), MongoSourceOccurrenceStore.INITIAL_RUN, null);
    }

    public ScoringContext(TransactionEnrichedEvent transaction, Map<String, Object> featureSnapshot, ScoringMode mode,
                          String correlationId, Instant receivedAt, SourceLineage sourceLineage) {
        this(transaction, featureSnapshot, mode, correlationId, receivedAt, sourceLineage,
                MongoSourceOccurrenceStore.INITIAL_RUN, null);
    }

    public ScoringContext {
        transaction = Objects.requireNonNull(transaction, "transaction is required");
        featureSnapshot = copyFeatureSnapshot(featureSnapshot);
        mode = Objects.requireNonNull(mode, "mode is required");
        correlationId = ScoringContextValuePolicy.requireCorrelationId(correlationId);
        receivedAt = Objects.requireNonNull(receivedAt, "receivedAt is required");
        sourceLineage = Objects.requireNonNull(sourceLineage, "sourceLineage is required").forEnriched(transaction, featureSnapshot);
        runId = Objects.requireNonNull(runId, "runId is required");
        occurrenceResults = occurrenceResults == null
                ? new OccurrenceScoringResultReuse(transaction, featureSnapshot, sourceLineage, runId)
                : occurrenceResults;
        if (!occurrenceResults.isBoundTo(transaction, featureSnapshot, sourceLineage, runId)) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_BINDING_MISMATCH");
        }
    }

    private static Map<String, Object> copyFeatureSnapshot(Map<String, Object> source) {
        Objects.requireNonNull(source, "featureSnapshot is required");
        for (Map.Entry<String, Object> entry : source.entrySet()) {
            if (entry.getKey() == null) {
                throw new IllegalArgumentException("featureSnapshot must not contain null keys");
            }
            if (entry.getValue() == null) {
                throw new IllegalArgumentException("featureSnapshot must not contain null values");
            }
        }
        return FeatureSnapshotWireValueNormalizer.normalize(source);
    }
}
