package com.frauddetection.scoring.domain;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonIgnoreType;
import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.features.FeatureSnapshotWireValueNormalizer;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.service.MlFraudScoringEngine;
import com.frauddetection.scoring.service.RuleBasedFraudScoringEngine;
import com.frauddetection.scoring.orchestration.runtime.MonotonicTicker;

import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;

/** Internal scoring input. It is not a wire request and owns its occurrence-local result session. */
@JsonIgnoreType
public final class FraudScoringRequest {
    private final TransactionEnrichedEvent event;
    private final Map<String, Object> featureSnapshot;
    private final SourceLineage sourceLineage;
    private final String runId;
    private final OccurrenceScoringResultReuse occurrenceResults;

    public FraudScoringRequest(TransactionEnrichedEvent event, Map<String, Object> featureSnapshot) {
        this(event, featureSnapshot, SourceLineage.unavailable(SourceLineage.State.UNVERIFIED),
                SourceOccurrenceRunId.INITIAL_RUN);
    }

    public FraudScoringRequest(
            TransactionEnrichedEvent event,
            Map<String, Object> featureSnapshot,
            SourceLineage sourceLineage
    ) {
        this(event, featureSnapshot, sourceLineage, SourceOccurrenceRunId.INITIAL_RUN);
    }

    public FraudScoringRequest(
            TransactionEnrichedEvent event,
            Map<String, Object> featureSnapshot,
            SourceLineage sourceLineage,
            String runId
    ) {
        this(event, featureSnapshot, sourceLineage, runId, Clock.systemUTC(), MonotonicTicker.system());
    }

    public FraudScoringRequest(
            TransactionEnrichedEvent event,
            Map<String, Object> featureSnapshot,
            SourceLineage sourceLineage,
            String runId,
            Clock clock,
            MonotonicTicker ticker
    ) {
        this.event = Objects.requireNonNull(event, "event");
        this.featureSnapshot = FeatureSnapshotWireValueNormalizer.normalize(
                Objects.requireNonNull(featureSnapshot, "featureSnapshot")
        );
        this.sourceLineage = Objects.requireNonNull(sourceLineage, "sourceLineage")
                .forEnriched(event, this.featureSnapshot);
        this.runId = SourceOccurrenceRunId.require(runId);
        this.occurrenceResults = new OccurrenceScoringResultReuse(
                event,
                this.featureSnapshot,
                this.sourceLineage,
                this.runId,
                clock,
                ticker
        );
    }

    public TransactionEnrichedEvent event() {
        return event;
    }

    public Map<String, Object> featureSnapshot() {
        return featureSnapshot;
    }

    @JsonIgnore
    public SourceLineage sourceLineage() {
        return sourceLineage;
    }

    @JsonIgnore
    public String runId() {
        return runId;
    }

    @JsonIgnore
    public OccurrenceScoringResultReuse occurrenceResults() {
        return occurrenceResults;
    }

    public Instant now() {
        return occurrenceResults.now();
    }

    public FraudScoreResult scoreRules(
            RuleBasedFraudScoringEngine engine,
            ScoringMode mode,
            OccurrenceScoringResultReuse.Purpose purpose
    ) {
        return occurrenceResults.evaluateRules(this, engine, mode, purpose);
    }

    public FraudScoreResult scoreMl(
            MlFraudScoringEngine engine,
            ScoringMode mode,
            OccurrenceScoringResultReuse.Purpose purpose
    ) {
        return occurrenceResults.evaluateMl(this, engine, mode, purpose);
    }

    public static FraudScoringRequest from(TransactionEnrichedEvent event) {
        return from(event, SourceLineage.unavailable(SourceLineage.State.UNVERIFIED));
    }

    public static FraudScoringRequest from(TransactionEnrichedEvent event, SourceLineage lineage) {
        return from(event, lineage, SourceOccurrenceRunId.INITIAL_RUN);
    }

    public static FraudScoringRequest from(TransactionEnrichedEvent event, SourceLineage lineage, String runId) {
        return from(event, lineage, runId, Clock.systemUTC(), MonotonicTicker.system());
    }

    public static FraudScoringRequest from(
            TransactionEnrichedEvent event,
            SourceLineage lineage,
            String runId,
            Clock clock,
            MonotonicTicker ticker
    ) {
        Objects.requireNonNull(event, "event");
        Map<String, Object> snapshot = event.featureSnapshot() == null ? Map.of() : event.featureSnapshot();
        return new FraudScoringRequest(event, snapshot, lineage, runId, clock, ticker);
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof FraudScoringRequest candidate)) {
            return false;
        }
        return event.equals(candidate.event)
                && featureSnapshot.equals(candidate.featureSnapshot)
                && sourceLineage == candidate.sourceLineage
                && runId.equals(candidate.runId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(event, featureSnapshot, System.identityHashCode(sourceLineage), runId);
    }

    @Override
    public String toString() {
        return "FraudScoringRequest[redacted]";
    }
}
