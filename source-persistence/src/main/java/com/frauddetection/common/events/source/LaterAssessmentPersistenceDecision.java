package com.frauddetection.common.events.source;

import java.time.Instant;

/** Pure write-once decision used by the Mongo repository before its atomic compare-and-set. */
final class LaterAssessmentPersistenceDecision {
    enum Outcome { WRITE, REPLAY, CONFLICT, EXPIRED }

    private LaterAssessmentPersistenceDecision() { }

    static Outcome evaluate(String currentState, String currentCommitment, String candidateCommitment,
                            Instant expiresAt, Instant now) {
        if (expiresAt == null || now == null || !expiresAt.isAfter(now) || "EXPIRED".equals(currentState)) {
            return Outcome.EXPIRED;
        }
        if (currentCommitment == null && (currentState == null || "PENDING".equals(currentState)
                || "RETRYABLE".equals(currentState) || "LEASED".equals(currentState))) { return Outcome.WRITE; }
        if ("COMMITTED".equals(currentState) && currentCommitment != null
                && currentCommitment.equals(candidateCommitment)) { return Outcome.REPLAY; }
        return Outcome.CONFLICT;
    }
}
