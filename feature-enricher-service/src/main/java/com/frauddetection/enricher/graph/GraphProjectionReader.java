package com.frauddetection.enricher.graph;

import com.frauddetection.common.events.source.MongoOperationBudget;
import com.mongodb.MongoException;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.LongSupplier;

/** Internal, read-only and deliberately unwired bounded Graph projection reader. */
final class GraphProjectionReader {
    private final GraphProjectionDao store;
    private final GraphRelationAuthority ownerAuthority;
    private final GraphPrivateReadGrantVerifier grantVerifier;
    private final GraphQueryLimits limits;
    private final GraphReadCursorCodec cursors;
    private final Clock clock;
    private final LongSupplier nanoTime;

    GraphProjectionReader(GraphProjectionDao store, GraphRelationAuthority ownerAuthority,
                          GraphPrivateReadGrantVerifier grantVerifier, GraphQueryLimits limits,
                          GraphReadCursorCodec cursors, Clock clock) {
        this(store, ownerAuthority, grantVerifier, limits, cursors, clock, System::nanoTime);
    }

    GraphProjectionReader(GraphProjectionDao store, GraphRelationAuthority ownerAuthority,
                          GraphPrivateReadGrantVerifier grantVerifier, GraphQueryLimits limits,
                          GraphReadCursorCodec cursors, Clock clock, LongSupplier nanoTime) {
        this.store = Objects.requireNonNull(store, "GRAPH_STORE_REQUIRED");
        this.ownerAuthority = Objects.requireNonNull(ownerAuthority, "GRAPH_OWNER_AUTHORITY_REQUIRED");
        this.grantVerifier = Objects.requireNonNull(grantVerifier, "GRAPH_READ_GRANT_VERIFIER_REQUIRED");
        this.limits = Objects.requireNonNull(limits, "GRAPH_QUERY_LIMITS_REQUIRED");
        this.cursors = Objects.requireNonNull(cursors, "GRAPH_CURSOR_CODEC_REQUIRED");
        this.clock = Objects.requireNonNull(clock, "GRAPH_CLOCK_REQUIRED");
        this.nanoTime = Objects.requireNonNull(nanoTime, "GRAPH_NANO_TIME_REQUIRED");
    }

    GraphReadOutcome readAuthorizedOccurrenceNeighbors(String requestingPrincipal,
                                                        GraphPrivateReadGrant grant,
                                                        GraphIdentityScope exactScope,
                                                        GraphOccurrenceRef typedRoot,
                                                        Instant fromInclusive,
                                                        Instant untilExclusive,
                                                        int requestedPageSize,
                                                        String cursor) {
        long started = nanoTime.getAsLong();
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        if (grant == null || exactScope == null || typedRoot == null || requestingPrincipal == null
                || !grant.matches(requestingPrincipal, exactScope, now)
                || !grant.matchesOccurrence(typedRoot)) {
            return GraphReadOutcome.denied(GraphReadReason.GRANT_DENIED);
        }
        if (!exactScope.equals(typedRoot.scope())) {
            return GraphReadOutcome.denied(GraphReadReason.GRANT_DENIED);
        }
        GraphPolicyDecision grantState = verifyGrant(grant, requestingPrincipal, exactScope, now);
        if (grantState != GraphPolicyDecision.AUTHORIZED) { return grantOutcome(grantState); }
        if (!validRange(fromInclusive, untilExclusive, now) || typedRoot.eventTime().isBefore(fromInclusive)
                || !typedRoot.eventTime().isBefore(untilExclusive) || typedRoot.eventTime().isAfter(now)
                || requestedPageSize < 1
                || requestedPageSize > limits.maxPageSize()) {
            return GraphReadOutcome.unavailable(GraphReadReason.LIMIT_EXCEEDED);
        }
        if (!grant.allowsWindow(fromInclusive, untilExclusive)) {
            return GraphReadOutcome.unavailable(GraphReadReason.COVERAGE_UNAVAILABLE);
        }

        GraphReadCursorCodec.Claims page = null;
        Instant asOf = now;
        if (cursor != null) {
            try {
                page = cursors.decode(cursor);
            } catch (IllegalArgumentException invalidCursor) {
                return GraphReadOutcome.denied(GraphReadReason.REFERENCE_INVALID);
            }
            if (!cursorMatches(page, grant, exactScope, typedRoot, fromInclusive, untilExclusive, now)) {
                return GraphReadOutcome.denied(GraphReadReason.REFERENCE_INVALID);
            }
            asOf = Instant.ofEpochMilli(page.asOfMillis());
        }

        List<GraphStoredEdge> stored;
        try {
            stored = store.findOccurrenceNeighbors(exactScope, typedRoot, asOf,
                    limits.maxEdges() + 1, limits.maxPageSize(), limits.maxQueryTime());
        } catch (MongoException | IllegalStateException unavailable) {
            return GraphReadOutcome.unavailable(readFailure(started));
        } catch (IllegalArgumentException invalid) {
            return GraphReadOutcome.unavailable(GraphReadReason.REFERENCE_INVALID);
        }
        if (expired(started)) { return GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED); }
        if (stored.size() > limits.maxEdges()) {
            return GraphReadOutcome.unavailable(GraphReadReason.TRUNCATED_UNVERIFIED);
        }
        if (stored.isEmpty()) {
            return GraphReadOutcome.unavailable(GraphReadReason.COVERAGE_UNAVAILABLE);
        }
        if (grant.ownerAdmitted() && (stored.size() != 1
                || !stored.getFirst().edge().evidence().equals(grant.ownerAdmission().edge().evidence()))) {
            return GraphReadOutcome.denied(GraphReadReason.REFERENCE_INVALID);
        }

        String datasetHash;
        List<GraphEdgeFact> verified = new ArrayList<>(stored.size());
        Set<String> nodes = new java.util.HashSet<>();
        GraphNodeRef rootNode = GraphNodeRef.occurrence(typedRoot);
        nodes.add(rootNode.canonicalId());
        for (GraphStoredEdge row : stored) {
            if (expired(started)) { return GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED); }
            GraphEdgeFact edge = row.edge();
            GraphEvidenceRef evidence = edge.evidence();
            if (row.lifecycle() != GraphEdgeLifecycle.ACTIVE
                    || !edge.from().equals(rootNode) || !evidence.occurrence().equals(typedRoot)
                    || !evidence.scope().equals(exactScope)
                    || evidence.occurrence().eventTime().isAfter(asOf)
                    || !row.validUntil().isAfter(asOf) || !evidence.expiresAt().isAfter(asOf)) {
                return GraphReadOutcome.unavailable(GraphReadReason.REFERENCE_INVALID);
            }
            GraphRelationResolution owner;
            try {
                owner = ownerAuthority.revalidate(evidence, requestingPrincipal);
            } catch (RuntimeException ownerUnavailable) {
                return GraphReadOutcome.unavailable(GraphReadReason.OWNER_UNAVAILABLE);
            }
            if (owner == null || owner.state() != GraphRelationResolution.State.VERIFIED) {
                return ownerOutcome(owner);
            }
            if (!evidence.equals(owner.evidence())) {
                return GraphReadOutcome.unavailable(GraphReadReason.OWNER_UNAVAILABLE);
            }
            Instant verifiedAt = clock.instant();
            if (!row.validUntil().isAfter(verifiedAt) || !owner.validUntil().isAfter(verifiedAt)
                    || !evidence.expiresAt().isAfter(verifiedAt)) {
                return GraphReadOutcome.unavailable(GraphReadReason.RETENTION_EXPIRED);
            }
            nodes.add(edge.to().canonicalId());
            if (nodes.size() > limits.maxNodes()) {
                return GraphReadOutcome.unavailable(GraphReadReason.TRUNCATED_UNVERIFIED);
            }
            verified.add(edge);
        }
        if (expired(started)) { return GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED); }

        List<GraphStoredEdge> postOwnerSnapshot;
        try {
            postOwnerSnapshot = store.findOccurrenceNeighbors(exactScope, typedRoot, asOf,
                    limits.maxEdges() + 1, limits.maxPageSize(), remainingBudget(started));
        } catch (MongoException | IllegalStateException unavailable) {
            return GraphReadOutcome.unavailable(readFailure(started));
        } catch (IllegalArgumentException invalid) {
            return GraphReadOutcome.unavailable(GraphReadReason.REFERENCE_INVALID);
        }
        if (expired(started) || !stored.equals(postOwnerSnapshot)) {
            return GraphReadOutcome.unavailable(expired(started)
                    ? GraphReadReason.DEADLINE_EXCEEDED : GraphReadReason.TRUNCATED_UNVERIFIED);
        }

        for (GraphStoredEdge row : stored) {
            if (expired(started)) { return GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED); }
            GraphReadOutcome ownerFailure = revalidateOwner(row, requestingPrincipal);
            if (ownerFailure != null) { return ownerFailure; }
        }
        List<GraphStoredEdge> finalGraphSnapshot;
        try {
            finalGraphSnapshot = store.findOccurrenceNeighbors(exactScope, typedRoot, asOf,
                    limits.maxEdges() + 1, limits.maxPageSize(), remainingBudget(started));
        } catch (MongoException | IllegalStateException unavailable) {
            return GraphReadOutcome.unavailable(readFailure(started));
        } catch (IllegalArgumentException invalid) {
            return GraphReadOutcome.unavailable(GraphReadReason.REFERENCE_INVALID);
        }
        if (expired(started) || !stored.equals(finalGraphSnapshot)) {
            return GraphReadOutcome.unavailable(expired(started)
                    ? GraphReadReason.DEADLINE_EXCEEDED : GraphReadReason.TRUNCATED_UNVERIFIED);
        }
        GraphPolicyDecision finalGrant = verifyGrant(grant, requestingPrincipal, exactScope, clock.instant());
        if (!grant.matches(requestingPrincipal, exactScope, clock.instant())
                || finalGrant != GraphPolicyDecision.AUTHORIZED) {
            return grantOutcome(finalGrant == GraphPolicyDecision.AUTHORIZED
                    ? GraphPolicyDecision.DENIED : finalGrant);
        }

        datasetHash = datasetHash(stored);
        if (page != null && !page.datasetHash().equals(datasetHash)) {
            return GraphReadOutcome.unavailable(GraphReadReason.TRUNCATED_UNVERIFIED);
        }
        int start = 0;
        if (page != null) {
            int last = -1;
            for (int index = 0; index < stored.size(); index++) {
                if (stored.get(index).edge().canonicalId().equals(page.lastEdgeId())) { last = index; break; }
            }
            if (last < 0) { return GraphReadOutcome.unavailable(GraphReadReason.TRUNCATED_UNVERIFIED); }
            start = last + 1;
        }
        if (start >= verified.size()) { return GraphReadOutcome.unavailable(GraphReadReason.REFERENCE_INVALID); }
        int end = Math.min(start + requestedPageSize, verified.size());
        String next = null;
        if (end < verified.size()) {
            next = cursors.encode(new GraphReadCursorCodec.Claims(scopeHash(exactScope),
                    GraphEdgeType.OCCURRENCE_ASSOCIATED_WITH_DEVICE.name(), rootId(typedRoot),
                    fromInclusive.toEpochMilli(), untilExclusive.toEpochMilli(), asOf.toEpochMilli(),
                    grant.policyVersion(), stored.get(end - 1).edge().canonicalId(), datasetHash));
        }
        return GraphReadOutcome.verifiedBounded(GraphOwnerResolution.afterOwnerRevalidation(),
                verified.subList(start, end), next);
    }

    GraphDeviceWitnessOutcome readAuthorizedOccurrenceDeviceWitnesses(String requestingPrincipal,
                                                                       GraphPrivateReadGrant grant,
                                                                       GraphIdentityScope exactScope,
                                                                       GraphOccurrenceRef typedRoot) {
        return readAuthorizedOccurrenceDeviceWitnesses(requestingPrincipal, grant, exactScope, typedRoot,
                null, null, limits.maxPageSize(), limits);
    }

    GraphDeviceWitnessOutcome readAuthorizedOccurrenceDeviceWitnesses(String requestingPrincipal,
                                                                       GraphPrivateReadGrant grant,
                                                                       GraphResolvedInvestigationQuery query) {
        if (query == null) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.REFERENCE_INVALID);
        }
        GraphQueryLimits effectiveLimits = intersectLimits(limits, query.serverLimits());
        return readAuthorizedOccurrenceDeviceWitnesses(requestingPrincipal, grant,
                query.resolvedRoot().scope(), query.resolvedRoot(), query.fromInclusive(),
                query.untilExclusive(), query.pageSize(), effectiveLimits);
    }

    private GraphDeviceWitnessOutcome readAuthorizedOccurrenceDeviceWitnesses(String requestingPrincipal,
                                                                               GraphPrivateReadGrant grant,
                                                                               GraphIdentityScope exactScope,
                                                                               GraphOccurrenceRef typedRoot,
                                                                               Instant requestedFromInclusive,
                                                                               Instant requestedUntilExclusive,
                                                                               int requestedPageSize,
                                                                               GraphQueryLimits effectiveLimits) {
        long started = nanoTime.getAsLong();
        Instant diagnosticReadAt = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        if (grant == null || exactScope == null || typedRoot == null || requestingPrincipal == null
                || !grant.matches(requestingPrincipal, exactScope, diagnosticReadAt)
                || !grant.matchesOccurrence(typedRoot)
                || !exactScope.equals(typedRoot.scope())) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.DENIED, GraphReadReason.GRANT_DENIED);
        }
        if (typedRoot.eventTime().isAfter(diagnosticReadAt)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.LIMIT_EXCEEDED);
        }
        GraphPolicyDecision initialGrant = verifyGrant(grant, requestingPrincipal, exactScope, diagnosticReadAt);
        if (initialGrant != GraphPolicyDecision.AUTHORIZED) {
            return witnessFailure(grantOutcome(initialGrant));
        }
        if (requestedFromInclusive != null && !grant.allowsWindow(
                requestedFromInclusive, requestedUntilExclusive)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.COVERAGE_UNAVAILABLE);
        }
        // Principal, scope and grant denial take precedence; configured depth is checked before owner or DAO I/O.
        if (effectiveLimits.maxDepth() < 2) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.LIMIT_EXCEEDED);
        }
        if (requestedFromInclusive != null && (requestedUntilExclusive == null
                || !requestedFromInclusive.isBefore(requestedUntilExclusive)
                || typedRoot.eventTime().isBefore(requestedFromInclusive)
                || !typedRoot.eventTime().isBefore(requestedUntilExclusive))) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.REFERENCE_INVALID);
        }
        int effectivePageSize = Math.min(requestedPageSize, effectiveLimits.maxPageSize());

        List<GraphStoredEdge> rootRows;
        try {
            rootRows = store.findOccurrenceNeighbors(exactScope, typedRoot, diagnosticReadAt,
                    effectiveLimits.maxEdges() + 1, effectivePageSize, twoHopRemainingBudget(started));
        } catch (MongoException | IllegalStateException unavailable) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    twoHopReadFailure(started, unavailable));
        } catch (IllegalArgumentException invalid) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.REFERENCE_INVALID);
        }
        if (twoHopExpired(started)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.DEADLINE_EXCEEDED);
        }
        if (rootRows.size() > effectiveLimits.maxEdges()) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.TRUNCATED_UNVERIFIED);
        }
        if (rootRows.isEmpty()) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.COVERAGE_UNAVAILABLE);
        }
        if (grant.ownerAdmitted() && (rootRows.size() != 1
                || !rootRows.getFirst().edge().evidence().equals(grant.ownerAdmission().edge().evidence()))) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.DENIED,
                    GraphReadReason.REFERENCE_INVALID);
        }

        GraphNodeRef rootNode = GraphNodeRef.occurrence(typedRoot);
        Set<String> nodeIds = new java.util.HashSet<>();
        Set<String> edgeIds = new java.util.HashSet<>();
        nodeIds.add(rootNode.canonicalId());
        Map<String, GraphNodeRef> hubMap = new TreeMap<>();
        for (GraphStoredEdge row : rootRows) {
            GraphEdgeFact edge = row.edge();
            GraphEvidenceRef evidence = edge.evidence();
            if (row.lifecycle() != GraphEdgeLifecycle.ACTIVE || row.admittedAt().isAfter(diagnosticReadAt)
                    || !row.validUntil().isAfter(diagnosticReadAt) || !evidence.expiresAt().isAfter(diagnosticReadAt)
                    || !edge.from().equals(rootNode) || edge.type() != GraphEdgeType.OCCURRENCE_ASSOCIATED_WITH_DEVICE
                    || !evidence.occurrence().equals(typedRoot) || !evidence.scope().equals(exactScope)
                    || edge.to().kind() != GraphNodeKind.DEVICE_PSEUDONYM
                    || !edge.to().equals(GraphNodeRef.device(exactScope, evidence.associatedIdentityToken(),
                    evidence.pseudonymKeyVersion()))) {
                return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                        GraphReadReason.REFERENCE_INVALID);
            }
            if (!edgeIds.add(edge.canonicalId())) {
                return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                        GraphReadReason.REFERENCE_INVALID);
            }
            hubMap.put(edge.to().canonicalId(), edge.to());
            nodeIds.add(edge.to().canonicalId());
            if (nodeIds.size() > effectiveLimits.maxNodes()) {
                return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                        GraphReadReason.TRUNCATED_UNVERIFIED);
            }
        }
        if (twoHopExpired(started)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.DEADLINE_EXCEEDED);
        }
        int remainingEdges = effectiveLimits.maxEdges() - rootRows.size();
        if (remainingEdges < 1) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.TRUNCATED_UNVERIFIED);
        }
        Map<String, Instant> rootValidity = new TreeMap<>();
        Map<String, Instant> deviceValidity = new TreeMap<>();
        for (GraphStoredEdge row : rootRows) {
            OwnerValidation validation = revalidateOwnerWithinBudget(row, requestingPrincipal, started);
            if (validation.failure() != null) { return witnessFailure(validation.failure()); }
            rootValidity.put(row.edge().canonicalId(), validation.effectiveValidUntil());
        }
        GraphReadOutcome ownerFailure = currentGrantFailure(grant, requestingPrincipal, exactScope);
        if (ownerFailure != null) { return witnessFailure(ownerFailure); }
        ownerFailure = currentValidityFailure(rootValidity, started);
        if (ownerFailure != null) { return witnessFailure(ownerFailure); }

        // Only root hubs whose current owner evidence passed above may authorize this reverse lookup.
        List<GraphNodeRef> hubs = List.copyOf(hubMap.values());
        Instant fromInclusive = typedRoot.eventTime().minus(effectiveLimits.maxWindow());
        if (fromInclusive.isBefore(Instant.EPOCH)) { fromInclusive = Instant.EPOCH; }
        if (requestedFromInclusive != null && requestedFromInclusive.isAfter(fromInclusive)) {
            fromInclusive = requestedFromInclusive;
        }
        if (!grant.allowsWindow(fromInclusive, typedRoot.eventTime())) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.COVERAGE_UNAVAILABLE);
        }
        List<GraphStoredEdge> deviceRows;
        int deviceLimit = remainingEdges + 1;
        try {
            deviceRows = store.findDeviceOccurrenceNeighbors(exactScope, hubs, fromInclusive,
                    typedRoot.eventTime(), diagnosticReadAt, deviceLimit, effectivePageSize,
                    twoHopRemainingBudget(started));
        } catch (MongoException | IllegalStateException unavailable) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    twoHopReadFailure(started, unavailable));
        } catch (IllegalArgumentException invalid) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.REFERENCE_INVALID);
        }
        if (twoHopExpired(started)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.DEADLINE_EXCEEDED);
        }
        if (deviceRows.isEmpty()) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.COVERAGE_UNAVAILABLE);
        }
        if (deviceRows.size() > remainingEdges) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.TRUNCATED_UNVERIFIED);
        }

        for (GraphStoredEdge row : deviceRows) {
            GraphEdgeFact edge = row.edge();
            GraphEvidenceRef evidence = edge.evidence();
            GraphNodeRef ownerHub = hubMap.get(edge.to().canonicalId());
            GraphOccurrenceRef candidate = evidence.occurrence();
            if (row.lifecycle() != GraphEdgeLifecycle.ACTIVE || row.admittedAt().isAfter(diagnosticReadAt)
                    || !row.validUntil().isAfter(diagnosticReadAt) || !evidence.expiresAt().isAfter(diagnosticReadAt)
                    || edge.type() != GraphEdgeType.OCCURRENCE_ASSOCIATED_WITH_DEVICE
                    || edge.from().kind() != GraphNodeKind.TRANSACTION_OCCURRENCE || ownerHub == null
                    || !edge.to().equals(ownerHub) || !edge.from().scope().equals(exactScope)
                    || !evidence.scope().equals(exactScope) || !candidate.scope().equals(exactScope)
                    || !edge.from().identityToken().equals(candidate.occurrenceToken())
                    || !candidate.eventTime().isBefore(typedRoot.eventTime())
                    || candidate.eventTime().isBefore(fromInclusive) || candidate.equals(typedRoot)) {
                return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                        GraphReadReason.REFERENCE_INVALID);
            }
            if (!edgeIds.add(edge.canonicalId())) {
                return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                        GraphReadReason.REFERENCE_INVALID);
            }
            nodeIds.add(edge.from().canonicalId());
            if (nodeIds.size() > effectiveLimits.maxNodes()) {
                return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                        GraphReadReason.TRUNCATED_UNVERIFIED);
            }
        }

        ownerFailure = currentGrantFailure(grant, requestingPrincipal, exactScope);
        if (ownerFailure != null) { return witnessFailure(ownerFailure); }
        for (GraphStoredEdge row : deviceRows) {
            OwnerValidation validation = revalidateOwnerWithinBudget(row, requestingPrincipal, started);
            if (validation.failure() != null) { return witnessFailure(validation.failure()); }
            deviceValidity.put(row.edge().canonicalId(), validation.effectiveValidUntil());
        }
        ownerFailure = currentGrantFailure(grant, requestingPrincipal, exactScope);
        if (ownerFailure != null) { return witnessFailure(ownerFailure); }

        List<GraphStoredEdge> rootAfterFirstOwnerPass;
        List<GraphStoredEdge> deviceAfterFirstOwnerPass;
        try {
            rootAfterFirstOwnerPass = store.findOccurrenceNeighbors(exactScope, typedRoot, diagnosticReadAt,
                    effectiveLimits.maxEdges() + 1, effectivePageSize, twoHopRemainingBudget(started));
            ownerFailure = currentValidityFailure(rootValidity, started);
            if (ownerFailure == null) { ownerFailure = currentValidityFailure(deviceValidity, started); }
            if (ownerFailure != null) { return witnessFailure(ownerFailure); }
            deviceAfterFirstOwnerPass = store.findDeviceOccurrenceNeighbors(exactScope, hubs, fromInclusive,
                    typedRoot.eventTime(), diagnosticReadAt, deviceLimit, effectivePageSize,
                    twoHopRemainingBudget(started));
        } catch (MongoException | IllegalStateException unavailable) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    twoHopReadFailure(started, unavailable));
        } catch (IllegalArgumentException invalid) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.REFERENCE_INVALID);
        }
        if (twoHopExpired(started) || !rootRows.equals(rootAfterFirstOwnerPass)
                || !deviceRows.equals(deviceAfterFirstOwnerPass)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, twoHopExpired(started)
                    ? GraphReadReason.DEADLINE_EXCEEDED : GraphReadReason.TRUNCATED_UNVERIFIED);
        }

        for (GraphStoredEdge row : rootRows) {
            OwnerValidation validation = revalidateOwnerWithinBudget(row, requestingPrincipal, started);
            if (validation.failure() != null) { return witnessFailure(validation.failure()); }
            rootValidity.put(row.edge().canonicalId(), validation.effectiveValidUntil());
        }
        ownerFailure = currentGrantFailure(grant, requestingPrincipal, exactScope);
        if (ownerFailure != null) { return witnessFailure(ownerFailure); }
        for (GraphStoredEdge row : deviceRows) {
            OwnerValidation validation = revalidateOwnerWithinBudget(row, requestingPrincipal, started);
            if (validation.failure() != null) { return witnessFailure(validation.failure()); }
            deviceValidity.put(row.edge().canonicalId(), validation.effectiveValidUntil());
        }
        ownerFailure = currentGrantFailure(grant, requestingPrincipal, exactScope);
        if (ownerFailure != null) { return witnessFailure(ownerFailure); }

        List<GraphStoredEdge> rootAfterSecondOwnerPass;
        List<GraphStoredEdge> deviceAfterSecondOwnerPass;
        try {
            rootAfterSecondOwnerPass = store.findOccurrenceNeighbors(exactScope, typedRoot, diagnosticReadAt,
                    effectiveLimits.maxEdges() + 1, effectivePageSize, twoHopRemainingBudget(started));
            ownerFailure = currentValidityFailure(rootValidity, started);
            if (ownerFailure == null) { ownerFailure = currentValidityFailure(deviceValidity, started); }
            if (ownerFailure != null) { return witnessFailure(ownerFailure); }
            deviceAfterSecondOwnerPass = store.findDeviceOccurrenceNeighbors(exactScope, hubs, fromInclusive,
                    typedRoot.eventTime(), diagnosticReadAt, deviceLimit, effectivePageSize,
                    twoHopRemainingBudget(started));
        } catch (MongoException | IllegalStateException unavailable) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    twoHopReadFailure(started, unavailable));
        } catch (IllegalArgumentException invalid) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.REFERENCE_INVALID);
        }
        if (twoHopExpired(started) || !rootRows.equals(rootAfterSecondOwnerPass)
                || !deviceRows.equals(deviceAfterSecondOwnerPass)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, twoHopExpired(started)
                    ? GraphReadReason.DEADLINE_EXCEEDED : GraphReadReason.TRUNCATED_UNVERIFIED);
        }
        // Select a deterministic witness only after both complete owner passes and their Graph fences.
        GraphStoredEdge selectedPrior = deviceRows.stream()
                .min(Comparator.comparing((GraphStoredEdge row) -> row.edge().evidence().occurrence().eventTime())
                        .thenComparing(row -> row.edge().evidence().occurrence().occurrenceToken())
                        .thenComparing(row -> row.edge().canonicalId()))
                .orElseThrow();
        GraphStoredEdge selectedRoot = rootRows.stream()
                .filter(row -> row.edge().to().equals(selectedPrior.edge().to()))
                .min(Comparator.comparing(GraphStoredEdge::admittedAt)
                        .thenComparing(row -> row.edge().canonicalId()))
                .orElse(null);
        if (selectedRoot == null) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.REFERENCE_INVALID);
        }

        Instant graphAssociationAdmittedAt = selectedRoot.admittedAt().isAfter(selectedPrior.admittedAt())
                ? selectedRoot.admittedAt() : selectedPrior.admittedAt();
        String stableWitnessCommitment = GraphCanonical.digest("graph-device-witness/v1",
                selectedRoot.edge().canonicalId(), selectedPrior.edge().canonicalId(),
                selectedRoot.admittedAt().toString(), selectedPrior.admittedAt().toString());
        Instant policyCheckAt = clock.instant();
        GraphPolicyDecision finalGrant = verifyGrant(grant, requestingPrincipal, exactScope, policyCheckAt);
        Instant finalNow = clock.instant();
        if (!grant.matches(requestingPrincipal, exactScope, finalNow)
                || finalGrant != GraphPolicyDecision.AUTHORIZED) {
            return witnessFailure(grantOutcome(finalGrant == GraphPolicyDecision.AUTHORIZED
                    ? GraphPolicyDecision.DENIED : finalGrant));
        }
        if (twoHopExpired(started)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE, GraphReadReason.DEADLINE_EXCEEDED);
        }
        if (expiredAt(rootValidity, finalNow) || expiredAt(deviceValidity, finalNow)) {
            return GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                    GraphReadReason.RETENTION_EXPIRED);
        }
        return GraphDeviceWitnessOutcome.verified(new GraphDeviceWitnessOutcome.Witness(typedRoot,
                selectedPrior.edge().evidence().occurrence(), selectedPrior.edge().evidence().pseudonymKeyVersion(),
                graphAssociationAdmittedAt, diagnosticReadAt, stableWitnessCommitment));
    }

    private static GraphQueryLimits intersectLimits(GraphQueryLimits configured, GraphQueryLimits requested) {
        return new GraphQueryLimits(Math.min(configured.maxDepth(), requested.maxDepth()),
                Math.min(configured.maxNodes(), requested.maxNodes()),
                Math.min(configured.maxEdges(), requested.maxEdges()),
                configured.maxWindow().compareTo(requested.maxWindow()) <= 0
                        ? configured.maxWindow() : requested.maxWindow(),
                Math.min(configured.maxHistoryRows(), requested.maxHistoryRows()),
                Math.min(configured.maxPageSize(), requested.maxPageSize()),
                configured.maxQueryTime().compareTo(requested.maxQueryTime()) <= 0
                        ? configured.maxQueryTime() : requested.maxQueryTime());
    }

    private OwnerValidation revalidateOwnerWithinBudget(GraphStoredEdge row, String requestingPrincipal,
                                                        long started) {
        if (twoHopExpired(started)) { return OwnerValidation.failed(GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED)); }
        Duration remaining;
        try {
            remaining = twoHopRemainingBudget(started);
        } catch (IllegalStateException exhausted) {
            return OwnerValidation.failed(GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED));
        }
        GraphRelationResolution owner;
        try {
            owner = ownerAuthority.revalidate(row.edge().evidence(), requestingPrincipal, remaining);
        } catch (RuntimeException unavailable) {
            GraphReadReason reason = MongoOperationBudget.isDeadlineFailure(unavailable)
                    ? GraphReadReason.DEADLINE_EXCEEDED : GraphReadReason.OWNER_UNAVAILABLE;
            return OwnerValidation.failed(GraphReadOutcome.unavailable(reason));
        }
        if (twoHopExpired(started)) { return OwnerValidation.failed(GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED)); }
        if (owner == null || owner.state() != GraphRelationResolution.State.VERIFIED) {
            return OwnerValidation.failed(ownerOutcome(owner));
        }
        if (!row.edge().evidence().equals(owner.evidence())) {
            return OwnerValidation.failed(GraphReadOutcome.unavailable(GraphReadReason.OWNER_UNAVAILABLE));
        }
        Instant effectiveValidUntil = min(row.validUntil(), min(owner.validUntil(), row.edge().evidence().expiresAt()));
        Instant now = clock.instant();
        if (row.lifecycle() != GraphEdgeLifecycle.ACTIVE || !effectiveValidUntil.isAfter(now)) {
            return OwnerValidation.failed(GraphReadOutcome.unavailable(GraphReadReason.RETENTION_EXPIRED));
        }
        return OwnerValidation.verified(effectiveValidUntil);
    }

    private GraphReadOutcome currentValidityFailure(Map<String, Instant> validityByEdge, long started) {
        if (twoHopExpired(started)) { return GraphReadOutcome.unavailable(GraphReadReason.DEADLINE_EXCEEDED); }
        return expiredAt(validityByEdge, clock.instant())
                ? GraphReadOutcome.unavailable(GraphReadReason.RETENTION_EXPIRED) : null;
    }

    private static boolean expiredAt(Map<String, Instant> validityByEdge, Instant now) {
        return validityByEdge.values().stream().anyMatch(validUntil -> !validUntil.isAfter(now));
    }

    private static Instant min(Instant first, Instant second) {
        return first.isBefore(second) ? first : second;
    }

    private GraphReadOutcome currentGrantFailure(GraphPrivateReadGrant grant, String requestingPrincipal,
                                                  GraphIdentityScope exactScope) {
        Instant now = clock.instant();
        GraphPolicyDecision decision = verifyGrant(grant, requestingPrincipal, exactScope, now);
        if (!grant.matches(requestingPrincipal, exactScope, now)
                || decision != GraphPolicyDecision.AUTHORIZED) {
            return grantOutcome(decision == GraphPolicyDecision.AUTHORIZED
                    ? GraphPolicyDecision.DENIED : decision);
        }
        return null;
    }

    private static GraphDeviceWitnessOutcome witnessFailure(GraphReadOutcome outcome) {
        return GraphDeviceWitnessOutcome.from(outcome);
    }

    private GraphPolicyDecision verifyGrant(GraphPrivateReadGrant grant, String principal,
                                           GraphIdentityScope scope, Instant now) {
        try {
            return grantVerifier.verify(grant, principal, scope, now);
        } catch (RuntimeException unavailable) {
            return GraphPolicyDecision.UNAVAILABLE;
        }
    }

    private boolean validRange(Instant from, Instant until, Instant now) {
        if (from == null || until == null) { return false; }
        try {
            GraphValidation.millisecondInstant(from);
            GraphValidation.millisecondInstant(until);
            return !from.isBefore(Instant.EPOCH) && until.isAfter(from) && !until.isAfter(now)
                    && Duration.between(from, until).compareTo(limits.maxWindow()) <= 0;
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private boolean cursorMatches(GraphReadCursorCodec.Claims page, GraphPrivateReadGrant grant,
                                  GraphIdentityScope scope, GraphOccurrenceRef root, Instant from,
                                  Instant until, Instant now) {
        return page.scopeHash().equals(scopeHash(scope))
                && page.edgeType().equals(GraphEdgeType.OCCURRENCE_ASSOCIATED_WITH_DEVICE.name())
                && page.rootId().equals(rootId(root))
                && page.fromMillis() == from.toEpochMilli() && page.untilMillis() == until.toEpochMilli()
                && page.policyVersion() == grant.policyVersion() && page.asOfMillis() <= now.toEpochMilli()
                && Duration.between(Instant.ofEpochMilli(page.asOfMillis()), now).compareTo(limits.maxQueryTime()) <= 0;
    }

    private boolean expired(long started) {
        return nanoTime.getAsLong() - started >= limits.maxQueryTime().toNanos();
    }

    private boolean twoHopExpired(long started) {
        return Thread.currentThread().isInterrupted() || expired(started);
    }

    private Duration twoHopRemainingBudget(long started) {
        if (Thread.currentThread().isInterrupted()) {
            throw new IllegalStateException("GRAPH_READ_DEADLINE_EXCEEDED");
        }
        return remainingBudget(started);
    }

    private GraphReadReason twoHopReadFailure(long started, RuntimeException failure) {
        return twoHopExpired(started) || MongoOperationBudget.isDeadlineFailure(failure)
                ? GraphReadReason.DEADLINE_EXCEEDED : GraphReadReason.SOURCE_UNAVAILABLE;
    }

    private Duration remainingBudget(long started) {
        long remaining = limits.maxQueryTime().toNanos() - (nanoTime.getAsLong() - started);
        if (remaining <= 0) { throw new IllegalStateException("GRAPH_READ_DEADLINE_EXCEEDED"); }
        return Duration.ofNanos(remaining);
    }

    private GraphReadReason readFailure(long started) {
        return expired(started) ? GraphReadReason.DEADLINE_EXCEEDED : GraphReadReason.SOURCE_UNAVAILABLE;
    }

    private GraphReadOutcome revalidateOwner(GraphStoredEdge row, String requestingPrincipal) {
        GraphRelationResolution current;
        try {
            current = ownerAuthority.revalidate(row.edge().evidence(), requestingPrincipal);
        } catch (RuntimeException unavailable) {
            return GraphReadOutcome.unavailable(GraphReadReason.OWNER_UNAVAILABLE);
        }
        if (current == null || current.state() != GraphRelationResolution.State.VERIFIED) {
            return ownerOutcome(current);
        }
        if (!row.edge().evidence().equals(current.evidence())) {
            return GraphReadOutcome.unavailable(GraphReadReason.OWNER_UNAVAILABLE);
        }
        Instant now = clock.instant();
        if (!row.validUntil().isAfter(now) || !current.validUntil().isAfter(now)
                || !row.edge().evidence().expiresAt().isAfter(now)) {
            return GraphReadOutcome.unavailable(GraphReadReason.RETENTION_EXPIRED);
        }
        return null;
    }

    private static String scopeHash(GraphIdentityScope scope) {
        return GraphCanonical.digest("graph-read-scope/v1", scope.sourceIssuerToken(), scope.institutionToken(),
                scope.sourceToken(), scope.sourceEpochToken(), Integer.toString(scope.identityVersion()));
    }

    private static String rootId(GraphOccurrenceRef occurrence) {
        return GraphCanonical.digest("graph-read-occurrence-root/v1", scopeHash(occurrence.scope()),
                occurrence.occurrenceToken(), Long.toString(occurrence.eventTime().toEpochMilli()));
    }

    private static String datasetHash(List<GraphStoredEdge> rows) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (GraphStoredEdge row : rows) {
                update(digest, row.edge().canonicalId());
                update(digest, row.lifecycle().name());
                update(digest, Long.toString(row.admittedAt().toEpochMilli()));
                update(digest, Long.toString(row.validUntil().toEpochMilli()));
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (Exception unavailable) {
            throw new IllegalStateException("GRAPH_READ_FINGERPRINT_UNAVAILABLE");
        }
    }

    private static void update(MessageDigest digest, String value) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        digest.update(ByteBuffer.allocate(Integer.BYTES).putInt(bytes.length).array());
        digest.update(bytes);
    }

    private static GraphReadOutcome grantOutcome(GraphPolicyDecision decision) {
        return decision == GraphPolicyDecision.DENIED
                ? GraphReadOutcome.denied(GraphReadReason.GRANT_DENIED)
                : GraphReadOutcome.unavailable(GraphReadReason.POLICY_UNAVAILABLE);
    }

    private static GraphReadOutcome ownerOutcome(GraphRelationResolution owner) {
        if (owner == null) { return GraphReadOutcome.unavailable(GraphReadReason.OWNER_UNAVAILABLE); }
        return switch (owner.state()) {
            case VERIFIED -> throw new IllegalArgumentException("GRAPH_OWNER_OUTCOME_INVALID");
            case PENDING -> GraphReadOutcome.pending(owner.reason());
            case UNAVAILABLE -> GraphReadOutcome.unavailable(owner.reason());
            case DENIED -> GraphReadOutcome.denied(owner.reason());
            case CONFLICT -> GraphReadOutcome.conflict();
        };
    }

    private record OwnerValidation(GraphReadOutcome failure, Instant effectiveValidUntil) {
        private OwnerValidation {
            if ((failure == null) == (effectiveValidUntil == null)) {
                throw new IllegalArgumentException("GRAPH_OWNER_VALIDATION_RESULT_INVALID");
            }
        }

        static OwnerValidation failed(GraphReadOutcome failure) {
            return new OwnerValidation(Objects.requireNonNull(failure), null);
        }

        static OwnerValidation verified(Instant effectiveValidUntil) {
            return new OwnerValidation(null, Objects.requireNonNull(effectiveValidUntil));
        }
    }
}
