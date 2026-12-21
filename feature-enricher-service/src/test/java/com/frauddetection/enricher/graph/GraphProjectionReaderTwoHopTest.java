package com.frauddetection.enricher.graph;

import com.mongodb.MongoException;
import com.mongodb.MongoExecutionTimeoutException;
import com.mongodb.MongoOperationTimeoutException;
import com.mongodb.MongoSocketReadTimeoutException;
import com.mongodb.ServerAddress;
import org.junit.jupiter.api.Test;

import java.net.SocketTimeoutException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

/** Reader unit tests use FakeStore and RecordingAuthority; they are not signed-owner E2E proof. */
class GraphProjectionReaderTwoHopTest {
    private static final Instant READ_AT = Instant.parse("2026-11-18T12:00:00.000Z");
    private static final Instant ROOT_TIME = Instant.parse("2026-11-18T10:00:00.000Z");
    private static final String PRINCIPAL = "graph-two-hop-test";

    @Test
    void returnsOnlyAnIndependentlyRevalidatedStrictlyPriorScopedWitness() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        FakeStore store = new FakeStore(List.of(root, prior));
        RecordingAuthority owner = new RecordingAuthority();

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope, root.edge().evidence().occurrence(),
                grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        var witness = outcome.witness().orElseThrow();
        assertThat(witness.root()).isEqualTo(root.edge().evidence().occurrence());
        assertThat(witness.prior()).isEqualTo(prior.edge().evidence().occurrence());
        assertThat(witness.prior().eventTime()).isBefore(witness.root().eventTime());
        assertThat(witness.pseudonymKeyVersion()).isEqualTo(7);
        assertThat(witness.graphAssociationAdmittedAt()).isEqualTo(root.admittedAt());
        assertThat(witness.graphAssociationAdmittedAt())
                .isAfter(root.edge().evidence().scoredOccurrence().createdAt());
        assertThat(witness.diagnosticReadAt()).isEqualTo(READ_AT);
        assertThat(owner.revalidations).hasValue(4);
        assertThat(store.rootReads).hasValue(3);
        assertThat(store.deviceReads).hasValue(3);
        assertThat(outcome.toString()).doesNotContain(root.edge().evidence().occurrence().occurrenceToken(),
                prior.edge().evidence().occurrence().occurrenceToken(),
                root.edge().evidence().associatedIdentityToken());

        GraphInvestigationResponse response = GraphInvestigationResponse.from(outcome, GraphQueryLimits.DEFAULT);
        assertThat(response.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(response.witness().nodes()).hasSize(3);
        assertThat(response.witness().edges()).hasSize(2);
        assertThat(response.witness().nodes()).extracting(GraphInvestigationResponse.Node::eventTime)
                .contains(root.edge().evidence().occurrence().eventTime(),
                        prior.edge().evidence().occurrence().eventTime());
        assertThat(response.witness().toString()).doesNotContain(witness.root().occurrenceToken(),
                witness.prior().occurrenceToken(), witness.stableWitnessCommitment());
    }

    @Test
    void ownerExpiryOnANonSelectedPriorDuringFinalSnapshotPreventsWitnessReturn() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge selectedPrior = stored(scope, "prior-oldest", "device-D", 7,
                ROOT_TIME.minusSeconds(120));
        GraphStoredEdge nonSelectedPrior = stored(scope, "prior-later", "device-D", 7,
                ROOT_TIME.minusSeconds(60));
        Instant ownerExpiry = READ_AT.plusSeconds(10);
        MutableClock clock = new MutableClock(READ_AT);
        FakeStore store = new FakeStore(List.of(root, selectedPrior, nonSelectedPrior));
        store.afterThirdDeviceRead = () -> clock.set(ownerExpiry);
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                super.revalidate(expected, principal);
                Instant validUntil = expected.equals(nonSelectedPrior.edge().evidence())
                        ? ownerExpiry : expected.expiresAt();
                return GraphRelationResolution.verified(expected, validUntil);
            }
        };

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                root.edge().evidence().occurrence(), grant(scope), clock, System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.RETENTION_EXPIRED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(owner.revalidations).hasValue(6);
        assertThat(store.rootReads).hasValue(3);
        assertThat(store.deviceReads).hasValue(3);
    }

    @Test
    void persistedRowValidityExpiryDuringFinalSnapshotPreventsWitnessReturn() {
        GraphIdentityScope scope = scope("epoch-a");
        Instant rowExpiry = READ_AT.plusSeconds(10);
        Instant evidenceExpiry = READ_AT.plus(Duration.ofDays(1));
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME,
                evidenceExpiry, rowExpiry);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60),
                evidenceExpiry, rowExpiry);
        MutableClock clock = new MutableClock(READ_AT);
        FakeStore store = new FakeStore(List.of(root, prior));
        store.afterThirdDeviceRead = () -> clock.set(rowExpiry);

        GraphDeviceWitnessOutcome outcome = read(store, new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), clock, System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.RETENTION_EXPIRED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(store.rootReads).hasValue(3);
        assertThat(store.deviceReads).hasValue(3);
    }

    @Test
    void ownerValidityBoundaryIsExpiredButOneMillisecondBeforeStillVerifies() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        Instant ownerExpiry = READ_AT.plusSeconds(10);
        List<GraphDeviceWitnessOutcome> outcomes = new ArrayList<>();
        for (Instant finalTime : List.of(ownerExpiry.minusMillis(1), ownerExpiry)) {
            MutableClock clock = new MutableClock(READ_AT);
            FakeStore store = new FakeStore(List.of(root, prior));
            store.afterThirdDeviceRead = () -> clock.set(finalTime);
            RecordingAuthority owner = new RecordingAuthority() {
                @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                    super.revalidate(expected, principal);
                    return GraphRelationResolution.verified(expected, ownerExpiry);
                }
            };
            outcomes.add(read(store, owner, scope, root.edge().evidence().occurrence(), grant(scope),
                    clock, System::nanoTime));
        }

        assertThat(outcomes.getFirst().state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(outcomes.getFirst().witness()).isPresent();
        assertThat(outcomes.getLast().state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcomes.getLast().reason()).isEqualTo(GraphReadReason.RETENTION_EXPIRED);
        assertThat(outcomes.getLast().witness()).isEmpty();
    }

    @Test
    void expiredNonSelectedRootOnAnotherHubStopsBeforeFirstReverseLookup() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge firstRoot = stored(scope, "root-B", "device-D1", 7, ROOT_TIME);
        GraphStoredEdge secondRoot = stored(scope, "root-B", "device-D2", 7, ROOT_TIME);
        GraphStoredEdge firstCheckedRoot = List.of(firstRoot, secondRoot).stream()
                .min(Comparator.comparing(row -> row.edge().canonicalId())).orElseThrow();
        GraphStoredEdge otherRoot = firstCheckedRoot.equals(firstRoot) ? secondRoot : firstRoot;
        String otherDevice = otherRoot.equals(firstRoot) ? "device-D1" : "device-D2";
        GraphStoredEdge prior = stored(scope, "prior-A", otherDevice, 7, ROOT_TIME.minusSeconds(60));
        Instant firstOwnerExpiry = READ_AT.plusMillis(1);
        MutableClock clock = new MutableClock(READ_AT);
        FakeStore store = new FakeStore(List.of(firstRoot, secondRoot, prior));
        AtomicInteger checks = new AtomicInteger();
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                int check = checks.incrementAndGet();
                super.revalidate(expected, principal);
                if (check == 2) { clock.set(firstOwnerExpiry); }
                return GraphRelationResolution.verified(expected,
                        check == 1 ? firstOwnerExpiry : expected.expiresAt());
            }
        };

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                firstRoot.edge().evidence().occurrence(), grant(scope), clock, System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.RETENTION_EXPIRED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(store.rootReads).hasValue(1);
        assertThat(store.deviceReads).hasValue(0);
        assertThat(owner.revalidations).hasValue(2);
    }

    @Test
    void expiredNonSelectedRootDuringSecondOwnerPassStopsBeforeNextReverseSnapshot() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge firstRoot = stored(scope, "root-B", "device-D1", 7, ROOT_TIME);
        GraphStoredEdge secondRoot = stored(scope, "root-B", "device-D2", 7, ROOT_TIME);
        GraphStoredEdge shortRoot = List.of(firstRoot, secondRoot).stream()
                .min(Comparator.comparing(row -> row.edge().canonicalId())).orElseThrow();
        GraphStoredEdge selectedRoot = shortRoot.equals(firstRoot) ? secondRoot : firstRoot;
        String selectedDevice = selectedRoot.equals(firstRoot) ? "device-D1" : "device-D2";
        GraphStoredEdge prior = stored(scope, "prior-A", selectedDevice, 7, ROOT_TIME.minusSeconds(60));
        Instant ownerExpiry = READ_AT.plusMillis(1);
        MutableClock clock = new MutableClock(READ_AT);
        FakeStore store = new FakeStore(List.of(firstRoot, secondRoot, prior));
        AtomicInteger checks = new AtomicInteger();
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                int check = checks.incrementAndGet();
                super.revalidate(expected, principal);
                if (check == 5) { clock.set(ownerExpiry); }
                return GraphRelationResolution.verified(expected,
                        expected.equals(shortRoot.edge().evidence()) ? ownerExpiry : expected.expiresAt());
            }
        };

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                firstRoot.edge().evidence().occurrence(), grant(scope), clock, System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.RETENTION_EXPIRED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(owner.revalidations).hasValue(6);
        assertThat(store.rootReads).hasValue(3);
        assertThat(store.deviceReads).hasValue(2);
    }

    @Test
    void rootValidityIsCheckedBetweenRootSnapshotAndTheNextReverseLookup() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        Instant ownerExpiry = READ_AT.plusMillis(1);
        MutableClock clock = new MutableClock(READ_AT);
        FakeStore store = new FakeStore(List.of(root, prior));
        store.afterSecondRootRead = () -> clock.set(ownerExpiry);
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                super.revalidate(expected, principal);
                Instant validUntil = expected.equals(root.edge().evidence())
                        ? ownerExpiry : expected.expiresAt();
                return GraphRelationResolution.verified(expected, validUntil);
            }
        };

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                root.edge().evidence().occurrence(), grant(scope), clock, System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.RETENTION_EXPIRED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(owner.revalidations).hasValue(2);
        assertThat(store.rootReads).hasValue(2);
        assertThat(store.deviceReads).hasValue(1);
    }

    @Test
    void stableWitnessCommitmentIgnoresReadClockAndChangesWithTheSelectedPair() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        MutableClock clock = new MutableClock(READ_AT);
        GraphDeviceWitnessOutcome first = read(new FakeStore(List.of(root, prior)), new RecordingAuthority(),
                scope, root.edge().evidence().occurrence(), grant(scope), clock, System::nanoTime);
        clock.set(READ_AT.plusMillis(1));
        GraphDeviceWitnessOutcome later = read(new FakeStore(List.of(root, prior)), new RecordingAuthority(),
                scope, root.edge().evidence().occurrence(), grant(scope), clock, System::nanoTime);
        GraphStoredEdge differentPrior = stored(scope, "different-prior", "device-D", 7,
                ROOT_TIME.minusSeconds(60));
        GraphDeviceWitnessOutcome changedPair = read(new FakeStore(List.of(root, differentPrior)),
                new RecordingAuthority(), scope, root.edge().evidence().occurrence(), grant(scope),
                clock, System::nanoTime);
        GraphStoredEdge differentHubRoot = stored(scope, "root-B", "device-D2", 8, ROOT_TIME);
        GraphStoredEdge differentHubPrior = stored(scope, "prior-A", "device-D2", 8,
                ROOT_TIME.minusSeconds(60));
        GraphDeviceWitnessOutcome changedHubAndKey = read(new FakeStore(List.of(differentHubRoot, differentHubPrior)),
                new RecordingAuthority(), scope, differentHubRoot.edge().evidence().occurrence(), grant(scope),
                clock, System::nanoTime);

        assertThat(first.witness().orElseThrow().diagnosticReadAt()).isNotEqualTo(later.witness().orElseThrow().diagnosticReadAt());
        assertThat(first.witness().orElseThrow().stableWitnessCommitment())
                .isEqualTo(later.witness().orElseThrow().stableWitnessCommitment())
                .matches("[0-9a-f]{64}");
        assertThat(first.witness().orElseThrow().stableWitnessCommitment())
                .isNotEqualTo(changedPair.witness().orElseThrow().stableWitnessCommitment());
        assertThat(first.witness().orElseThrow().stableWitnessCommitment())
                .isNotEqualTo(changedHubAndKey.witness().orElseThrow().stableWitnessCommitment());
        assertThat(first.toString()).doesNotContain(first.witness().orElseThrow().stableWitnessCommitment());
    }

    @Test
    void serverEnforcedMongoReadDeadlineRemainsTypedWhenLocalTickerHasNotExpired() {
        assertRootReadFailure(new MongoException(50, "server execution time limit exceeded"),
                GraphReadReason.DEADLINE_EXCEEDED);
    }

    @Test
    void driverEnforcedMongoReadDeadlineRemainsTypedWhenLocalTickerHasNotExpired() {
        assertRootReadFailure(new MongoOperationTimeoutException("operation deadline"),
                GraphReadReason.DEADLINE_EXCEEDED);
    }

    @Test
    void mongoSocketReadTimeoutRemainsSourceUnavailableDuringALiveBudget() {
        assertRootReadFailure(new MongoSocketReadTimeoutException("socket timed out", new ServerAddress("localhost"),
                new SocketTimeoutException()), GraphReadReason.SOURCE_UNAVAILABLE);
    }

    private static void assertRootReadFailure(MongoException failure, GraphReadReason expected) {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        FakeStore store = new FakeStore(List.of(root));
        store.rootReadFailure = failure;

        GraphDeviceWitnessOutcome outcome = read(store, new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), () -> 0L);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(expected);
        assertThat(outcome.witness()).isEmpty();
        assertThat(store.rootReads).hasValue(1);
        assertThat(store.deviceReads).hasValue(0);
    }

    @Test
    void selectsTheSameCanonicalWitnessWhenDeviceCandidatesArriveInDifferentOrders() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge earliest = stored(scope, "prior-A-earliest", "device-D", 7, ROOT_TIME.minusSeconds(120));
        GraphStoredEdge later = stored(scope, "prior-A-later", "device-D", 7, ROOT_TIME.minusSeconds(60));
        FakeStore store = new FakeStore(List.of(root, earliest, later));
        RecordingAuthority owner = new RecordingAuthority();

        GraphDeviceWitnessOutcome forward = read(store, owner, scope, root.edge().evidence().occurrence(),
                grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);
        store.reverseDeviceResults = true;
        GraphDeviceWitnessOutcome reversed = read(store, owner, scope, root.edge().evidence().occurrence(),
                grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(forward.witness().orElseThrow().prior()).isEqualTo(earliest.edge().evidence().occurrence());
        assertThat(reversed.witness().orElseThrow()).isEqualTo(forward.witness().orElseThrow());
        assertThat(owner.revalidations).hasValue(12);
        assertThat(owner.revalidatedOwnerReferences).containsExactly(
                root.edge().evidence().ownerAssertionReference(),
                earliest.edge().evidence().ownerAssertionReference(),
                later.edge().evidence().ownerAssertionReference(),
                root.edge().evidence().ownerAssertionReference(),
                earliest.edge().evidence().ownerAssertionReference(),
                later.edge().evidence().ownerAssertionReference(),
                root.edge().evidence().ownerAssertionReference(),
                later.edge().evidence().ownerAssertionReference(),
                earliest.edge().evidence().ownerAssertionReference(),
                root.edge().evidence().ownerAssertionReference(),
                later.edge().evidence().ownerAssertionReference(),
                earliest.edge().evidence().ownerAssertionReference());
    }

    @Test
    void everyRootAndPriorCandidateIsOwnerCheckedInStoreOrderOnBothPasses() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge rootOne = stored(scope, "root-B", "device-D1", 7, ROOT_TIME);
        GraphStoredEdge rootTwo = stored(scope, "root-B", "device-D2", 7, ROOT_TIME);
        GraphStoredEdge earliest = stored(scope, "prior-A", "device-D1", 7, ROOT_TIME.minusSeconds(120));
        GraphStoredEdge laterOnFirstHub = stored(scope, "prior-B", "device-D1", 7, ROOT_TIME.minusSeconds(90));
        GraphStoredEdge laterOnSecondHub = stored(scope, "prior-C", "device-D2", 7, ROOT_TIME.minusSeconds(60));
        FakeStore store = new FakeStore(List.of(rootOne, rootTwo, earliest, laterOnFirstHub, laterOnSecondHub));
        RecordingAuthority owner = new RecordingAuthority();

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope, rootOne.edge().evidence().occurrence(),
                grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        List<String> expectedPass = new ArrayList<>();
        store.rows.stream().filter(row -> row.edge().evidence().occurrence()
                        .equals(rootOne.edge().evidence().occurrence()))
                .sorted(Comparator.comparing(row -> row.edge().canonicalId()))
                .map(row -> row.edge().evidence().ownerAssertionReference()).forEach(expectedPass::add);
        store.rows.stream().filter(row -> !row.edge().evidence().occurrence()
                        .equals(rootOne.edge().evidence().occurrence()))
                .sorted(Comparator.comparing((GraphStoredEdge row) -> row.edge().to().canonicalId())
                        .thenComparing(row -> row.edge().evidence().occurrence().eventTime())
                        .thenComparing(row -> row.edge().evidence().occurrence().occurrenceToken()))
                .map(row -> row.edge().evidence().ownerAssertionReference()).forEach(expectedPass::add);
        List<String> expectedTrace = new ArrayList<>(expectedPass);
        expectedTrace.addAll(expectedPass);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(outcome.witness().orElseThrow().prior()).isEqualTo(earliest.edge().evidence().occurrence());
        assertThat(expectedPass).hasSize(5);
        assertThat(owner.revalidatedOwnerReferences).containsExactlyElementsOf(expectedTrace);
        assertThat(store.rootReads).hasValue(3);
        assertThat(store.deviceReads).hasValue(3);
    }

    @Test
    void rootOwnerRefusalsKeepTheirTypedOutcomeAndStopBeforeAnyDeviceLookup() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        List<GraphRelationResolution> refusals = List.of(
                GraphRelationResolution.denied(GraphReadReason.AUTHORITY_REVOKED),
                GraphRelationResolution.conflict(),
                GraphRelationResolution.pending(GraphReadReason.SOURCE_UNAVAILABLE),
                GraphRelationResolution.unavailable(GraphReadReason.OWNER_UNAVAILABLE));
        List<List<GraphStoredEdge>> graphCandidates = new ArrayList<>();
        graphCandidates.add(List.of(root, prior));
        graphCandidates.add(List.of(root));
        List<GraphStoredEdge> overflowCandidates = new ArrayList<>();
        overflowCandidates.add(root);
        for (int index = 0; index < GraphQueryLimits.DEFAULT.maxEdges(); index++) {
            overflowCandidates.add(stored(scope, "prior-overflow-" + index, "device-D", 7,
                    ROOT_TIME.minusSeconds(index + 1L)));
        }
        graphCandidates.add(overflowCandidates);

        for (GraphRelationResolution refusal : refusals) {
            for (List<GraphStoredEdge> rows : graphCandidates) {
                FakeStore store = new FakeStore(rows);
                RecordingAuthority owner = new RecordingAuthority() {
                    @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                        super.revalidate(expected, principal);
                        return expected.ownerAssertionReference().equals(root.edge().evidence().ownerAssertionReference())
                                ? refusal : GraphRelationResolution.verified(expected, expected.expiresAt());
                    }
                };

                GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                        root.edge().evidence().occurrence(), grant(scope),
                        Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

                GraphProjectionState expectedState = switch (refusal.state()) {
                    case DENIED -> GraphProjectionState.DENIED;
                    case CONFLICT -> GraphProjectionState.CONFLICT;
                    case PENDING -> GraphProjectionState.PENDING;
                    case UNAVAILABLE -> GraphProjectionState.UNAVAILABLE;
                    case VERIFIED -> throw new AssertionError("test refusal must not be verified");
                };
                assertThat(outcome.state()).isEqualTo(expectedState);
                assertThat(outcome.reason()).isEqualTo(refusal.reason());
                assertThat(outcome.witness()).isEmpty();
                assertThat(store.rootReads).hasValue(1);
                assertThat(store.deviceReads).hasValue(0);
            }
        }
    }

    @Test
    void refusalOfAnUnselectedRootHubStopsBeforeTheDeviceLookup() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge selectedRoot = stored(scope, "root-B", "device-D1", 7, ROOT_TIME);
        GraphStoredEdge unselectedRoot = stored(scope, "root-B", "device-D2", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D1", 7, ROOT_TIME.minusSeconds(60));
        FakeStore store = new FakeStore(List.of(selectedRoot, unselectedRoot, prior));
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                super.revalidate(expected, principal);
                return expected.ownerAssertionReference().equals(
                        unselectedRoot.edge().evidence().ownerAssertionReference())
                        ? GraphRelationResolution.denied(GraphReadReason.AUTHORITY_REVOKED)
                        : GraphRelationResolution.verified(expected, expected.expiresAt());
            }
        };

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                selectedRoot.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.AUTHORITY_REVOKED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(owner.revalidatedOwnerReferences)
                .contains(unselectedRoot.edge().evidence().ownerAssertionReference());
        assertThat(store.deviceReads).hasValue(0);
    }

    @Test
    void changedOrExpiredRootOwnerEvidenceStopsBeforeTheDeviceLookup() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        GraphStoredEdge changed = stored(scope, "root-B", "device-other", 7, ROOT_TIME);

        GraphRelationAuthority changedOwner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                super.revalidate(expected, principal);
                return GraphRelationResolution.verified(changed.edge().evidence(),
                        changed.edge().evidence().expiresAt());
            }
        };
        FakeStore changedStore = new FakeStore(List.of(root, prior));
        GraphDeviceWitnessOutcome changedOutcome = read(changedStore, changedOwner, scope,
                root.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        GraphRelationAuthority expiredOwner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                super.revalidate(expected, principal);
                return GraphRelationResolution.verified(expected, READ_AT.minusMillis(1));
            }
        };
        FakeStore expiredStore = new FakeStore(List.of(root, prior));
        GraphDeviceWitnessOutcome expiredOutcome = read(expiredStore, expiredOwner, scope,
                root.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(changedOutcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(changedOutcome.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(expiredOutcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(expiredOutcome.reason()).isEqualTo(GraphReadReason.RETENTION_EXPIRED);
        assertThat(changedOutcome.witness()).isEmpty();
        assertThat(expiredOutcome.witness()).isEmpty();
        assertThat(changedStore.deviceReads).hasValue(0);
        assertThat(expiredStore.deviceReads).hasValue(0);
    }

    @Test
    void nonselectedLaterPriorConflictInvalidatesBothOwnerPassesWithoutGraphMutation() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge earliest = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(120));
        GraphStoredEdge later = stored(scope, "prior-B", "device-D", 7, ROOT_TIME.minusSeconds(60));

        for (int failAt : List.of(3, 6)) {
            FakeStore store = new FakeStore(List.of(root, earliest, later));
            List<GraphStoredEdge> originalRows = List.copyOf(store.rows);
            AtomicInteger checks = new AtomicInteger();
            RecordingAuthority owner = new RecordingAuthority() {
                @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                    int check = checks.incrementAndGet();
                    super.revalidate(expected, principal);
                    if (check == failAt) { return GraphRelationResolution.conflict(); }
                    return GraphRelationResolution.verified(expected, expected.expiresAt());
                }
            };

            GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                    root.edge().evidence().occurrence(), grant(scope),
                    Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

            assertThat(outcome.state()).as("refusal at owner check %d", failAt)
                    .isEqualTo(GraphProjectionState.CONFLICT);
            assertThat(outcome.reason()).isEqualTo(GraphReadReason.CONFLICTING_EVIDENCE);
            assertThat(outcome.witness()).isEmpty();
            assertThat(owner.revalidatedOwnerReferences.get(failAt - 1))
                    .isEqualTo(later.edge().evidence().ownerAssertionReference());
            assertThat(store.rows).containsExactlyElementsOf(originalRows);
            assertThat(store.rootReads).hasValue(failAt == 3 ? 1 : 2);
            assertThat(store.deviceReads).hasValue(failAt == 3 ? 1 : 2);
        }
    }

    @Test
    void secondPassRefusalOfAnUnselectedRootOnAnotherHubInvalidatesTheWitness() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge selectedRoot = stored(scope, "root-B", "device-D1", 7, ROOT_TIME);
        GraphStoredEdge unselectedRoot = stored(scope, "root-B", "device-D2", 7, ROOT_TIME);
        GraphStoredEdge earliest = stored(scope, "prior-A", "device-D1", 7, ROOT_TIME.minusSeconds(120));
        GraphStoredEdge later = stored(scope, "prior-B", "device-D2", 7, ROOT_TIME.minusSeconds(60));
        FakeStore store = new FakeStore(List.of(selectedRoot, unselectedRoot, earliest, later));
        List<GraphStoredEdge> originalRows = List.copyOf(store.rows);
        AtomicInteger checks = new AtomicInteger();
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                int check = checks.incrementAndGet();
                super.revalidate(expected, principal);
                if (check > 4 && expected.ownerAssertionReference().equals(
                        unselectedRoot.edge().evidence().ownerAssertionReference())) {
                    return GraphRelationResolution.denied(GraphReadReason.AUTHORITY_REVOKED);
                }
                return GraphRelationResolution.verified(expected, expected.expiresAt());
            }
        };

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope,
                selectedRoot.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.AUTHORITY_REVOKED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(owner.revalidatedOwnerReferences).contains(
                unselectedRoot.edge().evidence().ownerAssertionReference());
        assertThat(store.rows).containsExactlyElementsOf(originalRows);
        assertThat(store.rootReads).hasValue(2);
        assertThat(store.deviceReads).hasValue(2);
    }

    @Test
    void rejectsWrongPrincipalAndScopeBeforeAnyGraphRead() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        FakeStore store = new FakeStore(List.of(root, stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(1))));
        GraphProjectionReader reader = reader(store, new RecordingAuthority(),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        GraphDeviceWitnessOutcome wrongPrincipal = reader.readAuthorizedOccurrenceDeviceWitnesses(
                "other-principal", grant(scope), scope, root.edge().evidence().occurrence());
        GraphDeviceWitnessOutcome wrongScope = reader.readAuthorizedOccurrenceDeviceWitnesses(
                PRINCIPAL, grant(scope), scope("epoch-b"), root.edge().evidence().occurrence());

        assertThat(wrongPrincipal.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(wrongScope.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(store.rootReads).hasValue(0);
        assertThat(store.deviceReads).hasValue(0);
    }

    @Test
    void depthOneDeniesTwoHopBeforeOwnerOrDaoIoAndKeepsDenialPrecedence() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        FakeStore store = new FakeStore(List.of(root,
                stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60))));
        RecordingAuthority owner = new RecordingAuthority();
        GraphQueryLimits depthOne = new GraphQueryLimits(1, GraphQueryLimits.DEFAULT.maxNodes(),
                GraphQueryLimits.DEFAULT.maxEdges(), GraphQueryLimits.DEFAULT.maxWindow(),
                GraphQueryLimits.DEFAULT.maxHistoryRows(), GraphQueryLimits.DEFAULT.maxPageSize(),
                GraphQueryLimits.DEFAULT.maxQueryTime());
        GraphProjectionReader reader = reader(store, owner, depthOne, Clock.fixed(READ_AT, ZoneOffset.UTC),
                System::nanoTime);

        GraphDeviceWitnessOutcome denied = reader.readAuthorizedOccurrenceDeviceWitnesses(
                "other-principal", grant(scope), scope, root.edge().evidence().occurrence());
        GraphDeviceWitnessOutcome limited = reader.readAuthorizedOccurrenceDeviceWitnesses(
                PRINCIPAL, grant(scope), scope, root.edge().evidence().occurrence());

        assertThat(denied.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(limited.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(limited.reason()).isEqualTo(GraphReadReason.LIMIT_EXCEEDED);
        assertThat(limited.witness()).isEmpty();
        assertThat(store.rootReads).hasValue(0);
        assertThat(store.deviceReads).hasValue(0);
        assertThat(owner.revalidations).hasValue(0);
    }

    @Test
    void effectivePageBatchLimitReachesEveryRepeatedSnapshotWithoutCappingResults() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));

        for (int maxPageSize : List.of(1, 10, 100)) {
            GraphQueryLimits limits = new GraphQueryLimits(2, 128, 256, Duration.ofDays(30),
                    1_000, maxPageSize, Duration.ofSeconds(5));
            FakeStore store = new FakeStore(List.of(root, prior));
            GraphProjectionReader reader = reader(store, new RecordingAuthority(), limits,
                    Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

            GraphDeviceWitnessOutcome outcome = reader.readAuthorizedOccurrenceDeviceWitnesses(
                    PRINCIPAL, grant(scope), scope, root.edge().evidence().occurrence());

            assertThat(outcome.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
            assertThat(outcome.witness()).isPresent();
            assertThat(store.rootPageSizes).hasSize(3).containsOnly(maxPageSize);
            assertThat(store.devicePageSizes).hasSize(3).containsOnly(maxPageSize);
        }
    }

    @Test
    void resolvedRequestWindowAndPageSizeReachEveryRepeatedGraphSnapshot() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        Instant from = ROOT_TIME.minusSeconds(30);
        GraphStoredEdge boundaryPrior = stored(scope, "prior-boundary", "device-D", 7, from);
        GraphResolvedInvestigationQuery query = resolvedQuery(root.edge().evidence().occurrence(), from,
                ROOT_TIME.plusSeconds(1), 7, GraphQueryLimits.DEFAULT);
        FakeStore store = new FakeStore(List.of(root, boundaryPrior));

        GraphDeviceWitnessOutcome outcome = reader(store, new RecordingAuthority(),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime)
                .readAuthorizedOccurrenceDeviceWitnesses(PRINCIPAL, grant(scope), query);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(outcome.witness().orElseThrow().prior()).isEqualTo(boundaryPrior.edge().evidence().occurrence());
        assertThat(store.deviceFromInclusiveBounds).hasSize(3).containsOnly(from);
        assertThat(store.deviceUntilExclusiveBounds).hasSize(3).containsOnly(ROOT_TIME);
        assertThat(store.rootPageSizes).hasSize(3).containsOnly(7);
        assertThat(store.devicePageSizes).hasSize(3).containsOnly(7);
    }

    @Test
    void ownerCoverageWindowIsCheckedOnlyAfterCurrentGrantAuthorization() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        Instant from = ROOT_TIME.minusSeconds(30);
        Instant insideUntil = ROOT_TIME.plusMillis(1);
        Instant outsideUntil = ROOT_TIME.plusMillis(2);

        OwnerReadFixture deniedPolicy = ownerReadFixture(root, READ_AT, GraphPolicyDecision.DENIED);
        assertDeniedForBothWindows(deniedPolicy.grant(), deniedPolicy.verifier(), PRINCIPAL,
                root.edge().evidence().occurrence(), READ_AT, 2);

        OwnerReadFixture authorized = ownerReadFixture(root, READ_AT, GraphPolicyDecision.AUTHORIZED);
        assertDeniedForBothWindows(authorized.grant(), authorized.verifier(), "other-principal",
                root.edge().evidence().occurrence(), READ_AT, 0);
        GraphStoredEdge anotherRoot = stored(scope, "another-root", "device-D", 7, ROOT_TIME);
        assertDeniedForBothWindows(authorized.grant(), authorized.verifier(), PRINCIPAL,
                anotherRoot.edge().evidence().occurrence(), READ_AT, 0);
        GraphIdentityScope anotherScope = scope("epoch-b");
        GraphStoredEdge otherScopeRoot = stored(anotherScope, "root-B", "device-D", 7, ROOT_TIME);
        assertDeniedForBothWindows(authorized.grant(), authorized.verifier(), PRINCIPAL,
                otherScopeRoot.edge().evidence().occurrence(), READ_AT, 0);

        GraphStoredEdge shortLivedRoot = stored(scope, "short-lived", "device-D", 7, ROOT_TIME,
                READ_AT.plusSeconds(1), READ_AT.plusSeconds(1));
        OwnerReadFixture shortLived = ownerReadFixture(shortLivedRoot, READ_AT, GraphPolicyDecision.AUTHORIZED);
        assertDeniedForBothWindows(shortLived.grant(), shortLived.verifier(), PRINCIPAL,
                shortLivedRoot.edge().evidence().occurrence(), READ_AT.plusSeconds(2), 0);

        OwnerReadFixture foreignIssuer = ownerReadFixture(root, READ_AT, GraphPolicyDecision.AUTHORIZED);
        assertDeniedForBothWindows(authorized.grant(), foreignIssuer.verifier(), PRINCIPAL,
                root.edge().evidence().occurrence(), READ_AT, 2);

        AtomicInteger deniedNeighborVerifierCalls = new AtomicInteger();
        FakeStore deniedNeighborStore = new FakeStore(List.of());
        RecordingAuthority deniedNeighborOwner = new RecordingAuthority();
        GraphProjectionReader deniedNeighborReader = reader(deniedNeighborStore, deniedNeighborOwner,
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime,
                countingVerifier(deniedPolicy.verifier(), deniedNeighborVerifierCalls));
        GraphReadOutcome deniedNeighborInCoverage = deniedNeighborReader.readAuthorizedOccurrenceNeighbors(
                PRINCIPAL, deniedPolicy.grant(), scope, root.edge().evidence().occurrence(), from,
                insideUntil, 7, null);
        GraphReadOutcome deniedNeighborOutOfCoverage = deniedNeighborReader.readAuthorizedOccurrenceNeighbors(
                PRINCIPAL, deniedPolicy.grant(), scope, root.edge().evidence().occurrence(), from,
                outsideUntil, 7, null);

        assertThat(deniedNeighborInCoverage.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(deniedNeighborOutOfCoverage.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(deniedNeighborInCoverage.reason()).isEqualTo(GraphReadReason.GRANT_DENIED);
        assertThat(deniedNeighborOutOfCoverage.reason()).isEqualTo(GraphReadReason.GRANT_DENIED);
        assertThat(deniedNeighborVerifierCalls).hasValue(2);
        assertThat(deniedNeighborOwner.revalidations).hasValue(0);
        assertThat(deniedNeighborStore.rootReads).hasValue(0);

        AtomicInteger authorizedNeighborVerifierCalls = new AtomicInteger();
        FakeStore authorizedNeighborStore = new FakeStore(List.of());
        RecordingAuthority authorizedNeighborOwner = new RecordingAuthority();
        GraphProjectionReader authorizedNeighborReader = reader(authorizedNeighborStore, authorizedNeighborOwner,
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime,
                countingVerifier(authorized.verifier(), authorizedNeighborVerifierCalls));
        GraphReadOutcome authorizedNeighborOutOfCoverage = authorizedNeighborReader.readAuthorizedOccurrenceNeighbors(
                PRINCIPAL, authorized.grant(), scope, root.edge().evidence().occurrence(), from,
                outsideUntil, 7, null);

        assertThat(authorizedNeighborOutOfCoverage.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(authorizedNeighborOutOfCoverage.reason()).isEqualTo(GraphReadReason.COVERAGE_UNAVAILABLE);
        assertThat(authorizedNeighborVerifierCalls).hasValue(1);
        assertThat(authorizedNeighborOwner.revalidations).hasValue(0);
        assertThat(authorizedNeighborStore.rootReads).hasValue(0);

        FakeStore authorizedOutOfCoverageStore = new FakeStore(List.of(root));
        AtomicInteger authorizedVerifierCalls = new AtomicInteger();
        RecordingAuthority authorizedOwner = new RecordingAuthority();
        GraphProjectionReader authorizedReader = reader(authorizedOutOfCoverageStore, authorizedOwner,
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime,
                countingVerifier(authorized.verifier(), authorizedVerifierCalls));
        GraphDeviceWitnessOutcome authorizedOutOfCoverage = authorizedReader.readAuthorizedOccurrenceDeviceWitnesses(
                PRINCIPAL, authorized.grant(), resolvedQuery(root.edge().evidence().occurrence(), from,
                        outsideUntil, 7, GraphQueryLimits.DEFAULT));

        assertThat(authorizedOutOfCoverage.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(authorizedOutOfCoverage.reason()).isEqualTo(GraphReadReason.COVERAGE_UNAVAILABLE);
        assertThat(authorizedVerifierCalls).hasValue(1);
        assertThat(authorizedOwner.revalidations).hasValue(0);
        assertThat(authorizedOutOfCoverageStore.rootReads).hasValue(0);
        assertThat(authorizedOutOfCoverageStore.deviceReads).hasValue(0);

        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(30));
        FakeStore exactStore = new FakeStore(List.of(root, prior));
        RecordingAuthority exactOwner = new RecordingAuthority();
        AtomicInteger exactVerifierCalls = new AtomicInteger();
        GraphProjectionReader exactReader = reader(exactStore, exactOwner,
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime,
                countingVerifier(authorized.verifier(), exactVerifierCalls));
        GraphDeviceWitnessOutcome exactWindow = exactReader.readAuthorizedOccurrenceDeviceWitnesses(
                PRINCIPAL, authorized.grant(), resolvedQuery(root.edge().evidence().occurrence(), from,
                        insideUntil, 7, GraphQueryLimits.DEFAULT));

        assertThat(exactWindow.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(exactWindow.witness()).isPresent();
        assertThat(exactWindow.witness().orElseThrow().root()).isEqualTo(root.edge().evidence().occurrence());
        assertThat(exactWindow.witness().orElseThrow().prior()).isEqualTo(prior.edge().evidence().occurrence());
        assertThat(exactVerifierCalls.get()).isGreaterThan(1);
        assertThat(exactOwner.revalidations.get()).isGreaterThan(0);
    }

    @Test
    void requestWindowExcludesCandidateInsideGlobalThirtyDayLookback() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge outsideRequest = stored(scope, "prior-outside-request", "device-D", 7,
                ROOT_TIME.minusSeconds(31));
        Instant from = ROOT_TIME.minusSeconds(30);
        GraphResolvedInvestigationQuery query = resolvedQuery(root.edge().evidence().occurrence(), from,
                ROOT_TIME.plusSeconds(1), 9, GraphQueryLimits.DEFAULT);
        FakeStore store = new FakeStore(List.of(root, outsideRequest));

        GraphDeviceWitnessOutcome outcome = reader(store, new RecordingAuthority(),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime)
                .readAuthorizedOccurrenceDeviceWitnesses(PRINCIPAL, grant(scope), query);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.witness()).isEmpty();
        assertThat(store.deviceReads).hasValue(1);
        assertThat(store.deviceFromInclusiveBounds).containsExactly(from);
        assertThat(store.deviceUntilExclusiveBounds).containsExactly(ROOT_TIME);
    }

    @Test
    void configuredReaderWindowAndPageLimitsNarrowRequestLimits() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge outsideConfiguredWindow = stored(scope, "prior-too-old", "device-D", 7,
                ROOT_TIME.minus(Duration.ofMinutes(6)));
        Instant requestFrom = ROOT_TIME.minus(Duration.ofHours(1));
        GraphResolvedInvestigationQuery query = resolvedQuery(root.edge().evidence().occurrence(), requestFrom,
                ROOT_TIME.plusSeconds(1), 20, GraphQueryLimits.DEFAULT);
        GraphQueryLimits tighterReaderLimits = new GraphQueryLimits(2, 128, 256, Duration.ofMinutes(5),
                1_000, 5, Duration.ofSeconds(5));
        FakeStore store = new FakeStore(List.of(root, outsideConfiguredWindow));

        GraphDeviceWitnessOutcome outcome = reader(store, new RecordingAuthority(), tighterReaderLimits,
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime)
                .readAuthorizedOccurrenceDeviceWitnesses(PRINCIPAL, grant(scope), query);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.witness()).isEmpty();
        assertThat(store.deviceFromInclusiveBounds).containsExactly(ROOT_TIME.minus(Duration.ofMinutes(5)));
        assertThat(store.rootPageSizes).containsOnly(5);
        assertThat(store.devicePageSizes).containsOnly(5);
    }

    @Test
    void readerHasNoCallerSuppliedDeviceHubParameter() throws Exception {
        var method = GraphProjectionReader.class.getDeclaredMethod("readAuthorizedOccurrenceDeviceWitnesses",
                String.class, GraphPrivateReadGrant.class, GraphIdentityScope.class, GraphOccurrenceRef.class);

        assertThat(java.lang.reflect.Modifier.isPublic(method.getModifiers())).isFalse();
        assertThat(method.getParameterTypes()).doesNotContain(GraphNodeRef.class);
    }

    @Test
    void equalFutureDifferentScopeAndDifferentKeyVersionCandidatesDoNotJoin() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphIdentityScope otherScope = scope("epoch-b");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        List<GraphStoredEdge> invalidCandidates = List.of(
                stored(scope, "equal-time", "device-D", 7, ROOT_TIME),
                stored(scope, "future-time", "device-D", 7, ROOT_TIME.plusSeconds(1)),
                stored(otherScope, "wrong-scope", "device-D", 7, ROOT_TIME.minusSeconds(1)),
                stored(scope, "wrong-key", "device-D", 8, ROOT_TIME.minusSeconds(1)));
        FakeStore store = new FakeStore(join(List.of(root), invalidCandidates));

        GraphDeviceWitnessOutcome outcome = read(store, new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.COVERAGE_UNAVAILABLE);
        assertThat(outcome.witness()).isEmpty();
    }

    @Test
    void everyIdentityNamespaceDimensionAndTheKeyVersionFenceTheSameRawDeviceId() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "same-raw-device-id", 7, ROOT_TIME);
        List<GraphIdentityScope> wrongScopes = List.of(
                new GraphIdentityScope(token("other-issuer"), scope.institutionToken(), scope.sourceToken(),
                        scope.sourceEpochToken(), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), token("other-institution"), scope.sourceToken(),
                        scope.sourceEpochToken(), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), scope.institutionToken(), token("other-source"),
                        scope.sourceEpochToken(), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), scope.institutionToken(), scope.sourceToken(),
                        token("other-epoch"), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), scope.institutionToken(), scope.sourceToken(),
                        scope.sourceEpochToken(), scope.identityVersion() + 1));
        List<GraphStoredEdge> candidates = new ArrayList<>();
        for (int index = 0; index < wrongScopes.size(); index++) {
            candidates.add(stored(wrongScopes.get(index), "prior-wrong-scope-" + index,
                    "same-raw-device-id", 7, ROOT_TIME.minusSeconds(index + 1L)));
        }
        candidates.add(stored(scope, "prior-wrong-key", "same-raw-device-id", 8, ROOT_TIME.minusSeconds(10)));
        FakeStore store = new FakeStore(join(List.of(root), candidates));

        GraphDeviceWitnessOutcome outcome = read(store, new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.COVERAGE_UNAVAILABLE);
        assertThat(outcome.witness()).isEmpty();
    }

    @Test
    void deviceCandidatesAtTheThirtyDayBoundaryAreEligibleButOneMillisecondOlderAreNot() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        Instant oldestAllowed = ROOT_TIME.minus(Duration.ofDays(30));
        GraphStoredEdge boundaryPrior = stored(scope, "prior-boundary", "device-D", 7, oldestAllowed,
                READ_AT.plus(Duration.ofDays(1)));
        GraphStoredEdge outsidePrior = stored(scope, "prior-outside", "device-D", 7,
                oldestAllowed.minusMillis(1), READ_AT.plus(Duration.ofDays(1)));

        GraphDeviceWitnessOutcome boundary = read(new FakeStore(List.of(root, boundaryPrior)),
                new RecordingAuthority(), scope, root.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);
        GraphDeviceWitnessOutcome outside = read(new FakeStore(List.of(root, outsidePrior)),
                new RecordingAuthority(), scope, root.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(boundary.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(boundary.witness().orElseThrow().prior()).isEqualTo(boundaryPrior.edge().evidence().occurrence());
        assertThat(outside.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outside.reason()).isEqualTo(GraphReadReason.COVERAGE_UNAVAILABLE);
        assertThat(outside.witness()).isEmpty();
    }

    @Test
    void policyRevocationAtHubCheckOrFinalReturnCannotProduceAWitness() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        int[][] expectedReads = {{1, 0}, {1, 1}};

        for (int revokeOnCheck = 2; revokeOnCheck <= 3; revokeOnCheck++) {
            int revokeAt = revokeOnCheck;
            AtomicInteger policyChecks = new AtomicInteger();
            FakeStore store = new FakeStore(List.of(root, prior));
            RecordingAuthority owner = new RecordingAuthority();
            GraphPrivateReadGrantVerifier policy = (grant, principal, exactScope, now) ->
                    policyChecks.incrementAndGet() == revokeAt
                            ? GraphPolicyDecision.DENIED : GraphPolicyDecision.AUTHORIZED;
            GraphProjectionReader reader = reader(store, owner,
                    Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime, policy);

            GraphDeviceWitnessOutcome outcome = reader.readAuthorizedOccurrenceDeviceWitnesses(
                    PRINCIPAL, grant(scope), scope, root.edge().evidence().occurrence());

            assertThat(outcome.state()).as("policy check %d", revokeOnCheck).isEqualTo(GraphProjectionState.DENIED);
            assertThat(outcome.reason()).as("policy check %d", revokeOnCheck).isEqualTo(GraphReadReason.GRANT_DENIED);
            assertThat(outcome.witness()).isEmpty();
            assertThat(store.rootReads).as("root reads for policy check %d", revokeOnCheck)
                    .hasValue(expectedReads[revokeOnCheck - 2][0]);
            assertThat(store.deviceReads).as("Device reads for policy check %d", revokeOnCheck)
                    .hasValue(expectedReads[revokeOnCheck - 2][1]);
            assertThat(owner.revalidations).as("root owner checks for policy check %d", revokeOnCheck).hasValue(1);
        }
    }

    @Test
    void duplicateExactOccurrenceDoesNotCountAsAnIndependentWitness() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        FakeStore store = new FakeStore(join(List.of(root), List.of(prior, prior)));

        GraphDeviceWitnessOutcome outcome = read(store, new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.REFERENCE_INVALID);
        assertThat(outcome.witness()).isEmpty();
    }

    @Test
    void replayedRootEdgeOrAnotherDeviceEdgeFromRootCannotCountAsPriorOccurrence() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphDeviceWitnessOutcome replayedRoot = read(new FakeStore(List.of(root, root)), new RecordingAuthority(),
                scope, root.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);
        GraphStoredEdge secondRootDevice = stored(scope, "root-B", "device-D2", 7, ROOT_TIME);
        GraphDeviceWitnessOutcome secondRootEdge = read(new FakeStore(List.of(root, secondRootDevice)),
                new RecordingAuthority(), scope, root.edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(replayedRoot.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(replayedRoot.witness()).isEmpty();
        assertThat(secondRootEdge.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(secondRootEdge.witness()).isEmpty();
    }

    @Test
    void ownerRefusalDuringSecondOwnerPassReturnsNoWitness() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        AtomicInteger checks = new AtomicInteger();
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                int check = checks.incrementAndGet();
                return check == 3 ? GraphRelationResolution.denied(GraphReadReason.AUTHORITY_REVOKED)
                        : GraphRelationResolution.verified(expected, expected.expiresAt());
            }
        };

        GraphDeviceWitnessOutcome outcome = read(new FakeStore(List.of(root, prior)), owner, scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.AUTHORITY_REVOKED);
        assertThat(outcome.witness()).isEmpty();
    }

    @Test
    void missingScoreOrOwnerEvidencePreservesTypedNonVerifiedState() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        GraphRelationAuthority pendingScore = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                return GraphRelationResolution.pending(GraphReadReason.SOURCE_UNAVAILABLE);
            }
        };

        GraphDeviceWitnessOutcome outcome = read(new FakeStore(List.of(root, prior)), pendingScore, scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.PENDING);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.SOURCE_UNAVAILABLE);
        assertThat(outcome.witness()).isEmpty();
    }

    @Test
    void grantExpiryBetweenRootAndDevicePhasesStopsBeforeDeviceQuery() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        AtomicInteger clockReads = new AtomicInteger();
        Clock advancing = new Clock() {
            @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(java.time.ZoneId zone) { return this; }
            @Override public Instant instant() {
                return clockReads.incrementAndGet() <= 2 ? READ_AT : READ_AT.plusSeconds(2);
            }
        };
        GraphPrivateReadGrant expiring = grant(scope, READ_AT.plusSeconds(1));
        RecordingAuthority owner = new RecordingAuthority();
        FakeStore store = new FakeStore(List.of(root, prior));

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope, root.edge().evidence().occurrence(),
                expiring, advancing, System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.GRANT_DENIED);
        assertThat(store.rootReads).hasValue(1);
        assertThat(store.deviceReads).hasValue(0);
        assertThat(owner.revalidations).hasValue(1);
    }

    @Test
    void graphInsertOrRevocationBetweenCandidateSnapshotsInvalidatesTheWitness() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        GraphStoredEdge inserted = stored(scope, "inserted-A", "device-D", 7, ROOT_TIME.minusSeconds(30));
        FakeStore insertedStore = new FakeStore(List.of(root, prior));
        insertedStore.afterFirstDeviceRead = () -> insertedStore.rows.add(inserted);
        GraphDeviceWitnessOutcome insertedOutcome = read(insertedStore, new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        FakeStore revokedStore = new FakeStore(List.of(root, prior));
        revokedStore.afterFirstDeviceRead = () -> revokedStore.rows.set(1,
                new GraphStoredEdge(prior.edge(), GraphEdgeLifecycle.REVOKED, prior.admittedAt(), prior.validUntil()));
        GraphDeviceWitnessOutcome revokedOutcome = read(revokedStore, new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(insertedOutcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(insertedOutcome.reason()).isEqualTo(GraphReadReason.TRUNCATED_UNVERIFIED);
        assertThat(revokedOutcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(revokedOutcome.reason()).isEqualTo(GraphReadReason.TRUNCATED_UNVERIFIED);
        assertThat(insertedOutcome.witness()).isEmpty();
        assertThat(revokedOutcome.witness()).isEmpty();
    }

    @Test
    void overflowReturnsNoTrustedPartialPositiveAndCombinedEdgeCountIsBounded() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        List<GraphStoredEdge> rows = new ArrayList<>();
        rows.add(root);
        for (int index = 0; index < GraphQueryLimits.DEFAULT.maxEdges(); index++) {
            rows.add(stored(scope, "prior-A-" + index, "device-D", 7, ROOT_TIME.minusSeconds(index + 1L)));
        }

        GraphDeviceWitnessOutcome outcome = read(new FakeStore(rows), new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.TRUNCATED_UNVERIFIED);
        assertThat(outcome.witness()).isEmpty();
    }

    @Test
    void exactly256EdgesAnd128NodesCanVerifyButThe257thEdgeCannot() {
        GraphIdentityScope scope = scope("epoch-a");
        List<GraphStoredEdge> atLimitRows = rowsAtEdgeBoundary(scope, 5);
        GraphStoredEdge root = atLimitRows.getFirst();

        GraphDeviceWitnessOutcome atLimit = read(new FakeStore(atLimitRows), new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);
        List<GraphStoredEdge> overLimitRows = rowsAtEdgeBoundary(scope, 6);
        GraphDeviceWitnessOutcome overLimit = read(new FakeStore(overLimitRows), new RecordingAuthority(), scope,
                root.edge().evidence().occurrence(), grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(atLimitRows).hasSize(GraphQueryLimits.DEFAULT.maxEdges());
        assertThat(atLimit.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(atLimit.witness()).isPresent();
        assertThat(overLimitRows).hasSize(GraphQueryLimits.DEFAULT.maxEdges() + 1);
        assertThat(overLimit.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(overLimit.reason()).isEqualTo(GraphReadReason.TRUNCATED_UNVERIFIED);
        assertThat(overLimit.witness()).isEmpty();
    }

    @Test
    void rootHubAndWitnessNodesShareTheServerOwnedNodeCeiling() {
        GraphIdentityScope scope = scope("epoch-a");
        List<GraphStoredEdge> rows = new ArrayList<>();
        for (int index = 0; index < GraphQueryLimits.DEFAULT.maxNodes(); index++) {
            rows.add(stored(scope, "root-B", "device-D-" + index, 7, ROOT_TIME));
        }
        FakeStore store = new FakeStore(rows);

        GraphDeviceWitnessOutcome outcome = read(store, new RecordingAuthority(), scope,
                rows.getFirst().edge().evidence().occurrence(), grant(scope),
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.TRUNCATED_UNVERIFIED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(store.deviceReads).hasValue(0);
    }

    @Test
    void mongoCallsAndOwnerChecksReceiveTheRemainingMonotonicBudget() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        AtomicLong ticker = new AtomicLong();
        FakeStore store = new FakeStore(List.of(root, prior));
        RecordingAuthority owner = new RecordingAuthority();

        GraphDeviceWitnessOutcome outcome = read(store, owner, scope, root.edge().evidence().occurrence(),
                grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC),
                () -> ticker.getAndAdd(Duration.ofMillis(1).toNanos()));

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(store.rootBudgets).isNotEmpty();
        assertThat(store.deviceBudgets).isNotEmpty();
        assertThat(store.rootBudgets).allSatisfy(budget -> assertThat(budget)
                .isPositive().isLessThanOrEqualTo(Duration.ofSeconds(5)));
        assertThat(store.deviceBudgets).allSatisfy(budget -> assertThat(budget)
                .isPositive().isLessThanOrEqualTo(Duration.ofSeconds(5)));
        assertThat(store.deviceBudgets.getFirst()).isLessThan(store.rootBudgets.getFirst());
        assertThat(owner.remainingBudgets).allSatisfy(budget -> assertThat(budget)
                .isPositive().isLessThanOrEqualTo(Duration.ofSeconds(5)));
    }

    @Test
    void deadlineDuringEachOwnerValidationPassStopsBeforeTheNextGraphQuery() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        int[][] expectedReads = {{1, 0}, {1, 1}, {2, 2}, {2, 2}};

        for (int expireOnRevalidation = 1; expireOnRevalidation <= expectedReads.length; expireOnRevalidation++) {
            int failAt = expireOnRevalidation;
            AtomicLong ticker = new AtomicLong();
            AtomicInteger checks = new AtomicInteger();
            RecordingAuthority owner = new RecordingAuthority() {
                @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                    if (checks.incrementAndGet() == failAt) {
                        ticker.set(GraphQueryLimits.DEFAULT.maxQueryTime().toNanos());
                    }
                    return GraphRelationResolution.verified(expected, expected.expiresAt());
                }
            };
            FakeStore store = new FakeStore(List.of(root, prior));

            GraphDeviceWitnessOutcome outcome = read(store, owner, scope, root.edge().evidence().occurrence(),
                    grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), ticker::get);

            assertThat(outcome.state()).as("owner revalidation %d", expireOnRevalidation)
                    .isEqualTo(GraphProjectionState.UNAVAILABLE);
            assertThat(outcome.reason()).as("owner revalidation %d", expireOnRevalidation)
                    .isEqualTo(GraphReadReason.DEADLINE_EXCEEDED);
            assertThat(outcome.witness()).isEmpty();
            assertThat(store.rootReads).as("root queries before owner revalidation %d", expireOnRevalidation)
                    .hasValue(expectedReads[expireOnRevalidation - 1][0]);
            assertThat(store.deviceReads).as("Device queries before owner revalidation %d", expireOnRevalidation)
                    .hasValue(expectedReads[expireOnRevalidation - 1][1]);
        }
    }

    @Test
    void interruptedOwnerReadIsReportedAsDeadlineAndDoesNotStartReverseLookup() {
        GraphIdentityScope scope = scope("epoch-a");
        GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
        GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
        FakeStore store = new FakeStore(List.of(root, prior));
        RecordingAuthority owner = new RecordingAuthority() {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal,
                                                                 Duration remainingBudget) {
                Thread.currentThread().interrupt();
                return GraphRelationResolution.unavailable(GraphReadReason.SOURCE_UNAVAILABLE);
            }
        };

        GraphDeviceWitnessOutcome outcome;
        try {
            outcome = read(store, owner, scope, root.edge().evidence().occurrence(), grant(scope),
                    Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }

        assertThat(outcome.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(outcome.reason()).isEqualTo(GraphReadReason.DEADLINE_EXCEEDED);
        assertThat(outcome.witness()).isEmpty();
        assertThat(store.rootReads).hasValue(1);
        assertThat(store.deviceReads).hasValue(0);
    }


    @Test
    void terminalOwnerExceptionPreservesOnlyProvenDeadlineBeforeTheGraphBudgetExpires() {
        var cases = java.util.Map.of(
                new MongoExecutionTimeoutException(50, "operation deadline"), GraphReadReason.DEADLINE_EXCEEDED,
                new MongoException(91, "dependency unavailable"), GraphReadReason.OWNER_UNAVAILABLE);
        for (var entry : cases.entrySet()) {
            GraphIdentityScope scope = scope("epoch-a");
            GraphStoredEdge root = stored(scope, "root-B", "device-D", 7, ROOT_TIME);
            GraphStoredEdge prior = stored(scope, "prior-A", "device-D", 7, ROOT_TIME.minusSeconds(60));
            FakeStore store = new FakeStore(List.of(root, prior));
            AtomicLong ticker = new AtomicLong();
            RecordingAuthority owner = new RecordingAuthority() {
                @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                    var verified = super.revalidate(expected, principal);
                    if (expected.equals(prior.edge().evidence())) {
                        ticker.set(GraphQueryLimits.DEFAULT.maxQueryTime().toNanos() - 1);
                        throw new IllegalStateException("owner operation failed", entry.getKey());
                    }
                    return verified;
                }
            };

            GraphDeviceWitnessOutcome read = read(store, owner, scope, root.edge().evidence().occurrence(),
                    grant(scope), Clock.fixed(READ_AT, ZoneOffset.UTC), ticker::get);

            assertThat(read.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
            assertThat(read.reason()).isEqualTo(entry.getValue());
            assertThat(read.witness()).isEmpty();
            assertThat(owner.revalidations).hasValue(2);
        }
    }

    private static GraphDeviceWitnessOutcome read(FakeStore store, GraphRelationAuthority owner,
                                                   GraphIdentityScope scope, GraphOccurrenceRef root,
                                                   GraphPrivateReadGrant grant, Clock clock,
                                                   java.util.function.LongSupplier ticker) {
        return reader(store, owner, clock, ticker).readAuthorizedOccurrenceDeviceWitnesses(
                PRINCIPAL, grant, scope, root);
    }

    private static GraphProjectionReader reader(FakeStore store, GraphRelationAuthority owner,
                                                 Clock clock, java.util.function.LongSupplier ticker) {
        return reader(store, owner, GraphQueryLimits.DEFAULT, clock, ticker);
    }

    private static GraphProjectionReader reader(FakeStore store, GraphRelationAuthority owner,
                                                 GraphQueryLimits limits, Clock clock,
                                                 java.util.function.LongSupplier ticker) {
        return reader(store, owner, limits, clock, ticker,
                (grant, principal, scope, now) -> grant.matches(principal, scope, now)
                        ? GraphPolicyDecision.AUTHORIZED : GraphPolicyDecision.DENIED);
    }

    private static GraphProjectionReader reader(FakeStore store, GraphRelationAuthority owner,
                                                 Clock clock, java.util.function.LongSupplier ticker,
                                                 GraphPrivateReadGrantVerifier policy) {
        return reader(store, owner, GraphQueryLimits.DEFAULT, clock, ticker, policy);
    }

    private static GraphProjectionReader reader(FakeStore store, GraphRelationAuthority owner,
                                                 GraphQueryLimits limits, Clock clock,
                                                 java.util.function.LongSupplier ticker,
                                                 GraphPrivateReadGrantVerifier policy) {
        return new GraphProjectionReader(store, owner,
                policy,
                limits, new GraphReadCursorCodec(new byte[32]), clock, ticker);
    }

    private static List<GraphStoredEdge> rowsAtEdgeBoundary(GraphIdentityScope scope, int extraHubEdges) {
        List<GraphStoredEdge> rows = new ArrayList<>();
        for (int hub = 0; hub < 3; hub++) {
            rows.add(stored(scope, "root-B", "device-hub-" + hub, 7, ROOT_TIME));
        }
        for (int candidate = 0; candidate < 124; candidate++) {
            Instant eventTime = ROOT_TIME.minusSeconds(candidate + 1L);
            rows.add(stored(scope, "prior-A-" + candidate, "device-hub-0", 7, eventTime));
            rows.add(stored(scope, "prior-A-" + candidate, "device-hub-1", 7, eventTime));
            if (candidate < extraHubEdges) {
                rows.add(stored(scope, "prior-A-" + candidate, "device-hub-2", 7, eventTime));
            }
        }
        return rows;
    }

    private static GraphPrivateReadGrant grant(GraphIdentityScope scope) {
        return grant(scope, READ_AT.plus(Duration.ofDays(1)));
    }

    private static GraphResolvedInvestigationQuery resolvedQuery(GraphOccurrenceRef root, Instant from,
                                                                   Instant until, int pageSize,
                                                                   GraphQueryLimits limits) {
        return resolvedQuery(root, from, until, pageSize, limits, READ_AT);
    }

    private static GraphResolvedInvestigationQuery resolvedQuery(GraphOccurrenceRef root, Instant from,
                                                                   Instant until, int pageSize,
                                                                   GraphQueryLimits limits, Instant resolvedAt) {
        GraphInvestigationSelectionRequest request = new GraphInvestigationSelectionRequest(1,
                "selected-score-row", from, until, pageSize);
        return GraphResolvedInvestigationQuery.afterServerResolution(request, root, resolvedAt, limits);
    }

    private static OwnerReadFixture ownerReadFixture(GraphStoredEdge root, Instant admittedAt,
                                                      GraphPolicyDecision currentReadDecision) {
        GraphEvidenceRef evidence = root.edge().evidence();
        GraphRelationAuthority source = new GraphRelationAuthority() {
            @Override public GraphRelationResolution resolveForAdmission(String ownerReference) {
                return evidence.ownerAssertionReference().equals(ownerReference)
                        ? GraphRelationResolution.verified(evidence, root.validUntil())
                        : GraphRelationResolution.denied(GraphReadReason.REFERENCE_INVALID);
            }

            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                return evidence.equals(expected) && PRINCIPAL.equals(principal)
                        ? GraphRelationResolution.verified(evidence, root.validUntil())
                        : GraphRelationResolution.denied(GraphReadReason.REFERENCE_INVALID);
            }
        };
        GraphPolicyAuthorizer admissionPolicy = (principal, purpose, exactScope, deadline, now) -> {
            boolean matchingRequest = PRINCIPAL.equals(principal)
                    && GraphEvidenceAdmission.PURPOSE.equals(purpose)
                    && (exactScope == null || evidence.scope().equals(exactScope))
                    && deadline.isAfter(now);
            return matchingRequest ? GraphPolicyDecision.AUTHORIZED : GraphPolicyDecision.DENIED;
        };
        Clock clock = Clock.fixed(admittedAt, ZoneOffset.UTC);
        GraphEvidenceAdmission admission = new GraphEvidenceAdmission(source, admissionPolicy, clock);
        GraphAdmissionOutcome admitted = admission.admit(new GraphAdmissionRequest(
                evidence.ownerAssertionReference(), PRINCIPAL, admittedAt.plusSeconds(5)));
        if (admitted.state() != GraphAdmissionState.ADMITTED) {
            throw new IllegalStateException("GRAPH_TEST_OWNER_ADMISSION_FAILED");
        }
        GraphPrivateReadGrant grant = admission.issuePrivateReadGrant(admitted.relation());
        GraphPolicyAuthorizer readPolicy = (principal, purpose, exactScope, deadline, now) ->
                PRINCIPAL.equals(principal) && GraphPrivateReadGrant.PURPOSE.equals(purpose)
                        && evidence.scope().equals(exactScope) && deadline.isAfter(now)
                        ? currentReadDecision : GraphPolicyDecision.DENIED;
        GraphPrivateReadGrantVerifier verifier = new GraphOwnerPrivateReadGrantVerifier(
                admission, readPolicy, GraphQueryLimits.DEFAULT);
        return new OwnerReadFixture(grant, verifier);
    }

    private void assertDeniedForBothWindows(GraphPrivateReadGrant grant, GraphPrivateReadGrantVerifier delegate,
                                             String principal, GraphOccurrenceRef queryRoot, Instant now,
                                             int expectedVerifierCalls) {
        Instant from = ROOT_TIME.minusSeconds(30);
        AtomicInteger verifierCalls = new AtomicInteger();
        FakeStore store = new FakeStore(List.of());
        RecordingAuthority owner = new RecordingAuthority();
        GraphProjectionReader reader = reader(store, owner, Clock.fixed(now, ZoneOffset.UTC),
                System::nanoTime, countingVerifier(delegate, verifierCalls));
        GraphDeviceWitnessOutcome inCoverage = reader.readAuthorizedOccurrenceDeviceWitnesses(
                principal, grant, resolvedQuery(queryRoot, from, ROOT_TIME.plusMillis(1), 7,
                        GraphQueryLimits.DEFAULT, now));
        GraphDeviceWitnessOutcome outOfCoverage = reader.readAuthorizedOccurrenceDeviceWitnesses(
                principal, grant, resolvedQuery(queryRoot, from, ROOT_TIME.plusMillis(2), 7,
                        GraphQueryLimits.DEFAULT, now));

        assertThat(inCoverage.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(outOfCoverage.state()).isEqualTo(GraphProjectionState.DENIED);
        assertThat(inCoverage.reason()).isEqualTo(GraphReadReason.GRANT_DENIED);
        assertThat(outOfCoverage.reason()).isEqualTo(GraphReadReason.GRANT_DENIED);
        assertThat(inCoverage.witness()).isEmpty();
        assertThat(outOfCoverage.witness()).isEmpty();
        assertThat(verifierCalls).hasValue(expectedVerifierCalls);
        assertThat(owner.revalidations).hasValue(0);
        assertThat(store.rootReads).hasValue(0);
        assertThat(store.deviceReads).hasValue(0);
    }

    private static GraphPrivateReadGrantVerifier countingVerifier(GraphPrivateReadGrantVerifier delegate,
                                                                   AtomicInteger calls) {
        return (grant, principal, exactScope, now) -> {
            calls.incrementAndGet();
            return delegate.verify(grant, principal, exactScope, now);
        };
    }

    private record OwnerReadFixture(GraphPrivateReadGrant grant, GraphPrivateReadGrantVerifier verifier) { }

    private static GraphPrivateReadGrant grant(GraphIdentityScope scope, Instant expiry) {
        return GraphPrivateReadGrant.testOnly(PRINCIPAL, scope, 1, expiry);
    }

    private static GraphStoredEdge stored(GraphIdentityScope scope, String occurrence, String device,
                                          int keyVersion, Instant eventTime) {
        return stored(scope, occurrence, device, keyVersion, eventTime,
                eventTime.plus(Duration.ofDays(30)));
    }

    private static GraphStoredEdge stored(GraphIdentityScope scope, String occurrence, String device,
                                          int keyVersion, Instant eventTime, Instant expiresAt) {
        return stored(scope, occurrence, device, keyVersion, eventTime, expiresAt, expiresAt);
    }

    private static GraphStoredEdge stored(GraphIdentityScope scope, String occurrence, String device,
                                          int keyVersion, Instant eventTime, Instant evidenceExpiresAt,
                                          Instant validUntil) {
        GraphOccurrenceRef occurrenceRef = new GraphOccurrenceRef(scope, token("occurrence:" + occurrence), eventTime);
        GraphScoredOccurrenceRef score = new GraphScoredOccurrenceRef(token("score:" + occurrence),
                eventTime.plusMillis(1), token("fingerprint:" + occurrence), GraphScoredOccurrenceRef.INITIAL_RUN);
        GraphEvidenceRef evidence = new GraphEvidenceRef(scope, occurrenceRef, token("device:" + device), keyVersion,
                token("receipt:" + occurrence), token("raw:" + occurrence), token("enriched:" + occurrence),
                token("assertion:" + occurrence + ":" + device + ":" + keyVersion),
                token("coverage:" + occurrence), token("policy:" + occurrence),
                score, token("snapshot:" + occurrence), eventTime.minusSeconds(60), eventTime, 1,
                evidenceExpiresAt);
        GraphEdgeFact edge = new GraphEdgeFact(GraphProjectionVersion.CURRENT,
                GraphEdgeType.OCCURRENCE_ASSOCIATED_WITH_DEVICE, GraphNodeRef.occurrence(occurrenceRef),
                GraphNodeRef.device(scope, evidence.associatedIdentityToken(), keyVersion), evidence);
        return new GraphStoredEdge(edge, GraphEdgeLifecycle.ACTIVE, eventTime.plusSeconds(1), validUntil);
    }

    private static GraphIdentityScope scope(String epoch) {
        return new GraphIdentityScope(token("issuer"), token("institution"), token("source"), token(epoch), 1);
    }

    private static String token(String input) { return GraphCanonical.digest("two-hop-test", input); }

    private static List<GraphStoredEdge> join(List<GraphStoredEdge> left, List<GraphStoredEdge> right) {
        List<GraphStoredEdge> result = new ArrayList<>(left);
        result.addAll(right);
        return result;
    }

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> now;

        private MutableClock(Instant initial) { now = new AtomicReference<>(initial); }
        private void set(Instant value) { now.set(value); }

        @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) {
            if (!ZoneOffset.UTC.equals(zone)) { throw new IllegalArgumentException("GRAPH_TEST_CLOCK_ZONE_INVALID"); }
            return this;
        }
        @Override public Instant instant() { return now.get(); }
    }

    private static class RecordingAuthority implements GraphRelationAuthority {
        final AtomicInteger revalidations = new AtomicInteger();
        final List<Duration> remainingBudgets = new ArrayList<>();
        final List<String> revalidatedOwnerReferences = new ArrayList<>();

        @Override public GraphRelationResolution resolveForAdmission(String ownerReference) {
            return GraphRelationResolution.unavailable(GraphReadReason.NOT_SUPPORTED);
        }

        @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
            revalidations.incrementAndGet();
            revalidatedOwnerReferences.add(expected.ownerAssertionReference());
            return GraphRelationResolution.verified(expected, expected.expiresAt());
        }

        @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal,
                                                             Duration remainingBudget) {
            remainingBudgets.add(remainingBudget);
            return revalidate(expected, principal);
        }
    }

    private static final class FakeStore implements GraphProjectionDao {
        final List<GraphStoredEdge> rows;
        final AtomicInteger rootReads = new AtomicInteger();
        final AtomicInteger deviceReads = new AtomicInteger();
        final List<Duration> rootBudgets = new ArrayList<>();
        final List<Duration> deviceBudgets = new ArrayList<>();
        final List<Integer> rootPageSizes = new ArrayList<>();
        final List<Integer> devicePageSizes = new ArrayList<>();
        final List<Instant> deviceFromInclusiveBounds = new ArrayList<>();
        final List<Instant> deviceUntilExclusiveBounds = new ArrayList<>();
        MongoException rootReadFailure;
        Runnable afterSecondRootRead;
        Runnable afterFirstDeviceRead;
        Runnable afterSecondDeviceRead;
        Runnable afterThirdDeviceRead;
        boolean reverseDeviceResults;

        FakeStore(List<GraphStoredEdge> rows) { this.rows = new ArrayList<>(rows); }

        @Override public Optional<GraphStoredEdge> findLogicalRelation(GraphEdgeFact candidate) { return Optional.empty(); }
        @Override public List<GraphStoredEdge> findNeighbors(GraphNodeRef node, int limit) { return List.of(); }

        @Override public List<GraphStoredEdge> findOccurrenceNeighbors(GraphIdentityScope scope,
                                                                       GraphOccurrenceRef occurrence,
                                                                       Instant asOf, int limit, int maxPageSize,
                                                                       Duration maxTime) {
            int call = rootReads.incrementAndGet();
            rootBudgets.add(maxTime);
            rootPageSizes.add(maxPageSize);
            if (rootReadFailure != null) { throw rootReadFailure; }
            List<GraphStoredEdge> result = rows.stream().filter(row -> row.edge().evidence().occurrence().equals(occurrence)
                            && row.edge().evidence().scope().equals(scope)
                            && row.lifecycle() == GraphEdgeLifecycle.ACTIVE && !row.admittedAt().isAfter(asOf)
                            && row.validUntil().isAfter(asOf))
                    .sorted(Comparator.comparing(row -> row.edge().canonicalId())).limit(limit).toList();
            if (call == 2 && afterSecondRootRead != null) { afterSecondRootRead.run(); }
            return result;
        }

        @Override public List<GraphStoredEdge> findDeviceOccurrenceNeighbors(GraphIdentityScope scope,
                                                                              List<GraphNodeRef> deviceNodes,
                                                                              Instant fromInclusive,
                                                                              Instant untilExclusive,
                                                                              Instant asOf,
                                                                              int limit,
                                                                              int maxPageSize,
                                                                              Duration maxTime) {
            int call = deviceReads.incrementAndGet();
            deviceBudgets.add(maxTime);
            devicePageSizes.add(maxPageSize);
            deviceFromInclusiveBounds.add(fromInclusive);
            deviceUntilExclusiveBounds.add(untilExclusive);
            Set<String> hubs = deviceNodes.stream().map(GraphNodeRef::canonicalId)
                    .collect(java.util.stream.Collectors.toSet());
            List<GraphStoredEdge> result = rows.stream().filter(row -> row.edge().evidence().scope().equals(scope)
                            && hubs.contains(row.edge().to().canonicalId())
                            && !row.edge().evidence().occurrence().eventTime().isBefore(fromInclusive)
                            && row.edge().evidence().occurrence().eventTime().isBefore(untilExclusive)
                            && row.lifecycle() == GraphEdgeLifecycle.ACTIVE && !row.admittedAt().isAfter(asOf)
                            && row.validUntil().isAfter(asOf))
                    .sorted(Comparator.comparing((GraphStoredEdge row) -> row.edge().to().canonicalId())
                            .thenComparing(row -> row.edge().evidence().occurrence().eventTime())
                            .thenComparing(row -> row.edge().evidence().occurrence().occurrenceToken()))
                    .limit(limit).toList();
            if (call == 1 && afterFirstDeviceRead != null) { afterFirstDeviceRead.run(); }
            if (call == 2 && afterSecondDeviceRead != null) { afterSecondDeviceRead.run(); }
            if (call == 3 && afterThirdDeviceRead != null) { afterThirdDeviceRead.run(); }
            if (!reverseDeviceResults) { return result; }
            List<GraphStoredEdge> reversed = new ArrayList<>(result);
            java.util.Collections.reverse(reversed);
            return reversed;
        }
    }
}
