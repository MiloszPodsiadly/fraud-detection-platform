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

    GraphResolvedInvestigationQuery withRemainingBudget(Duration remainingBudget) {
        Objects.requireNonNull(remainingBudget, "GRAPH_QUERY_REMAINING_BUDGET_REQUIRED");
        if (remainingBudget.isZero() || remainingBudget.isNegative()) {
            throw new IllegalArgumentException("GRAPH_QUERY_DEADLINE_EXCEEDED");
        }
        Duration queryTime = serverLimits.maxQueryTime().compareTo(remainingBudget) <= 0
                ? serverLimits.maxQueryTime() : remainingBudget;
        if (queryTime.toMillis() < 1) {
            throw new IllegalArgumentException("GRAPH_QUERY_DEADLINE_EXCEEDED");
        }
        GraphQueryLimits narrowedLimits = new GraphQueryLimits(serverLimits.maxDepth(), serverLimits.maxNodes(),
                serverLimits.maxEdges(), serverLimits.maxWindow(), serverLimits.maxHistoryRows(),
                serverLimits.maxPageSize(), queryTime);
        return new GraphResolvedInvestigationQuery(resolvedRoot, fromInclusive, untilExclusive, resolvedAt,
                pageSize, narrowedLimits);
    }

    GraphDeviceWitnessOutcome bindVerifiedOutcome(GraphDeviceWitnessOutcome outcome) {
        Objects.requireNonNull(outcome, "GRAPH_INVESTIGATION_OUTCOME_REQUIRED");
        if (outcome.state() != GraphProjectionState.VERIFIED_BOUNDED) {
            return outcome;
        }

        GraphDeviceWitnessOutcome.Witness witness = outcome.witness().orElseThrow();
        GraphOccurrenceRef root = witness.root();
        GraphOccurrenceRef prior = witness.prior();
        boolean invalid = !root.equals(resolvedRoot)
                || !root.scope().equals(prior.scope())
                || root.eventTime().isBefore(fromInclusive)
                || !root.eventTime().isBefore(untilExclusive)
                || prior.eventTime().isBefore(fromInclusive)
                || !prior.eventTime().isBefore(root.eventTime())
                || Duration.between(prior.eventTime(), root.eventTime()).compareTo(serverLimits.maxWindow()) > 0
                || root.eventTime().isAfter(resolvedAt)
                || witness.diagnosticReadAt().isBefore(resolvedAt)
                || witness.diagnosticReadAt().isBefore(root.eventTime())
                || witness.graphAssociationAdmittedAt().isBefore(root.eventTime())
                || witness.graphAssociationAdmittedAt().isAfter(witness.diagnosticReadAt());
        return invalid
                ? GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                        GraphReadReason.REFERENCE_INVALID)
                : outcome;
    }

    @Override public String toString() { return "GraphResolvedInvestigationQuery[bounded,redacted]"; }
}
