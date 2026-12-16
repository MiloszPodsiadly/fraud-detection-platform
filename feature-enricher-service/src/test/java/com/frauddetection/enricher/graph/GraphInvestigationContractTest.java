package com.frauddetection.enricher.graph;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class GraphInvestigationContractTest {
    private static final Instant ROOT_TIME = Instant.parse("2026-11-18T10:00:00.000Z");
    private static final Instant READ_AT = Instant.parse("2026-11-18T12:00:00.000Z");
    private final GraphInvestigationResponseCodec codec = new GraphInvestigationResponseCodec();

    @Test
    void strictlyDecodesSelectionHintsWithoutAcceptingAuthorityFields() {
        GraphInvestigationRequestCodec requestCodec = new GraphInvestigationRequestCodec();
        String valid = "{\"contractVersion\":1,\"occurrenceSelectionHint\":\"score-row-17\","
                + "\"fromInclusive\":\"2026-11-18T09:00:00Z\","
                + "\"untilExclusive\":\"2026-11-18T12:00:00Z\",\"requestedPageSize\":20}";
        GraphInvestigationSelectionRequest request = requestCodec.decode(valid.getBytes(StandardCharsets.UTF_8));

        assertThat(request.occurrenceSelectionHint()).isEqualTo("score-row-17");
        assertThat(request.toString()).doesNotContain("score-row-17");
        assertThatThrownBy(() -> requestCodec.decode(valid.replace("\"contractVersion\":1",
                "\"contractVersion\":2").getBytes(StandardCharsets.UTF_8)))
                .hasMessage("GRAPH_REQUEST_VERSION_UNSUPPORTED");
        assertThat(requestCodec.decode(valid.replace("\"contractVersion\":1",
                "\"contractVersion\":1.0").getBytes(StandardCharsets.UTF_8))).isEqualTo(request);
        assertThatThrownBy(() -> requestCodec.decode(valid.replace("\"requestedPageSize\":20",
                "\"requestedPageSize\":20,\"grant\":\"forged\"").getBytes(StandardCharsets.UTF_8)))
                .hasMessage("GRAPH_REQUEST_INVALID");
        assertThatThrownBy(() -> requestCodec.decode(valid.replace("\"contractVersion\":1",
                "\"contractVersion\":1,\"contractVersion\":1").getBytes(StandardCharsets.UTF_8)))
                .hasMessage("GRAPH_REQUEST_INVALID");
        assertThatThrownBy(() -> requestCodec.decode(new byte[GraphInvestigationRequestCodec.MAX_REQUEST_BYTES + 1]))
                .hasMessage("GRAPH_REQUEST_BYTE_LIMIT_EXCEEDED");
    }

    @Test
    void mapsVerifiedWitnessToOpaqueRetrospectiveViewAndRoundTripsStrictly() {
        GraphDeviceWitnessOutcome outcome = verifiedOutcome();
        GraphDeviceWitnessOutcome.Witness internal = outcome.witness().orElseThrow();

        GraphInvestigationResponse response = GraphInvestigationResponse.from(outcome, GraphQueryLimits.DEFAULT);
        byte[] encoded = codec.encode(response);
        String json = new String(encoded, StandardCharsets.UTF_8);
        GraphInvestigationResponse decoded = codec.decode(encoded);

        assertThat(decoded).isEqualTo(response);
        assertThat(response.contractVersion()).isEqualTo(GraphInvestigationResponse.CONTRACT_VERSION);
        assertThat(response.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(response.reason()).isEqualTo(GraphReadReason.NONE);
        assertThat(response.semantics())
                .isEqualTo(GraphInvestigationResponse.EvidenceSemantics.RETROSPECTIVE_ONLY);
        assertThat(response.witness()).isNotNull();
        assertThat(response.witness().nodes()).hasSize(3);
        assertThat(response.witness().edges()).hasSize(2);
        assertThat(response.witness().nodes())
                .allSatisfy(node -> assertThat(UUID.fromString(node.renderId())).isNotNull());
        assertThat(response.witness().rootReference()).isEqualTo(response.witness().nodes().stream()
                .filter(node -> node.kind() == GraphInvestigationResponse.NodeKind.ROOT_OCCURRENCE)
                .findFirst().orElseThrow().renderId());
        assertThat(json).doesNotContain(internal.root().occurrenceToken(), internal.prior().occurrenceToken(),
                internal.root().scope().sourceIssuerToken(), internal.root().scope().institutionToken(),
                internal.root().scope().sourceToken(), internal.root().scope().sourceEpochToken(),
                internal.stableWitnessCommitment(), Integer.toString(internal.pseudonymKeyVersion()));
        assertThat(response.toString()).doesNotContain(internal.root().occurrenceToken(),
                internal.prior().occurrenceToken());
    }

    @Test
    void nonPositiveOutcomeHasNoWitnessOrAbsenceCount() {
        GraphDeviceWitnessOutcome outcome = GraphDeviceWitnessOutcome.nonVerified(
                GraphProjectionState.UNAVAILABLE, GraphReadReason.OWNER_UNAVAILABLE);

        GraphInvestigationResponse response = GraphInvestigationResponse.from(outcome, GraphQueryLimits.DEFAULT);
        String json = new String(codec.encode(response), StandardCharsets.UTF_8);

        assertThat(response.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(response.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(response.witness()).isNull();
        assertThat(json).doesNotContain("nodes", "edges", "count", "cursor", "scope");
    }

    @Test
    void rejectsUnsupportedVersionsUnknownFieldsTrailingJsonAndOversizedPayloads() {
        String valid = new String(codec.encode(GraphInvestigationResponse.from(verifiedOutcome(),
                GraphQueryLimits.DEFAULT)), StandardCharsets.UTF_8);

        assertThatThrownBy(() -> codec.decode(valid.replace("\"contractVersion\":1", "\"contractVersion\":2")
                .getBytes(StandardCharsets.UTF_8)))
                .hasMessage("GRAPH_RESPONSE_VERSION_UNSUPPORTED");
        assertThat(codec.decode(valid.replace("\"contractVersion\":1",
                "\"contractVersion\":1.0").getBytes(StandardCharsets.UTF_8))).isEqualTo(codec.decode(
                        valid.getBytes(StandardCharsets.UTF_8)));
        assertThatThrownBy(() -> codec.decode(valid.replace("\"contractVersion\":1",
                "\"contractVersion\":1,\"unexpected\":true").getBytes(StandardCharsets.UTF_8)))
                .hasMessage("GRAPH_RESPONSE_DECODING_FAILED");
        assertThatThrownBy(() -> codec.decode(valid.replace("\"contractVersion\":1",
                "\"contractVersion\":1,\"contractVersion\":1").getBytes(StandardCharsets.UTF_8)))
                .hasMessage("GRAPH_RESPONSE_DECODING_FAILED");
        assertThatThrownBy(() -> codec.decode((valid + " {} ").getBytes(StandardCharsets.UTF_8)))
                .hasMessage("GRAPH_RESPONSE_DECODING_FAILED");
        assertThatThrownBy(() -> codec.decode(new byte[GraphInvestigationResponseCodec.MAX_SERIALIZED_BYTES + 1]))
                .hasMessage("GRAPH_RESPONSE_BYTE_LIMIT_EXCEEDED");
    }

    @Test
    void requestRejectsInvalidOrWidenedWindowsFutureRangesAndPageSizes() {
        GraphOccurrenceRef root = occurrence("root-occurrence-token", ROOT_TIME);
        GraphQueryLimits limits = GraphQueryLimits.DEFAULT;

        assertThatThrownBy(() -> request(root, ROOT_TIME.minusSeconds(31L * 24 * 60 * 60), READ_AT,
                READ_AT, 10, limits)).hasMessage("GRAPH_INVESTIGATION_REQUEST_INVALID");
        assertThatThrownBy(() -> request(root, ROOT_TIME.minusSeconds(60), READ_AT.plusMillis(1),
                READ_AT, 10, limits)).hasMessage("GRAPH_INVESTIGATION_REQUEST_INVALID");
        assertThatThrownBy(() -> request(root, ROOT_TIME.minusSeconds(60), ROOT_TIME,
                READ_AT, 10, limits)).hasMessage("GRAPH_INVESTIGATION_REQUEST_INVALID");
        assertThatThrownBy(() -> request(root, ROOT_TIME.minusSeconds(60), READ_AT,
                READ_AT, limits.maxPageSize() + 1, limits)).hasMessage("GRAPH_INVESTIGATION_REQUEST_INVALID");

        GraphResolvedInvestigationQuery valid = request(root, ROOT_TIME.minusSeconds(60), READ_AT,
                READ_AT, limits.maxPageSize(), limits);
        assertThat(valid.resolvedRoot()).isEqualTo(root);
        assertThat(valid.toString()).doesNotContain("root-occurrence-token");
    }

    @Test
    void remainingRequestBudgetCanOnlyNarrowTheGraphReadTimeout() {
        GraphOccurrenceRef root = occurrence("root-occurrence-token", ROOT_TIME);
        GraphResolvedInvestigationQuery original = request(root, ROOT_TIME.minusSeconds(60),
                ROOT_TIME.plusSeconds(1), READ_AT, 10, GraphQueryLimits.DEFAULT);

        GraphResolvedInvestigationQuery narrowed = original.withRemainingBudget(Duration.ofMillis(125));

        assertThat(narrowed.serverLimits().maxQueryTime()).isEqualTo(Duration.ofMillis(125));
        assertThat(narrowed.serverLimits().maxWindow()).isEqualTo(original.serverLimits().maxWindow());
        assertThat(narrowed.resolvedRoot()).isEqualTo(original.resolvedRoot());
        assertThatThrownBy(() -> original.withRemainingBudget(Duration.ofNanos(999_999)))
                .hasMessage("GRAPH_QUERY_DEADLINE_EXCEEDED");
        assertThatThrownBy(() -> original.withRemainingBudget(Duration.ZERO))
                .hasMessage("GRAPH_QUERY_DEADLINE_EXCEEDED");
    }

    @Test
    void responseRejectsPartialOrOverLimitWitnessShapes() {
        GraphInvestigationResponse positive = GraphInvestigationResponse.from(
                verifiedOutcome(), GraphQueryLimits.DEFAULT);
        GraphInvestigationResponse.Witness witness = positive.witness();

        assertThatThrownBy(() -> new GraphInvestigationResponse(GraphInvestigationResponse.CONTRACT_VERSION,
                GraphProjectionState.VERIFIED_BOUNDED, GraphReadReason.NONE,
                GraphInvestigationResponse.EvidenceSemantics.RETROSPECTIVE_ONLY, positive.limits(), null))
                .hasMessage("GRAPH_RESPONSE_STATE_INVALID");
        assertThatThrownBy(() -> new GraphInvestigationResponse.Witness(witness.rootReference(),
                witness.nodes().subList(0, 2), witness.edges().subList(0, 1),
                witness.associationObservedAt(), witness.readAt()))
                .hasMessage("GRAPH_RESPONSE_WITNESS_INVALID");
        assertThatThrownBy(() -> new GraphInvestigationResponse(2, positive.state(), positive.reason(),
                positive.semantics(), positive.limits(), witness))
                .hasMessage("GRAPH_RESPONSE_VERSION_UNSUPPORTED");
        GraphInvestigationResponse.ServerLimits oneHop = new GraphInvestigationResponse.ServerLimits(1,
                positive.limits().maxNodes(), positive.limits().maxEdges(), positive.limits().maxWindowMillis(),
                positive.limits().maxHistoryRows(), positive.limits().maxPageSize(),
                positive.limits().maxQueryTimeMillis());
        assertThatThrownBy(() -> new GraphInvestigationResponse(GraphInvestigationResponse.CONTRACT_VERSION,
                GraphProjectionState.VERIFIED_BOUNDED, GraphReadReason.NONE,
                GraphInvestigationResponse.EvidenceSemantics.RETROSPECTIVE_ONLY, oneHop, witness))
                .hasMessage("GRAPH_RESPONSE_LIMIT_EXCEEDED");
    }

    private static GraphResolvedInvestigationQuery request(GraphOccurrenceRef root, Instant from, Instant until,
                                                            Instant resolvedAt, int pageSize, GraphQueryLimits limits) {
        GraphInvestigationSelectionRequest selection = new GraphInvestigationSelectionRequest(
                GraphInvestigationSelectionRequest.CONTRACT_VERSION, "scored-occurrence-selection", from, until,
                pageSize);
        return GraphResolvedInvestigationQuery.afterServerResolution(selection, root, resolvedAt, limits);
    }

    private static GraphDeviceWitnessOutcome verifiedOutcome() {
        GraphOccurrenceRef root = occurrence("root-occurrence-token", ROOT_TIME);
        GraphOccurrenceRef prior = occurrence("prior-occurrence-token", ROOT_TIME.minusSeconds(60));
        GraphDeviceWitnessOutcome.Witness witness = new GraphDeviceWitnessOutcome.Witness(root, prior, 831,
                ROOT_TIME.plusMillis(1), READ_AT, "b".repeat(64));
        return GraphDeviceWitnessOutcome.verified(witness);
    }

    private static GraphOccurrenceRef occurrence(String value, Instant eventTime) {
        GraphIdentityScope scope = new GraphIdentityScope(token("issuer-token"), token("institution-token"),
                token("source-token"), token("epoch-token"), 2);
        return new GraphOccurrenceRef(scope, token(value), eventTime);
    }

    private static String token(String value) {
        return GraphCanonical.digest("investigation-contract-test", value);
    }
}
