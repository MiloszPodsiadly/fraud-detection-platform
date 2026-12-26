package com.frauddetection.enricher.ownerhandoff;

import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceScoredOccurrence;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

/** Engine-owner boundary. Implementations must verify the current grant and exact read window themselves. */
interface PostPublicationEngineEvidenceReader {
    boolean supports(PostPublicationOwnerHandoffRequest.EngineReadRequest request);

    ReadOutcome read(
            SourceLineage authorization,
            SourceScoredOccurrence occurrence,
            PostPublicationOwnerHandoffRequest.EngineReadRequest request,
            Instant now,
            Instant deadline
    );

    enum Status { AVAILABLE, UNAVAILABLE, DENIED, CONFLICT }

    record ReadOutcome(Status status, PostPublicationOwnerHandoffResponse.EngineReadResult result) {
        public ReadOutcome {
            Objects.requireNonNull(status);
            if ((status == Status.AVAILABLE) != (result != null)) {
                throw new IllegalArgumentException("POSTPUBLICATION_OWNER_READ_OUTCOME_INVALID");
            }
        }

        static ReadOutcome available(PostPublicationOwnerHandoffResponse.EngineReadResult result) {
            return new ReadOutcome(Status.AVAILABLE, Objects.requireNonNull(result));
        }
        static ReadOutcome unavailable() { return new ReadOutcome(Status.UNAVAILABLE, null); }
        static ReadOutcome denied() { return new ReadOutcome(Status.DENIED, null); }
        static ReadOutcome conflict() { return new ReadOutcome(Status.CONFLICT, null); }
    }
}

final class PostPublicationEngineEvidenceRouter {
    private final List<PostPublicationEngineEvidenceReader> readers;

    PostPublicationEngineEvidenceRouter(List<PostPublicationEngineEvidenceReader> readers) {
        this.readers = List.copyOf(Objects.requireNonNull(readers));
        if (this.readers.size() > PostPublicationOwnerHandoffRequest.MAX_ENGINE_READS) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_READ_PROVIDER_CAPACITY_EXCEEDED");
        }
    }

    Result read(
            SourceLineage authorization,
            SourceScoredOccurrence occurrence,
            List<PostPublicationOwnerHandoffRequest.EngineReadRequest> requests,
            Instant now,
            Instant deadline
    ) {
        if (requests == null || requests.isEmpty()) { return Result.unavailable(); }
        var results = new java.util.ArrayList<PostPublicationOwnerHandoffResponse.EngineReadResult>(requests.size());
        for (var request : requests) {
            List<PostPublicationEngineEvidenceReader> matches = readers.stream().filter(reader -> {
                try { return reader.supports(request); } catch (RuntimeException invalid) { return false; }
            }).toList();
            if (matches.isEmpty()) { return Result.unavailable(); }
            if (matches.size() != 1) { return Result.conflict(); }
            final PostPublicationEngineEvidenceReader.ReadOutcome outcome;
            try { outcome = matches.get(0).read(authorization, occurrence, request, now, deadline); }
            catch (RuntimeException unavailable) { return Result.unavailable(); }
            if (outcome == null) { return Result.unavailable(); }
            if (outcome.status() != PostPublicationEngineEvidenceReader.Status.AVAILABLE) {
                return switch (outcome.status()) {
                    case DENIED -> Result.denied();
                    case CONFLICT -> Result.conflict();
                    case UNAVAILABLE -> Result.unavailable();
                    case AVAILABLE -> throw new IllegalStateException("POSTPUBLICATION_OWNER_READ_ROUTER_INVALID");
                };
            }
            var result = outcome.result();
            if (!result.matches(request) || result.readAt().isAfter(now) || result.validUntil().isAfter(deadline)
                    || result.inputAvailableAt().isAfter(now) || !now.isBefore(result.validUntil())) {
                return Result.denied();
            }
            results.add(result);
        }
        return Result.available(results);
    }

    record Result(PostPublicationEngineEvidenceReader.Status status,
                  List<PostPublicationOwnerHandoffResponse.EngineReadResult> engineResults) {
        Result {
            Objects.requireNonNull(status);
            engineResults = List.copyOf(Objects.requireNonNull(engineResults));
            if ((status == PostPublicationEngineEvidenceReader.Status.AVAILABLE) != !engineResults.isEmpty()) {
                throw new IllegalArgumentException("POSTPUBLICATION_OWNER_READ_ROUTER_RESULT_INVALID");
            }
        }

        static Result available(List<PostPublicationOwnerHandoffResponse.EngineReadResult> results) {
            return new Result(PostPublicationEngineEvidenceReader.Status.AVAILABLE, results);
        }
        static Result unavailable() { return new Result(PostPublicationEngineEvidenceReader.Status.UNAVAILABLE, List.of()); }
        static Result denied() { return new Result(PostPublicationEngineEvidenceReader.Status.DENIED, List.of()); }
        static Result conflict() { return new Result(PostPublicationEngineEvidenceReader.Status.CONFLICT, List.of()); }
    }
}
