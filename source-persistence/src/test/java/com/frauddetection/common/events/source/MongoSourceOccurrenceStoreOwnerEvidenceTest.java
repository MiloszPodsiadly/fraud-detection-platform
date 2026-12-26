package com.frauddetection.common.events.source;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class MongoSourceOccurrenceStoreOwnerEvidenceTest {
    private static final Instant CREATED_AT = Instant.parse("2026-04-20T10:15:40Z");

    @Test
    void acceptsOnlyAssessmentBoundToCurrentOwnerResultAndTimeWindow() {
        LaterRiskAssessment assessment = SourceOccurrenceCipherTest.sufficientAssessment();
        LaterRiskAssessment.EngineOutcome outcome = assessment.engineOutcomes().stream()
                .filter(value -> FraudEngineIdentityContract.engineDefinitionFor(value.engineId())
                        .orElseThrow().executionPhase() == FraudEngineIdentityContract.ExecutionPhase.POST_PUBLICATION)
                .findFirst().orElseThrow();
        PostPublicationOwnerHandoffResponse verified = response(outcome, outcome.observedClassification(),
                CREATED_AT.plusSeconds(20));

        assertThat(MongoSourceOccurrenceStore.validateAssessmentAgainstStoredOwnerEvidence(
                assessment, verified, CREATED_AT.plusSeconds(12)))
                .isEqualTo(MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.STORED);
        assertThat(MongoSourceOccurrenceStore.validateAssessmentAgainstStoredOwnerEvidence(
                assessment, response(outcome, "UNRELATED_CATEGORY", CREATED_AT.plusSeconds(20)),
                CREATED_AT.plusSeconds(12)))
                .isEqualTo(MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.CONFLICT);
        assertThat(MongoSourceOccurrenceStore.validateAssessmentAgainstStoredOwnerEvidence(
                assessment, response(outcome, outcome.observedClassification(), CREATED_AT.plusSeconds(9)),
                CREATED_AT.plusSeconds(12)))
                .isEqualTo(MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.EXPIRED);
    }

    private static PostPublicationOwnerHandoffResponse response(
            LaterRiskAssessment.EngineOutcome outcome,
            String category,
            Instant validUntil
    ) {
        Instant readAt = CREATED_AT.plusSeconds(3);
        List<PostPublicationOwnerHandoffResponse.EngineReadResult> results = assessmentOutcomes().stream()
                .map(engineOutcome -> {
                    var type = FraudEngineIdentityContract.expectedTypeFor(engineOutcome.engineId()).orElseThrow();
                    return new PostPublicationOwnerHandoffResponse.EngineReadResult(engineOutcome.engineId(), type,
                            PostPublicationOwnerHandoffRequest.diagnosticFor(engineOutcome.engineId()), "a".repeat(64),
                            engineOutcome.evidenceReference(), CREATED_AT.minusSeconds(20), CREATED_AT.plusSeconds(8),
                            CREATED_AT.plusSeconds(8), engineOutcome.evidenceAvailableAt(), readAt, validUntil,
                            1, 1, true, engineOutcome.engineId().equals(outcome.engineId())
                                    ? category : engineOutcome.observedClassification(), "b".repeat(64));
                }).toList();
        return new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                "f".repeat(64), readAt, validUntil,
                PostPublicationOwnerHandoffResponse.ResultEnvelope.engineResults(results));
    }

    private static List<LaterRiskAssessment.EngineOutcome> assessmentOutcomes() {
        return SourceOccurrenceCipherTest.sufficientAssessment().engineOutcomes().stream()
                .filter(value -> FraudEngineIdentityContract.engineDefinitionFor(value.engineId())
                        .orElseThrow().executionPhase() == FraudEngineIdentityContract.ExecutionPhase.POST_PUBLICATION)
                .toList();
    }
}
