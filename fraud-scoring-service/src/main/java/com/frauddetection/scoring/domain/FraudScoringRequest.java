package com.frauddetection.scoring.domain;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.SourceLineage;

import java.util.Map;
import java.util.Objects;

public record FraudScoringRequest(
        TransactionEnrichedEvent event,
        Map<String, Object> featureSnapshot,
        SourceLineage sourceLineage,
        String runId,
        OccurrenceScoringResultReuse occurrenceResults
) {
    public FraudScoringRequest(TransactionEnrichedEvent event, Map<String, Object> featureSnapshot) {
        this(event, featureSnapshot, SourceLineage.unavailable(SourceLineage.State.UNVERIFIED),
                MongoSourceOccurrenceStore.INITIAL_RUN, null);
    }

    public FraudScoringRequest(TransactionEnrichedEvent event, Map<String, Object> featureSnapshot, SourceLineage sourceLineage) {
        this(event, featureSnapshot, sourceLineage, MongoSourceOccurrenceStore.INITIAL_RUN, null);
    }

    public FraudScoringRequest(TransactionEnrichedEvent event, Map<String, Object> featureSnapshot,
                               SourceLineage sourceLineage, String runId) {
        this(event, featureSnapshot, sourceLineage, runId, null);
    }

    public FraudScoringRequest {
        Objects.requireNonNull(event, "event");
        Objects.requireNonNull(featureSnapshot, "featureSnapshot");
        sourceLineage = Objects.requireNonNull(sourceLineage, "sourceLineage").forEnriched(event, featureSnapshot);
        Objects.requireNonNull(runId, "runId");
        occurrenceResults = occurrenceResults == null
                ? new OccurrenceScoringResultReuse(event, featureSnapshot, sourceLineage, runId)
                : occurrenceResults;
        if (!occurrenceResults.isBoundTo(event, featureSnapshot, sourceLineage, runId)) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_BINDING_MISMATCH");
        }
    }
    public static FraudScoringRequest from(TransactionEnrichedEvent event) {
        return from(event, SourceLineage.unavailable(SourceLineage.State.UNVERIFIED));
    }
    public static FraudScoringRequest from(TransactionEnrichedEvent event, SourceLineage lineage) {
        return from(event, lineage, MongoSourceOccurrenceStore.INITIAL_RUN);
    }
    public static FraudScoringRequest from(TransactionEnrichedEvent event, SourceLineage lineage, String runId) {
        Map<String, Object> snapshot = event.featureSnapshot() == null ? Map.of() : event.featureSnapshot();
        return new FraudScoringRequest(event, snapshot, lineage, runId);
    }
}
