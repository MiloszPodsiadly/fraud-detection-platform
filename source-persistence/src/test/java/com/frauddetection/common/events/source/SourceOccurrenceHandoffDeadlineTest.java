package com.frauddetection.common.events.source;

import org.bson.Document;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class SourceOccurrenceHandoffDeadlineTest {

    @Test
    void startsAtPublicationAndUsesTheEarlierOwnerOrOccurrenceExpiry() {
        Instant publishedAt = Instant.parse("2026-12-23T10:00:00Z");

        assertThat(MongoSourceOccurrenceStore.postPublicationDeadline(publishedAt, publishedAt.plusSeconds(3_600)))
                .isEqualTo(publishedAt.plus(MongoSourceOccurrenceStore.MAX_POST_PUBLICATION_WINDOW));
        assertThat(MongoSourceOccurrenceStore.postPublicationDeadline(publishedAt, publishedAt.plusSeconds(300)))
                .isEqualTo(publishedAt.plusSeconds(300));
    }

    @Test
    void preservesAnAlreadyExpiredBoundaryForTerminalization() {
        Instant publishedAt = Instant.parse("2026-12-23T10:00:00Z");

        assertThat(MongoSourceOccurrenceStore.postPublicationDeadline(publishedAt, publishedAt))
                .isEqualTo(publishedAt);
    }

    @Test
    void mapsEveryTerminalHandoffStateWithoutLeavingItPending() {
        Map<String, SourceLaterRiskAssessmentAccess.State> expected = Map.of(
                "NOT_APPLICABLE", SourceLaterRiskAssessmentAccess.State.NOT_APPLICABLE,
                "DENIED", SourceLaterRiskAssessmentAccess.State.DENIED,
                "CONFLICT", SourceLaterRiskAssessmentAccess.State.CONFLICT,
                "EXHAUSTED", SourceLaterRiskAssessmentAccess.State.EXHAUSTED,
                "EXPIRED", SourceLaterRiskAssessmentAccess.State.EXPIRED);

        expected.forEach((handoff, state) -> assertThat(MongoSourceOccurrenceStore.terminalPostPublicationResolution(handoff))
                .get().extracting(SourceLaterRiskAssessmentAccess.Resolution::state).isEqualTo(state));
        assertThat(MongoSourceOccurrenceStore.terminalPostPublicationResolution("PENDING")).isEmpty();
        assertThat(MongoSourceOccurrenceStore.terminalPostPublicationResolution("AUTHORIZED")).isEmpty();
        assertThat(MongoSourceOccurrenceStore.terminalPostPublicationResolution("LEASED")).isEmpty();
    }

    @Test
    void ownerVerificationMustBeCurrentBeforeAssessmentCommitOrRead() {
        Instant verifiedAt = Instant.parse("2026-12-23T10:00:00Z");
        Document row = new Document("postPublicationState", "COMPLETE")
                .append("postPublicationRequestDigest", "c".repeat(64))
                .append("postPublicationVerifiedAt", java.util.Date.from(verifiedAt))
                .append("postPublicationValidUntil", java.util.Date.from(verifiedAt.plusSeconds(30)))
                .append("postPublicationEvidenceDigest", "a".repeat(64))
                .append("postPublicationEvidenceReferences", java.util.List.of("b".repeat(64)));

        assertThat(MongoSourceOccurrenceStore.postPublicationAuthorityCurrent(row, verifiedAt)).isTrue();
        assertThat(MongoSourceOccurrenceStore.postPublicationAuthorityCurrent(row, verifiedAt.plusSeconds(29))).isTrue();
        assertThat(MongoSourceOccurrenceStore.postPublicationAuthorityCurrent(row, verifiedAt.plusSeconds(30))).isFalse();
        assertThat(MongoSourceOccurrenceStore.postPublicationAuthorityCurrent(row, verifiedAt.minusSeconds(1))).isFalse();
        assertThat(MongoSourceOccurrenceStore.postPublicationAuthorityCurrent(new Document(row).append("postPublicationState", "AUTHORIZED"),
                verifiedAt)).isFalse();
        assertThat(MongoSourceOccurrenceStore.postPublicationAuthorityCurrent(new Document(row).append("postPublicationEvidenceReferences", java.util.List.of()),
                verifiedAt)).isFalse();
        assertThat(MongoSourceOccurrenceStore.postPublicationAuthorityCurrent(new Document(), verifiedAt)).isFalse();
    }
}
