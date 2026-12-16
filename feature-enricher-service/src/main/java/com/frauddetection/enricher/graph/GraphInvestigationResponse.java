package com.frauddetection.enricher.graph;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/** Safe, request-scoped view of a verified retrospective witness. Not wired to a runtime endpoint. */
public record GraphInvestigationResponse(int contractVersion,
                                         GraphProjectionState state,
                                         GraphReadReason reason,
                                         EvidenceSemantics semantics,
                                         ServerLimits limits,
                                         Witness witness) {
    public static final int CONTRACT_VERSION = 1;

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
            Node root = onlyNode(nodes, NodeKind.ROOT_OCCURRENCE);
            Node device = onlyNode(nodes, NodeKind.DEVICE_PSEUDONYM);
            Node prior = onlyNode(nodes, NodeKind.PRIOR_OCCURRENCE);
            if (nodes.size() != 3 || edges.size() != 2 || !rootReference.equals(root.renderId())
                    || !prior.eventTime().isBefore(root.eventTime())
                    || root.eventTime().isAfter(readAt) || associationObservedAt.isAfter(readAt)
                    || !edges.contains(new Edge(root.renderId(), device.renderId(),
                    EdgeKind.OCCURRENCE_ASSOCIATED_WITH_DEVICE))
                    || !edges.contains(new Edge(prior.renderId(), device.renderId(),
                    EdgeKind.OCCURRENCE_ASSOCIATED_WITH_DEVICE))) {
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

        @Override public String toString() { return "Witness[redacted]"; }
    }

    private static void requireRenderId(String value) {
        try {
            UUID.fromString(Objects.requireNonNull(value, "GRAPH_RESPONSE_RENDER_ID_REQUIRED"));
        } catch (IllegalArgumentException invalid) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_RENDER_ID_INVALID");
        }
    }

    @Override public String toString() { return "GraphInvestigationResponse[" + state + "," + reason + ",redacted]"; }
}
