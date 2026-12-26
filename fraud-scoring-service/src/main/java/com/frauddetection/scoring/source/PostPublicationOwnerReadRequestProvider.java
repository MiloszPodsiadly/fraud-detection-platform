package com.frauddetection.scoring.source;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceOccurrenceAccess;

import java.time.Instant;
import java.util.List;

/** Supplies bounded owner grant and evidence references for the asynchronous post-publication read. */
@FunctionalInterface
public interface PostPublicationOwnerReadRequestProvider {
    List<PostPublicationOwnerHandoffRequest.EngineReadRequest> requests(
            SourceLineage authorization,
            SourceOccurrenceAccess.Reference occurrence,
            TransactionScoredEvent event,
            Instant deadline
    );
}
