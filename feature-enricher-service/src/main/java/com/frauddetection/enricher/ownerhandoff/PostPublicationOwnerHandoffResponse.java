package com.frauddetection.enricher.ownerhandoff;

import java.time.Instant;

public record PostPublicationOwnerHandoffResponse(Status status, String requestDigest, Instant verifiedAt, Instant validUntil) {
    public enum Status { VERIFIED, PENDING, UNAVAILABLE, DENIED, CONFLICT }

    public PostPublicationOwnerHandoffResponse {
        if (status == null || requestDigest == null || !requestDigest.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
        if (status == Status.VERIFIED && (verifiedAt == null || validUntil == null || !validUntil.isAfter(verifiedAt))) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
        if (status != Status.VERIFIED && (verifiedAt != null || validUntil != null)) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
    }

    @Override public String toString() { return "PostPublicationOwnerHandoffResponse[" + status + "]"; }
}
