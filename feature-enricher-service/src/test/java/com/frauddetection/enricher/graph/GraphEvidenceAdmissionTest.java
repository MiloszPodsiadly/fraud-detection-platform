package com.frauddetection.enricher.graph;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.List;
import java.util.Queue;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class GraphEvidenceAdmissionTest {
    private static final Instant NOW = Instant.parse("2026-11-18T12:00:00Z");
    private static final Instant EVENT = Instant.parse("2026-11-18T10:00:00Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private static final String PRINCIPAL = "graph-test-reader";

    @Test
    void edgeIsBuiltOnlyAfterTwoOwnerResolutionsAndRepeatedScopedPolicyChecks() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        FakeAuthority authority = new FakeAuthority(evidence, evidence);
        RecordingPolicy policy = new RecordingPolicy(GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED);

        GraphAdmissionOutcome outcome = admission(authority, policy).admit(request("event-a"));

        assertThat(outcome.state()).isEqualTo(GraphAdmissionState.ADMITTED);
        assertThat(outcome.relation().edge().type()).isEqualTo(GraphEdgeType.OCCURRENCE_ASSOCIATED_WITH_DEVICE);
        assertThat(outcome.relation().edge().evidence()).isEqualTo(evidence);
        assertThat(outcome.relation().validUntil()).isEqualTo(NOW.plusSeconds(20));
        assertThat(outcome.relation().operationDeadline()).isEqualTo(NOW.plusSeconds(5));
        assertThat(authority.admissionCalls).isEqualTo(1);
        assertThat(authority.revalidationCalls).isEqualTo(1);
        assertThat(policy.scopes).containsExactly(null, evidence.scope(), evidence.scope());
        assertThat(policy.purposes).containsOnly(GraphEvidenceAdmission.PURPOSE);
    }

    @Test
    void privateReadGrantIsDerivedFromTheOwnerAdmissionAndCannotBeReplacedByCallerClaims() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        GraphEvidenceAdmission admission = admission(new FakeAuthority(evidence, evidence), authorizedPolicy());
        GraphAdmissionOutcome admitted = admission.admit(request("event-a"));
        GraphPrivateReadGrant grant = admission.issuePrivateReadGrant(admitted.relation());
        GraphPolicyAuthorizer readPolicy = (principal, purpose, scope, deadline, now) ->
                PRINCIPAL.equals(principal) && GraphPrivateReadGrant.PURPOSE.equals(purpose)
                        && evidence.scope().equals(scope) && deadline.isAfter(now)
                        ? GraphPolicyDecision.AUTHORIZED : GraphPolicyDecision.DENIED;
        GraphOwnerPrivateReadGrantVerifier verifier = new GraphOwnerPrivateReadGrantVerifier(
                admission, readPolicy, GraphQueryLimits.DEFAULT);

        assertThat(admitted.state()).isEqualTo(GraphAdmissionState.ADMITTED);
        assertThat(verifier.verify(grant, PRINCIPAL, evidence.scope(), NOW)).isEqualTo(GraphPolicyDecision.AUTHORIZED);
        assertThat(grant.matchesOccurrence(evidence.occurrence())).isTrue();
        assertThat(grant.allowsWindow(evidence.coverageFrom(), evidence.asOf().plusMillis(1))).isTrue();
        assertThat(grant.matchesOccurrence(new GraphOccurrenceRef(evidence.scope(), token("different-root"), EVENT)))
                .isFalse();
        assertThat(grant.allowsWindow(evidence.coverageFrom().minusMillis(1), evidence.asOf()))
                .isFalse();
        assertThat(grant.allowsWindow(evidence.coverageFrom(), evidence.asOf().plusMillis(2)))
                .isFalse();

        GraphPrivateReadGrant callerGrant = GraphPrivateReadGrant.testOnly(
                PRINCIPAL, evidence.scope(), 1, evidence.expiresAt());
        assertThat(verifier.verify(callerGrant, PRINCIPAL, evidence.scope(), NOW))
                .isEqualTo(GraphPolicyDecision.DENIED);
        assertThat(verifier.verify(grant, "other-reader", evidence.scope(), NOW))
                .isEqualTo(GraphPolicyDecision.DENIED);
        assertThat(verifier.verify(grant, PRINCIPAL,
                new GraphIdentityScope(token("other-issuer"), evidence.scope().institutionToken(),
                        evidence.scope().sourceToken(), evidence.scope().sourceEpochToken(),
                        evidence.scope().identityVersion()), NOW)).isEqualTo(GraphPolicyDecision.DENIED);
        GraphEvidenceAdmission otherAdmission = admission(new FakeAuthority(evidence, evidence), authorizedPolicy());
        assertThat(new GraphOwnerPrivateReadGrantVerifier(otherAdmission, readPolicy, GraphQueryLimits.DEFAULT)
                .verify(grant, PRINCIPAL, evidence.scope(), NOW)).isEqualTo(GraphPolicyDecision.DENIED);
    }

    @Test
    void separateOwnerVerifiedOccurrencesForOnePermittedDeviceProduceDistinctEdges() {
        GraphEvidenceRef first = evidence("event-a", "same-device");
        GraphEvidenceRef second = evidence("event-b", "same-device");
        FakeAuthority authority = new FakeAuthority(first, first, second, second);
        GraphEvidenceAdmission admission = admission(authority, new RecordingPolicy(
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED));

        GraphAdmissionOutcome one = admission.admit(request("event-a"));
        GraphAdmissionOutcome two = admission.admit(request("event-b"));

        assertThat(one.state()).isEqualTo(GraphAdmissionState.ADMITTED);
        assertThat(two.state()).isEqualTo(GraphAdmissionState.ADMITTED);
        assertThat(one.relation().edge().to().canonicalId()).isEqualTo(two.relation().edge().to().canonicalId());
        assertThat(one.relation().edge().canonicalId()).isNotEqualTo(two.relation().edge().canonicalId());
    }

    @Test
    void callerReferenceCannotSupplyAnIdentityAndOwnerMismatchIsDenied() {
        GraphEvidenceRef otherOccurrence = evidence("different-event", "device-from-caller");
        FakeAuthority authority = new FakeAuthority(otherOccurrence, otherOccurrence);
        RecordingPolicy policy = new RecordingPolicy(GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED);

        GraphAdmissionOutcome result = admission(authority, policy).admit(request("event-a"));

        assertThat(result.state()).isEqualTo(GraphAdmissionState.DENIED);
        assertThat(result.reason()).isEqualTo(GraphReadReason.REFERENCE_INVALID);
        assertThat(authority.revalidationCalls).isZero();
    }

    @Test
    void unexplainedVerifiedOwnerMismatchAtFinalFenceIsUnavailable() {
        GraphEvidenceRef initial = evidence("event-a", "device-a");
        GraphEvidenceRef changed = evidence("event-a", "device-b");
        FakeAuthority authority = new FakeAuthority(initial, changed);
        RecordingPolicy policy = authorizedPolicy();

        GraphAdmissionOutcome result = admission(authority, policy).admit(request("event-a"));

        assertThat(result.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(result.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(result.relation()).isNull();
    }

    @Test
    void unexplainedVerifiedOwnerMismatchDuringPersistenceIsUnavailable() {
        GraphEvidenceRef initial = evidence("event-a", "device-a");
        GraphEvidenceRef changed = evidence("event-a", "device-b");
        FakeAuthority authority = new FakeAuthority(initial, initial, changed);
        GraphEvidenceAdmission admission = admission(authority, new RecordingPolicy(GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED));

        GraphAdmissionOutcome admitted = admission.admit(request("event-a"));
        GraphAdmissionOutcome persistence = admission.revalidateForPersistence(admitted.relation());

        assertThat(admitted.state()).isEqualTo(GraphAdmissionState.ADMITTED);
        assertThat(persistence.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(persistence.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(persistence.relation()).isNull();
    }

    @Test
    void unauthorizedGraphPurposeStopsBeforeOwnerResolutionAndFinalPolicyCanRevoke() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        FakeAuthority authority = new FakeAuthority(evidence, evidence);
        GraphAdmissionOutcome denied = admission(authority,
                new RecordingPolicy(GraphPolicyDecision.DENIED)).admit(request("event-a"));
        assertThat(denied.state()).isEqualTo(GraphAdmissionState.DENIED);
        assertThat(authority.admissionCalls).isZero();

        RecordingPolicy revoked = new RecordingPolicy(GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.DENIED);
        GraphAdmissionOutcome finalDenied = admission(new FakeAuthority(evidence, evidence), revoked)
                .admit(request("event-a"));
        assertThat(finalDenied.state()).isEqualTo(GraphAdmissionState.DENIED);
        assertThat(finalDenied.reason()).isEqualTo(GraphReadReason.GRANT_DENIED);

        FakeAuthority unavailableAuthority = new FakeAuthority(evidence, evidence);
        GraphAdmissionOutcome policyUnavailable = admission(unavailableAuthority,
                new RecordingPolicy(GraphPolicyDecision.UNAVAILABLE)).admit(request("event-a"));
        assertThat(policyUnavailable.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(policyUnavailable.reason()).isEqualTo(GraphReadReason.POLICY_UNAVAILABLE);
        assertThat(unavailableAuthority.admissionCalls).isZero();
    }

    @Test
    void unavailableOwnerAndDelayedScoreRemainDistinctFailClosedResults() {
        FakeAuthority unavailable = new FakeAuthority(GraphRelationResolution.unavailable(GraphReadReason.SOURCE_UNAVAILABLE));
        GraphAdmissionOutcome result = admission(unavailable, authorizedPolicy()).admit(request("event-a"));
        assertThat(result.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(result.reason()).isEqualTo(GraphReadReason.SOURCE_UNAVAILABLE);

        FakeAuthority pending = new FakeAuthority(GraphRelationResolution.pending(GraphReadReason.OWNER_UNAVAILABLE));
        GraphAdmissionOutcome waiting = admission(pending, authorizedPolicy()).admit(request("event-a"));
        assertThat(waiting.state()).isEqualTo(GraphAdmissionState.PENDING);
        assertThat(waiting.relation()).isNull();
    }

    @Test
    void throwingPolicyAndOwnerPortsFailClosedAtAdmissionBoundaries() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        AtomicInteger ownerCalls = new AtomicInteger();
        GraphRelationAuthority owner = new GraphRelationAuthority() {
            @Override public GraphRelationResolution resolveForAdmission(String ownerReference) {
                ownerCalls.incrementAndGet();
                if (ownerCalls.get() == 1) { throw new IllegalStateException("private owner failure"); }
                return GraphRelationResolution.verified(evidence, NOW.plusSeconds(20));
            }
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                throw new IllegalStateException("private owner failure");
            }
        };
        GraphAdmissionOutcome initialPolicyFailure = new GraphEvidenceAdmission(owner,
                (principal, purpose, scope, deadline, now) -> { throw new IllegalStateException("private policy failure"); },
                CLOCK).admit(request("event-a"));
        assertThat(initialPolicyFailure.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(initialPolicyFailure.reason()).isEqualTo(GraphReadReason.POLICY_UNAVAILABLE);
        assertThat(ownerCalls).hasValue(0);

        GraphAdmissionOutcome initialOwnerFailure = new GraphEvidenceAdmission(owner, authorizedPolicy(), CLOCK)
                .admit(request("event-a"));
        assertThat(initialOwnerFailure.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(initialOwnerFailure.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);

        for (int throwingPolicyCall : List.of(2, 3)) {
            AtomicInteger policyCalls = new AtomicInteger();
            FakeAuthority reliableOwner = new FakeAuthority(evidence, evidence);
            GraphPolicyAuthorizer throwingPolicy = (principal, purpose, scope, deadline, now) -> {
                if (policyCalls.incrementAndGet() == throwingPolicyCall) {
                    throw new IllegalStateException("private policy failure");
                }
                return GraphPolicyDecision.AUTHORIZED;
            };

            GraphAdmissionOutcome result = new GraphEvidenceAdmission(reliableOwner, throwingPolicy, CLOCK)
                    .admit(request("event-a"));

            assertThat(result.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
            assertThat(result.reason()).isEqualTo(GraphReadReason.POLICY_UNAVAILABLE);
            assertThat(result.relation()).isNull();
        }

        FakeAuthority revalidationFailure = new FakeAuthority(evidence, evidence) {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                throw new IllegalStateException("private owner failure");
            }
        };
        GraphAdmissionOutcome ownerRevalidationFailure = admission(revalidationFailure, authorizedPolicy())
                .admit(request("event-a"));
        assertThat(ownerRevalidationFailure.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(ownerRevalidationFailure.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(ownerRevalidationFailure.relation()).isNull();
    }

    @Test
    void throwingPolicyAndOwnerPortsFailClosedDuringPersistenceRevalidation() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        AtomicInteger policyCalls = new AtomicInteger();
        GraphPolicyAuthorizer policy = (principal, purpose, scope, deadline, now) -> {
            if (policyCalls.incrementAndGet() == 5) { throw new IllegalStateException("private policy failure"); }
            return GraphPolicyDecision.AUTHORIZED;
        };
        FakeAuthority authority = new FakeAuthority(evidence, evidence, evidence);
        GraphEvidenceAdmission graphAdmission = new GraphEvidenceAdmission(authority, policy, CLOCK);
        GraphAdmissionOutcome admitted = graphAdmission.admit(request("event-a"));
        assertThat(admitted.state()).isEqualTo(GraphAdmissionState.ADMITTED);

        GraphAdmissionOutcome policyFailure = graphAdmission.revalidateForPersistence(admitted.relation());
        assertThat(policyFailure.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(policyFailure.reason()).isEqualTo(GraphReadReason.POLICY_UNAVAILABLE);

        AtomicInteger revalidations = new AtomicInteger();
        FakeAuthority ownerFailure = new FakeAuthority(evidence, evidence, evidence) {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                if (revalidations.incrementAndGet() == 2) { throw new IllegalStateException("private owner failure"); }
                return super.revalidate(expected, principal);
            }
        };
        GraphEvidenceAdmission ownerAdmission = admission(ownerFailure, new RecordingPolicy(GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED));
        GraphAdmissionOutcome ownerAdmitted = ownerAdmission.admit(request("event-a"));
        GraphAdmissionOutcome ownerResult = ownerAdmission.revalidateForPersistence(ownerAdmitted.relation());
        assertThat(ownerResult.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(ownerResult.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(ownerResult.relation()).isNull();
    }

    @Test
    void delayedInitialScoreCanBeAdmittedOnlyAfterOwnerPublishesTheExactOccurrence() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        AtomicReference<GraphRelationResolution> current = new AtomicReference<>(
                GraphRelationResolution.pending(GraphReadReason.OWNER_UNAVAILABLE));
        GraphRelationAuthority authority = new GraphRelationAuthority() {
            @Override public GraphRelationResolution resolveForAdmission(String ownerReference) {
                return evidence.ownerAssertionReference().equals(ownerReference)
                        ? current.get() : GraphRelationResolution.denied(GraphReadReason.REFERENCE_INVALID);
            }

            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                GraphRelationResolution result = current.get();
                return result.state() == GraphRelationResolution.State.VERIFIED && !expected.equals(result.evidence())
                        ? GraphRelationResolution.conflict() : result;
            }
        };
        GraphEvidenceAdmission admission = new GraphEvidenceAdmission(authority,
                (principal, purpose, scope, deadline, now) -> GraphPolicyDecision.AUTHORIZED, CLOCK);

        GraphAdmissionOutcome beforePublication = admission.admit(request("event-a"));
        current.set(GraphRelationResolution.verified(evidence, NOW.plusSeconds(20)));
        GraphAdmissionOutcome afterPublication = admission.admit(request("event-a"));

        assertThat(beforePublication.state()).isEqualTo(GraphAdmissionState.PENDING);
        assertThat(beforePublication.reason()).isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
        assertThat(beforePublication.relation()).isNull();
        assertThat(afterPublication.state()).isEqualTo(GraphAdmissionState.ADMITTED);
        assertThat(afterPublication.relation().edge().evidence()).isEqualTo(evidence);
        assertThat(afterPublication.relation().edge().evidence().scoredOccurrence().runId())
                .isEqualTo(GraphScoredOccurrenceRef.INITIAL_RUN);
    }

    @Test
    void batchOverflowAndElapsedDeadlineAreRejectedBeforeReturningAnyRelation() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        FakeAuthority authority = new FakeAuthority(evidence, evidence);
        GraphEvidenceAdmission admission = admission(authority, authorizedPolicy());
        List<GraphAdmissionRequest> oversized = IntStream.range(0, GraphEvidenceAdmission.MAX_BATCH + 1)
                .mapToObj(ignored -> request("event-a")).toList();

        assertThat(admission.admitBatch(oversized)).singleElement()
                .satisfies(result -> assertThat(result.reason()).isEqualTo(GraphReadReason.LIMIT_EXCEEDED));
        assertThat(authority.admissionCalls).isZero();

        AtomicLong elapsed = new AtomicLong();
        FakeAuthority slow = new FakeAuthority(evidence, evidence) {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                elapsed.set(Duration.ofSeconds(6).toNanos());
                return super.revalidate(expected, principal);
            }
        };
        GraphAdmissionOutcome timeout = new GraphEvidenceAdmission(slow, authorizedPolicy(), CLOCK,
                elapsed::get).admit(request("event-a"));
        assertThat(timeout.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(timeout.reason()).isEqualTo(GraphReadReason.DEADLINE_EXCEEDED);
        assertThat(timeout.relation()).isNull();

        FakeAuthority untouched = new FakeAuthority(evidence, evidence);
        GraphAdmissionRequest overlong = new GraphAdmissionRequest(token("event-a"), PRINCIPAL,
                NOW.plusSeconds(6));
        GraphAdmissionOutcome overBudget = admission(untouched, authorizedPolicy()).admit(overlong);
        assertThat(overBudget.state()).isEqualTo(GraphAdmissionState.DENIED);
        assertThat(overBudget.reason()).isEqualTo(GraphReadReason.LIMIT_EXCEEDED);
        assertThat(untouched.admissionCalls).isZero();
    }

    @Test
    void persistenceUsesTheShortOperationDeadlineWithoutShorteningEvidenceValidity() {
        GraphEvidenceRef evidence = evidence("event-a", "same-device");
        AtomicLong elapsed = new AtomicLong();
        FakeAuthority authority = new FakeAuthority(evidence, evidence, evidence) {
            @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String principal) {
                GraphRelationResolution current = super.revalidate(expected, principal);
                if (revalidationCalls == 2) { elapsed.set(Duration.ofSeconds(6).toNanos()); }
                return current;
            }
        };
        RecordingPolicy policy = new RecordingPolicy(GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED);
        GraphEvidenceAdmission admission = new GraphEvidenceAdmission(authority, policy, CLOCK, elapsed::get);

        GraphAdmissionOutcome admitted = admission.admit(request("event-a"));
        assertThat(admitted.state()).isEqualTo(GraphAdmissionState.ADMITTED);
        assertThat(admitted.relation().validUntil()).isEqualTo(NOW.plusSeconds(20));

        GraphAdmissionOutcome persistence = admission.revalidateForPersistence(admitted.relation());

        assertThat(persistence.state()).isEqualTo(GraphAdmissionState.UNAVAILABLE);
        assertThat(persistence.reason()).isEqualTo(GraphReadReason.DEADLINE_EXCEEDED);
    }

    @Test
    void requestIsBoundedAndContainsNoCallerCreatedEvidence() {
        assertThatThrownBy(() -> new GraphAdmissionRequest("bad", PRINCIPAL, NOW.plusSeconds(5)))
                .hasMessage("GRAPH_REFERENCE_INVALID");
        assertThatThrownBy(() -> new GraphAdmissionRequest(token("owner"), "has spaces", NOW.plusSeconds(1)))
                .hasMessage("GRAPH_REQUEST_PRINCIPAL_INVALID");
    }

    private static GraphEvidenceAdmission admission(FakeAuthority authority, RecordingPolicy policy) {
        return new GraphEvidenceAdmission(authority, policy, CLOCK, new AtomicLong()::getAndIncrement);
    }

    private static RecordingPolicy authorizedPolicy() {
        return new RecordingPolicy(GraphPolicyDecision.AUTHORIZED, GraphPolicyDecision.AUTHORIZED,
                GraphPolicyDecision.AUTHORIZED);
    }

    private static GraphAdmissionRequest request(String event) {
        return new GraphAdmissionRequest(token(event), PRINCIPAL, NOW.plusSeconds(5));
    }

    private static GraphEvidenceRef evidence(String event, String device) {
        GraphIdentityScope scope = new GraphIdentityScope(token("issuer"), token("institution"), token("source"),
                token("epoch"), 2);
        GraphOccurrenceRef occurrence = new GraphOccurrenceRef(scope, token(event), EVENT);
        GraphScoredOccurrenceRef score = new GraphScoredOccurrenceRef(token("score-" + event), EVENT.plusSeconds(1),
                token("fingerprint-" + event), GraphScoredOccurrenceRef.INITIAL_RUN);
        return new GraphEvidenceRef(scope, occurrence, token(device), 7, token("receipt-" + event),
                token("raw-" + event), token("enriched-" + event), token(event), token("coverage-" + event),
                token("policy-" + event), score, token("snapshot-" + event), EVENT.minusSeconds(300), EVENT,
                1, EVENT.plus(Duration.ofDays(31)));
    }

    private static String token(String value) { return GraphCanonical.digest("admission-test", value); }

    private static class FakeAuthority implements GraphRelationAuthority {
        private final Queue<GraphRelationResolution> results = new ArrayDeque<>();
        int admissionCalls;
        int revalidationCalls;

        FakeAuthority(GraphEvidenceRef... evidence) {
            for (GraphEvidenceRef item : evidence) {
                results.add(GraphRelationResolution.verified(item, NOW.plusSeconds(20)));
            }
        }

        FakeAuthority(GraphRelationResolution result) { results.add(result); }

        @Override public GraphRelationResolution resolveForAdmission(String ownerReference) {
            admissionCalls++;
            return results.remove();
        }

        @Override public GraphRelationResolution revalidate(GraphEvidenceRef expected, String requestingPrincipal) {
            revalidationCalls++;
            return results.remove();
        }
    }

    private static final class RecordingPolicy implements GraphPolicyAuthorizer {
        private final Queue<GraphPolicyDecision> decisions = new ArrayDeque<>();
        private final List<GraphIdentityScope> scopes = new java.util.ArrayList<>();
        private final List<String> purposes = new java.util.ArrayList<>();

        RecordingPolicy(GraphPolicyDecision... decisions) { this.decisions.addAll(List.of(decisions)); }

        @Override public GraphPolicyDecision authorize(String principal, String purpose, GraphIdentityScope scope,
                                                       Instant deadline, Instant now) {
            assertThat(principal).isEqualTo(PRINCIPAL);
            assertThat(deadline).isEqualTo(NOW.plusSeconds(5));
            assertThat(now).isEqualTo(NOW);
            scopes.add(scope);
            purposes.add(purpose);
            return decisions.remove();
        }
    }
}
