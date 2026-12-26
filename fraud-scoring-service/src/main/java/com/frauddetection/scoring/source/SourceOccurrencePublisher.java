package com.frauddetection.scoring.source;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;
import com.frauddetection.common.events.source.SourceBaselineEvaluationAccess;
import com.frauddetection.common.events.source.SourceOccurrenceAccess;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import com.frauddetection.scoring.messaging.TransactionScoredEventPublisher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;

import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Supplier;

import static com.frauddetection.common.events.source.MongoSourceOccurrenceStore.Status.*;

/** Explicitly enabled private publication path. All retries replay the stored fact, never call ML or regenerate IDs. */
public final class SourceOccurrencePublisher {
    private static final Logger log = LoggerFactory.getLogger(SourceOccurrencePublisher.class);
    private final MongoSourceOccurrenceStore store;
    private final TransactionScoredEventPublisher kafka;
    private final PostPublicationOwnerHandoffClient ownerHandoffClient;
    private final PostPublicationOwnerReadRequestProvider ownerReadRequests;
    private final LaterRiskAssessmentWorker laterRiskAssessmentWorker;
    private final Clock clock;
    public SourceOccurrencePublisher(MongoSourceOccurrenceStore store, TransactionScoredEventPublisher kafka) {
        this(store, kafka, null);
    }
    public SourceOccurrencePublisher(MongoSourceOccurrenceStore store, TransactionScoredEventPublisher kafka,
                                     PostPublicationOwnerHandoffClient ownerHandoffClient) {
        this(store, kafka, ownerHandoffClient, Clock.systemUTC());
    }
    public SourceOccurrencePublisher(MongoSourceOccurrenceStore store, TransactionScoredEventPublisher kafka,
                                     PostPublicationOwnerHandoffClient ownerHandoffClient, Clock clock) {
        this(store, kafka, ownerHandoffClient, clock, (authorization, occurrence, event, deadline) -> java.util.List.of());
    }
    public SourceOccurrencePublisher(MongoSourceOccurrenceStore store, TransactionScoredEventPublisher kafka,
                                     PostPublicationOwnerHandoffClient ownerHandoffClient, Clock clock,
                                     PostPublicationOwnerReadRequestProvider ownerReadRequests) {
        this(store, kafka, ownerHandoffClient, clock, ownerReadRequests, null);
    }
    public SourceOccurrencePublisher(MongoSourceOccurrenceStore store, TransactionScoredEventPublisher kafka,
                                     PostPublicationOwnerHandoffClient ownerHandoffClient, Clock clock,
                                     PostPublicationOwnerReadRequestProvider ownerReadRequests,
                                     LaterRiskAssessmentWorker laterRiskAssessmentWorker) {
        this.store = Objects.requireNonNull(store); this.kafka = Objects.requireNonNull(kafka);
        this.ownerHandoffClient = ownerHandoffClient;
        this.clock = Objects.requireNonNull(clock);
        this.ownerReadRequests = Objects.requireNonNull(ownerReadRequests);
        this.laterRiskAssessmentWorker = laterRiskAssessmentWorker;
    }
    public TransactionScoredEvent publish(TransactionEnrichedEvent input, String runId, Supplier<TransactionScoredEvent> compute) {
        return publish(input, runId, compute, () -> null);
    }
    public TransactionScoredEvent publish(TransactionEnrichedEvent input, String runId, Supplier<TransactionScoredEvent> compute,
                                         Supplier<byte[]> privateBaseline) {
        Objects.requireNonNull(compute);
        Objects.requireNonNull(privateBaseline);
        var existing = store.resume(input, runId);
        if (existing.status() == ABSENT) {
            TransactionScoredEvent candidate = compute.get();
            byte[] baseline = privateBaseline.get();
            existing = baseline == null ? store.prepare(input, runId, candidate)
                    : store.prepare(input, runId, candidate, baseline);
        }
        if (existing.status() == PUBLISHED) { return existing.event(); }
        if (existing.status() != PENDING) { throw unresolved(); }
        return deliver(existing.id());
    }

    /** Scoring-private exact recovery seam for later assessment; owner read-only access never exposes this payload. */
    public Optional<SourceBaselineEvaluationAccess.Snapshot> recoverPrivateBaseline(TransactionEnrichedEvent input,
                                                                                    TransactionScoredEvent event) {
        Objects.requireNonNull(input);
        Objects.requireNonNull(event);
        SourceOccurrenceAccess.Reference reference = new SourceOccurrenceAccess.Reference(event.eventId(), event.createdAt(),
                SourceScoredOccurrence.fingerprint(event));
        return store.find(input, reference);
    }
    private TransactionScoredEvent deliver(String id) {
        var claim = store.claim(id);
        if (claim.status() == PUBLISHED) { return claim.event(); }
        if (claim.status() != PUBLISHING) { throw unresolved(); }
        try { kafka.publish(claim.event()); }
        catch (RuntimeException unknownAck) {
            store.recordPublishFailure(id, claim.claimId(), "BROKER_ACK_UNRESOLVED");
            throw unresolved();
        }
        var confirmed = store.confirm(id, claim.event(), claim.claimId());
        if (confirmed.status() != PUBLISHED) { throw unresolved(); }
        return confirmed.event();
    }
    public int recoverPending(int limit) {
        int recovered = 0;
        int unresolved = 0;
        for (String id : store.pending(limit)) {
            try { deliver(id); recovered++; } catch (IllegalStateException unavailable) { unresolved++; }
        }
        if (unresolved > 0) { log.atWarn().addKeyValue("unresolvedCount", unresolved).log("Source scored recovery incomplete."); }
        return recovered;
    }
    public boolean redriveExhausted(String id, MongoSourceOccurrenceStore.RedriveReason reason) {
        var redriven = store.redrive(id, reason);
        if (redriven.status() != PENDING) { return false; }
        log.warn("Source scored publication explicitly redriven.");
        try { deliver(id); return true; }
        catch (IllegalStateException unavailable) { return false; }
    }
    @Scheduled(fixedDelay = 30_000L, initialDelay = 30_000L)
    public void recover() {
        try {
            recoverPending(25);
            store.expirePostPublicationHandoffs(25);
            dispatchPostPublicationHandoffs(25);
            if (laterRiskAssessmentWorker != null) { laterRiskAssessmentWorker.recoverPending(25); }
            store.compactExpired(25);
        }
        catch (RuntimeException unavailable) { log.warn("Source scored recovery unavailable."); }
    }

    private void dispatchPostPublicationHandoffs(int limit) {
        if (ownerHandoffClient == null) { return; }
        for (String id : store.pendingPostPublicationHandoffs(limit)) {
            var claim = store.claimPostPublicationHandoff(id);
            if (claim == null) { continue; }
            try {
                var readRequests = ownerReadRequests.requests(claim.authorization(), claim.reference(), claim.event(), claim.deadline());
                var request = PostPublicationOwnerHandoffRequest.from(claim.authorization(), claim.reference(),
                        claim.event(), readRequests, claim.deadline());
                var response = ownerHandoffClient.submit(request);
                Instant receivedAt = clock.instant();
                if (response == null || !request.digest().equals(response.requestDigest())) {
                    store.denyPostPublicationHandoff(claim.occurrenceId(), claim.leaseId(), true);
                    continue;
                }
                switch (response.status()) {
                    case VERIFIED -> {
                        if (!validOwnerResponse(request, response, receivedAt, claim.deadline())) {
                            store.denyPostPublicationHandoff(claim.occurrenceId(), claim.leaseId(), true);
                        } else if (response.envelope().kind() == PostPublicationOwnerHandoffResponse.ResultKind.HANDOFF_STATUS) {
                            store.authorizePostPublicationHandoff(claim.occurrenceId(), claim.leaseId(), request, response);
                        } else {
                            store.completePostPublicationHandoff(claim.occurrenceId(), claim.leaseId(), request, response);
                        }
                    }
                    case PENDING -> store.retryPostPublicationHandoff(
                            claim.occurrenceId(), claim.leaseId(), "OWNER_HANDOFF_PENDING");
                    case UNAVAILABLE -> store.retryPostPublicationHandoff(
                            claim.occurrenceId(), claim.leaseId(), "OWNER_HANDOFF_UNAVAILABLE");
                    case DENIED -> store.denyPostPublicationHandoff(claim.occurrenceId(), claim.leaseId(), false);
                    case CONFLICT -> store.denyPostPublicationHandoff(claim.occurrenceId(), claim.leaseId(), true);
                }
            } catch (RuntimeException unavailable) {
                try { store.retryPostPublicationHandoff(claim.occurrenceId(), claim.leaseId(), "OWNER_HANDOFF_UNAVAILABLE"); }
                catch (RuntimeException unresolved) { log.warn("Post-publication owner handoff remains unresolved."); }
            }
        }
    }

    private static boolean validOwnerResponse(
            PostPublicationOwnerHandoffRequest request,
            PostPublicationOwnerHandoffResponse response,
            Instant receivedAt,
            Instant deadline
    ) {
        if (response.verifiedAt() == null || response.validUntil() == null
                || response.verifiedAt().isAfter(receivedAt) || !receivedAt.isBefore(response.validUntil())
                || !receivedAt.isBefore(deadline) || response.verifiedAt().isAfter(deadline)
                || response.validUntil().isAfter(deadline) || !response.validUntil().isAfter(response.verifiedAt())) {
            return false;
        }
        if (response.envelope().kind() == PostPublicationOwnerHandoffResponse.ResultKind.HANDOFF_STATUS) {
            return request.readRequests().isEmpty();
        }
        if (response.envelope().kind() != PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT
                || request.readRequests().isEmpty()
                || response.envelope().engineResults().size() != request.readRequests().size()) { return false; }
        return request.readRequests().stream().allMatch(expected -> response.envelope().engineResults().stream()
                .filter(result -> result.matches(expected)).count() == 1)
                && response.envelope().engineResults().stream().allMatch(result -> !result.readAt().isAfter(receivedAt)
                    && !result.validUntil().isAfter(response.validUntil())
                    && receivedAt.isBefore(result.validUntil()));
    }

    private static IllegalStateException unresolved() { return new IllegalStateException("SOURCE_SCORED_PUBLICATION_UNRESOLVED"); }
}
