package com.frauddetection.common.events.source;

import java.time.Instant;
import java.util.Objects;

/** Bounded response for owner verification; engine outcomes are discriminated and never fabricated. */
public record PostPublicationOwnerHandoffResponse(
        Status status,
        String requestDigest,
        Instant verifiedAt,
        Instant validUntil,
        ResultEnvelope envelope
) {
    public PostPublicationOwnerHandoffResponse(Status status, String requestDigest, Instant verifiedAt, Instant validUntil) {
        this(status, requestDigest, verifiedAt, validUntil, ResultEnvelope.handoffStatus());
    }

    public PostPublicationOwnerHandoffResponse {
        Objects.requireNonNull(status);
        if (requestDigest == null || !requestDigest.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
        Objects.requireNonNull(envelope);
        if (status == Status.VERIFIED && (verifiedAt == null || validUntil == null || !validUntil.isAfter(verifiedAt))
                || status != Status.VERIFIED && (verifiedAt != null || validUntil != null)
                || status == Status.VERIFIED && envelope.kind() == ResultKind.ENGINE_DENIAL
                || status == Status.DENIED && envelope.kind() == ResultKind.ENGINE_RESULT
                || status != Status.VERIFIED && status != Status.DENIED && envelope.kind() != ResultKind.HANDOFF_STATUS) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
    }

    public enum Status { VERIFIED, PENDING, UNAVAILABLE, DENIED, CONFLICT }
    public enum ResultKind { HANDOFF_STATUS, ENGINE_RESULT, ENGINE_DENIAL }

    public record ResultEnvelope(ResultKind kind, String engineId, String category, String evidenceReference, String denialCode) {
        public ResultEnvelope {
            Objects.requireNonNull(kind);
            switch (kind) {
                case HANDOFF_STATUS -> {
                    if (engineId != null || category != null || evidenceReference != null || denialCode != null) { throw invalid(); }
                }
                case ENGINE_RESULT -> {
                    requireEngine(engineId);
                    if (category == null || !category.matches("[A-Z0-9_]{1,64}")
                            || evidenceReference == null || !evidenceReference.matches("[0-9a-f]{64}") || denialCode != null) {
                        throw invalid();
                    }
                }
                case ENGINE_DENIAL -> {
                    requireEngine(engineId);
                    if (category != null || evidenceReference != null || denialCode == null
                            || !denialCode.matches("[A-Z][A-Z0-9_]{0,63}")) { throw invalid(); }
                }
            }
        }

        public static ResultEnvelope handoffStatus() {
            return new ResultEnvelope(ResultKind.HANDOFF_STATUS, null, null, null, null);
        }

        private static void requireEngine(String engineId) {
            if (engineId == null || !engineId.matches("[a-z][a-z0-9._-]{0,63}")) { throw invalid(); }
        }

        private static IllegalArgumentException invalid() {
            return new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
    }

    @Override public String toString() { return "PostPublicationOwnerHandoffResponse[" + status + "]"; }
}
