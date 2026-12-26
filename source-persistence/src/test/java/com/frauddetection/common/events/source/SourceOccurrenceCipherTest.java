package com.frauddetection.common.events.source;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.AssessmentCategory;
import com.frauddetection.common.events.enums.RiskLevel;
import org.bson.Document;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class SourceOccurrenceCipherTest {
    private static final Instant CREATED_AT = Instant.parse("2026-04-20T10:15:40Z");

    @Test
    void encryptsBaselineWithOccurrenceBindingAndRejectsChangedFingerprint() {
        byte[] key = new byte[32];
        SourceOccurrenceCipher cipher = new SourceOccurrenceCipher("key-1", Map.of("key-1",
                Base64.getEncoder().encodeToString(key)));
        byte[] baseline = "exact-private-baseline-record".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        Document row = occurrenceRow();

        cipher.encryptBaseline(row, baseline);

        assertThat(cipher.decryptBaseline(row)).isEqualTo(baseline);
        row.put("fingerprint", "e".repeat(64));
        assertThatThrownBy(() -> cipher.decryptBaseline(row))
                .hasMessage("SOURCE_OCCURRENCE_PAYLOAD_UNAVAILABLE");
    }

    @Test
    void encryptsExactEnrichedInputAndOwnerEvidenceWithTheirOccurrenceBindings() {
        byte[] key = new byte[32];
        SourceOccurrenceCipher cipher = new SourceOccurrenceCipher("key-1", Map.of("key-1",
                Base64.getEncoder().encodeToString(key)));
        Document row = occurrenceRow();
        byte[] input = "exact-enriched-input-bytes".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        cipher.encryptEnrichedInput(row, input);
        assertThat(cipher.decryptEnrichedInput(row)).isEqualTo(input);

        row.append("postPublicationRequestDigest", "f".repeat(64))
                .append("postPublicationEvidenceDigest", "a".repeat(64))
                .append("postPublicationVerifiedAt", Date.from(CREATED_AT.plusSeconds(5)))
                .append("postPublicationValidUntil", Date.from(CREATED_AT.plusSeconds(30)));
        var response = new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                "f".repeat(64), CREATED_AT.plusSeconds(5), CREATED_AT.plusSeconds(30));
        byte[] evidence = PostPublicationOwnerHandoffJson.encodeResponse(response);
        cipher.encryptPostPublicationEvidence(row, evidence);
        assertThat(cipher.decryptPostPublicationEvidence(row)).isEqualTo(evidence);

        row.put("enrichedCommitment", "e".repeat(64));
        assertThatThrownBy(() -> cipher.decryptEnrichedInput(row))
                .hasMessage("SOURCE_OCCURRENCE_PAYLOAD_UNAVAILABLE");
        assertThatThrownBy(() -> cipher.decryptPostPublicationEvidence(row))
                .hasMessage("SOURCE_OCCURRENCE_PAYLOAD_UNAVAILABLE");
    }

    @Test
    void encryptsLaterAssessmentWithOccurrenceAndBaselineBinding() {
        byte[] key = new byte[32];
        SourceOccurrenceCipher cipher = new SourceOccurrenceCipher("key-1", Map.of("key-1",
                Base64.getEncoder().encodeToString(key)));
        Document row = occurrenceRow().append("baselineCommitment", "d".repeat(64));
        byte[] assessment = LaterRiskAssessmentJson.encode(sufficientAssessment());

        cipher.encryptLaterAssessment(row, assessment);

        assertThat(cipher.decryptLaterAssessment(row)).isEqualTo(assessment);
        row.put("fingerprint", "e".repeat(64));
        assertThatThrownBy(() -> cipher.decryptLaterAssessment(row))
                .hasMessage("SOURCE_OCCURRENCE_PAYLOAD_UNAVAILABLE");
    }

    @Test
    void writeDecisionMakesReplayImmutableAndHonorsExpiry() {
        Instant expiry = CREATED_AT.plusSeconds(60);
        Instant now = CREATED_AT.plusSeconds(30);
        String commitment = "a".repeat(64);

        assertThat(LaterAssessmentPersistenceDecision.evaluate(null, null, commitment, expiry, now))
                .isEqualTo(LaterAssessmentPersistenceDecision.Outcome.WRITE);
        assertThat(LaterAssessmentPersistenceDecision.evaluate("LEASED", null, commitment, expiry, now))
                .isEqualTo(LaterAssessmentPersistenceDecision.Outcome.WRITE);
        assertThat(LaterAssessmentPersistenceDecision.evaluate("LEASED", null, commitment, expiry, now))
                .isEqualTo(LaterAssessmentPersistenceDecision.Outcome.WRITE);
        assertThat(LaterAssessmentPersistenceDecision.evaluate("RETRYABLE", null, commitment, expiry, now))
                .isEqualTo(LaterAssessmentPersistenceDecision.Outcome.WRITE);
        assertThat(LaterAssessmentPersistenceDecision.evaluate("COMMITTED", commitment, commitment, expiry, now))
                .isEqualTo(LaterAssessmentPersistenceDecision.Outcome.REPLAY);
        assertThat(LaterAssessmentPersistenceDecision.evaluate("COMMITTED", commitment, "b".repeat(64), expiry, now))
                .isEqualTo(LaterAssessmentPersistenceDecision.Outcome.CONFLICT);
        assertThat(LaterAssessmentPersistenceDecision.evaluate("COMMITTED", commitment, commitment,
                now, now)).isEqualTo(LaterAssessmentPersistenceDecision.Outcome.EXPIRED);
        assertThat(LaterAssessmentPersistenceDecision.evaluate("EXPIRED", commitment, commitment, expiry, now))
                .isEqualTo(LaterAssessmentPersistenceDecision.Outcome.EXPIRED);
    }

    static LaterRiskAssessment sufficientAssessment() {
        List<String> engineIds = FraudEngineIdentityContract.engineOrder();
        List<String> categories = List.of("RULES_EVALUATION", "ML_EVALUATION",
                AssessmentCategory.VELOCITY_RAPID_BURST.name(), AssessmentCategory.DEVICE_SWITCH_OBSERVED.name(),
                AssessmentCategory.MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE.name(),
                AssessmentCategory.GRAPH_SHARED_DEVICE_WITH_INDEPENDENT_PRIOR_FRAUD_CORROBORATION.name());
        List<LaterRiskAssessment.EngineOutcome> outcomes = new ArrayList<>();
        List<String> evidenceReferences = new ArrayList<>();
        for (int index = 0; index < engineIds.size(); index++) {
            String reference = String.format("%064x", index + 1);
            evidenceReferences.add(reference);
            boolean baseline = index < 2;
            boolean preScoreEvidence = index < 3;
            outcomes.add(new LaterRiskAssessment.EngineOutcome(engineIds.get(index), LaterRiskAssessment.Outcome.EVALUATED,
                    LaterRiskAssessment.UseReason.POLICY_CONTRIBUTION, categories.get(index), 1,
                    preScoreEvidence ? CREATED_AT.minusSeconds(5) : CREATED_AT.plusSeconds(1),
                    preScoreEvidence ? CREATED_AT.minusSeconds(4) : CREATED_AT.plusSeconds(2),
                    baseline ? null : CREATED_AT.plusSeconds(3),
                    baseline ? CREATED_AT.minusSeconds(3) : CREATED_AT.plusSeconds(4),
                    baseline ? CREATED_AT.minusSeconds(2) : CREATED_AT.plusSeconds(5),
                    String.format("%064x", index + 20), index == 0 ? null : RiskLevel.LOW, RiskLevel.LOW,
                    index == 0, reference, String.format("%064x", index + 40)));
        }
        return new LaterRiskAssessment("a".repeat(64), "b".repeat(64), "c".repeat(64), "initial",
                "scored-event", CREATED_AT.minusSeconds(2), CREATED_AT, "d".repeat(64), "f".repeat(64), true,
                "e".repeat(64), CREATED_AT.minusSeconds(5), CREATED_AT, LaterRiskAssessment.PURPOSE,
                "policy-local", "revision-1", "f".repeat(64), "1".repeat(64), CREATED_AT.plusSeconds(6),
                CREATED_AT.plusSeconds(10), CREATED_AT.plusSeconds(11), LaterRiskAssessment.Status.SUFFICIENT,
                RiskLevel.LOW, outcomes, evidenceReferences);
    }

    private static Document occurrenceRow() {
        return new Document("_id", "occurrence-key")
                .append("receiptId", "a".repeat(64))
                .append("enrichedCommitment", "b".repeat(64))
                .append("runId", "initial")
                .append("eventId", "scored-event")
                .append("eventCreatedAt", CREATED_AT.toString())
                .append("fingerprint", "c".repeat(64))
                .append("postPublicationRequestDigest", "f".repeat(64))
                .append("createdAt", Date.from(CREATED_AT))
                .append("expiresAt", Date.from(CREATED_AT.plusSeconds(300)));
    }
}
