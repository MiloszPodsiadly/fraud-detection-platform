package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.ContributionMethod;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.EngineDefinition;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.EngineRole;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.ExecutionPhase;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.InformationTimeBasis;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.PermittedInfluence;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.source.SourcePurpose;
import com.frauddetection.common.events.source.SourceScope;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineActivationPlanResolverTest {
    private static final Instant NOW = Instant.parse("2026-12-21T12:00:00Z");
    private static final EngineActivationPlan.Scope SCOPE = new EngineActivationPlan.Scope(
            "institution-a", "source-a", "epoch-1", EngineActivationPlan.Environment.LOCAL_SIMULATION);
    private static final EngineActivationPlan.OccurrenceBinding OCCURRENCE = new EngineActivationPlan.OccurrenceBinding(
            transactionSource(), "b".repeat(64), "c".repeat(64), "d".repeat(64),
            "scored-event-a", NOW.minusSeconds(30), "a".repeat(64), "initial");
    private final EngineActivationPlanResolver resolver = new EngineActivationPlanResolver(
            new ActivationAuthorityVerifier(ActivationAuthorityTrust.Snapshot::empty));

    @Test
    void canonicalCatalogDefinesSixEngineRolesPhasesAndInformationBases() {
        var catalog = FraudEngineIdentityContract.definition();

        assertThat(catalog.engineOrder()).containsExactly(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID
        );
        assertThat(catalog.comparisonEngineIds()).containsExactly(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID
        );
        assertThat(catalog.requiredScoringExecutionEngineIds())
                .containsExactly(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID);

        for (EngineDefinition definition : catalog.engines()) {
            EngineActivationPlan plan = planFor(definition);
            assertThat(plan.executionPhase()).isEqualTo(definition.executionPhase());
            assertThat(plan.informationTimeBasis()).isEqualTo(definition.informationTimeBasis());
            assertThat(plan.permittedInfluence()).contains(PermittedInfluence.LATER_RISK_ASSESSMENT);
        }

        EngineDefinition velocity = definition(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        assertThat(velocity.executionPhase()).isEqualTo(ExecutionPhase.POST_PUBLICATION);
        assertThat(velocity.informationTimeBasis()).isEqualTo(InformationTimeBasis.PRE_SCORE_SNAPSHOT);
        for (String engineId : Set.of(
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID)) {
            EngineDefinition ownerCandidate = definition(engineId);
            assertThat(ownerCandidate.executionPhase()).isEqualTo(ExecutionPhase.POST_PUBLICATION);
            assertThat(ownerCandidate.informationTimeBasis())
                    .isEqualTo(InformationTimeBasis.POST_PUBLICATION_OWNER_EVIDENCE);
        }
    }

    @Test
    void everyEngineAcceptsOnlyItsCanonicalPhaseAndInformationBasis() {
        for (EngineDefinition definition : FraudEngineIdentityContract.definition().engines()) {
            EngineActivationPlan plan = planFor(definition);

            assertThat(plan.engineId()).isEqualTo(definition.engineId());
            assertThat(plan.engineType()).isEqualTo(definition.engineType());

            ExecutionPhase wrongPhase = definition.executionPhase() == ExecutionPhase.PRE_SCORE
                    ? ExecutionPhase.POST_PUBLICATION : ExecutionPhase.PRE_SCORE;
            InformationTimeBasis wrongBasis = definition.informationTimeBasis()
                    == InformationTimeBasis.PRE_SCORE_SNAPSHOT
                    ? InformationTimeBasis.POST_PUBLICATION_OWNER_EVIDENCE
                    : InformationTimeBasis.PRE_SCORE_SNAPSHOT;
            assertThatThrownBy(() -> copyPlan(
                    plan, wrongPhase, definition.informationTimeBasis(), OCCURRENCE, plan.permittedInfluence(),
                    plan.contributionMethod(), plan.policyEvidence(), plan.evidenceWindow()))
                    .hasMessage("ACTIVATION_ENGINE_PHASE_DATA_BASIS_INVALID");
            assertThatThrownBy(() -> copyPlan(
                    plan, definition.executionPhase(), wrongBasis, OCCURRENCE, plan.permittedInfluence(),
                    plan.contributionMethod(), plan.policyEvidence(), plan.evidenceWindow()))
                    .hasMessage("ACTIVATION_ENGINE_PHASE_DATA_BASIS_INVALID");
        }
    }

    @Test
    void postPublicationEnginesCannotInfluencePrimaryScoreOrReadOwnerEvidenceEarly() {
        for (EngineDefinition definition : FraudEngineIdentityContract.definition().engines()) {
            if (definition.role() != EngineRole.SUPPLEMENTAL) {
                continue;
            }
            assertThatThrownBy(() -> plan(
                    definition,
                    Set.of(PermittedInfluence.PRIMARY_SCORE),
                    null,
                    OCCURRENCE,
                    freshWindow(NOW)))
                    .as(definition.engineId())
                    .hasMessage("ACTIVATION_INFLUENCE_UNSUPPORTED");
        }

        EngineDefinition device = definition(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        assertThatThrownBy(() -> copyPlan(
                planFor(device), ExecutionPhase.PRE_SCORE, InformationTimeBasis.PRE_SCORE_SNAPSHOT,
                OCCURRENCE, Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT), null,
                policyEvidence(null, null), freshWindow(NOW)))
                .hasMessage("ACTIVATION_ENGINE_PHASE_DATA_BASIS_INVALID");

        EngineActivationPlan.OccurrenceBinding rescore = new EngineActivationPlan.OccurrenceBinding(
                OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(), OCCURRENCE.enrichedCommitment(),
                OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.scoredEventId(), OCCURRENCE.scoredCreatedAt(),
                OCCURRENCE.scoredFingerprint(),
                "rescore:second-attempt");
        assertThatThrownBy(() -> plan(
                device,
                Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT),
                null,
                rescore,
                freshWindow(NOW)))
                .hasMessage("ACTIVATION_OWNER_EVIDENCE_INITIAL_RUN_REQUIRED");
    }

    @Test
    void diagnosticOnlyPlanHasNoRiskContributionMethodAndIsImmutable() {
        EngineDefinition velocity = definition(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        Set<PermittedInfluence> influences = new HashSet<>(Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT));
        EngineActivationPlan plan = plan(velocity, influences, null, OCCURRENCE, freshWindow(NOW));

        influences.clear();

        assertThat(plan.permittedInfluence()).containsExactly(PermittedInfluence.DIAGNOSTIC_OUTPUT);
        assertThat(plan.contributionMethod()).isNull();
        assertThatThrownBy(() -> plan.permittedInfluence().clear())
                .isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> copyPlan(
                plan, plan.executionPhase(), plan.informationTimeBasis(), OCCURRENCE,
                plan.permittedInfluence(), ContributionMethod.CATEGORICAL_EVIDENCE,
                policyEvidence("categorical-v1", null), plan.evidenceWindow()))
                .hasMessage("ACTIVATION_CONTRIBUTION_METADATA_UNEXPECTED");
    }

    @Test
    void laterRiskMethodIsCandidateSpecificAndNumericRequiresQualityReference() {
        EngineDefinition velocity = definition(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        assertThatThrownBy(() -> plan(
                velocity,
                Set.of(PermittedInfluence.LATER_RISK_ASSESSMENT),
                ContributionMethod.CALIBRATED_NUMERIC,
                OCCURRENCE,
                freshWindow(NOW)))
                .hasMessage("ACTIVATION_CONTRIBUTION_METHOD_UNSUPPORTED");

        EngineDefinition ml = definition(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID);
        assertThatThrownBy(() -> copyPlan(
                planFor(ml), ml.executionPhase(), ml.informationTimeBasis(), OCCURRENCE,
                Set.of(PermittedInfluence.LATER_RISK_ASSESSMENT), ContributionMethod.CALIBRATED_NUMERIC,
                policyEvidence("ml-calibrated-v1", null), freshWindow(NOW)))
                .hasMessage("ACTIVATION_NUMERIC_QUALITY_EVIDENCE_REQUIRED");

        EngineActivationPlan categorizedVelocity = plan(
                velocity,
                Set.of(PermittedInfluence.LATER_RISK_ASSESSMENT),
                ContributionMethod.CATEGORICAL_EVIDENCE,
                OCCURRENCE,
                freshWindow(NOW));
        assertThat(categorizedVelocity.contributionMethod())
                .isEqualTo(ContributionMethod.CATEGORICAL_EVIDENCE);
    }

    @Test
    void rejectsMismatchedObservedScopeOccurrenceAndPolicyBeforeCheckingAuthority() {
        EngineActivationPlan plan = planFor(definition(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID));
        EngineActivationPlan.Scope wrongScope = new EngineActivationPlan.Scope(
                "institution-a", "source-b", "epoch-1", EngineActivationPlan.Environment.LOCAL_SIMULATION);
        EngineActivationPlan.ObservedExecutionBinding current = observed(plan, wrongScope, plan.occurrence());

        assertDenied(resolver.resolve(plan, current, null, null, NOW),
                EngineActivationPlanResolver.DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);

        EngineActivationPlan.OccurrenceBinding wrongOccurrence = new EngineActivationPlan.OccurrenceBinding(
                OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(), OCCURRENCE.enrichedCommitment(),
                OCCURRENCE.inputSnapshotCommitment(), "scored-event-b", OCCURRENCE.scoredCreatedAt(),
                OCCURRENCE.scoredFingerprint(), "initial");
        assertDenied(resolver.resolve(plan, observed(plan, plan.scope(), wrongOccurrence), null, null, NOW),
                EngineActivationPlanResolver.DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);

        EngineActivationPlan.OccurrenceBinding wrongFingerprint = new EngineActivationPlan.OccurrenceBinding(
                OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(), OCCURRENCE.enrichedCommitment(),
                OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.scoredEventId(), OCCURRENCE.scoredCreatedAt(),
                "f".repeat(64),
                OCCURRENCE.runId());
        assertDenied(resolver.resolve(plan, observed(plan, plan.scope(), wrongFingerprint), null, null, NOW),
                EngineActivationPlanResolver.DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);
    }

    @Test
    void resolverRejectsTamperedTransactionCommitmentReceiptEnrichmentSnapshotAndRun() {
        EngineActivationPlan plan = planFor(definition(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID));
        List<EngineActivationPlan.OccurrenceBinding> tampered = List.of(
                copyOccurrence(OCCURRENCE, OCCURRENCE.transactionSource(), "f".repeat(64),
                        OCCURRENCE.enrichedCommitment(), OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.runId()),
                copyOccurrence(OCCURRENCE, OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(),
                        "f".repeat(64), OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.runId()),
                copyOccurrence(OCCURRENCE, OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(),
                        OCCURRENCE.enrichedCommitment(), "f".repeat(64), OCCURRENCE.runId()),
                copyOccurrence(OCCURRENCE, new SourceScope(
                        OCCURRENCE.transactionSource().issuer(), OCCURRENCE.transactionSource().institution(),
                        OCCURRENCE.transactionSource().source(), OCCURRENCE.transactionSource().sourceEpoch(),
                        OCCURRENCE.transactionSource().signingKeyVersion(), OCCURRENCE.transactionSource().sourceEventId(),
                        OCCURRENCE.transactionSource().eventTime(), OCCURRENCE.transactionSource().purpose(),
                        OCCURRENCE.transactionSource().audience(), "f".repeat(64)),
                        OCCURRENCE.sourceReceiptId(), OCCURRENCE.enrichedCommitment(),
                        OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.runId()),
                copyOccurrence(OCCURRENCE, OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(),
                        OCCURRENCE.enrichedCommitment(), OCCURRENCE.inputSnapshotCommitment(), "rescore:second-attempt"));

        for (EngineActivationPlan.OccurrenceBinding occurrence : tampered) {
            assertDenied(resolver.resolve(plan, observed(plan, plan.scope(), occurrence), null, null, NOW),
                    EngineActivationPlanResolver.DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);
        }
    }

    @Test
    void activationPlanRejectsTransactionSourcePurposeOrAudienceForAnotherTrustDomain() {
        EngineActivationPlan plan = planFor(definition(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID));
        SourceScope source = OCCURRENCE.transactionSource();
        SourceScope wrongPurpose = new SourceScope(source.issuer(), source.institution(), source.source(), source.sourceEpoch(),
                source.signingKeyVersion(), source.sourceEventId(), source.eventTime(),
                "engine-activation-synthetic-source", "fraud-scoring-service", source.payloadCommitment());
        SourceScope wrongAudience = new SourceScope(source.issuer(), source.institution(), source.source(), source.sourceEpoch(),
                source.signingKeyVersion(), source.sourceEventId(), source.eventTime(), source.purpose(),
                "fraud-scoring-service", source.payloadCommitment());

        assertThatThrownBy(() -> copyPlan(plan, plan.executionPhase(), plan.informationTimeBasis(),
                copyOccurrence(OCCURRENCE, wrongPurpose, OCCURRENCE.sourceReceiptId(),
                        OCCURRENCE.enrichedCommitment(), OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.runId()),
                plan.permittedInfluence(), plan.contributionMethod(), plan.policyEvidence(), plan.evidenceWindow()))
                .hasMessage("ACTIVATION_TRANSACTION_SOURCE_BINDING_INVALID");
        assertThatThrownBy(() -> copyPlan(plan, plan.executionPhase(), plan.informationTimeBasis(),
                copyOccurrence(OCCURRENCE, wrongAudience, OCCURRENCE.sourceReceiptId(),
                        OCCURRENCE.enrichedCommitment(), OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.runId()),
                plan.permittedInfluence(), plan.contributionMethod(), plan.policyEvidence(), plan.evidenceWindow()))
                .hasMessage("ACTIVATION_TRANSACTION_SOURCE_BINDING_INVALID");
    }

    @Test
    void occurrenceBindingRequiresExactScoredTimeFingerprintAndSourceHashes() {
        assertThatThrownBy(() -> new EngineActivationPlan.OccurrenceBinding(
                OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(), OCCURRENCE.enrichedCommitment(),
                OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.scoredEventId(), null,
                OCCURRENCE.scoredFingerprint(), OCCURRENCE.runId()))
                .hasMessage("ACTIVATION_SCORED_CREATED_AT_REQUIRED");
        assertThatThrownBy(() -> new EngineActivationPlan.OccurrenceBinding(
                OCCURRENCE.transactionSource(), OCCURRENCE.sourceReceiptId(), OCCURRENCE.enrichedCommitment(),
                OCCURRENCE.inputSnapshotCommitment(), OCCURRENCE.scoredEventId(), OCCURRENCE.scoredCreatedAt(),
                "not-a-hash", OCCURRENCE.runId()))
                .hasMessage("ACTIVATION_SCORED_FINGERPRINT_INVALID");
    }

    @Test
    void resolverRejectsFutureCutoffAndStaleEvidenceBeforeAuthority() {
        EngineDefinition velocity = definition(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        EngineActivationPlan future = plan(
                velocity,
                Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT),
                null,
                OCCURRENCE,
                new EngineActivationPlan.EvidenceWindow(NOW, NOW.plusSeconds(60), Duration.ofMinutes(2)));
        assertDenied(resolver.resolve(future, observed(future, future.scope(), future.occurrence()), null, null, NOW),
                EngineActivationPlanResolver.DenialReason.CUTOFF_IN_FUTURE);

        EngineActivationPlan stale = plan(
                velocity,
                Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT),
                null,
                OCCURRENCE,
                new EngineActivationPlan.EvidenceWindow(
                        NOW.minus(Duration.ofHours(2)), NOW.minus(Duration.ofHours(1)), Duration.ofMinutes(30)));
        assertDenied(resolver.resolve(stale, observed(stale, stale.scope(), stale.occurrence()), null, null, NOW),
                EngineActivationPlanResolver.DenialReason.EVIDENCE_STALE);
    }

    @Test
    void requiresAnIndependentCapabilityAndUsesHalfOpenPlanValidity() {
        EngineActivationPlan plan = planFor(definition(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID));

        assertDenied(resolver.resolve(plan, observed(plan, plan.scope(), plan.occurrence()), null, null, NOW),
                EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
        assertDenied(resolver.resolve(plan, observed(plan, plan.scope(), plan.occurrence()), null, null, plan.validUntil()),
                EngineActivationPlanResolver.DenialReason.PLAN_EXPIRED);
    }

    @Test
    void requiresCanonicalEngineIdentityAndSupportedResourceBudget() {
        EngineDefinition device = definition(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        EngineActivationPlan plan = planFor(device);

        assertThatThrownBy(() -> new EngineActivationPlan(
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                FraudEngineType.MERCHANT_RISK,
                plan.scope(), plan.executionPhase(), plan.informationTimeBasis(), plan.engineIdentity(),
                plan.occurrence(), plan.policyEvidence(), plan.approvalReference(), plan.validFrom(),
                plan.validUntil(), plan.evidenceWindow(), plan.permittedInfluence(), plan.contributionMethod(),
                plan.resourceRequirements()))
                .hasMessage("ACTIVATION_ENGINE_IDENTITY_INVALID");
        assertThatThrownBy(() -> new EngineActivationPlan.ResourceRequirements(
                Duration.ofSeconds(2), Duration.ofMillis(500), 3, 1))
                .hasMessage("ACTIVATION_RESOURCE_REQUIREMENTS_UNSUPPORTED");
        assertThatThrownBy(() -> new EngineActivationPlan.EvidenceWindow(
                NOW, NOW.minusSeconds(1), Duration.ofMinutes(1)))
                .hasMessage("ACTIVATION_INPUT_AFTER_CUTOFF");
    }

    private static EngineDefinition definition(String engineId) {
        return FraudEngineIdentityContract.engineDefinitionFor(engineId).orElseThrow();
    }

    private static EngineActivationPlan.OccurrenceBinding copyOccurrence(
            EngineActivationPlan.OccurrenceBinding source,
            SourceScope transactionSource,
            String receiptId,
            String enrichedCommitment,
            String inputSnapshotCommitment,
            String runId
    ) {
        return new EngineActivationPlan.OccurrenceBinding(transactionSource, receiptId, enrichedCommitment,
                inputSnapshotCommitment, source.scoredEventId(), source.scoredCreatedAt(),
                source.scoredFingerprint(), runId);
    }

    private static SourceScope transactionSource() {
        return new SourceScope("transaction-ingress", SCOPE.institution(), SCOPE.source(), SCOPE.sourceEpoch(),
                "transaction-key-1", "event-a", NOW.minusSeconds(60),
                SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION,
                SourcePurpose.TRANSACTION_INGRESS_AUDIENCE, "e".repeat(64));
    }

    private static EngineActivationPlan planFor(EngineDefinition definition) {
        Set<PermittedInfluence> influence = definition.role() == EngineRole.BASELINE
                ? Set.of(PermittedInfluence.PRIMARY_SCORE, PermittedInfluence.DIAGNOSTIC_OUTPUT,
                        PermittedInfluence.LATER_RISK_ASSESSMENT)
                : Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT, PermittedInfluence.LATER_RISK_ASSESSMENT);
        ContributionMethod method = definition.supportedContributionMethods().contains(ContributionMethod.BASELINE_RESULT)
                ? ContributionMethod.BASELINE_RESULT
                : definition.supportedContributionMethods().contains(ContributionMethod.CALIBRATED_NUMERIC)
                        ? ContributionMethod.CALIBRATED_NUMERIC
                        : ContributionMethod.CATEGORICAL_EVIDENCE;
        return plan(definition, influence, method, OCCURRENCE, freshWindow(NOW));
    }

    private static EngineActivationPlan plan(
            EngineDefinition definition,
            Set<PermittedInfluence> influence,
            ContributionMethod method,
            EngineActivationPlan.OccurrenceBinding occurrence,
            EngineActivationPlan.EvidenceWindow evidenceWindow
    ) {
        String methodReference = influence.contains(PermittedInfluence.LATER_RISK_ASSESSMENT) ? "method-v1" : null;
        String qualityReference = method == null || method == ContributionMethod.BASELINE_RESULT ? null : "quality-v1";
        return new EngineActivationPlan(
                definition.engineId(),
                definition.engineType(),
                SCOPE,
                definition.executionPhase(),
                definition.informationTimeBasis(),
                new EngineActivationPlan.EngineIdentity("build-7", "artifact-a", "features-a"),
                occurrence,
                policyEvidence(methodReference, qualityReference),
                "approval-a",
                NOW.minusSeconds(30),
                NOW.plusSeconds(30),
                evidenceWindow,
                influence,
                method,
                resources()
        );
    }

    private static EngineActivationPlan copyPlan(
            EngineActivationPlan source,
            ExecutionPhase phase,
            InformationTimeBasis informationTimeBasis,
            EngineActivationPlan.OccurrenceBinding occurrence,
            Set<PermittedInfluence> influences,
            ContributionMethod method,
            EngineActivationPlan.PolicyEvidence evidence,
            EngineActivationPlan.EvidenceWindow evidenceWindow
    ) {
        return new EngineActivationPlan(
                source.engineId(), source.engineType(), source.scope(), phase, informationTimeBasis,
                source.engineIdentity(), occurrence, evidence, source.approvalReference(), source.validFrom(),
                source.validUntil(), evidenceWindow, influences, method, source.resourceRequirements());
    }

    private static EngineActivationPlan.ObservedExecutionBinding observed(
            EngineActivationPlan plan,
            EngineActivationPlan.Scope scope,
            EngineActivationPlan.OccurrenceBinding occurrence
    ) {
        return new EngineActivationPlan.ObservedExecutionBinding(
                plan.engineId(), plan.engineType(), scope, plan.executionPhase(), plan.informationTimeBasis(),
                plan.engineIdentity(), occurrence, plan.policyEvidence(), plan.evidenceWindow(),
                plan.permittedInfluence(), plan.contributionMethod(), plan.resourceRequirements());
    }

    private static EngineActivationPlan.PolicyEvidence policyEvidence(String methodReference, String qualityReference) {
        return new EngineActivationPlan.PolicyEvidence(
                "policy-a", "revision-2", "evaluator-a", "revision-3", "snapshot-a",
                "population-a", "cohort-a", methodReference, qualityReference);
    }

    private static EngineActivationPlan.EvidenceWindow freshWindow(Instant now) {
        return new EngineActivationPlan.EvidenceWindow(now.minusSeconds(30), now, Duration.ofMinutes(2));
    }

    private static EngineActivationPlan.ResourceRequirements resources() {
        return new EngineActivationPlan.ResourceRequirements(Duration.ofSeconds(2), Duration.ofMillis(500), 1, 1);
    }

    private static void assertDenied(
            EngineActivationPlanResolver.Resolution resolution,
            EngineActivationPlanResolver.DenialReason expectedReason
    ) {
        assertThat(resolution.eligible()).isFalse();
        assertThat(resolution.effectivePlan()).isEmpty();
        assertThat(resolution.denialReason()).isEqualTo(expectedReason);
    }
}
