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
    private final PostPublicationEngineEvidenceRouter evidenceRouter;
    private final Clock clock;

    PostPublicationOwnerHandoffService(SourceLineageAccess sourceLineage, SourceOccurrenceAccess occurrences, Clock clock) {
        this(sourceLineage, occurrences, new PostPublicationEngineEvidenceRouter(java.util.List.of()), clock);
    }

    PostPublicationOwnerHandoffService(SourceLineageAccess sourceLineage, SourceOccurrenceAccess occurrences,
                                       PostPublicationEngineEvidenceRouter evidenceRouter, Clock clock) {
        this.sourceLineage = Objects.requireNonNull(sourceLineage);
        this.occurrences = Objects.requireNonNull(occurrences);
        this.evidenceRouter = Objects.requireNonNull(evidenceRouter);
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
        if (!matches(request, authority, occurrence)) {
            return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest);
        }
        PostPublicationEngineEvidenceRouter.Result read = evidenceRouter.read(
                authority, occurrence, request.readRequests(), now, request.deadline());
        switch (read.status()) {
            case UNAVAILABLE -> { return response(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest); }
            case DENIED -> { return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest); }
            case CONFLICT -> { return response(PostPublicationOwnerHandoffResponse.Status.CONFLICT, digest); }
            case AVAILABLE -> { }
        }

        Instant readAt = clock.instant();
        if (!readAt.isBefore(request.deadline())) {
            return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest);
        }
        final SourceLineage currentAuthority;
        try { currentAuthority = sourceLineage.recoverEnriched(request.receiptId(), request.enrichedCommitment()); }
        catch (RuntimeException unavailable) { return response(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest); }
        if (currentAuthority == null || currentAuthority.state() != SourceLineage.State.VERIFIED) {
            return response(currentAuthority != null && currentAuthority.state() == SourceLineage.State.CONFLICT
                    ? PostPublicationOwnerHandoffResponse.Status.CONFLICT : PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest);
        }
        if (!request.receiptId().equals(currentAuthority.receiptId())
                || !request.enrichedCommitment().equals(currentAuthority.eventCommitment())
                || !request.matches(currentAuthority.source())) {
            return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest);
        }
        final SourceOccurrenceAccess.Resolution rechecked;
        try {
            rechecked = occurrences.resolve(currentAuthority, request.occurrenceReference(),
                    Duration.between(readAt, request.deadline()));
        } catch (RuntimeException unavailable) {
            return response(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest);
        }
        if (rechecked == null || rechecked.state() == SourceOccurrenceAccess.Resolution.State.UNAVAILABLE) {
            return response(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE, digest);
        }
        if (rechecked.state() == SourceOccurrenceAccess.Resolution.State.PENDING) {
            return response(PostPublicationOwnerHandoffResponse.Status.PENDING, digest);
        }
        if (rechecked.state() == SourceOccurrenceAccess.Resolution.State.CONFLICT
                || !matches(request, currentAuthority, rechecked.occurrence())) {
            return response(PostPublicationOwnerHandoffResponse.Status.CONFLICT, digest);
        }
        Instant validUntil = read.engineResults().stream().map(PostPublicationOwnerHandoffResponse.EngineReadResult::validUntil)
                .min(Instant::compareTo).orElse(readAt);
        if (!validUntil.isAfter(readAt) || validUntil.isAfter(request.deadline())) {
            return response(PostPublicationOwnerHandoffResponse.Status.DENIED, digest);
        }
        return new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED, digest, readAt,
                validUntil, PostPublicationOwnerHandoffResponse.ResultEnvelope.engineResults(read.engineResults()));
    }

    private static boolean matches(PostPublicationOwnerHandoffRequest request, SourceLineage authorization,
                                   SourceScoredOccurrence occurrence) {
        return authorization != null && occurrence != null
                && MongoSourceOccurrenceStore.INITIAL_RUN.equals(occurrence.runId())
                && request.receiptId().equals(occurrence.receiptId())
                && request.enrichedCommitment().equals(occurrence.enrichedCommitment())
                && request.occurrenceReference().eventId().equals(occurrence.scoredEventId())
                && request.occurrenceReference().createdAt().equals(occurrence.scoredCreatedAt())
                && request.occurrenceReference().fingerprint().equals(occurrence.scoredFingerprint())
                && request.matches(authorization.source()) && request.matches(occurrence.source())
                && SourceScoredOccurrence.engineIdentityCommitment(request.engines())
                    .equals(occurrence.engineIdentityCommitment());
    }

    private static PostPublicationOwnerHandoffResponse response(PostPublicationOwnerHandoffResponse.Status status, String digest) {
        return new PostPublicationOwnerHandoffResponse(status, digest, null, null);
    }
}
