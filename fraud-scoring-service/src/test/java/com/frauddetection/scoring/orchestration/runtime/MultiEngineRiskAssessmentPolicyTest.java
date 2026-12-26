package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.AssessmentCategory;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.source.LaterRiskAssessment;
import com.frauddetection.common.events.source.LaterRiskAssessmentJson;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.common.events.source.SourceSignedInput;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.domain.OccurrenceScoringResultReuse;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecord;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecord.BaselineOutput;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static com.frauddetection.scoring.orchestration.runtime.MultiEngineRiskAssessmentPolicy.AssessmentStatus;
import static com.frauddetection.scoring.orchestration.runtime.MultiEngineRiskAssessmentPolicy.EvidenceSignal;
import static com.frauddetection.scoring.orchestration.runtime.MultiEngineRiskAssessmentPolicy.OutcomeStatus;
import static com.frauddetection.scoring.orchestration.runtime.MultiEngineRiskAssessmentPolicy.Result;
import static com.frauddetection.scoring.orchestration.runtime.MultiEngineRiskAssessmentPolicy.SupplementalOutcome;
import static com.frauddetection.scoring.orchestration.runtime.MultiEngineRiskAssessmentPolicy.UseReason;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MultiEngineRiskAssessmentPolicyTest {
    private static final Instant NOW = ActivationAuthorityVerifierTest.localFixtureNow();
    private static final Instant CUTOFF = NOW.minusSeconds(5);
    private static final String SOURCE_EVENT_ID = "event-a";
    private static final String SOURCE_COMMITMENT = SourceSignedInput.payloadCommitment(
            "{\"event\":\"event-a\",\"amount\":42.50,\"currency\":\"PLN\"}"
                    .getBytes(StandardCharsets.UTF_8));
    private static final String RECEIPT_ID = ActivationAuthorityVerifierTest.localFixtureReceiptId();
    private static final String SNAPSHOT_COMMITMENT = "a".repeat(64);
    private static final String POLICY_ID = "local-policy";
    private static final String POLICY_REVISION = "r1";

    private final MultiEngineRiskAssessmentPolicy policy = new MultiEngineRiskAssessmentPolicy();

    @Test
    void eachSupportedEngineCanChangeADegradedLocalAssessmentUnderTheSameSignedPolicy() throws Exception {
        List<SupplementalOutcome> lowEvidence = ownerOutcomes(Map.of());
        TransactionScoredEvent event = event(false);
        PrivateBaselineEvaluationRecord baseline = baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW);

        Result unchanged = assess(baseline, event, lowEvidence);
        assertThat(unchanged.status()).isEqualTo(AssessmentStatus.DEGRADED);
        assertThat(unchanged.riskLevel()).isEqualTo(RiskLevel.LOW);
        LaterRiskAssessment converted = unchanged.toLaterRiskAssessment(NOW.plusSeconds(11));
        assertThat(LaterRiskAssessmentJson.decode(LaterRiskAssessmentJson.encode(converted))).isEqualTo(converted);
        assertThat(converted.sourceScopeCommitment()).matches("[0-9a-f]{64}");
        assertThat(converted.engineOutcomes()).filteredOn(outcome -> outcome.engineId().equals(
                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID))
                .singleElement().satisfies(outcome -> {
                    assertThat(outcome.evidenceReference()).matches("[0-9a-f]{64}");
                    assertThat(outcome.correlationGroupDigest()).matches("[0-9a-f]{64}");
                    assertThat(outcome.evaluationStartedAt()).isBefore(outcome.evaluatedAt());
                });

        for (AssessmentCategory elevatedCategory : List.of(
                AssessmentCategory.VELOCITY_RAPID_BURST,
                AssessmentCategory.DEVICE_SWITCH_OBSERVED,
                AssessmentCategory.MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE)) {
            String engineId = elevatedCategory.engineId();
            List<SupplementalOutcome> changedEvidence = withCategory(lowEvidence, engineId, elevatedCategory);

            Result elevated = assess(baseline, event, changedEvidence);

            assertThat(elevated.status()).isEqualTo(AssessmentStatus.DEGRADED);
            assertThat(elevated.riskLevel()).isEqualTo(elevatedCategory.engineId().equals(
                    FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID) ? RiskLevel.MEDIUM : RiskLevel.CRITICAL);
            assertThat(attribution(elevated, engineId).changedAssessment()).isTrue();
            assertThat(attribution(elevated, engineId).observedClassification()).isEqualTo(elevatedCategory.name());
            assertThat(attribution(elevated, engineId).engineIdentityDigest()).matches("[0-9a-f]{64}");
            assertThat(elevated.policyBinding()).isEqualTo(unchanged.policyBinding());
            assertThat(elevated.inputBinding()).isNotEqualTo(unchanged.inputBinding());
            assertThat(elevated.originalEventFingerprint()).isEqualTo(unchanged.originalEventFingerprint());
        }
    }

    @Test
    void bothStoredBaselineEvaluationsCanChangeLaterRiskWithoutChangingPublishedEvent() throws Exception {
        TransactionScoredEvent mlSelectedEvent = event(true);
        PrivateBaselineEvaluationRecord rulesLow = baseline(
                mlSelectedEvent, ScoringMode.ML, RiskLevel.LOW, RiskLevel.LOW);
        PrivateBaselineEvaluationRecord rulesHigh = baseline(
                mlSelectedEvent, ScoringMode.ML, RiskLevel.CRITICAL, RiskLevel.LOW);

        Result rulesUnchanged = assess(rulesLow, mlSelectedEvent, ownerOutcomes(Map.of(), mlSelectedEvent));
        Result rulesElevated = assess(rulesHigh, mlSelectedEvent, ownerOutcomes(Map.of(), mlSelectedEvent));

        assertThat(rulesUnchanged.riskLevel()).isEqualTo(RiskLevel.LOW);
        assertThat(rulesElevated.riskLevel()).isEqualTo(RiskLevel.CRITICAL);
        assertThat(attribution(rulesElevated, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID).changedAssessment())
                .isTrue();
        assertThat(rulesElevated.originalEventFingerprint()).isEqualTo(rulesUnchanged.originalEventFingerprint());

        TransactionScoredEvent rulesSelectedEvent = event(false);
        PrivateBaselineEvaluationRecord mlLow = baseline(
                rulesSelectedEvent, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW);
        PrivateBaselineEvaluationRecord mlHigh = baseline(
                rulesSelectedEvent, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.CRITICAL);

        Result mlUnchanged = assess(mlLow, rulesSelectedEvent, ownerOutcomes(Map.of()));
        Result mlElevated = assess(mlHigh, rulesSelectedEvent, ownerOutcomes(Map.of()));

        assertThat(mlUnchanged.riskLevel()).isEqualTo(RiskLevel.LOW);
        assertThat(mlElevated.riskLevel()).isEqualTo(RiskLevel.CRITICAL);
        assertThat(attribution(mlElevated, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID).changedAssessment())
                .isTrue();
        assertThat(mlElevated.originalEventFingerprint()).isEqualTo(mlUnchanged.originalEventFingerprint());
    }

    @Test
    void aggregateRejectsActivationBoundToDifferentTransactionSourceOccurrence() throws Exception {
        TransactionScoredEvent event = event(false);
        SourceScope tamperedSource = new SourceScope(
                "other-transaction-issuer", "institution-a", "source-a", "epoch-1", "other-key-version",
                SOURCE_EVENT_ID, NOW.minusSeconds(60),
                com.frauddetection.common.events.source.SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION,
                com.frauddetection.common.events.source.SourcePurpose.TRANSACTION_INGRESS_AUDIENCE,
                SOURCE_COMMITMENT);
        PrivateBaselineEvaluationRecord tamperedBaseline = baseline(
                event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW, tamperedSource);

        assertThatThrownBy(() -> assess(tamperedBaseline, event, ownerOutcomes(Map.of())))
                .hasMessage("ASSESSMENT_SUPPLEMENTAL_SOURCE_BINDING_INVALID");
    }

    @Test
    void merchantNoveltyCannotContributeAndSignedActivityComparisonHasOnlyModerateInfluence() throws Exception {
        List<SupplementalOutcome> outcomes = ownerOutcomes(Map.of());
        TransactionScoredEvent event = event(false);
        PrivateBaselineEvaluationRecord baseline = baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW);
        String merchantId = FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID;

        for (AssessmentCategory neutral : List.of(AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW,
                AssessmentCategory.MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW,
                AssessmentCategory.MERCHANT_RECENT_ACTIVITY_NOT_ABOVE_BASELINE)) {
            Result neutralAssessment = assess(baseline, event, withCategory(outcomes, merchantId, neutral));
            assertThat(neutralAssessment.riskLevel()).isEqualTo(RiskLevel.LOW);
            assertThat(attribution(neutralAssessment, merchantId).useReason()).isEqualTo(UseReason.AUTHORIZED_NO_ELEVATION);
            assertThat(attribution(neutralAssessment, merchantId).changedAssessment()).isFalse();
        }

        List<SupplementalOutcome> elevatedActivity = withCategory(outcomes, merchantId,
                AssessmentCategory.MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE);
        Result assessment = assess(baseline, event, elevatedActivity);
        assertThat(assessment.status()).isEqualTo(AssessmentStatus.DEGRADED);
        assertThat(assessment.riskLevel()).isEqualTo(RiskLevel.MEDIUM);
        assertThat(attribution(assessment, merchantId).observedClassification())
                .isEqualTo(AssessmentCategory.MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE.name());

        Result noElevation = assess(baseline, event, withCategory(outcomes, merchantId,
                AssessmentCategory.MERCHANT_RECENT_ACTIVITY_NOT_ABOVE_BASELINE));
        assertThat(noElevation.status()).isEqualTo(AssessmentStatus.DEGRADED);
        assertThat(noElevation.riskLevel()).isEqualTo(RiskLevel.LOW);
        assertThat(attribution(noElevation, merchantId).useReason()).isEqualTo(UseReason.AUTHORIZED_NO_ELEVATION);
    }

    @Test
    void neutralOnlyMerchantPolicyCanProduceAnExplicitNoElevationOutcome() throws Exception {
        String merchantId = FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID;
        AssessmentCategory neutralCategory = AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW;
        TransactionScoredEvent event = event(false);
        PrivateBaselineEvaluationRecord baseline = baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW);
        EngineActivationPlan merchantPlan = plan(merchantId, event);
        VerifiedActivationCapability capability = ActivationAuthorityVerifierTest.verifiedLocalCapability(
                merchantPlan, Map.of(neutralCategory.name(), 0));
        List<SupplementalOutcome> outcomes = replace(ownerOutcomes(Map.of(), event), merchantId,
                new SupplementalOutcome(merchantId, OutcomeStatus.EVALUATED, capability,
                        signal(neutralCategory, evidenceReference("merchant-neutral-only"), "merchant-neutral-group", false)));

        Result result = assess(baseline, event, outcomes);

        assertThat(result.status()).isEqualTo(AssessmentStatus.DEGRADED);
        assertThat(result.riskLevel()).isEqualTo(RiskLevel.LOW);
        assertThat(attribution(result, merchantId).useReason()).isEqualTo(UseReason.AUTHORIZED_NO_ELEVATION);
        assertThat(attribution(result, merchantId).changedAssessment()).isFalse();
    }

    @Test
    void identicalReplayIsDeterministicAndKeepsBoundedPerEngineAttribution() throws Exception {
        TransactionScoredEvent event = event(false);
        PrivateBaselineEvaluationRecord baseline = baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW);
        List<SupplementalOutcome> outcomes = ownerOutcomes(Map.of(
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, AssessmentCategory.DEVICE_SWITCH_OBSERVED));

        Result first = assess(baseline, event, outcomes);
        Result replay = assess(baseline, event, outcomes);

        assertThat(replay).isEqualTo(first);
        assertThat(first.engineAttributions()).extracting(MultiEngineRiskAssessmentPolicy.EngineAttribution::engineId)
                .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
        assertThat(first.eligibleEvidenceReferences()).hasSize(5).doesNotHaveDuplicates();
        assertThat(first.engineAttributions()).allSatisfy(attribution -> {
            if (attribution.evidenceReference() != null) {
                assertThat(attribution.evidenceReference()).matches("[0-9a-f]{64}");
                assertThat(attribution.evidenceAvailableAt()).isNotNull();
                assertThat(attribution.evidenceObservedAt()).isNotNull();
                assertThat(attribution.evaluationStartedAt()).isNotNull();
                assertThat(attribution.evaluatedAt()).isNotNull();
            }
        });
    }

    @Test
    void duplicateSignalsAreCountedOnceAndConflictingCorrelatedEvidenceDeniesAssessment() throws Exception {
        List<SupplementalOutcome> outcomes = ownerOutcomes(Map.of(
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, AssessmentCategory.VELOCITY_RAPID_BURST,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, AssessmentCategory.DEVICE_SWITCH_OBSERVED));
        SupplementalOutcome device = outcome(outcomes, FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        SupplementalOutcome velocity = outcome(outcomes, FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        List<SupplementalOutcome> duplicate = replace(replace(outcomes,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(device.engineId(), OutcomeStatus.EVALUATED, device.capability(),
                        signal(AssessmentCategory.DEVICE_SWITCH_OBSERVED,
                                evidenceReference("shared-proof"), "shared-group", false))),
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(velocity.engineId(), OutcomeStatus.EVALUATED, velocity.capability(),
                        signal(AssessmentCategory.VELOCITY_RAPID_BURST,
                                evidenceReference("shared-proof"), "shared-group", true)));

        TransactionScoredEvent duplicateEvent = event(false);
        Result deduplicated = assess(
                baseline(duplicateEvent, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW), duplicateEvent, duplicate);
        assertThat(deduplicated.engineAttributions()).extracting(MultiEngineRiskAssessmentPolicy.EngineAttribution::useReason)
                .contains(UseReason.DUPLICATE_EVIDENCE);
        assertThat(deduplicated.eligibleEvidenceReferences()).contains(evidenceReference("shared-proof"));
        assertThat(deduplicated.eligibleEvidenceReferences().stream()
                .filter(evidenceReference("shared-proof")::equals)).hasSize(1);

        List<SupplementalOutcome> conflict = replace(duplicate,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(device.engineId(), OutcomeStatus.EVALUATED, device.capability(),
                        signal(AssessmentCategory.DEVICE_NOVELTY_SEEN_IN_WINDOW,
                                evidenceReference("another-proof"), "shared-group", false)));
        TransactionScoredEvent event = event(false);
        Result conflicted = assess(baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW), event, conflict);

        assertThat(conflicted.status()).isEqualTo(AssessmentStatus.CONFLICTED);
        assertThat(conflicted.riskLevel()).isNull();
    }

    @Test
    void missingLateExpiredAndRevokedEvidenceNeverFallsBackToLowRisk() throws Exception {
        TransactionScoredEvent event = event(false);
        PrivateBaselineEvaluationRecord baseline = baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW);

        assertThatThrownBy(() -> assess(baseline, changedRisk(event), ownerOutcomes(Map.of())))
                .hasMessage("ASSESSMENT_ORIGINAL_OCCURRENCE_BINDING_INVALID");

        List<SupplementalOutcome> unavailable = replace(ownerOutcomes(Map.of()),
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                        OutcomeStatus.UNAVAILABLE, null, null));
        Result missing = assess(baseline, event, unavailable);
        assertThat(missing.status()).isEqualTo(AssessmentStatus.INSUFFICIENT_EVIDENCE);
        assertThat(missing.riskLevel()).isNull();

        List<SupplementalOutcome> late = ownerOutcomes(Map.of());
        SupplementalOutcome device = outcome(late, FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        late = replace(late, device.engineId(), new SupplementalOutcome(device.engineId(), OutcomeStatus.EVALUATED,
                device.capability(), new EvidenceSignal(AssessmentCategory.DEVICE_SWITCH_OBSERVED,
                        evidenceReference("late-device"), "device-group", "fixture-transaction-source", SOURCE_EVENT_ID,
                        SOURCE_COMMITMENT, NOW.minusSeconds(20), NOW.minusSeconds(4), NOW.plusSeconds(1), NOW.plusSeconds(2))));
        List<SupplementalOutcome> lateEvidence = late;
        assertThatThrownBy(() -> assess(baseline, event, lateEvidence))
                .hasMessage("ASSESSMENT_SUPPLEMENTAL_BINDING_INVALID");

        List<SupplementalOutcome> velocityLate = ownerOutcomes(Map.of());
        SupplementalOutcome velocity = outcome(velocityLate, FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        velocityLate = replace(velocityLate, velocity.engineId(), new SupplementalOutcome(velocity.engineId(),
                OutcomeStatus.EVALUATED, velocity.capability(),
                signal(AssessmentCategory.VELOCITY_RAPID_BURST, evidenceReference("late-velocity"),
                        "velocity-group", true)));
        Result postPublicationVelocity = assess(baseline, event, velocityLate);
        assertThat(attribution(postPublicationVelocity, velocity.engineId()).evaluationStartedAt())
                .isAfter(event.createdAt());
        assertThat(attribution(postPublicationVelocity, velocity.engineId()).evaluatedAt()).isAfter(CUTOFF);
        LaterRiskAssessment velocityAssessment = postPublicationVelocity.toLaterRiskAssessment(NOW.plusSeconds(11));
        assertThat(LaterRiskAssessmentJson.decode(LaterRiskAssessmentJson.encode(velocityAssessment)))
                .isEqualTo(velocityAssessment);
        assertThat(velocityAssessment.engineOutcomes()).filteredOn(outcome -> outcome.engineId().equals(velocity.engineId()))
                .singleElement().satisfies(outcome -> {
                    assertThat(outcome.evidenceAvailableAt()).isBefore(velocityAssessment.inputCutoffAt());
                    assertThat(outcome.evaluationStartedAt()).isAfter(velocityAssessment.scoredCreatedAt());
                    assertThat(outcome.evaluatedAt()).isAfter(velocityAssessment.cutoffAt());
                });

        List<SupplementalOutcome> futureVelocity = ownerOutcomes(Map.of());
        SupplementalOutcome future = outcome(futureVelocity, FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        Instant futureAvailableAt = event.createdAt().plusSeconds(1);
        EngineActivationPlan futurePlan = plan(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, futureAvailableAt);
        VerifiedActivationCapability futureCapability = ActivationAuthorityVerifierTest.verifiedLocalCapability(
                futurePlan, mappingFor(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID));
        EvidenceSignal futureSnapshot = new EvidenceSignal(AssessmentCategory.VELOCITY_RAPID_BURST,
                evidenceReference("future-velocity"), "velocity-future", "fixture-transaction-source", SOURCE_EVENT_ID,
                SOURCE_COMMITMENT, futureAvailableAt, event.transactionTimestamp(),
                NOW.plusSeconds(1), NOW.plusSeconds(2));
        futureVelocity = replace(futureVelocity, future.engineId(), new SupplementalOutcome(future.engineId(),
                OutcomeStatus.EVALUATED, futureCapability, futureSnapshot));
        List<SupplementalOutcome> futureEvidence = futureVelocity;
        assertThatThrownBy(() -> assess(baseline, event, futureEvidence))
                .hasMessage("ASSESSMENT_SUPPLEMENTAL_BINDING_INVALID");

        List<SupplementalOutcome> expiredOutcomes = ownerOutcomes(Map.of());
        assertThatThrownBy(() -> policy.assess(MultiEngineRiskAssessmentPolicy.verifiedInput(
                baseline, event, POLICY_ID, POLICY_REVISION, CUTOFF, NOW.plusSeconds(90),
                evidenceReference("handoff-digest"), expiredOutcomes)))
                .hasMessage("ASSESSMENT_SUPPLEMENTAL_BINDING_INVALID");

        EngineActivationPlan devicePlan = plan(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        Map<String, Integer> deviceMapping = mappingFor(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        ActivationAuthorityVerifierTest.RevocableCapability revoked =
                ActivationAuthorityVerifierTest.revocableLocalCapability(devicePlan, deviceMapping);
        revoked.revoke();
        List<SupplementalOutcome> revokedOutcomes = replace(ownerOutcomes(Map.of()),
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, OutcomeStatus.EVALUATED,
                        revoked.capability(), signal(AssessmentCategory.DEVICE_NOVELTY_SEEN_IN_WINDOW,
                                evidenceReference("revoked-device"), "device-group", false)));
        assertThatThrownBy(() -> assess(baseline, event, revokedOutcomes))
                .hasMessage("ASSESSMENT_SUPPLEMENTAL_BINDING_INVALID");
    }

    @Test
    void graphAssociationHasNoEffectAndOnlyCorroboratedPatternMayRefineItsSharedWitnessGroup() throws Exception {
        String graphId = FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID;
        String sharedWitnessGroup = evidenceReference("one-owner-verified-device-witness");
        Map<String, Integer> graphMapping = Map.of(
                AssessmentCategory.GRAPH_SHARED_DEVICE_ASSOCIATION_OBSERVED.name(), 0,
                AssessmentCategory.GRAPH_SHARED_DEVICE_WITH_INDEPENDENT_PRIOR_FRAUD_CORROBORATION.name(), 2);
        EngineActivationPlan graphPlan = plan(graphId);
        VerifiedActivationCapability graphCapability =
                ActivationAuthorityVerifierTest.verifiedLocalCapability(graphPlan, graphMapping);
        TransactionScoredEvent event = event(false);
        PrivateBaselineEvaluationRecord baseline = baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW);

        List<SupplementalOutcome> associationOnly = withGraphEvidence(ownerOutcomes(Map.of()), graphId,
                graphCapability, AssessmentCategory.GRAPH_SHARED_DEVICE_ASSOCIATION_OBSERVED, sharedWitnessGroup);
        Result noElevation = assess(baseline, event, associationOnly);
        assertThat(noElevation.riskLevel()).isEqualTo(RiskLevel.LOW);
        assertThat(attribution(noElevation, graphId).useReason()).isEqualTo(UseReason.CORRELATED_NO_ADDITIONAL_EFFECT);
        assertThat(attribution(noElevation, graphId).changedAssessment()).isFalse();

        List<SupplementalOutcome> corroborated = withGraphEvidence(ownerOutcomes(Map.of()), graphId,
                graphCapability, AssessmentCategory.GRAPH_SHARED_DEVICE_WITH_INDEPENDENT_PRIOR_FRAUD_CORROBORATION,
                sharedWitnessGroup);
        Result elevated = assess(baseline, event, corroborated);
        assertThat(elevated.riskLevel()).isEqualTo(RiskLevel.MEDIUM);
        assertThat(attribution(elevated, graphId).useReason()).isEqualTo(UseReason.POLICY_CONTRIBUTION);
        assertThat(attribution(elevated, graphId).riskBefore()).isEqualTo(RiskLevel.LOW);
        assertThat(attribution(elevated, graphId).riskAfter()).isEqualTo(RiskLevel.MEDIUM);
        assertThat(attribution(elevated, graphId).changedAssessment()).isTrue();
        assertThat(attribution(elevated, FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID).changedAssessment())
                .isFalse();
        assertThat(attribution(elevated, graphId).correlationGroupDigest())
                .isEqualTo(attribution(elevated, FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID).correlationGroupDigest());

        Map<String, Integer> inventedAbsence = Map.of(
                AssessmentCategory.GRAPH_SHARED_DEVICE_ASSOCIATION_OBSERVED.name(), 0,
                "GRAPH_SHARED_DEVICE_ABSENCE_VERIFIED", 2);
        assertThatThrownBy(() -> ActivationAuthorityVerifierTest.verifiedLocalCapability(graphPlan, inventedAbsence))
                .hasMessageContaining("AUTHORITY_EVIDENCE_INVALID");
    }

    @Test
    void verifiedDevelopmentOriginUsesAuthorizedCategoricalSemantics() throws Exception {
        TransactionScoredEvent event = event(false);
        EngineActivationPlan sourcePlan = plan(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        SourceScope realScope = ActivationAuthorityVerifierTest.realScopeFixtureSourceScope(sourcePlan);
        PrivateBaselineEvaluationRecord baseline = baseline(event, ScoringMode.COMPARE,
                RiskLevel.LOW, RiskLevel.LOW, realScope);

        Result result = assess(baseline, event, realOriginOutcomes());

        assertThat(result.status()).isEqualTo(AssessmentStatus.DEGRADED);
        assertThat(result.riskLevel()).isEqualTo(RiskLevel.LOW);
        assertThat(result.policyBinding()).matches("[0-9a-f]{64}");
        assertThat(result.inputBinding()).matches("[0-9a-f]{64}");
    }

    private static List<SupplementalOutcome> withGraphEvidence(
            List<SupplementalOutcome> original,
            String graphId,
            VerifiedActivationCapability capability,
            AssessmentCategory category,
            String sharedWitnessGroup
    ) {
        List<SupplementalOutcome> outcomes = withCategory(original,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                AssessmentCategory.DEVICE_NOVELTY_SEEN_IN_WINDOW);
        SupplementalOutcome device = outcome(outcomes, FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        EvidenceSignal deviceEvidence = new EvidenceSignal(device.evidence().category(), device.evidence().evidenceReference(),
                sharedWitnessGroup, device.evidence().sourceIssuer(), device.evidence().sourceEventId(),
                device.evidence().sourceCommitment(), device.evidence().availableAt(), device.evidence().observedAt(),
                device.evidence().evaluationStartedAt(), device.evidence().evaluatedAt());
        outcomes = replace(outcomes, device.engineId(), new SupplementalOutcome(device.engineId(),
                device.status(), device.capability(), deviceEvidence));
        EvidenceSignal graphEvidence = signal(category, evidenceReference("graph-" + category.name()),
                sharedWitnessGroup, false);
        return replace(outcomes, graphId, new SupplementalOutcome(graphId, OutcomeStatus.EVALUATED,
                capability, graphEvidence));
    }

    private static Result assess(
            PrivateBaselineEvaluationRecord baseline,
            TransactionScoredEvent event,
            List<SupplementalOutcome> outcomes
    ) {
        return new MultiEngineRiskAssessmentPolicy().assess(MultiEngineRiskAssessmentPolicy.verifiedInput(
                baseline, event, POLICY_ID, POLICY_REVISION, CUTOFF, NOW.plusSeconds(10),
                evidenceReference("handoff-digest"), outcomes));
    }

    private static List<SupplementalOutcome> ownerOutcomes(Map<String, AssessmentCategory> overrides) throws Exception {
        return ownerOutcomes(overrides, event(false));
    }

    private static List<SupplementalOutcome> ownerOutcomes(
            Map<String, AssessmentCategory> overrides, TransactionScoredEvent event
    ) throws Exception {
        List<SupplementalOutcome> outcomes = new ArrayList<>();
        for (String engineId : List.of(
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID)) {
            Map<String, Integer> mapping = mappingFor(engineId);
            EngineActivationPlan plan = plan(engineId, event);
            VerifiedActivationCapability capability =
                    ActivationAuthorityVerifierTest.verifiedLocalCapability(plan, mapping);
            AssessmentCategory category = overrides.getOrDefault(engineId, noElevationCategory(engineId));
            outcomes.add(new SupplementalOutcome(engineId, OutcomeStatus.EVALUATED, capability,
                    signal(category, evidenceReference("signal-" + engineId), "group-" + engineId,
                            engineId.equals(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID))));
        }
        outcomes.add(new SupplementalOutcome(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID,
                OutcomeStatus.NOT_REGISTERED, null, null));
        return List.copyOf(outcomes);
    }

    private static List<SupplementalOutcome> realOriginOutcomes() throws Exception {
        return realOriginOutcomes(event(false));
    }

    private static List<SupplementalOutcome> realOriginOutcomes(TransactionScoredEvent event) throws Exception {
        List<SupplementalOutcome> outcomes = new ArrayList<>();
        for (String engineId : List.of(
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID)) {
            AssessmentCategory category = noElevationCategory(engineId);
            EngineActivationPlan plan = plan(engineId, event);
            VerifiedActivationCapability capability = ActivationAuthorityVerifierTest
                    .verifiedRealScopeFixtureCapability(plan, mappingFor(engineId));
            outcomes.add(new SupplementalOutcome(engineId, OutcomeStatus.EVALUATED, capability,
                    signal(category, evidenceReference("real-scope-" + engineId), "group-" + engineId,
                            engineId.equals(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID))));
        }
        outcomes.add(new SupplementalOutcome(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID,
                OutcomeStatus.NOT_REGISTERED, null, null));
        return List.copyOf(outcomes);
    }

    private static EngineActivationPlan plan(String engineId) {
        return plan(engineId, event(false));
    }

    private static EngineActivationPlan plan(String engineId, TransactionScoredEvent event) {
        Instant evidenceAvailableAt = FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId)
                ? NOW.minusSeconds(60) : NOW.minusSeconds(20);
        return plan(engineId, evidenceAvailableAt, event);
    }

    private static EngineActivationPlan plan(String engineId, Instant evidenceAvailableAt) {
        return plan(engineId, evidenceAvailableAt, event(false));
    }

    private static EngineActivationPlan plan(
            String engineId, Instant evidenceAvailableAt, TransactionScoredEvent event
    ) {
        var definition = FraudEngineIdentityContract.engineDefinitionFor(engineId).orElseThrow();
        EngineActivationPlan.Scope scope = new EngineActivationPlan.Scope(
                "institution-a", "source-a", "epoch-1", EngineActivationPlan.Environment.LOCAL_SIMULATION);
        EngineActivationPlan.PolicyEvidence evidence = new EngineActivationPlan.PolicyEvidence(
                POLICY_ID, POLICY_REVISION, "fixture-evaluator", "r1", "snapshot-1", "population-1", "cohort-1",
                "ordinal-method-v1", "quality-report-1");
        return new EngineActivationPlan(
                engineId, definition.engineType(), scope, definition.executionPhase(), definition.informationTimeBasis(),
                new EngineActivationPlan.EngineIdentity("build-1", "artifact-" + engineId, "features-v1"),
                occurrenceBinding(event),
                evidence, "approval-" + engineId, NOW.minusSeconds(30), NOW.plusSeconds(90),
                new EngineActivationPlan.EvidenceWindow(evidenceAvailableAt, CUTOFF, Duration.ofMinutes(5)),
                java.util.Set.of(FraudEngineIdentityContract.PermittedInfluence.DIAGNOSTIC_OUTPUT,
                        FraudEngineIdentityContract.PermittedInfluence.LATER_RISK_ASSESSMENT),
                FraudEngineIdentityContract.ContributionMethod.CATEGORICAL_EVIDENCE,
                new EngineActivationPlan.ResourceRequirements(Duration.ofSeconds(2), Duration.ofMillis(500), 1, 1));
    }

    private static EngineActivationPlan.OccurrenceBinding occurrenceBinding(TransactionScoredEvent event) {
        return new EngineActivationPlan.OccurrenceBinding(transactionSource(), RECEIPT_ID, SOURCE_COMMITMENT,
                SNAPSHOT_COMMITMENT, event.eventId(), event.createdAt(),
                com.frauddetection.common.events.source.SourceScoredOccurrence.fingerprint(event), "initial");
    }

    private static Map<String, Integer> mappingFor(String engineId) {
        if (FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId)) {
            return Map.of(AssessmentCategory.VELOCITY_RAPID_BURST.name(), 4,
                    AssessmentCategory.VELOCITY_HIGH_RATE.name(), 0);
        }
        if (FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId)) {
            return Map.of(AssessmentCategory.DEVICE_SWITCH_OBSERVED.name(), 4,
                    AssessmentCategory.DEVICE_NOVELTY_SEEN_IN_WINDOW.name(), 0);
        }
        if (FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID.equals(engineId)) {
            return Map.of(AssessmentCategory.MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE.name(), 2,
                    AssessmentCategory.MERCHANT_RECENT_ACTIVITY_NOT_ABOVE_BASELINE.name(), 0,
                    AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW.name(), 0,
                    AssessmentCategory.MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW.name(), 0);
        }
        throw new IllegalArgumentException("no supported synthetic mapping for engine " + engineId);
    }

    private static AssessmentCategory noElevationCategory(String engineId) {
        if (FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId)) {
            return AssessmentCategory.VELOCITY_HIGH_RATE;
        }
        if (FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId)) {
            return AssessmentCategory.DEVICE_NOVELTY_SEEN_IN_WINDOW;
        }
        if (FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID.equals(engineId)) {
            return AssessmentCategory.MERCHANT_RECENT_ACTIVITY_NOT_ABOVE_BASELINE;
        }
        throw new IllegalArgumentException("no supported local category for engine " + engineId);
    }

    private static EvidenceSignal signal(
            AssessmentCategory category,
            String evidenceReference,
            String groupReference,
            boolean preScore
    ) {
        Instant availableAt = preScore ? NOW.minusSeconds(60) : NOW.minusSeconds(20);
        Instant observedAt = preScore ? NOW.minusSeconds(40) : NOW.minusSeconds(15);
        return new EvidenceSignal(category, evidenceReference, groupReference,
                "fixture-transaction-source", SOURCE_EVENT_ID, SOURCE_COMMITMENT, availableAt, observedAt,
                NOW.plusSeconds(1), NOW.plusSeconds(2));
    }

    private static List<SupplementalOutcome> withCategory(
            List<SupplementalOutcome> original,
            String engineId,
            AssessmentCategory category
    ) {
        SupplementalOutcome prior = outcome(original, engineId);
        boolean preScore = FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId);
        return replace(original, engineId, new SupplementalOutcome(engineId, OutcomeStatus.EVALUATED,
                prior.capability(), signal(category, prior.evidence().evidenceReference(),
                        prior.evidence().correlationGroupReference(), preScore)));
    }

    private static SupplementalOutcome outcome(List<SupplementalOutcome> outcomes, String engineId) {
        return outcomes.stream().filter(value -> value.engineId().equals(engineId)).findFirst().orElseThrow();
    }

    private static List<SupplementalOutcome> replace(
            List<SupplementalOutcome> outcomes,
            String engineId,
            SupplementalOutcome replacement
    ) {
        return outcomes.stream().map(value -> value.engineId().equals(engineId) ? replacement : value).toList();
    }

    private static PrivateBaselineEvaluationRecord baseline(
            TransactionScoredEvent event,
            ScoringMode mode,
            RiskLevel rulesRisk,
            RiskLevel mlRisk
    ) {
        SourceScope sourceScope = ActivationAuthorityVerifierTest.localFixtureSourceScope(
                plan(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID));
        return baseline(event, mode, rulesRisk, mlRisk, sourceScope);
    }

    private static SourceScope transactionSource() {
        return new SourceScope("fixture-transaction-source", "institution-a", "source-a", "epoch-1",
                "transaction-key-1", SOURCE_EVENT_ID, NOW.minusSeconds(60),
                com.frauddetection.common.events.source.SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION,
                com.frauddetection.common.events.source.SourcePurpose.TRANSACTION_INGRESS_AUDIENCE,
                SOURCE_COMMITMENT);
    }

    private static PrivateBaselineEvaluationRecord baseline(
            TransactionScoredEvent event,
            ScoringMode mode,
            RiskLevel rulesRisk,
            RiskLevel mlRisk,
            SourceScope sourceScope
    ) {
        SourceLineage lineage = mock(SourceLineage.class);
        when(lineage.state()).thenReturn(SourceLineage.State.VERIFIED);
        when(lineage.receiptId()).thenReturn(RECEIPT_ID);
        when(lineage.eventCommitment()).thenReturn(SOURCE_COMMITMENT);
        when(lineage.source()).thenReturn(sourceScope);

        BaselineOutput selected = outputFromEvent(event);
        String selectedEngine = "ML".equals(event.scoringStrategy())
                ? FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID
                : FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID;
        OccurrenceScoringResultReuse.Purpose rulesPurpose = switch (mode) {
            case ML -> OccurrenceScoringResultReuse.Purpose.RULES_FALLBACK;
            case COMPARE -> OccurrenceScoringResultReuse.Purpose.RULES_COMPARISON;
            default -> throw new IllegalArgumentException("baseline fixture requires ML or COMPARE mode");
        };
        OccurrenceScoringResultReuse.Purpose mlPurpose = mode == ScoringMode.ML
                ? OccurrenceScoringResultReuse.Purpose.ML_PRIMARY
                : OccurrenceScoringResultReuse.Purpose.ML_COMPARISON;
        PrivateBaselineEvaluationRecord.EngineEvaluation rules = new PrivateBaselineEvaluationRecord.EngineEvaluation(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID, FraudEngineType.RULES, mode, rulesPurpose,
                "rules-implementation-v1", SNAPSHOT_COMMITMENT,
                PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED, NOW.minusSeconds(32), NOW.minusSeconds(31),
                ruleOutput(event, rulesRisk));
        PrivateBaselineEvaluationRecord.EngineEvaluation ml = new PrivateBaselineEvaluationRecord.EngineEvaluation(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, FraudEngineType.ML_MODEL, mode, mlPurpose,
                "ml-implementation-v1", SNAPSHOT_COMMITMENT,
                PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED, NOW.minusSeconds(32), NOW.minusSeconds(31),
                "ML".equals(event.scoringStrategy()) ? selected : mlOutput(event, mlRisk));
        return PrivateBaselineEvaluationRecord.capture(
                "initial", lineage, event, SNAPSHOT_COMMITMENT, NOW.minusSeconds(35), NOW.minusSeconds(28), mode,
                selectedEngine, selected, List.of(rules, ml));
    }

    private static TransactionScoredEvent event(boolean mlSelected) {
        TransactionScoredEvent base = TransactionFixtures.scoredTransaction()
                .withFraudScore(0.20d)
                .withRiskLevel(RiskLevel.LOW)
                .build();
        Instant createdAt = NOW.minusSeconds(30);
        return new TransactionScoredEvent(
                "scored-event-a", base.transactionId(), base.correlationId(), base.customerId(), base.accountId(),
                createdAt, NOW.minusSeconds(35), base.transactionAmount(), base.merchantInfo(), base.deviceInfo(),
                base.locationInfo(), base.customerContext(), base.fraudScore(), base.riskLevel(),
                mlSelected ? "ML" : "RULE_BASED",
                mlSelected ? "fixture-ml-model" : base.modelName(),
                mlSelected ? "v1" : base.modelVersion(), createdAt, base.reasonCodes(), base.scoreDetails(),
                base.featureSnapshot(), base.alertRecommended(), base.scoringEvidence(), base.engineIntelligence(),
                base.mlPredictionEvidence(), base.mlPredictionEvidenceOmissionReason(), base.analystRecommendation());
    }

    private static TransactionScoredEvent changedRisk(TransactionScoredEvent event) {
        return new TransactionScoredEvent(
                event.eventId(), event.transactionId(), event.correlationId(), event.customerId(), event.accountId(),
                event.createdAt(), event.transactionTimestamp(), event.transactionAmount(), event.merchantInfo(),
                event.deviceInfo(), event.locationInfo(), event.customerContext(), 0.99d, RiskLevel.CRITICAL,
                event.scoringStrategy(), event.modelName(), event.modelVersion(), event.inferenceTimestamp(),
                event.reasonCodes(), event.scoreDetails(), event.featureSnapshot(), event.alertRecommended(),
                event.scoringEvidence(), event.engineIntelligence(), event.mlPredictionEvidence(),
                event.mlPredictionEvidenceOmissionReason(), event.analystRecommendation());
    }

    private static BaselineOutput outputFromEvent(TransactionScoredEvent event) {
        boolean ml = "ML".equals(event.scoringStrategy());
        return new BaselineOutput(event.fraudScore(), event.riskLevel(), event.scoringStrategy(), event.modelName(),
                event.modelVersion(), ml ? "feature-contract-v1" : null, ml ? "b".repeat(64) : null,
                event.inferenceTimestamp(), event.reasonCodes(), event.alertRecommended(), event.scoringEvidence());
    }

    private static BaselineOutput ruleOutput(TransactionScoredEvent event, RiskLevel risk) {
        return new BaselineOutput(0.20d, risk, "RULE_BASED", event.modelName(), event.modelVersion(), null, null,
                NOW.minusSeconds(31), event.reasonCodes(), event.alertRecommended(), event.scoringEvidence());
    }

    private static BaselineOutput mlOutput(TransactionScoredEvent event, RiskLevel risk) {
        return new BaselineOutput(0.50d, risk, "ML", "fixture-ml-model", "v1", "feature-contract-v1", "b".repeat(64),
                NOW.minusSeconds(31), event.reasonCodes(), event.alertRecommended(), event.scoringEvidence());
    }

    private static String evidenceReference(String identity) {
        try {
            return java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(identity.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

    private static MultiEngineRiskAssessmentPolicy.EngineAttribution attribution(Result result, String engineId) {
        return result.engineAttributions().stream().filter(value -> value.engineId().equals(engineId))
                .findFirst().orElseThrow();
    }
}
