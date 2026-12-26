package com.frauddetection.common.events.source;

import java.util.Objects;

/** Authorized internal consumer seam for the exact later-risk assessment. */
@FunctionalInterface
public interface SourceLaterRiskAssessmentAccess {
    Resolution resolve(SourceLineage authorization, SourceOccurrenceAccess.Reference occurrence);

    enum State { AVAILABLE, INSUFFICIENT, NOT_APPLICABLE, DENIED, FAILED, EXHAUSTED, EXPIRED, PENDING, CONFLICT, UNAVAILABLE }

    record Resolution(State state, LaterRiskAssessment assessment) {
        public Resolution {
            Objects.requireNonNull(state);
            boolean carriesAssessment = state == State.AVAILABLE || state == State.INSUFFICIENT
                    || state == State.FAILED && assessment != null
                    || state == State.DENIED && assessment != null
                    || state == State.EXHAUSTED && assessment != null
                    || state == State.CONFLICT && assessment != null
                    || state == State.EXPIRED && assessment != null;
            if (carriesAssessment != (assessment != null)
                    || state == State.AVAILABLE && assessment.status() != LaterRiskAssessment.Status.SUFFICIENT
                    && assessment.status() != LaterRiskAssessment.Status.DEGRADED
                    || state == State.INSUFFICIENT && assessment.status() != LaterRiskAssessment.Status.INSUFFICIENT_EVIDENCE
                    || state == State.NOT_APPLICABLE && assessment != null
                    || state == State.DENIED && assessment != null && assessment.status() != LaterRiskAssessment.Status.DENIED
                    || state == State.FAILED && assessment != null && assessment.status() != LaterRiskAssessment.Status.FAILED
                    || state == State.EXHAUSTED && assessment != null && assessment.status() != LaterRiskAssessment.Status.EXHAUSTED
                    || state == State.EXPIRED && assessment != null && assessment.status() != LaterRiskAssessment.Status.EXPIRED
                    || state == State.CONFLICT && assessment != null && assessment.status() != LaterRiskAssessment.Status.CONFLICTED) {
                throw new IllegalArgumentException("SOURCE_LATER_RISK_RESOLUTION_INVALID");
            }
        }

        public static Resolution unavailable() { return new Resolution(State.UNAVAILABLE, null); }
        public static Resolution pending() { return new Resolution(State.PENDING, null); }
        public static Resolution notApplicable() { return new Resolution(State.NOT_APPLICABLE, null); }
        public static Resolution of(LaterRiskAssessment assessment) {
            return switch (assessment.status()) {
                case SUFFICIENT, DEGRADED -> new Resolution(State.AVAILABLE, assessment);
                case INSUFFICIENT_EVIDENCE -> new Resolution(State.INSUFFICIENT, assessment);
                case NOT_APPLICABLE -> notApplicable();
                case DENIED -> new Resolution(State.DENIED, assessment);
                case FAILED -> new Resolution(State.FAILED, assessment);
                case EXHAUSTED -> new Resolution(State.EXHAUSTED, assessment);
                case EXPIRED -> new Resolution(State.EXPIRED, assessment);
                case CONFLICTED -> new Resolution(State.CONFLICT, assessment);
            };
        }

        @Override public String toString() { return "SourceLaterRiskAssessmentResolution[" + state + ",redacted]"; }
    }
}
