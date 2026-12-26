package com.frauddetection.scoring.domain;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.source.SourceBaselineEvaluationAccess;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Objects;

/** Strict bounded codec for the encrypted private baseline occurrence payload. */
public final class PrivateBaselineEvaluationRecordCodec {
    private static final JsonMapper JSON = JsonMapper.builder().findAndAddModules()
            .enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
            .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private PrivateBaselineEvaluationRecordCodec() { }

    public static byte[] encode(PrivateBaselineEvaluationRecord record) {
        Objects.requireNonNull(record, "PRIVATE_BASELINE_RECORD_REQUIRED");
        try {
            byte[] payload = JSON.writeValueAsBytes(record);
            if (payload.length < 1 || payload.length > PrivateBaselineEvaluationRecord.MAX_PAYLOAD_BYTES) {
                throw invalid();
            }
            return payload;
        } catch (RuntimeException failure) {
            if (failure instanceof IllegalStateException state && "PRIVATE_BASELINE_CODEC_UNAVAILABLE".equals(state.getMessage())) {
                throw state;
            }
            throw invalid();
        }
    }

    public static PrivateBaselineEvaluationRecord decode(SourceBaselineEvaluationAccess.Snapshot snapshot,
                                                         TransactionEnrichedEvent input,
                                                         SourceLineage authorization,
                                                         TransactionScoredEvent event) {
        Objects.requireNonNull(snapshot, "PRIVATE_BASELINE_SNAPSHOT_REQUIRED");
        Objects.requireNonNull(input, "PRIVATE_BASELINE_INPUT_REQUIRED");
        Objects.requireNonNull(authorization, "PRIVATE_BASELINE_AUTHORITY_REQUIRED");
        Objects.requireNonNull(event, "PRIVATE_BASELINE_EVENT_REQUIRED");
        try {
            byte[] payload = snapshot.payload();
            if (payload.length > PrivateBaselineEvaluationRecord.MAX_PAYLOAD_BYTES || !commitment(payload).equals(snapshot.commitment())) {
                throw invalid();
            }
            SourceLineage narrowedAuthorization = authorization.forEnriched(input, input.featureSnapshot());
            PrivateBaselineEvaluationRecord record = JSON.readValue(payload, PrivateBaselineEvaluationRecord.class);
            if (!SourceOccurrenceRunId.isInitial(record.runId()) || narrowedAuthorization == null
                    || narrowedAuthorization.state() != SourceLineage.State.VERIFIED
                    || !record.receiptId().equals(narrowedAuthorization.receiptId())
                    || !record.enrichedCommitment().equals(narrowedAuthorization.eventCommitment())
                    || !record.source().equals(narrowedAuthorization.source())
                    || !record.scoredEventId().equals(event.eventId()) || !record.scoredCreatedAt().equals(event.createdAt())
                    || !record.scoredFingerprint().equals(SourceScoredOccurrence.fingerprint(event))
                    || !record.inputSnapshotCommitment().equals(featureSnapshotCommitment(input))
                    || record.schemaVersion() == PrivateBaselineEvaluationRecord.CURRENT_SCHEMA_VERSION
                        && !record.velocityInputSnapshot().matches(input.featureSnapshot())
                    || !Objects.equals(input.featureSnapshot(), event.featureSnapshot())
                    || !record.selectedBaseline().matches(event)) {
                throw invalid();
            }
            return record;
        } catch (RuntimeException invalid) {
            throw invalid();
        }
    }

    public static String commitment(byte[] payload) {
        if (payload == null || payload.length == 0 || payload.length > PrivateBaselineEvaluationRecord.MAX_PAYLOAD_BYTES) {
            throw invalid();
        }
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(payload)); }
        catch (Exception unavailable) { throw new IllegalStateException("PRIVATE_BASELINE_CODEC_UNAVAILABLE"); }
    }

    public static String featureSnapshotCommitment(TransactionEnrichedEvent input) {
        Objects.requireNonNull(input, "PRIVATE_BASELINE_INPUT_REQUIRED");
        try { return commitment(JSON.writeValueAsBytes(input.featureSnapshot())); }
        catch (RuntimeException unavailable) { throw new IllegalArgumentException("PRIVATE_BASELINE_RECORD_INVALID"); }
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("PRIVATE_BASELINE_RECORD_INVALID"); }
}
