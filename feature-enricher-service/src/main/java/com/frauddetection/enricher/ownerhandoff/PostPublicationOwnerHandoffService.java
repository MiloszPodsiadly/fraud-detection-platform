package com.frauddetection.enricher.ownerhandoff;

import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceLineageAccess;
import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.SourceOccurrenceAccess;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

final class PostPublicationOwnerHandoffService {
    private static final Duration MAX_REQUEST_WINDOW = Duration.ofMinutes(15);
    private final SourceLineageAccess sourceLineage;
    private final SourceOccurrenceAccess occurrences;
    private final Clock clock;

    PostPublicationOwnerHandoffService(SourceLineageAccess sourceLineage, SourceOccurrenceAccess occurrences, Clock clock) {
        this.sourceLineage = Objects.requireNonNull(sourceLineage);
        this.occurrences = Objects.requireNonNull(occurrences);
        this.clock = Objects.requireNonNull(clock);
    }

    PostPublicationOwnerHandoffResponse verify(PostPublicationOwnerHandoffRequest request) {
        Instant now = clock.instant();
        String digest = request.digest();
        if (!PostPublicationOwnerHandoffRequest.AUDIENCE.equals(request.audience())
                || !PostPublicationOwnerHandoffRequest.PURPOSE.equals(request.purpose())
                || !request.deadline().isAfter(now) || request.deadline().isAfter(now.plus(MAX_REQUEST_WINDOW))) {
            return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest);
        }
        final SourceLineage authority;
        try { authority = sourceLineage.recoverEnriched(request.receiptId(), request.enrichedCommitment()); }
        catch (RuntimeException unavailable) { return response(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest); }
        if (authority == null || authority.state() != SourceLineage.State.VERIFIED) {
            return response(authority != null && authority.state() == SourceLineage.State.CONFLICT
                    ? PostPublicationOwnerHandoffResponse.Status.CONFLICT : PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest);
        }
        if (!request.receiptId().equals(authority.receiptId()) || !request.enrichedCommitment().equals(authority.eventCommitment())
                || !request.matches(authority.source())) {
            return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest);
        }
        Duration remaining = Duration.between(now, request.deadline());
        SourceOccurrenceAccess.Resolution resolution;
        try { resolution = occurrences.resolve(authority, request.occurrenceReference(), remaining); }
        catch (RuntimeException unavailable) { return response(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest); }
        if (resolution == null || resolution.state() == SourceOccurrenceAccess.Resolution.State.UNAVAILABLE) {
            return response(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest);
        }
        if (resolution.state() == SourceOccurrenceAccess.Resolution.State.PENDING) {
            return response(PostPublicationOwnerHandoffResponse.Status.PENDING, digest);
        }
        if (resolution.state() == SourceOccurrenceAccess.Resolution.State.CONFLICT) {
            return response(PostPublicationOwnerHandoffResponse.Status.CONFLICT, digest);
        }
        SourceScoredOccurrence occurrence = resolution.occurrence();
        if (!MongoSourceOccurrenceStore.INITIAL_RUN.equals(occurrence.runId())
                || !request.receiptId().equals(occurrence.receiptId())
                || !request.enrichedCommitment().equals(occurrence.enrichedCommitment())
                || !request.occurrenceReference().eventId().equals(occurrence.scoredEventId())
                || !request.occurrenceReference().createdAt().equals(occurrence.scoredCreatedAt())
                || !request.occurrenceReference().fingerprint().equals(occurrence.scoredFingerprint())
                || !request.matches(occurrence.source())
                || !SourceScoredOccurrence.engineIdentityCommitment(request.engines()).equals(occurrence.engineIdentityCommitment())) {
            return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest);
        }
        Instant validUntil = request.deadline().isBefore(now.plusSeconds(30)) ? request.deadline() : now.plusSeconds(30);
        return new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED, digest, now, validUntil);
    }

    private static PostPublicationOwnerHandoffResponse response(PostPublicationOwnerHandoffResponse.Status status, String digest) {
        return new PostPublicationOwnerHandoffResponse(status, digest, null, null);
    }
}
