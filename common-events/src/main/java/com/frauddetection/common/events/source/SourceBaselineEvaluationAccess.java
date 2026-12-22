package com.frauddetection.common.events.source;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;

import java.util.Arrays;
import java.util.Optional;

/** Scoring-private access to the exact baseline facts sealed with a published initial occurrence. */
@FunctionalInterface
public interface SourceBaselineEvaluationAccess {
    Optional<Snapshot> find(TransactionEnrichedEvent input, SourceOccurrenceAccess.Reference occurrence);

    record Snapshot(String commitment, byte[] payload) {
        public Snapshot {
            if (commitment == null || !commitment.matches("[0-9a-f]{64}") || payload == null || payload.length == 0) {
                throw new IllegalArgumentException("SOURCE_BASELINE_SNAPSHOT_INVALID");
            }
            payload = Arrays.copyOf(payload, payload.length);
        }

        @Override public byte[] payload() { return Arrays.copyOf(payload, payload.length); }
        @Override public String toString() { return "SourceBaselineSnapshot[redacted]"; }
    }
}
