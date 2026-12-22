package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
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

import static com.frauddetection.scoring.orchestration.runtime.MultiEngineRiskAssessmentPolicy.AssessmentCategory;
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
            ("{\"event\":\"event-a\",\"population\":\"population-1\",\"cohort\":\"cohort-1\","
                    + "\"observations\":[\"LOW\",\"MEDIUM\",\"HIGH\"]}").getBytes(StandardCharsets.UTF_8));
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

        for (AssessmentCategory elevatedCategory : List.of(
                AssessmentCategory.VELOCITY_RAPID_BURST,
                AssessmentCategory.DEVICE_SWITCH_OBSERVED,
                AssessmentCategory.MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW)) {
            String engineId = elevatedCategory.engineId();
            List<SupplementalOutcome> changedEvidence = withCategory(lowEvidence, engineId, elevatedCategory);

            Result elevated = assess(baseline, event, changedEvidence);

            assertThat(elevated.status()).isEqualTo(AssessmentStatus.DEGRADED);
            assertThat(elevated.riskLevel()).isEqualTo(RiskLevel.CRITICAL);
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

        Result rulesUnchanged = assess(rulesLow, mlSelectedEvent, ownerOutcomes(Map.of()));
        Result rulesElevated = assess(rulesHigh, mlSelectedEvent, ownerOutcomes(Map.of()));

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
        assertThat(first.eligibleEvidenceReferences()).hasSize(3).doesNotHaveDuplicates();
        assertThat(first.engineAttributions()).allSatisfy(attribution -> {
            if (attribution.evidenceReference() != null) {
                assertThat(attribution.evidenceReference()).matches("[0-9a-f]{64}");
                assertThat(attribution.evidenceAvailableAt()).isNotNull();
                assertThat(attribution.evidenceObservedAt()).isNotNull();
                assertThat(attribution.evaluatedAt()).isNotNull();
            }
        });
    }

    @Test
    void duplicateSignalsAreCountedOnceAndConflictingCorrelatedEvidenceDeniesAssessment() throws Exception {
        List<SupplementalOutcome> outcomes = ownerOutcomes(Map.of(
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, AssessmentCategory.DEVICE_SWITCH_OBSERVED,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                AssessmentCategory.MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW));
        SupplementalOutcome device = outcome(outcomes, FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        SupplementalOutcome merchant = outcome(outcomes, FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID);
        EvidenceSignal sameProof = signal(AssessmentCategory.MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW,
                evidenceReference("shared-proof"), "shared-group", false);
        List<SupplementalOutcome> duplicate = replace(replace(outcomes,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(device.engineId(), OutcomeStatus.EVALUATED, device.capability(),
                        signal(AssessmentCategory.DEVICE_SWITCH_OBSERVED,
                                evidenceReference("shared-proof"), "shared-group", false))),
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(merchant.engineId(), OutcomeStatus.EVALUATED, merchant.capability(), sameProof));

        TransactionScoredEvent duplicateEvent = event(false);
        Result deduplicated = assess(
                baseline(duplicateEvent, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW), duplicateEvent, duplicate);
        assertThat(deduplicated.engineAttributions()).extracting(MultiEngineRiskAssessmentPolicy.EngineAttribution::useReason)
                .contains(UseReason.DUPLICATE_EVIDENCE);
        assertThat(deduplicated.eligibleEvidenceReferences()).contains(evidenceReference("shared-proof"));
        assertThat(deduplicated.eligibleEvidenceReferences().stream()
                .filter(evidenceReference("shared-proof")::equals)).hasSize(1);

        List<SupplementalOutcome> conflict = replace(duplicate,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                new SupplementalOutcome(merchant.engineId(), OutcomeStatus.EVALUATED, merchant.capability(),
                        signal(AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW,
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
                device.capability(), signal(AssessmentCategory.DEVICE_SWITCH_OBSERVED,
                        evidenceReference("late-device"), "device-group", false, NOW.minusSeconds(4))));
        List<SupplementalOutcome> lateEvidence = late;
        assertThatThrownBy(() -> assess(baseline, event, lateEvidence))
                .hasMessage("ASSESSMENT_SUPPLEMENTAL_BINDING_INVALID");

        List<SupplementalOutcome> velocityLate = ownerOutcomes(Map.of());
        SupplementalOutcome velocity = outcome(velocityLate, FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        velocityLate = replace(velocityLate, velocity.engineId(), new SupplementalOutcome(velocity.engineId(),
                OutcomeStatus.EVALUATED, velocity.capability(),
                signal(AssessmentCategory.VELOCITY_RAPID_BURST, evidenceReference("late-velocity"),
                        "velocity-group", true, NOW.minusSeconds(20))));
        List<SupplementalOutcome> lateVelocityEvidence = velocityLate;
        assertThatThrownBy(() -> assess(baseline, event, lateVelocityEvidence))
                .hasMessage("ASSESSMENT_SUPPLEMENTAL_BINDING_INVALID");

        List<SupplementalOutcome> expiredOutcomes = ownerOutcomes(Map.of());
        assertThatThrownBy(() -> policy.assess(MultiEngineRiskAssessmentPolicy.verifiedInput(
                baseline, event, POLICY_ID, POLICY_REVISION, CUTOFF, NOW.plusSeconds(90), expiredOutcomes)))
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
    void unsupportedGraphAbsenceMappingIsRejectedInsteadOfInventingAnOrdinal() throws Exception {
        String graphId = FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID;
        Map<String, Integer> unsupportedMapping = Map.of(
                AssessmentCategory.GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED.name(), 4,
                "GRAPH_SHARED_DEVICE_OCCURRENCES_NOT_OBSERVED", 0);
        EngineActivationPlan graphPlan = plan(graphId);
        VerifiedActivationCapability graphCapability =
                ActivationAuthorityVerifierTest.verifiedLocalCapability(graphPlan, unsupportedMapping);
        List<SupplementalOutcome> outcomes = replace(ownerOutcomes(Map.of()), graphId,
                new SupplementalOutcome(graphId, OutcomeStatus.EVALUATED, graphCapability,
                        signal(AssessmentCategory.GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED,
                                evidenceReference("graph-positive"), "graph-group", false)));
        TransactionScoredEvent event = event(false);

        assertThatThrownBy(() -> assess(baseline(event, ScoringMode.COMPARE, RiskLevel.LOW, RiskLevel.LOW),
                event, outcomes))
                .hasMessage("ASSESSMENT_GRAPH_COMPLETE_NEGATIVE_CATEGORY_UNSUPPORTED");
    }

    private static Result assess(
            PrivateBaselineEvaluationRecord baseline,
            TransactionScoredEvent event,
            List<SupplementalOutcome> outcomes
    ) {
        return new MultiEngineRiskAssessmentPolicy().assess(MultiEngineRiskAssessmentPolicy.verifiedInput(
                baseline, event, POLICY_ID, POLICY_REVISION, CUTOFF, NOW, outcomes));
    }

    private static List<SupplementalOutcome> ownerOutcomes(Map<String, AssessmentCategory> overrides) throws Exception {
        List<SupplementalOutcome> outcomes = new ArrayList<>();
        for (String engineId : List.of(
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID)) {
            Map<String, Integer> mapping = mappingFor(engineId);
            EngineActivationPlan plan = plan(engineId);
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

    private static EngineActivationPlan plan(String engineId) {
        var definition = FraudEngineIdentityContract.engineDefinitionFor(engineId).orElseThrow();
        EngineActivationPlan.Scope scope = new EngineActivationPlan.Scope(
                "institution-a", "source-a", "epoch-1", EngineActivationPlan.Environment.LOCAL_SIMULATION);
        EngineActivationPlan.PolicyEvidence evidence = new EngineActivationPlan.PolicyEvidence(
                POLICY_ID, POLICY_REVISION, "fixture-evaluator", "r1", "snapshot-1", "population-1", "cohort-1",
                "ordinal-method-v1", "quality-report-1");
        Instant evidenceAvailableAt = FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId)
                ? NOW.minusSeconds(60) : NOW.minusSeconds(20);
        return new EngineActivationPlan(
                engineId, definition.engineType(), scope, definition.executionPhase(), definition.informationTimeBasis(),
                new EngineActivationPlan.EngineIdentity("build-1", "artifact-" + engineId, "features-v1"),
                new EngineActivationPlan.OccurrenceBinding(SOURCE_EVENT_ID, RECEIPT_ID, SOURCE_COMMITMENT, "initial"),
                evidence, "approval-" + engineId, NOW.minusSeconds(30), NOW.plusSeconds(90),
                new EngineActivationPlan.EvidenceWindow(evidenceAvailableAt, CUTOFF, Duration.ofMinutes(5)),
                java.util.Set.of(FraudEngineIdentityContract.PermittedInfluence.DIAGNOSTIC_OUTPUT,
                        FraudEngineIdentityContract.PermittedInfluence.LATER_RISK_ASSESSMENT),
                FraudEngineIdentityContract.ContributionMethod.CATEGORICAL_EVIDENCE,
                new EngineActivationPlan.ResourceRequirements(Duration.ofSeconds(2), Duration.ofMillis(500), 1, 1));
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
            return Map.of(AssessmentCategory.MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW.name(), 4,
                    AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW.name(), 0);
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
            return AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW;
        }
        throw new IllegalArgumentException("no supported local category for engine " + engineId);
    }

    private static EvidenceSignal signal(
            AssessmentCategory category,
            String evidenceReference,
            String groupReference,
            boolean preScore
    ) {
        return signal(category, evidenceReference, groupReference, preScore,
                preScore ? NOW.minusSeconds(31) : NOW.minusSeconds(10));
    }

    private static EvidenceSignal signal(
            AssessmentCategory category,
            String evidenceReference,
            String groupReference,
            boolean preScore,
            Instant evaluatedAt
    ) {
        Instant availableAt = preScore ? NOW.minusSeconds(60) : NOW.minusSeconds(20);
        Instant observedAt = preScore ? NOW.minusSeconds(40) : NOW.minusSeconds(15);
        return new EvidenceSignal(category, evidenceReference, groupReference,
                "fixture-source", SOURCE_EVENT_ID, SOURCE_COMMITMENT, availableAt, observedAt, evaluatedAt);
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
        SourceScope sourceScope = ActivationAuthorityVerifierTest.localFixtureSourceScope(plan(
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID));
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
                PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED, NOW.minusSeconds(31),
                ruleOutput(event, rulesRisk));
        PrivateBaselineEvaluationRecord.EngineEvaluation ml = new PrivateBaselineEvaluationRecord.EngineEvaluation(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, FraudEngineType.ML_MODEL, mode, mlPurpose,
                "ml-implementation-v1", SNAPSHOT_COMMITMENT,
                PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED, NOW.minusSeconds(31),
                "ML".equals(event.scoringStrategy()) ? selected : mlOutput(event, mlRisk));
        return PrivateBaselineEvaluationRecord.capture(
                "initial", lineage, event, SNAPSHOT_COMMITMENT, NOW.minusSeconds(28), mode,
                selectedEngine, selected, List.of(rules, ml));
    }

    private static TransactionScoredEvent event(boolean mlSelected) {
        TransactionScoredEvent base = TransactionFixtures.scoredTransaction()
                .withFraudScore(0.20d)
                .withRiskLevel(RiskLevel.LOW)
                .build();
        Instant createdAt = NOW.minusSeconds(30);
        return new TransactionScoredEvent(
                base.eventId(), base.transactionId(), base.correlationId(), base.customerId(), base.accountId(),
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
