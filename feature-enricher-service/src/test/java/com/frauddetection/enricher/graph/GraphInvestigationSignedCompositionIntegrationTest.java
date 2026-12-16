package com.frauddetection.enricher.graph;

import com.frauddetection.enricher.device.SignedGraphABTestFixture;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

/** Proves the signed Source/Device/Graph owner path reaches the real query binding and response codec. */
@Tag("UNTRUSTED_TEST_ONLY")
class GraphInvestigationSignedCompositionIntegrationTest {
    private final GraphInvestigationResponseCodec codec = new GraphInvestigationResponseCodec();

    @Test
    void signedOwnerReadSerializesPositiveOutageRecoveryAndConflictWithoutPrivateReferences() throws Exception {
        AtomicReference<byte[]> positiveBytes = new AtomicReference<>();
        AtomicReference<byte[]> outageBytes = new AtomicReference<>();
        AtomicReference<byte[]> recoveredBytes = new AtomicReference<>();
        AtomicReference<byte[]> narrowedWindowBytes = new AtomicReference<>();
        AtomicReference<byte[]> mismatchedRootBytes = new AtomicReference<>();
        AtomicReference<byte[]> conflictBytes = new AtomicReference<>();

        SignedGraphABTestFixture.Evidence evidence = SignedGraphABTestFixture.withLiveSession(session -> {
            positiveBytes.set(session.graph().readInvestigationResponse());
            outageBytes.set(session.graph().readUnavailableInvestigationResponse());
            recoveredBytes.set(session.graph().readInvestigationResponse());
            narrowedWindowBytes.set(session.graph().readInvestigationResponseWithNarrowedWindow());
            mismatchedRootBytes.set(session.graph().readInvestigationResponseWithMismatchedRootBinding());
            session.graph().admitSignedConflict();
            conflictBytes.set(session.graph().readInvestigationResponse());
        });

        GraphInvestigationResponse positive = codec.decode(positiveBytes.get());
        assertThat(positive.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(positive.reason()).isEqualTo(GraphReadReason.NONE);
        assertThat(positive.semantics()).isEqualTo(GraphInvestigationResponse.EvidenceSemantics.RETROSPECTIVE_ONLY);
        assertThat(positive.limits().maxDepth()).isEqualTo(GraphQueryLimits.DEFAULT.maxDepth());
        assertThat(positive.limits().maxNodes()).isEqualTo(GraphQueryLimits.DEFAULT.maxNodes());
        assertThat(positive.limits().maxEdges()).isEqualTo(GraphQueryLimits.DEFAULT.maxEdges());
        assertThat(positive.limits().maxWindowMillis()).isEqualTo(GraphQueryLimits.DEFAULT.maxWindow().toMillis());
        assertThat(positive.limits().maxHistoryRows()).isEqualTo(GraphQueryLimits.DEFAULT.maxHistoryRows());
        assertThat(positive.limits().maxPageSize()).isEqualTo(GraphQueryLimits.DEFAULT.maxPageSize());
        assertThat(positive.limits().maxQueryTimeMillis()).isEqualTo(GraphQueryLimits.DEFAULT.maxQueryTime().toMillis());
        assertThat(positive.witness().nodes()).hasSize(3);
        assertThat(positive.witness().edges()).hasSize(2);
        assertThat(positive.witness().nodes()).filteredOn(node ->
                node.kind() == GraphInvestigationResponse.NodeKind.ROOT_OCCURRENCE)
                .extracting(GraphInvestigationResponse.Node::eventTime).containsExactly(evidence.rootTime());
        assertThat(positive.witness().nodes()).filteredOn(node ->
                node.kind() == GraphInvestigationResponse.NodeKind.PRIOR_OCCURRENCE)
                .extracting(GraphInvestigationResponse.Node::eventTime).containsExactly(evidence.priorTime());
        assertThat(positive.witness().associationObservedAt()).isAfterOrEqualTo(evidence.rootTime())
                .isBeforeOrEqualTo(evidence.readAt());
        assertThat(positive.witness().readAt()).isEqualTo(evidence.readAt());
        assertThat(new String(positiveBytes.get(), StandardCharsets.UTF_8))
                .doesNotContain(evidence.graph().twoHopRead().rootOccurrence().occurrenceToken(),
                        evidence.graph().twoHopRead().priorOccurrence().occurrenceToken(),
                        evidence.graph().twoHopRead().stableWitnessCommitment());

        GraphInvestigationResponse unavailable = codec.decode(outageBytes.get());
        assertThat(unavailable.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(unavailable.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(unavailable.witness()).isNull();

        GraphInvestigationResponse recovered = codec.decode(recoveredBytes.get());
        assertThat(recovered.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(recovered.witness().nodes()).hasSize(3);

        GraphInvestigationResponse narrowedWindow = codec.decode(narrowedWindowBytes.get());
        assertThat(narrowedWindow.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(narrowedWindow.reason()).isEqualTo(GraphReadReason.COVERAGE_UNAVAILABLE);
        assertThat(narrowedWindow.witness()).isNull();

        GraphInvestigationResponse mismatchedRoot = codec.decode(mismatchedRootBytes.get());
        assertThat(mismatchedRoot.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(mismatchedRoot.reason()).isEqualTo(GraphReadReason.REFERENCE_INVALID);
        assertThat(mismatchedRoot.witness()).isNull();

        GraphInvestigationResponse conflict = codec.decode(conflictBytes.get());
        assertThat(conflict.state()).isEqualTo(GraphProjectionState.CONFLICT);
        assertThat(conflict.reason()).isEqualTo(GraphReadReason.CONFLICTING_EVIDENCE);
        assertThat(conflict.witness()).isNull();
    }
}
