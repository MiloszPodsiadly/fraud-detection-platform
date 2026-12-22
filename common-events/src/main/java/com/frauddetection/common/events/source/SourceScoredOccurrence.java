package com.frauddetection.common.events.source;

import com.fasterxml.jackson.annotation.JsonIgnoreType;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineType;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;

/** Private exact fact reference. Source authenticity and the scored fact fingerprint are separate evidence. */
@JsonIgnoreType
public final class SourceScoredOccurrence {
    private final SourceScope source;
    private final String receiptId;
    private final String enrichedCommitment;
    private final String scoredEventId;
    private final Instant scoredCreatedAt;
    private final String scoredFingerprint;
    private final String runId;
    private final String engineIdentityCommitment;
    SourceScoredOccurrence(SourceScope source, String receiptId, String enrichedCommitment,
                           String scoredEventId, Instant scoredCreatedAt, String scoredFingerprint, String runId,
                           String engineIdentityCommitment) {
        this.source = source; this.receiptId = receiptId; this.enrichedCommitment = enrichedCommitment;
        this.scoredEventId = scoredEventId; this.scoredCreatedAt = scoredCreatedAt; this.scoredFingerprint = scoredFingerprint;
        this.runId = runId; this.engineIdentityCommitment = engineIdentityCommitment;
    }
    public SourceScope source() { return source; }
    public String receiptId() { return receiptId; }
    public String enrichedCommitment() { return enrichedCommitment; }
    public String scoredEventId() { return scoredEventId; }
    public Instant scoredCreatedAt() { return scoredCreatedAt; }
    public String scoredFingerprint() { return scoredFingerprint; }
    public String runId() { return runId; }
    public String engineIdentityCommitment() { return engineIdentityCommitment; }

    public static String engineIdentityCommitment(TransactionScoredEvent event) {
        if (event == null || event.engineIntelligence() == null) {
            return engineIdentityCommitment(java.util.List.of());
        }
        var engines = event.engineIntelligence().engines();
        return engineIdentityCommitment(engines.stream()
                .map(engine -> new EngineIdentity(engine.engineId(), engine.engineType())).toList());
    }

    public static String engineIdentityCommitment(java.util.List<EngineIdentity> engines) {
        java.util.ArrayList<String> fields = new java.util.ArrayList<>(1 + engines.size() * 2);
        fields.add(Integer.toString(engines.size()));
        for (EngineIdentity engine : engines) {
            fields.add(engine.engineId());
            fields.add(engine.engineType().name());
        }
        String[] encoded = new String[fields.size() + 1];
        encoded[0] = "source-scored-engine-identities/v1";
        for (int index = 0; index < fields.size(); index++) { encoded[index + 1] = fields.get(index); }
        return SourceReceiptIdentity.digest(encoded);
    }

    public record EngineIdentity(String engineId, FraudEngineType engineType) {
        public EngineIdentity {
            if (engineId == null || !engineId.matches("[A-Za-z0-9._:-]{1,128}") || engineType == null) {
                throw new IllegalArgumentException("SOURCE_SCORED_ENGINE_IDENTITY_INVALID");
            }
        }
    }
    private static final JsonMapper CANONICAL = JsonMapper.builder().findAndAddModules()
            .enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY).enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).build();
    public static String fingerprint(TransactionScoredEvent event) {
        try {
            if (event == null) { throw new IllegalArgumentException(); }
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes(CANONICAL, event)));
        } catch (Exception invalid) { throw new IllegalArgumentException("SOURCE_SCORED_FINGERPRINT_UNAVAILABLE"); }
    }
    static byte[] bytes(JsonMapper mapper, Object value) {
        var output = new java.io.ByteArrayOutputStream() {
            @Override public synchronized void write(int value) {
                if (count == 262_144) { throw new IllegalArgumentException("SOURCE_SCORED_PAYLOAD_TOO_LARGE"); }
                super.write(value);
            }
            @Override public synchronized void write(byte[] data, int offset, int length) {
                if (length > 262_144 - count) { throw new IllegalArgumentException("SOURCE_SCORED_PAYLOAD_TOO_LARGE"); }
                super.write(data, offset, length);
            }
        };
        mapper.writeValue(output, value);
        return output.toByteArray();
    }
    @Override public String toString() { return "SourceScoredOccurrence[redacted]"; }
}
