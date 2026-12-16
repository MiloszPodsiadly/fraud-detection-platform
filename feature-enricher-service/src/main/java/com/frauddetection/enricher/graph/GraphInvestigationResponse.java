package com.frauddetection.enricher.graph;

import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/** Safe, request-scoped view of a verified retrospective witness. Not wired to a runtime endpoint. */
public record GraphInvestigationResponse(int contractVersion,
                                         GraphProjectionState state,
                                         GraphReadReason reason,
                                         EvidenceSemantics semantics,
                                         ServerLimits limits,
                                         Witness witness) {
    public static final int CONTRACT_VERSION = 1;
    // Wire IDs are the canonical lowercase RFC 4122 UUIDv4 strings emitted by UUID.randomUUID().
    private static final Pattern CANONICAL_RENDER_ID = Pattern.compile(
            "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$");
    // UTC Z timestamps retain seconds and canonical 3/6/9 digit fractions without rounding.
    private static final Pattern WIRE_INSTANT = Pattern.compile(
            "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:[0-5]\\d(?:\\.(?:\\d{3}|\\d{6}|\\d{9}))?Z$");

    public GraphInvestigationResponse {
        Objects.requireNonNull(state, "GRAPH_RESPONSE_STATE_REQUIRED");
        Objects.requireNonNull(reason, "GRAPH_RESPONSE_REASON_REQUIRED");
        Objects.requireNonNull(semantics, "GRAPH_RESPONSE_SEMANTICS_REQUIRED");
        Objects.requireNonNull(limits, "GRAPH_RESPONSE_LIMITS_REQUIRED");
        if (contractVersion != CONTRACT_VERSION) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_VERSION_UNSUPPORTED");
        }
        if (state == GraphProjectionState.VERIFIED_BOUNDED
                ? witness == null || reason != GraphReadReason.NONE
                : witness != null || reason == GraphReadReason.NONE) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_STATE_INVALID");
        }
        if (witness != null && (limits.maxDepth() < 2 || witness.nodes().size() > limits.maxNodes()
                || witness.edges().size() > limits.maxEdges())) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_LIMIT_EXCEEDED");
        }
        if (state == GraphProjectionState.CONFLICT && reason != GraphReadReason.CONFLICTING_EVIDENCE) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_STATE_REASON_INVALID");
        }
        if (witness != null) {
            witness.validateWindow(limits.maxWindowMillis());
        }
    }

    static GraphInvestigationResponse from(GraphDeviceWitnessOutcome outcome, GraphQueryLimits limits) {
        Objects.requireNonNull(outcome, "GRAPH_DEVICE_WITNESS_OUTCOME_REQUIRED");
        Objects.requireNonNull(limits, "GRAPH_QUERY_LIMITS_REQUIRED");
        ServerLimits serverLimits = ServerLimits.from(limits);
        if (outcome.state() != GraphProjectionState.VERIFIED_BOUNDED) {
            return new GraphInvestigationResponse(CONTRACT_VERSION, outcome.state(), outcome.reason(),
                    EvidenceSemantics.RETROSPECTIVE_ONLY, serverLimits, null);
        }

        GraphDeviceWitnessOutcome.Witness source = outcome.witness().orElseThrow();
        String rootId = UUID.randomUUID().toString();
        String deviceId = UUID.randomUUID().toString();
        String priorId = UUID.randomUUID().toString();
        Witness safeWitness = new Witness(rootId, List.of(
                new Node(rootId, NodeKind.ROOT_OCCURRENCE, source.root().eventTime()),
                new Node(deviceId, NodeKind.DEVICE_PSEUDONYM, null),
                new Node(priorId, NodeKind.PRIOR_OCCURRENCE, source.prior().eventTime())), List.of(
                new Edge(rootId, deviceId, EdgeKind.OCCURRENCE_ASSOCIATED_WITH_DEVICE),
                new Edge(priorId, deviceId, EdgeKind.OCCURRENCE_ASSOCIATED_WITH_DEVICE)),
                source.graphAssociationAdmittedAt(), source.diagnosticReadAt());
        return new GraphInvestigationResponse(CONTRACT_VERSION, outcome.state(), outcome.reason(),
                EvidenceSemantics.RETROSPECTIVE_ONLY, serverLimits, safeWitness);
    }

    public enum EvidenceSemantics { RETROSPECTIVE_ONLY }

    public enum NodeKind { ROOT_OCCURRENCE, DEVICE_PSEUDONYM, PRIOR_OCCURRENCE }

    public enum EdgeKind { OCCURRENCE_ASSOCIATED_WITH_DEVICE }

    public record ServerLimits(int maxDepth, int maxNodes, int maxEdges, long maxWindowMillis,
                               int maxHistoryRows, int maxPageSize, long maxQueryTimeMillis) {
        public ServerLimits {
            if (maxDepth < 1 || maxDepth > 2 || maxNodes < 1 || maxNodes > 128
                    || maxEdges < 1 || maxEdges > 256 || maxWindowMillis < 1
                    || maxWindowMillis > java.time.Duration.ofDays(30).toMillis()
                    || maxHistoryRows < 1 || maxHistoryRows > 1_000 || maxPageSize < 1 || maxPageSize > 100
                    || maxQueryTimeMillis < 1 || maxQueryTimeMillis > java.time.Duration.ofSeconds(5).toMillis()) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_LIMITS_INVALID");
            }
        }

        private static ServerLimits from(GraphQueryLimits limits) {
            return new ServerLimits(limits.maxDepth(), limits.maxNodes(), limits.maxEdges(),
                    limits.maxWindow().toMillis(), limits.maxHistoryRows(), limits.maxPageSize(),
                    limits.maxQueryTime().toMillis());
        }

        @Override public String toString() { return "ServerLimits[bounded]"; }
    }

    public record Node(String renderId, NodeKind kind, Instant eventTime) {
        public Node {
            requireRenderId(renderId);
            Objects.requireNonNull(kind, "GRAPH_RESPONSE_NODE_KIND_REQUIRED");
            if (kind == NodeKind.DEVICE_PSEUDONYM ? eventTime != null : eventTime == null) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_NODE_TIME_INVALID");
            }
            if (eventTime != null) { requireWireInstant(eventTime); }
        }

        @Override public String toString() { return "Node[redacted]"; }
    }

    public record Edge(String fromRenderId, String toRenderId, EdgeKind kind) {
        public Edge {
            requireRenderId(fromRenderId);
            requireRenderId(toRenderId);
            Objects.requireNonNull(kind, "GRAPH_RESPONSE_EDGE_KIND_REQUIRED");
            if (fromRenderId.equals(toRenderId)) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_EDGE_INVALID");
            }
        }

        @Override public String toString() { return "Edge[redacted]"; }
    }

    public record Witness(String rootReference, List<Node> nodes, List<Edge> edges,
                         Instant associationObservedAt, Instant readAt) {
        public Witness {
            requireRenderId(rootReference);
            nodes = List.copyOf(Objects.requireNonNull(nodes, "GRAPH_RESPONSE_NODES_REQUIRED"));
            edges = List.copyOf(Objects.requireNonNull(edges, "GRAPH_RESPONSE_EDGES_REQUIRED"));
            Objects.requireNonNull(associationObservedAt, "GRAPH_RESPONSE_ASSOCIATION_TIME_REQUIRED");
            Objects.requireNonNull(readAt, "GRAPH_RESPONSE_READ_TIME_REQUIRED");
            requireWireInstant(associationObservedAt);
            requireWireInstant(readAt);
            Node root = onlyNode(nodes, NodeKind.ROOT_OCCURRENCE);
            Node device = onlyNode(nodes, NodeKind.DEVICE_PSEUDONYM);
            Node prior = onlyNode(nodes, NodeKind.PRIOR_OCCURRENCE);
            Set<String> renderIds = new HashSet<>();
            for (Node node : nodes) { renderIds.add(node.renderId()); }
            if (nodes.size() != 3 || edges.size() != 2 || renderIds.size() != 3
                    || !rootReference.equals(root.renderId())) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_WITNESS_INVALID");
            }
            Set<Edge> expectedEdges = new HashSet<>();
            expectedEdges.add(new Edge(root.renderId(), device.renderId(), EdgeKind.OCCURRENCE_ASSOCIATED_WITH_DEVICE));
            expectedEdges.add(new Edge(prior.renderId(), device.renderId(), EdgeKind.OCCURRENCE_ASSOCIATED_WITH_DEVICE));
            Set<Edge> actualEdges = new HashSet<>(edges);
            if (actualEdges.size() != 2 || !actualEdges.equals(expectedEdges)
                    || !prior.eventTime().isBefore(root.eventTime())
                    || root.eventTime().isAfter(readAt) || associationObservedAt.isAfter(readAt)
                    || associationObservedAt.isBefore(root.eventTime())) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_WITNESS_INVALID");
            }
        }

        private static Node onlyNode(List<Node> nodes, NodeKind kind) {
            List<Node> matches = nodes.stream().filter(node -> node.kind() == kind).toList();
            if (matches.size() != 1) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_WITNESS_INVALID");
            }
            return matches.getFirst();
        }

        private void validateWindow(long maxWindowMillis) {
            Node root = onlyNode(nodes, NodeKind.ROOT_OCCURRENCE);
            Node prior = onlyNode(nodes, NodeKind.PRIOR_OCCURRENCE);
            if (Duration.between(prior.eventTime(), root.eventTime())
                    .compareTo(Duration.ofMillis(maxWindowMillis)) > 0) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_WITNESS_WINDOW_INVALID");
            }
        }

        @Override public String toString() { return "Witness[redacted]"; }
    }

    private static void requireRenderId(String value) {
        if (value == null || !CANONICAL_RENDER_ID.matcher(value).matches()) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_RENDER_ID_INVALID");
        }
        try {
            UUID parsed = UUID.fromString(value);
            if (!parsed.toString().equals(value) || parsed.version() != 4 || parsed.variant() != 2) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_RENDER_ID_INVALID");
            }
        } catch (IllegalArgumentException invalid) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_RENDER_ID_INVALID");
        }
    }

    private static void requireWireInstant(Instant value) {
        if (value == null) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_TIMESTAMP_INVALID");
        }
        validateWireInstantText(value.toString());
    }

    static void validateWireInstantText(String value) {
        if (value == null || !WIRE_INSTANT.matcher(value).matches()) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_TIMESTAMP_INVALID");
        }
        try {
            Instant.parse(value);
        } catch (RuntimeException invalid) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_TIMESTAMP_INVALID");
        }
    }

    @Override public String toString() { return "GraphInvestigationResponse[" + state + "," + reason + ",redacted]"; }
}
