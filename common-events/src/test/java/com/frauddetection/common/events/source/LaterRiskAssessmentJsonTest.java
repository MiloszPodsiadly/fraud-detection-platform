package com.frauddetection.common.events.source;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.AssessmentCategory;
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
                null, 0, null, null, null, null, null, "9".repeat(64), null, null, false, null, null));

        LaterRiskAssessment assessment = copyWith(complete, LaterRiskAssessment.Status.INSUFFICIENT_EVIDENCE,
                null, missing, complete.eligibleEvidenceReferences().subList(0, 5));

        assertThat(LaterRiskAssessmentJson.decode(LaterRiskAssessmentJson.encode(assessment))).isEqualTo(assessment);
        assertThatThrownBy(() -> copyWith(complete, LaterRiskAssessment.Status.SUFFICIENT,
                RiskLevel.LOW, missing, complete.eligibleEvidenceReferences()))
                .hasMessage("LATER_RISK_ASSESSMENT_INVALID");
    }

    @Test
    void consumerResolutionExposesRiskOnlyForSufficientAssessment() {
        LaterRiskAssessment sufficient = sufficient();
        LaterRiskAssessment insufficient = copyWith(sufficient, LaterRiskAssessment.Status.INSUFFICIENT_EVIDENCE,
                null, insufficientOutcomes(sufficient), sufficient.eligibleEvidenceReferences().subList(0, 5));

        assertThat(SourceLaterRiskAssessmentAccess.Resolution.of(sufficient).state())
                .isEqualTo(SourceLaterRiskAssessmentAccess.State.AVAILABLE);
        assertThat(SourceLaterRiskAssessmentAccess.Resolution.of(insufficient).state())
                .isEqualTo(SourceLaterRiskAssessmentAccess.State.INSUFFICIENT);
        assertThat(SourceLaterRiskAssessmentAccess.Resolution.pending().state())
                .isEqualTo(SourceLaterRiskAssessmentAccess.State.PENDING);
        assertThat(SourceLaterRiskAssessmentAccess.Resolution.pending().assessment()).isNull();
        assertThatThrownBy(() -> new SourceLaterRiskAssessmentAccess.Resolution(
                SourceLaterRiskAssessmentAccess.State.AVAILABLE, insufficient))
                .hasMessage("SOURCE_LATER_RISK_RESOLUTION_INVALID");
    }

    @Test
    void rejectsEvaluatedOutcomesWithoutEvidenceCommitmentOrWithWrongPhaseTimes() {
        LaterRiskAssessment complete = sufficient();
        List<LaterRiskAssessment.EngineOutcome> noEvidence = new ArrayList<>(complete.engineOutcomes());
        LaterRiskAssessment.EngineOutcome rules = noEvidence.getFirst();
        noEvidence.set(0, new LaterRiskAssessment.EngineOutcome(rules.engineId(), rules.outcome(), rules.useReason(),
                rules.observedClassification(), rules.permittedRiskFloorOrdinal(), rules.evidenceAvailableAt(),
                rules.evidenceObservedAt(), rules.authorityVerifiedAt(), rules.evaluationStartedAt(), rules.evaluatedAt(),
                rules.engineIdentityDigest(), rules.riskBefore(), rules.riskAfter(), rules.changedAssessment(), null, null));

        assertThatThrownBy(() -> copyWith(complete, complete.status(), complete.riskLevel(), noEvidence,
                complete.eligibleEvidenceReferences())).hasMessage("LATER_RISK_ASSESSMENT_INVALID");

        List<LaterRiskAssessment.EngineOutcome> lateRules = new ArrayList<>(complete.engineOutcomes());
        lateRules.set(0, new LaterRiskAssessment.EngineOutcome(rules.engineId(), rules.outcome(), rules.useReason(),
                rules.observedClassification(), rules.permittedRiskFloorOrdinal(), rules.evidenceAvailableAt(),
                rules.evidenceObservedAt(), rules.authorityVerifiedAt(), complete.scoredCreatedAt().plusSeconds(1),
                complete.scoredCreatedAt().plusSeconds(2), rules.engineIdentityDigest(), rules.riskBefore(),
                rules.riskAfter(), rules.changedAssessment(), rules.evidenceReference(), rules.correlationGroupDigest()));
        assertThatThrownBy(() -> copyWith(complete, complete.status(), complete.riskLevel(), lateRules,
                complete.eligibleEvidenceReferences())).hasMessage("LATER_RISK_ASSESSMENT_INVALID");
    }

    @Test
    void acceptsVelocityInputsBeforeScoreWhenItsExecutionFinishesAfterPublication() {
        LaterRiskAssessment assessment = sufficient();
        LaterRiskAssessment.EngineOutcome velocity = assessment.engineOutcomes().stream()
                .filter(outcome -> outcome.engineId().equals(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID))
                .findFirst().orElseThrow();

        assertThat(velocity.evidenceAvailableAt()).isBefore(assessment.inputCutoffAt());
        assertThat(velocity.evaluatedAt()).isAfter(assessment.scoredCreatedAt());
        assertThat(LaterRiskAssessmentJson.decode(LaterRiskAssessmentJson.encode(assessment))).isEqualTo(assessment);
    }

    @Test
    void rejectsPositiveFloorForNeutralGraphAssociationInDurableRecord() {
        LaterRiskAssessment complete = sufficient();
        List<LaterRiskAssessment.EngineOutcome> invalid = new ArrayList<>(complete.engineOutcomes());
        LaterRiskAssessment.EngineOutcome graph = invalid.get(5);
        invalid.set(5, new LaterRiskAssessment.EngineOutcome(graph.engineId(), graph.outcome(),
                LaterRiskAssessment.UseReason.POLICY_CONTRIBUTION,
                AssessmentCategory.GRAPH_SHARED_DEVICE_ASSOCIATION_OBSERVED.name(), 1,
                graph.evidenceAvailableAt(), graph.evidenceObservedAt(), graph.authorityVerifiedAt(),
                graph.evaluationStartedAt(), graph.evaluatedAt(), graph.engineIdentityDigest(),
                graph.riskBefore(), graph.riskAfter(), graph.changedAssessment(), graph.evidenceReference(),
                graph.correlationGroupDigest()));

        assertThatThrownBy(() -> copyWith(complete, complete.status(), complete.riskLevel(), invalid,
                complete.eligibleEvidenceReferences())).hasMessage("LATER_RISK_ASSESSMENT_INVALID");
    }

    private static LaterRiskAssessment sufficient() {
        List<LaterRiskAssessment.EngineOutcome> outcomes = new ArrayList<>();
        List<String> references = new ArrayList<>();
        List<String> engineIds = FraudEngineIdentityContract.engineOrder();
        for (int index = 0; index < engineIds.size(); index++) {
            String reference = String.format("%064x", index + 1);
            references.add(reference);
            boolean baseline = index < 2;
            String classification = switch (index) {
                case 0, 1 -> "LOW";
                case 2 -> AssessmentCategory.VELOCITY_RAPID_BURST.name();
                case 3 -> AssessmentCategory.DEVICE_SWITCH_OBSERVED.name();
                case 4 -> AssessmentCategory.MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE.name();
                default -> AssessmentCategory.GRAPH_SHARED_DEVICE_WITH_INDEPENDENT_PRIOR_FRAUD_CORROBORATION.name();
            };
            outcomes.add(new LaterRiskAssessment.EngineOutcome(engineIds.get(index), LaterRiskAssessment.Outcome.EVALUATED,
                    LaterRiskAssessment.UseReason.POLICY_CONTRIBUTION, classification, 1,
                    CREATED_AT.plusSeconds(1), CREATED_AT.plusSeconds(2), baseline ? null : CREATED_AT.plusSeconds(7),
                    CREATED_AT.plusSeconds(baseline ? 3 : 8), CREATED_AT.plusSeconds(baseline ? 4 : 9),
                    String.format("%064x", index + 20), index == 0 ? null : RiskLevel.LOW, RiskLevel.LOW,
                    index == 0, reference, String.format("%064x", index + 40)));
        }
        return new LaterRiskAssessment("a".repeat(64), "b".repeat(64), "c".repeat(64), "initial",
                "scored-event", CREATED_AT, CREATED_AT.plusSeconds(5), "d".repeat(64), "e".repeat(64), true, "f".repeat(64),
                CREATED_AT.plusSeconds(1), CREATED_AT.plusSeconds(5), LaterRiskAssessment.PURPOSE,
                "policy-local", "revision-1", "a".repeat(64), "1".repeat(64), CREATED_AT.plusSeconds(6),
                CREATED_AT.plusSeconds(10), CREATED_AT.plusSeconds(11), LaterRiskAssessment.Status.SUFFICIENT,
                RiskLevel.LOW, outcomes, references);
    }

    private static List<LaterRiskAssessment.EngineOutcome> insufficientOutcomes(LaterRiskAssessment assessment) {
        List<LaterRiskAssessment.EngineOutcome> missing = new ArrayList<>(assessment.engineOutcomes());
        missing.set(5, new LaterRiskAssessment.EngineOutcome(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID,
                LaterRiskAssessment.Outcome.UNAVAILABLE, LaterRiskAssessment.UseReason.NO_SUPPORTED_CONTRIBUTION,
                null, 0, null, null, null, null, null, "9".repeat(64), null, null, false, null, null));
        return missing;
    }

    private static LaterRiskAssessment copyWith(LaterRiskAssessment source, LaterRiskAssessment.Status status,
                                                 RiskLevel riskLevel, List<LaterRiskAssessment.EngineOutcome> outcomes,
                                                 List<String> references) {
        return new LaterRiskAssessment(source.receiptId(), source.enrichedCommitment(), source.sourceScopeCommitment(),
                source.runId(), source.scoredEventId(), source.businessEventAt(), source.scoredCreatedAt(),
                source.scoredFingerprint(), source.postPublicationHandoffDigest(), source.baselineAvailable(),
                source.baselineCommitment(), source.baselineInputAvailableAt(), source.inputCutoffAt(), source.purpose(),
                source.policyId(), source.policyRevision(), source.policyBinding(), source.inputBinding(),
                source.cutoffAt(), source.assessedAt(), source.committedAt(), status, riskLevel, outcomes, references);
    }
}
