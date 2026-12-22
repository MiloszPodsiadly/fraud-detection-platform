package com.frauddetection.common.events.source;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.enums.RiskLevel;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class LaterRiskAssessmentJsonTest {
    private static final Instant CREATED_AT = Instant.parse("2026-04-20T10:15:40Z");

    @Test
    void roundTripsOneBoundedAssessmentWithoutPrivateCapabilitiesOrSnapshots() {
        LaterRiskAssessment assessment = sufficient();

        byte[] encoded = LaterRiskAssessmentJson.encode(assessment);

        assertThat(LaterRiskAssessmentJson.decode(encoded)).isEqualTo(assessment);
        String json = new String(encoded, java.nio.charset.StandardCharsets.UTF_8);
        assertThat(json).doesNotContain("capability", "snapshot", "ciphertext", "grant", "sourceIssuer");
        assertThat(assessment.toString()).doesNotContain(assessment.receiptId(), assessment.policyBinding());
    }

    @Test
    void rejectsUnknownAndDuplicateFields() {
        String json = new String(LaterRiskAssessmentJson.encode(sufficient()), java.nio.charset.StandardCharsets.UTF_8);

        assertThatThrownBy(() -> LaterRiskAssessmentJson.decode((json.substring(0, json.length() - 1)
                + ",\"unapproved\":true}").getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                .hasMessage("LATER_RISK_ASSESSMENT_JSON_INVALID");
        assertThatThrownBy(() -> LaterRiskAssessmentJson.decode((json.substring(0, json.length() - 1)
                + ",\"status\":\"DENIED\"}").getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                .hasMessage("LATER_RISK_ASSESSMENT_JSON_INVALID");
    }

    @Test
    void keepsMissingEvidenceExplicitAndCannotLabelItSufficient() {
        LaterRiskAssessment complete = sufficient();
        List<LaterRiskAssessment.EngineOutcome> missing = new ArrayList<>(complete.engineOutcomes());
        missing.set(5, new LaterRiskAssessment.EngineOutcome(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID,
                LaterRiskAssessment.Outcome.UNAVAILABLE, LaterRiskAssessment.UseReason.NO_SUPPORTED_CONTRIBUTION,
                null, 0, null, null, null, "9".repeat(64), null, null, false, null, null));

        LaterRiskAssessment assessment = new LaterRiskAssessment(complete.receiptId(), complete.enrichedCommitment(),
                complete.sourceScopeCommitment(), complete.runId(), complete.scoredEventId(), complete.scoredCreatedAt(),
                complete.scoredFingerprint(), complete.postPublicationHandoffDigest(), false, null, complete.purpose(), complete.policyId(), complete.policyRevision(),
                complete.policyBinding(), complete.inputBinding(), complete.cutoffAt(), complete.assessedAt(),
                LaterRiskAssessment.Status.INSUFFICIENT_EVIDENCE, null, missing, complete.eligibleEvidenceReferences().subList(0, 5));

        assertThat(LaterRiskAssessmentJson.decode(LaterRiskAssessmentJson.encode(assessment))).isEqualTo(assessment);
        assertThatThrownBy(() -> new LaterRiskAssessment(complete.receiptId(), complete.enrichedCommitment(),
                complete.sourceScopeCommitment(), complete.runId(), complete.scoredEventId(), complete.scoredCreatedAt(),
                complete.scoredFingerprint(), complete.postPublicationHandoffDigest(), false, null, complete.purpose(), complete.policyId(), complete.policyRevision(),
                complete.policyBinding(), complete.inputBinding(), complete.cutoffAt(), complete.assessedAt(),
                LaterRiskAssessment.Status.SUFFICIENT, RiskLevel.LOW, missing, complete.eligibleEvidenceReferences()))
                .hasMessage("LATER_RISK_ASSESSMENT_INVALID");
    }

    @Test
    void consumerResolutionExposesRiskOnlyForSufficientAssessment() {
        LaterRiskAssessment sufficient = sufficient();
        LaterRiskAssessment insufficient = new LaterRiskAssessment(sufficient.receiptId(), sufficient.enrichedCommitment(),
                sufficient.sourceScopeCommitment(), sufficient.runId(), sufficient.scoredEventId(), sufficient.scoredCreatedAt(),
                sufficient.scoredFingerprint(), sufficient.postPublicationHandoffDigest(), false, null, sufficient.purpose(),
                sufficient.policyId(), sufficient.policyRevision(), sufficient.policyBinding(), sufficient.inputBinding(),
                sufficient.cutoffAt(), sufficient.assessedAt(), LaterRiskAssessment.Status.INSUFFICIENT_EVIDENCE, null,
                insufficientOutcomes(sufficient), sufficient.eligibleEvidenceReferences().subList(0, 5));

        assertThat(SourceLaterRiskAssessmentAccess.Resolution.of(sufficient).state())
                .isEqualTo(SourceLaterRiskAssessmentAccess.State.AVAILABLE);
        assertThat(SourceLaterRiskAssessmentAccess.Resolution.of(insufficient).state())
                .isEqualTo(SourceLaterRiskAssessmentAccess.State.INSUFFICIENT);
        assertThatThrownBy(() -> new SourceLaterRiskAssessmentAccess.Resolution(
                SourceLaterRiskAssessmentAccess.State.AVAILABLE, insufficient))
                .hasMessage("SOURCE_LATER_RISK_RESOLUTION_INVALID");
    }

    private static LaterRiskAssessment sufficient() {
        List<LaterRiskAssessment.EngineOutcome> outcomes = new ArrayList<>();
        List<String> references = new ArrayList<>();
        List<String> engineIds = FraudEngineIdentityContract.engineOrder();
        for (int index = 0; index < engineIds.size(); index++) {
            String reference = String.format("%064x", index + 1);
            references.add(reference);
            outcomes.add(new LaterRiskAssessment.EngineOutcome(engineIds.get(index), LaterRiskAssessment.Outcome.EVALUATED,
                    LaterRiskAssessment.UseReason.POLICY_CONTRIBUTION, "SUPPORTED_OBSERVATION", 1,
                    CREATED_AT.plusSeconds(1), CREATED_AT.plusSeconds(2), CREATED_AT.plusSeconds(9),
                    String.format("%064x", index + 20), index == 0 ? null : RiskLevel.LOW, RiskLevel.LOW,
                    index == 0, reference, String.format("%064x", index + 40)));
        }
        return new LaterRiskAssessment("a".repeat(64), "b".repeat(64), "c".repeat(64), "initial",
                "scored-event", CREATED_AT, "d".repeat(64), "e".repeat(64), true, "f".repeat(64), LaterRiskAssessment.PURPOSE,
                "policy-local", "revision-1", "a".repeat(64), "1".repeat(64), CREATED_AT.plusSeconds(5),
                CREATED_AT.plusSeconds(10), LaterRiskAssessment.Status.SUFFICIENT, RiskLevel.LOW, outcomes, references);
    }

    private static List<LaterRiskAssessment.EngineOutcome> insufficientOutcomes(LaterRiskAssessment assessment) {
        List<LaterRiskAssessment.EngineOutcome> missing = new ArrayList<>(assessment.engineOutcomes());
        missing.set(5, new LaterRiskAssessment.EngineOutcome(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID,
                LaterRiskAssessment.Outcome.UNAVAILABLE, LaterRiskAssessment.UseReason.NO_SUPPORTED_CONTRIBUTION,
                null, 0, null, null, null, "9".repeat(64), null, null, false, null, null));
        return missing;
    }
}
