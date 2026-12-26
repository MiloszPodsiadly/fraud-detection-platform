package com.frauddetection.scoring.source;

import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;
import com.frauddetection.common.events.source.SourceBaselineEvaluationAccess;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceOccurrenceAccess;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.scoring.messaging.TransactionScoredEventPublisher;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.util.concurrent.atomic.AtomicInteger;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.function.Function;

import static com.frauddetection.common.events.source.MongoSourceOccurrenceStore.Status.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class SourceOccurrencePublisherTest {
    @Test
    void storesPrivateBaselineInSamePrepareAndReplaysItWithoutRecomputation() {
        var input = TransactionFixtures.enrichedTransaction().build();
        var store = mock(MongoSourceOccurrenceStore.class);
        var kafka = mock(TransactionScoredEventPublisher.class);
        var event = TransactionFixtures.scoredTransaction().withFeatureSnapshot(input.featureSnapshot()).build();
        byte[] baseline = "exact-private-baseline".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        var pending = new MongoSourceOccurrenceStore.Result(PENDING, "occurrence-key", event);
        var publishing = new MongoSourceOccurrenceStore.Result(PUBLISHING, "occurrence-key", event, "publish-lease");
        when(store.resume(input, "initial")).thenReturn(new MongoSourceOccurrenceStore.Result(ABSENT, null, null));
        when(store.prepare(input, "initial", event, baseline)).thenReturn(pending);
        when(store.claim("occurrence-key")).thenReturn(publishing);
        when(store.confirm("occurrence-key", event, "publish-lease"))
                .thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", event));

        var publisher = new SourceOccurrencePublisher(store, kafka);
        assertThat(publisher.publish(input, "initial", () -> event, () -> baseline)).isSameAs(event);

        verify(store).prepare(input, "initial", event, baseline);
        verify(kafka).publish(event);
        when(store.resume(input, "initial")).thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", event));
        AtomicInteger baselineReads = new AtomicInteger();
        assertThat(publisher.publish(input, "initial", () -> {
            throw new AssertionError("published replay must not recompute the scored event");
        }, () -> {
            baselineReads.incrementAndGet();
            return baseline;
        })).isSameAs(event);
        assertThat(baselineReads).hasValue(0);
        verify(store, times(1)).prepare(input, "initial", event, baseline);
    }

    @Test
    void recoversPrivateBaselineAgainstExactScoredOccurrenceReference() {
        var input = TransactionFixtures.enrichedTransaction().build();
        var event = TransactionFixtures.scoredTransaction().withFeatureSnapshot(input.featureSnapshot()).build();
        var store = mock(MongoSourceOccurrenceStore.class);
        var snapshot = new SourceBaselineEvaluationAccess.Snapshot("a".repeat(64), new byte[]{1, 2, 3});
        var reference = new SourceOccurrenceAccess.Reference(event.eventId(), event.createdAt(),
                SourceScoredOccurrence.fingerprint(event));
        when(store.find(input, reference)).thenReturn(java.util.Optional.of(snapshot));

        assertThat(new SourceOccurrencePublisher(store, eventValue -> { }).recoverPrivateBaseline(input, event))
                .contains(snapshot);
        verify(store).find(input, reference);
    }

    @Test
    void publishedOccurrenceReplayReturnsStoredFactWithoutRecomputingOrRepublishing() {
        var input = TransactionFixtures.enrichedTransaction().build();
        var store = mock(MongoSourceOccurrenceStore.class);
        var kafka = mock(TransactionScoredEventPublisher.class);
        var stored = mock(TransactionScoredEvent.class);
        when(store.resume(input, "initial"))
                .thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", stored));
        AtomicInteger evaluations = new AtomicInteger();
        var publisher = new SourceOccurrencePublisher(store, kafka);

        var result = publisher.publish(input, "initial", () -> {
            evaluations.incrementAndGet();
            return mock(TransactionScoredEvent.class);
        });

        assertThat(result).isSameAs(stored);
        assertThat(evaluations).hasValue(0);
        verify(store, never()).prepare(any(), anyString(), any());
        verifyNoInteractions(kafka);
    }

    @Test
    void brokerFailureReleasesLeaseAndRecordsBoundedRecoveryCode() {
        var store = mock(MongoSourceOccurrenceStore.class);
        var prepared = new MongoSourceOccurrenceStore.Result(PENDING, "occurrence-key", null);
        var claimed = new MongoSourceOccurrenceStore.Result(PUBLISHING, "occurrence-key", null, "lease-token");
        when(store.resume(nullable(TransactionEnrichedEvent.class), eq("initial")))
                .thenReturn(new MongoSourceOccurrenceStore.Result(ABSENT, null, null));
        when(store.prepare(nullable(TransactionEnrichedEvent.class), eq("initial"), any())).thenReturn(prepared);
        when(store.claim("occurrence-key")).thenReturn(claimed);
        when(store.recordPublishFailure("occurrence-key", "lease-token", "BROKER_ACK_UNRESOLVED"))
                .thenReturn(new MongoSourceOccurrenceStore.Result(PENDING, null, null));

        var publisher = new SourceOccurrencePublisher(store, event -> { throw new IllegalStateException("broker unavailable"); });
        assertThatThrownBy(() -> publisher.publish(null, "initial", () -> null))
                .hasMessage("SOURCE_SCORED_PUBLICATION_UNRESOLVED");
        verify(store).recordPublishFailure("occurrence-key", "lease-token", "BROKER_ACK_UNRESOLVED");
        verify(store, never()).confirm(anyString(), any(), anyString());
    }

    @Test
    void redriveUsesStoredOccurrenceAndDoesNotRecompute() {
        var store = mock(MongoSourceOccurrenceStore.class);
        var redriven = new MongoSourceOccurrenceStore.Result(PENDING, "occurrence-key", null);
        var claimed = new MongoSourceOccurrenceStore.Result(PUBLISHING, "occurrence-key", null, "lease-token");
        var published = new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", null);
        when(store.redrive("occurrence-key", MongoSourceOccurrenceStore.RedriveReason.BROKER_RECOVERED)).thenReturn(redriven);
        when(store.claim("occurrence-key")).thenReturn(claimed);
        when(store.confirm("occurrence-key", null, "lease-token")).thenReturn(published);
        var publisher = new SourceOccurrencePublisher(store, event -> { });

        assertThat(publisher.redriveExhausted("occurrence-key", MongoSourceOccurrenceStore.RedriveReason.BROKER_RECOVERED)).isTrue();
        verify(store).redrive("occurrence-key", MongoSourceOccurrenceStore.RedriveReason.BROKER_RECOVERED);
        verify(store).confirm("occurrence-key", null, "lease-token");
    }

    @Test
    void exhaustedOccurrenceIsNotReportedAsRecoveredWhenRedriveIsDenied() {
        var store = mock(MongoSourceOccurrenceStore.class);
        when(store.redrive("occurrence-key", MongoSourceOccurrenceStore.RedriveReason.OPERATOR_RECONCILIATION))
                .thenReturn(new MongoSourceOccurrenceStore.Result(RETRY_EXHAUSTED, null, null));
        var publisher = new SourceOccurrencePublisher(store, event -> { });

        assertThat(publisher.redriveExhausted("occurrence-key", MongoSourceOccurrenceStore.RedriveReason.OPERATOR_RECONCILIATION)).isFalse();
        verify(store, never()).claim(anyString());
    }

    @Test
    void durableConfirmationReturnsWithoutRunningOwnerHttpOnPublicationThread() {
        var input = TransactionFixtures.enrichedTransaction().build();
        var store = mock(MongoSourceOccurrenceStore.class);
        var kafka = mock(TransactionScoredEventPublisher.class);
        var client = mock(PostPublicationOwnerHandoffClient.class);
        var event = eventWithEngineIdentities();
        when(store.resume(input, "initial")).thenReturn(new MongoSourceOccurrenceStore.Result(ABSENT, null, null));
        when(store.prepare(eq(input), eq("initial"), any())).thenReturn(new MongoSourceOccurrenceStore.Result(PENDING, "occurrence-key", event));
        when(store.claim("occurrence-key")).thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHING, "occurrence-key", event, "publish-lease"));
        when(store.confirm("occurrence-key", event, "publish-lease"))
                .thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", event));
        var publisher = new SourceOccurrencePublisher(store, kafka, client);
        var result = publisher.publish(input, "initial", () -> event);

        assertThat(result).isSameAs(event);
        var order = inOrder(kafka, store, client);
        order.verify(kafka).publish(event);
        order.verify(store).confirm("occurrence-key", event, "publish-lease");
        order.verifyNoMoreInteractions();
        verifyNoInteractions(client);
        verify(store, never()).pendingPostPublicationHandoffs(anyInt());
    }

    @Test
    void publishedReplayReturnsWithoutRunningOwnerHttpOrRepublishing() {
        var input = TransactionFixtures.enrichedTransaction().build();
        var store = mock(MongoSourceOccurrenceStore.class);
        var kafka = mock(TransactionScoredEventPublisher.class);
        var client = mock(PostPublicationOwnerHandoffClient.class);
        var event = eventWithEngineIdentities();
        when(store.resume(input, "initial")).thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", event));
        AtomicInteger evaluations = new AtomicInteger();
        var result = new SourceOccurrencePublisher(store, kafka, client).publish(input, "initial", () -> {
            evaluations.incrementAndGet();
            return event;
        });

        assertThat(result).isSameAs(event);
        assertThat(evaluations).hasValue(0);
        verifyNoInteractions(kafka);
        verifyNoInteractions(client);
        verify(store, never()).prepare(any(), anyString(), any());
        verify(store, never()).pendingPostPublicationHandoffs(anyInt());
    }

    @Test
    void scheduledRecoveryResumesOwnerHandoffAfterPublicationWasAlreadyConfirmed() {
        var store = mock(MongoSourceOccurrenceStore.class);
        var kafka = mock(TransactionScoredEventPublisher.class);
        var client = mock(PostPublicationOwnerHandoffClient.class);
        var event = eventWithEngineIdentities();
        var handoff = handoffClaim(event);
        when(store.pending(25)).thenReturn(List.of());
        when(store.pendingPostPublicationHandoffs(25)).thenReturn(List.of("occurrence-key"));
        when(store.claimPostPublicationHandoff("occurrence-key")).thenReturn(handoff);
        when(client.submit(any())).thenAnswer(invocation -> verified(invocation.getArgument(0)));

        new SourceOccurrencePublisher(store, kafka, client).recover();

        verifyNoInteractions(kafka);
        verify(store).claimPostPublicationHandoff("occurrence-key");
        verify(store).authorizePostPublicationHandoff(eq("occurrence-key"), eq(handoff.leaseId()), any(), any());
        verify(store).compactExpired(25);
    }

    @Test
    void persistsOnlyAnExactTypedOwnerResultAsCompleteEvidence() {
        Instant now = Instant.parse("2026-12-23T10:00:00Z");
        var store = mock(MongoSourceOccurrenceStore.class);
        var event = eventWithEngineIdentities();
        var handoff = handoffClaim(event, now, now.plusSeconds(300));
        var client = mock(PostPublicationOwnerHandoffClient.class);
        when(store.pending(25)).thenReturn(List.of());
        when(store.pendingPostPublicationHandoffs(25)).thenReturn(List.of("occurrence-key"));
        when(store.claimPostPublicationHandoff("occurrence-key")).thenReturn(handoff);
        when(client.submit(any())).thenAnswer(invocation -> {
            PostPublicationOwnerHandoffRequest request = invocation.getArgument(0);
            var read = request.readRequests().getFirst();
            var result = new PostPublicationOwnerHandoffResponse.EngineReadResult(read.engineId(), read.engineType(),
                    read.diagnosticType(), read.grantReference(), read.evidenceReference(), read.windowStart(), read.windowEnd(),
                    read.cutoffAt(), now.minusSeconds(2), now, now.plusSeconds(30), 4, 3, true,
                    "VELOCITY_RAPID_BURST", "1".repeat(64));
            return new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                    request.digest(), now, now.plusSeconds(30), PostPublicationOwnerHandoffResponse.ResultEnvelope.engineResults(List.of(result)));
        });
        PostPublicationOwnerReadRequestProvider requestProvider = (authorization, reference, scored, deadline) -> List.of(
                new PostPublicationOwnerHandoffRequest.EngineReadRequest("velocity.primary", FraudEngineType.VELOCITY,
                        PostPublicationOwnerHandoffRequest.DiagnosticType.VELOCITY_SNAPSHOT, "f".repeat(64), "e".repeat(64),
                        now.minusSeconds(20), now.minusSeconds(2), now, 2, true));

        new SourceOccurrencePublisher(store, eventValue -> { }, client, Clock.fixed(now, ZoneOffset.UTC), requestProvider).recover();

        verify(store).completePostPublicationHandoff(eq("occurrence-key"), eq(handoff.leaseId()), any(), any());
        verify(store, never()).authorizePostPublicationHandoff(anyString(), anyString(), any(), any());
    }

    @Test
    void transientOwnerLagRetriesWithoutChangingSuccessfulBaselinePublication() {
        var store = mock(MongoSourceOccurrenceStore.class);
        var event = eventWithEngineIdentities();
        var handoff = handoffClaim(event);
        var client = mock(PostPublicationOwnerHandoffClient.class);
        when(store.resume(nullable(TransactionEnrichedEvent.class), eq("initial")))
                .thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", event));
        when(store.pendingPostPublicationHandoffs(25)).thenReturn(List.of("occurrence-key"));
        when(store.claimPostPublicationHandoff("occurrence-key")).thenReturn(handoff);
        when(client.submit(any())).thenAnswer(invocation -> {
            PostPublicationOwnerHandoffRequest request = invocation.getArgument(0);
            return new PostPublicationOwnerHandoffResponse(
                    PostPublicationOwnerHandoffResponse.Status.PENDING, request.digest(), null, null);
        });

        var publisher = new SourceOccurrencePublisher(store, eventValue -> { }, client);
        var result = publisher.publish(null, "initial", () -> null);

        assertThat(result).isSameAs(event);
        verifyNoInteractions(client);
        publisher.recover();
        verify(store).retryPostPublicationHandoff(handoff.occurrenceId(), handoff.leaseId(), "OWNER_HANDOFF_PENDING");
    }

    @Test
    void staleOwnerResponseIsDeniedWhileTheRequestDeadlineIsStillOpen() {
        Instant now = Instant.parse("2026-12-23T10:00:00Z");
        assertOwnerResponseDenied(now, now.plusSeconds(300), request ->
                new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                        request.digest(), now.minusSeconds(30), now));
    }

    @Test
    void ownerResponseFromTooFarInTheFutureIsDenied() {
        Instant now = Instant.parse("2026-12-23T10:00:00Z");
        assertOwnerResponseDenied(now, now.plusSeconds(300), request ->
                new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                        request.digest(), now.plusSeconds(6), now.plusSeconds(20)));
    }

    @Test
    void ownerResponseWithWrongDigestIsDenied() {
        Instant now = Instant.parse("2026-12-23T10:00:00Z");
        assertOwnerResponseDenied(now, now.plusSeconds(300), request ->
                new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                        "0".repeat(64), now, now.plusSeconds(20)));
    }

    @Test
    void ownerResponseAfterTheHandoffDeadlineIsDenied() {
        Instant now = Instant.parse("2026-12-23T10:00:00Z");
        assertOwnerResponseDenied(now, now, request ->
                new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                        request.digest(), now.minusSeconds(1), now.plusSeconds(20)));
    }

    private static void assertOwnerResponseDenied(
            Instant now,
            Instant deadline,
            Function<PostPublicationOwnerHandoffRequest, PostPublicationOwnerHandoffResponse> responseFactory
    ) {
        var store = mock(MongoSourceOccurrenceStore.class);
        var event = eventWithEngineIdentities();
        var handoff = handoffClaim(event, now, deadline);
        var client = mock(PostPublicationOwnerHandoffClient.class);
        when(store.resume(nullable(TransactionEnrichedEvent.class), eq("initial")))
                .thenReturn(new MongoSourceOccurrenceStore.Result(PUBLISHED, "occurrence-key", event));
        when(store.pendingPostPublicationHandoffs(25)).thenReturn(List.of("occurrence-key"));
        when(store.claimPostPublicationHandoff("occurrence-key")).thenReturn(handoff);
        when(client.submit(any())).thenAnswer(invocation -> responseFactory.apply(invocation.getArgument(0)));

        var publisher = new SourceOccurrencePublisher(store, eventValue -> { }, client, Clock.fixed(now, ZoneOffset.UTC));
        publisher.publish(null, "initial", () -> null);
        publisher.recover();

        verify(store).denyPostPublicationHandoff("occurrence-key", handoff.leaseId(), true);
        verify(store, never()).completePostPublicationHandoff(anyString(), anyString(), any(), any());
        verify(store, never()).authorizePostPublicationHandoff(anyString(), anyString(), any(), any());
    }

    private static MongoSourceOccurrenceStore.PostPublicationHandoffClaim handoffClaim(TransactionScoredEvent event) {
        Instant now = Instant.now();
        return handoffClaim(event, now, now.plusSeconds(300));
    }

    private static MongoSourceOccurrenceStore.PostPublicationHandoffClaim handoffClaim(
            TransactionScoredEvent event, Instant now, Instant deadline
    ) {
        SourceScope scope = new SourceScope("issuer", "institution", "source", "epoch", "key-1", "source-event",
                now.minusSeconds(1), "TRANSACTION_SOURCE_ATTESTATION", "transaction-ingest", "a".repeat(64));
        SourceLineage authorization = mock(SourceLineage.class);
        when(authorization.state()).thenReturn(SourceLineage.State.VERIFIED);
        when(authorization.receiptId()).thenReturn("b".repeat(64));
        when(authorization.eventCommitment()).thenReturn("c".repeat(64));
        when(authorization.source()).thenReturn(scope);
        var reference = new SourceOccurrenceAccess.Reference("scored-event", now, "d".repeat(64));
        return new MongoSourceOccurrenceStore.PostPublicationHandoffClaim("occurrence-key", "owner-lease", authorization,
                reference, event, deadline);
    }

    private static TransactionScoredEvent eventWithEngineIdentities() {
        TransactionScoredEvent event = TransactionFixtures.scoredTransaction().build();
        EngineIntelligenceSummary summary = mock(EngineIntelligenceSummary.class);
        var rulesEngine = new EngineIntelligenceEngineResult("rules.primary", FraudEngineType.RULES,
                com.frauddetection.common.events.engine.FraudEngineStatus.AVAILABLE,
                com.frauddetection.common.events.enums.RiskLevel.HIGH,
                com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket.HIGH, List.of("HIGH_VELOCITY"));
        var velocityEngine = new EngineIntelligenceEngineResult("velocity.primary", FraudEngineType.VELOCITY,
                com.frauddetection.common.events.engine.FraudEngineStatus.AVAILABLE,
                com.frauddetection.common.events.enums.RiskLevel.MEDIUM,
                com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket.MEDIUM, List.of("VELOCITY_FEATURES_INCONSISTENT"));
        when(summary.engines()).thenReturn(List.of(rulesEngine, velocityEngine));
        TransactionScoredEvent withIntelligence = new TransactionScoredEvent(event.eventId(), event.transactionId(), event.correlationId(),
                event.customerId(), event.accountId(), event.createdAt(), event.transactionTimestamp(), event.transactionAmount(),
                event.merchantInfo(), event.deviceInfo(), event.locationInfo(), event.customerContext(), event.fraudScore(), event.riskLevel(),
                event.scoringStrategy(), event.modelName(), event.modelVersion(), event.inferenceTimestamp(), event.reasonCodes(),
                event.scoreDetails(), event.featureSnapshot(), event.alertRecommended(), event.scoringEvidence(), summary,
                event.mlPredictionEvidence(), com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason
                        .EVIDENCE_SOURCE_INTEGRITY_FAILURE, event.analystRecommendation());
        return withIntelligence;
    }

    private static PostPublicationOwnerHandoffResponse verified(PostPublicationOwnerHandoffRequest request) {
        Instant verifiedAt = Instant.now();
        return new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                request.digest(), verifiedAt, verifiedAt.plusSeconds(5));
    }
}
