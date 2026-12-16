package com.frauddetection.enricher.graph;

import java.time.Instant;
import java.util.Objects;

/** Untrusted selection and time hints; this value contains no identity scope, principal or grant. */
public record GraphInvestigationSelectionRequest(int contractVersion,
                                                 String occurrenceSelectionHint,
                                                 Instant fromInclusive,
                                                 Instant untilExclusive,
                                                 int requestedPageSize) {
    public static final int CONTRACT_VERSION = 1;

    public GraphInvestigationSelectionRequest {
        Objects.requireNonNull(occurrenceSelectionHint, "GRAPH_SELECTION_HINT_REQUIRED");
        GraphValidation.millisecondInstant(fromInclusive);
        GraphValidation.millisecondInstant(untilExclusive);
        if (contractVersion != CONTRACT_VERSION
                || !occurrenceSelectionHint.matches("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
                || requestedPageSize < 1) {
            throw new IllegalArgumentException("GRAPH_SELECTION_REQUEST_INVALID");
        }
    }

    @Override public String toString() { return "GraphInvestigationSelectionRequest[bounded,redacted]"; }
}
