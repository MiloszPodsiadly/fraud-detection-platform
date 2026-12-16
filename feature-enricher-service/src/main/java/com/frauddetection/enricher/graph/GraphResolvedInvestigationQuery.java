package com.frauddetection.enricher.graph;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/** Internal query minted after the caller has authorized and resolved the untrusted selection hint. */
record GraphResolvedInvestigationQuery(GraphOccurrenceRef resolvedRoot,
                                       Instant fromInclusive,
                                       Instant untilExclusive,
                                       Instant resolvedAt,
                                       int pageSize,
                                       GraphQueryLimits serverLimits) {
    GraphResolvedInvestigationQuery {
        Objects.requireNonNull(resolvedRoot, "GRAPH_RESOLVED_ROOT_REQUIRED");
        Objects.requireNonNull(serverLimits, "GRAPH_QUERY_LIMITS_REQUIRED");
        GraphValidation.millisecondInstant(resolvedAt);
        GraphValidation.millisecondInstant(fromInclusive);
        GraphValidation.millisecondInstant(untilExclusive);
        if (!fromInclusive.isBefore(untilExclusive)
                || Duration.between(fromInclusive, untilExclusive).compareTo(serverLimits.maxWindow()) > 0
                || untilExclusive.isAfter(resolvedAt)
                || resolvedRoot.eventTime().isBefore(fromInclusive)
                || !resolvedRoot.eventTime().isBefore(untilExclusive)
                || resolvedRoot.eventTime().isAfter(resolvedAt)
                || pageSize < 1
                || pageSize > serverLimits.maxPageSize()) {
            throw new IllegalArgumentException("GRAPH_INVESTIGATION_REQUEST_INVALID");
        }
    }

    static GraphResolvedInvestigationQuery afterServerResolution(GraphInvestigationSelectionRequest request,
                                                                  GraphOccurrenceRef resolvedRoot,
                                                                  Instant resolvedAt,
                                                                  GraphQueryLimits serverLimits) {
        Objects.requireNonNull(request, "GRAPH_SELECTION_REQUEST_REQUIRED");
        return new GraphResolvedInvestigationQuery(resolvedRoot, request.fromInclusive(), request.untilExclusive(),
                resolvedAt, request.requestedPageSize(), serverLimits);
    }

    @Override public String toString() { return "GraphResolvedInvestigationQuery[bounded,redacted]"; }
}
