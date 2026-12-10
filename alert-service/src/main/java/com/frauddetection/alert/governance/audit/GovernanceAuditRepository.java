package com.frauddetection.alert.governance.audit;

import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.repository.Meta;
import org.springframework.data.mongodb.repository.Query;
import org.springframework.data.repository.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface GovernanceAuditRepository extends Repository<GovernanceAuditEventDocument, String> {

    long ANALYTICS_QUERY_MAX_TIME_MS = 5000;

    GovernanceAuditEventDocument save(GovernanceAuditEventDocument document);

    List<GovernanceAuditEventDocument> findByAdvisoryEventIdOrderByCreatedAtDesc(String advisoryEventId, Pageable pageable);

    @Meta(maxExecutionTimeMs = ANALYTICS_QUERY_MAX_TIME_MS)
    Optional<GovernanceAuditEventDocument> findFirstByAdvisoryEventIdOrderByCreatedAtDesc(String advisoryEventId);

    @Meta(maxExecutionTimeMs = ANALYTICS_QUERY_MAX_TIME_MS)
    @Query(
            value = "{'created_at': {'$gte': ?0, '$lt': ?1}}",
            fields = "{'_id': 0, 'advisory_event_id': 1, 'created_at': 1, 'decision': 1}"
    )
    List<GovernanceAuditEventDocument> findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
            Instant from,
            Instant to,
            Pageable pageable
    );
}
