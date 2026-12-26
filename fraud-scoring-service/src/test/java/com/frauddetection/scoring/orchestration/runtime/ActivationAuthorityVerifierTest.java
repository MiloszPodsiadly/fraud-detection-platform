package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.ContributionMethod;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.ExecutionPhase;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.InformationTimeBasis;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.PermittedInfluence;
import com.frauddetection.common.events.engine.AssessmentCategory;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.source.SourcePurpose;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.common.events.source.SourceSignatureVerifier;
import com.frauddetection.common.events.source.SourceSignedInput;
import com.frauddetection.common.events.source.SourceVerificationProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static com.frauddetection.scoring.orchestration.runtime.ActivationAuthorityProof.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE;
import static com.frauddetection.scoring.orchestration.runtime.ActivationAuthorityProof.EvidenceOrigin.REAL_OWNER_EVIDENCE;
import static org.assertj.core.api.Assertions.assertThat;

class ActivationAuthorityVerifierTest {
    private static final Instant NOW = Instant.parse("2026-12-21T12:00:00Z");
    private static final String SCORED_EVENT_ID = "scored-event-a";
    private static final Instant SCORED_CREATED_AT = NOW.minusSeconds(30);
    private static final String SCORED_FINGERPRINT = "d".repeat(64);
    private static final EngineActivationPlan.Scope SCOPE = new EngineActivationPlan.Scope(
            "institution-a", "source-a", "epoch-1", EngineActivationPlan.Environment.LOCAL_SIMULATION);
    private static final Duration WINDOW = Duration.ofMinutes(5);
    private static final byte[] SOURCE_PAYLOAD =
            ("{\"event\":\"quality-event-a\",\"population\":\"population-1\",\"cohort\":\"cohort-1\","
                    + "\"observations\":[\"LOW\",\"MEDIUM\",\"HIGH\"]}")
                    .getBytes(StandardCharsets.UTF_8);
    private static final byte[] TRANSACTION_PAYLOAD =
            "{\"event\":\"event-a\",\"amount\":42.50,\"currency\":\"PLN\"}"
                    .getBytes(StandardCharsets.UTF_8);
    private static final String TRANSACTION_COMMITMENT = SourceSignedInput.payloadCommitment(TRANSACTION_PAYLOAD);

    static Instant localFixtureNow() { return NOW; }

    static String localFixtureReceiptId() { return "c".repeat(64); }

    static SourceScope localFixtureSourceScope(EngineActivationPlan plan) {
        return plan.occurrence().transactionSource();
    }

    static SourceScope realScopeFixtureSourceScope(EngineActivationPlan plan) {
        return transactionSource(new EngineActivationPlan.Scope(
                plan.scope().institution(), plan.scope().source(), plan.scope().sourceEpoch(),
                EngineActivationPlan.Environment.DEVELOPMENT));
    }

    static VerifiedActivationCapability verifiedLocalCapability(
            EngineActivationPlan plan,
            Map<String, Integer> categoricalMapping
    ) throws Exception {
        Fixture fixture = new Fixture(plan, categoricalMapping);
        EngineActivationPlanResolver.Resolution resolution = new EngineActivationPlanResolver(fixture.verifier())
                .resolve(plan, observed(plan), fixture.proof, fixture.sourceEvidence, NOW);
        if (!resolution.eligible()) {
            throw new IllegalStateException("test synthetic assessment capability was not verified: "
                    + resolution.denialReason());
        }
        return resolution.capability();
    }

    /** Signed test fixtures exercise the real-origin verifier path; they are not operational live evidence. */
    static VerifiedActivationCapability verifiedRealScopeFixtureCapability(
            EngineActivationPlan plan,
            Map<String, Integer> categoricalMapping
    ) throws Exception {
        EngineActivationPlan realScopePlan = withEnvironment(plan, EngineActivationPlan.Environment.DEVELOPMENT);
        Fixture fixture = new Fixture(realScopePlan, categoricalMapping);
        EngineActivationPlanResolver.Resolution resolution = new EngineActivationPlanResolver(fixture.verifier())
                .resolve(realScopePlan, observed(realScopePlan), fixture.proof, fixture.sourceEvidence, NOW);
        if (!resolution.eligible()) {
            throw new IllegalStateException("test real-scope authority capability was not verified: "
                    + resolution.denialReason());
        }
        return resolution.capability();
    }

    static RevocableCapability revocableLocalCapability(
            EngineActivationPlan plan,
            Map<String, Integer> categoricalMapping
    ) throws Exception {
        Fixture fixture = new Fixture(plan, categoricalMapping);
        AtomicReference<ActivationAuthorityTrust.Snapshot> current = new AtomicReference<>(fixture.trust());
        EngineActivationPlanResolver.Resolution resolution = new EngineActivationPlanResolver(
                new ActivationAuthorityVerifier(current::get))
                .resolve(plan, observed(plan), fixture.proof, fixture.sourceEvidence, NOW);
        if (!resolution.eligible()) {
            throw new IllegalStateException("test synthetic assessment capability was not verified: "
                    + resolution.denialReason());
        }
        return new RevocableCapability(resolution.capability(), current, fixture.revokedApproverTrust());
    }

    record RevocableCapability(
            VerifiedActivationCapability capability,
            AtomicReference<ActivationAuthorityTrust.Snapshot> currentTrust,
            ActivationAuthorityTrust.Snapshot revokedTrust
    ) {
        void revoke() { currentTrust.set(revokedTrust); }
    }

    @Test
    void realVerifierIssuesScopedLocalCapabilityAndResolverRechecksItAtUse() throws Exception {
        Fixture fixture = new Fixture();
        EngineActivationPlanResolver resolver = new EngineActivationPlanResolver(fixture.verifier());

        EngineActivationPlanResolver.Resolution resolution = resolver.resolve(
                fixture.plan, observed(fixture.plan), fixture.proof, fixture.sourceEvidence, NOW);

        assertThat(resolution.eligible()).isTrue();
        assertThat(resolution.effectivePlan()).contains(fixture.plan);
        assertThat(resolution.capability().approvedPlan()).isEqualTo(fixture.plan);
        assertThat(resolution.capability().evidenceOrigin()).isEqualTo(LOCAL_SIMULATION_FIXTURE);
        assertThat(fixture.verifier().verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW)
                .capability().evidenceOrigin()).isEqualTo(LOCAL_SIMULATION_FIXTURE);
    }

    @Test
    void transactionAndQualityEvidenceUseSeparatelySignedScopesAndCommitments() throws Exception {
        Fixture fixture = new Fixture();
        SourceScope transaction = fixture.transactionEvidence.scope();
        SourceScope quality = fixture.sourceEvidence.scope();

        assertThat(transaction).isEqualTo(fixture.plan.occurrence().transactionSource());
        assertThat(quality).isEqualTo(fixture.proof.assessment().qualityEvidenceSource());
        assertThat(transaction.purpose()).isEqualTo(SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION);
        assertThat(transaction.audience()).isEqualTo(SourcePurpose.TRANSACTION_INGRESS_AUDIENCE);
        assertThat(quality.purpose()).isEqualTo(ActivationAuthorityProof.SYNTHETIC_SOURCE_PURPOSE);
        assertThat(quality.audience()).isEqualTo(ActivationAuthorityProof.AUDIENCE);
        assertThat(transaction.issuer()).isNotEqualTo(quality.issuer());
        assertThat(transaction.signingKeyVersion()).isNotEqualTo(quality.signingKeyVersion());
        assertThat(transaction.sourceEventId()).isNotEqualTo(quality.sourceEventId());
        assertThat(transaction.payloadCommitment()).isNotEqualTo(quality.payloadCommitment());

        assertThat(fixture.verifier().verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW).verified())
                .isTrue();
    }

    @Test
    void qualityEvidenceEventAndCommitmentMustMatchItsIndependentSignedScope() throws Exception {
        Fixture fixture = new Fixture();
        byte[] alteredPayload = Fixture.sourcePayload("quality-event-tampered");
        SourceScope authorizedQualityScope = fixture.sourceEvidence.scope();
        SourceScope alteredScope = new SourceScope(
                authorizedQualityScope.issuer(), authorizedQualityScope.institution(), authorizedQualityScope.source(),
                authorizedQualityScope.sourceEpoch(), authorizedQualityScope.signingKeyVersion(),
                "quality-event-tampered", authorizedQualityScope.eventTime(), authorizedQualityScope.purpose(),
                authorizedQualityScope.audience(), SourceSignedInput.payloadCommitment(alteredPayload));
        SourceSignatureVerifier.Result result = fixture.sourceVerifier().verify(
                fixture.sourceProof(alteredScope, alteredPayload, fixture.source), alteredPayload,
                new SourceSignatureVerifier.Context(alteredScope.purpose(), alteredScope.audience()));
        assertThat(result).isInstanceOf(SourceSignatureVerifier.Verified.class);

        assertThat(fixture.verifier().verify(fixture.plan, fixture.proof,
                (SourceSignatureVerifier.Verified) result, NOW).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.SOURCE_EVIDENCE_BINDING_INVALID);
    }

    @Test
    void signedDevelopmentFixtureUsesRealOriginAndAuthorizedCategoricalSemantics() throws Exception {
        Fixture localFixture = new Fixture();

        VerifiedActivationCapability capability = verifiedRealScopeFixtureCapability(
                localFixture.plan, localFixture.categoricalMapping);

        assertThat(capability.approvedPlan().scope().environment()).isEqualTo(EngineActivationPlan.Environment.DEVELOPMENT);
        assertThat(capability.evidenceOrigin()).isEqualTo(REAL_OWNER_EVIDENCE);
        assertThat(capability.contributionPolicy().outcomeSemantics()).isEqualTo("AUTHORIZED_CATEGORICAL_EVIDENCE");
        assertThat(capability.currentlyValidAt(NOW)).isTrue();
    }

    @Test
    void defaultMissingTrustMaterialAndTamperedApprovalsDeny() throws Exception {
        Fixture fixture = new Fixture();
        ActivationAuthorityVerifier missingTrust = new ActivationAuthorityVerifier(ActivationAuthorityTrust.Snapshot::empty);
        assertThat(missingTrust.verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.TRUST_MATERIAL_UNAVAILABLE);

        ActivationAuthorityProof.Approval approval = fixture.proof.approval();
        ActivationAuthorityProof tampered = new ActivationAuthorityProof(new ActivationAuthorityProof.Approval(
                approval.issuer(), approval.keyId(), approval.audience(), approval.purpose(), approval.approvalReference(),
                approval.planBinding(), approval.policyBinding(), approval.assessmentBinding(), approval.policyId(), approval.policyRevision(),
                approval.environment(), approval.institution(), approval.source(), approval.sourceEpoch(),
                approval.validFrom(), approval.validUntil(), signature("invalid")), fixture.proof.policy(),
                fixture.proof.assessment());
        assertDenied(fixture, tampered, fixture.plan, fixture.sourceEvidence,
                ActivationAuthorityVerifier.DenialReason.APPROVAL_SIGNATURE_INVALID);
    }

    @Test
    void trustKeyWithWrongAuthorityRoleCannotIssuePolicyEvidence() throws Exception {
        Fixture fixture = new Fixture();
        ActivationAuthorityTrust.Snapshot wrongRoles = new ActivationAuthorityTrust.Snapshot(1, 7, List.of(
                fixture.trusted("fixture-approver", "approval-key-1", ActivationAuthorityTrust.Role.ACTIVATION_POLICY_OWNER,
                        fixture.approver, false),
                fixture.trusted("fixture-policy-owner", "policy-key-1", ActivationAuthorityTrust.Role.INDEPENDENT_ACTIVATION_APPROVER,
                        fixture.policyOwner, false),
                fixture.trusted("fixture-evaluator", "evaluator-key-1", ActivationAuthorityTrust.Role.QUALITY_EVALUATOR,
                        fixture.evaluator, false),
                fixture.trusted(fixture.sourceScope.issuer(), fixture.sourceScope.signingKeyVersion(),
                        ActivationAuthorityTrust.Role.SOURCE_EVIDENCE_SIGNER, fixture.source, false)));

        ActivationAuthorityVerifier verifier = new ActivationAuthorityVerifier(() -> wrongRoles);

        assertThat(verifier.verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.POLICY_OWNER_NOT_CURRENTLY_AUTHORIZED);
    }

    @Test
    void exactEngineMethodIdentityEpochAndFreshnessAreBound() throws Exception {
        Fixture fixture = new Fixture();
        EngineActivationPlan wrongIdentity = copyPlan(fixture.plan, SCOPE, "artifact-other", "ordinal-method-v1");
        assertDenied(fixture, fixture.proof, wrongIdentity, fixture.sourceEvidence,
                ActivationAuthorityVerifier.DenialReason.POLICY_BINDING_INVALID);

        EngineActivationPlan wrongMethod = copyPlan(fixture.plan, SCOPE, "artifact-a", "ordinal-method-v2");
        assertDenied(fixture, fixture.proof, wrongMethod, fixture.sourceEvidence,
                ActivationAuthorityVerifier.DenialReason.POLICY_BINDING_INVALID);

        EngineActivationPlan.Scope otherEpoch = new EngineActivationPlan.Scope(
                SCOPE.institution(), SCOPE.source(), "epoch-2", SCOPE.environment());
        EngineActivationPlan wrongEpoch = copyPlan(fixture.plan, otherEpoch, "artifact-a", "ordinal-method-v1");
        assertDenied(fixture, fixture.proof, wrongEpoch, fixture.sourceEvidence,
                ActivationAuthorityVerifier.DenialReason.POLICY_OWNER_NOT_CURRENTLY_AUTHORIZED);

        assertThat(fixture.verifier().verify(fixture.plan, fixture.proof, fixture.sourceEvidence,
                fixture.plan.validUntil()).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.POLICY_BINDING_INVALID);
    }

    @Test
    void currentRevocationIsReadAgainAndSyntheticEvidenceNeverAuthorizesLiveScope() throws Exception {
        Fixture fixture = new Fixture();
        AtomicReference<ActivationAuthorityTrust.Snapshot> current = new AtomicReference<>(fixture.trust());
        ActivationAuthorityVerifier verifier = new ActivationAuthorityVerifier(current::get);
        EngineActivationPlanResolver resolver = new EngineActivationPlanResolver(verifier);
        assertThat(resolver.resolve(fixture.plan, observed(fixture.plan), fixture.proof,
                fixture.sourceEvidence, NOW).eligible()).isTrue();

        current.set(fixture.revokedApproverTrust());
        assertThat(resolver.resolve(fixture.plan, observed(fixture.plan), fixture.proof,
                fixture.sourceEvidence, NOW).denialReason())
                .isEqualTo(EngineActivationPlanResolver.DenialReason.AUTHORITY_REVOKED);

        EngineActivationPlan livePlan = withEnvironment(fixture.plan, EngineActivationPlan.Environment.PRODUCTION);
        assertThat(fixture.verifier().verify(livePlan, fixture.proof, fixture.sourceEvidence, NOW).verified()).isFalse();
    }

    @Test
    void categoricalMappingAndAssessmentMustBeSupportedAndIndependentlySigned() throws Exception {
        Fixture fixture = new Fixture();
        ActivationAuthorityProof.Assessment a = fixture.proof.assessment();
        ActivationAuthorityProof.Assessment unsupported = fixture.signAssessment(new ActivationAuthorityProof.Assessment(
                a.issuer(), a.keyId(), a.audience(), a.purpose(), a.origin(), a.planBinding(), a.policyId(),
                a.policyRevision(), a.evaluatorId(), a.evaluatorRevision(), a.evidenceSnapshotReference(),
                a.methodReference(), a.qualityEvidenceReference(), a.evidenceGroupingReference(),
                a.qualityEvidenceSource(), a.populationReference(), a.cohortReference(),
                a.contributionMethod(), a.outcomeSemantics(), a.categoricalMapping(), Map.of("LOW", 2),
                a.totalObservations(), a.supportedObservations(), a.maximumMissingRate(), a.observedMissingRate(),
                a.maximumOperationalFailureRate(), a.observedOperationalFailureRate(), a.calibrationSampleCount(),
                a.maximumCalibrationError(), a.observedCalibrationError(), a.missingnessTreatment(),
                a.fallbackTreatment(), a.assessedAt(), a.validUntil(), signature("placeholder")));
        ActivationAuthorityProof invalidAssessment = fixture.signApprovalFor(fixture.proof.policy(), unsupported);
        assertDenied(fixture, invalidAssessment, fixture.plan, fixture.sourceEvidence,
                ActivationAuthorityVerifier.DenialReason.CATEGORICAL_MAPPING_INVALID);
    }

    @Test
    void signedNeutralCategoriesCannotReceivePositiveRiskFloors() throws Exception {
        for (var entry : Map.of(
                FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, AssessmentCategory.DEVICE_NOVELTY_SEEN_IN_WINDOW,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID, AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID + ":previous", AssessmentCategory.MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW,
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID + ":not-above", AssessmentCategory.MERCHANT_RECENT_ACTIVITY_NOT_ABOVE_BASELINE,
                FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID, AssessmentCategory.GRAPH_SHARED_DEVICE_ASSOCIATION_OBSERVED
        ).entrySet()) {
            String engineId = entry.getKey().split(":", 2)[0];
            EngineActivationPlan plan = planFor(engineId);
            Fixture fixture = new Fixture(plan, Map.of(entry.getValue().name(), 3));

            assertThat(fixture.verifier().verify(plan, fixture.proof, fixture.sourceEvidence, NOW).denialReason())
                    .as("signed positive floor for %s", entry.getValue())
                    .isEqualTo(ActivationAuthorityVerifier.DenialReason.CATEGORICAL_MAPPING_INVALID);
        }
    }

    @Test
    void neutralOnlyCategoricalPolicyCanBeVerifiedWithoutInventingAnElevatingCategory() throws Exception {
        EngineActivationPlan merchantPlan = planFor(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID);
        Fixture fixture = new Fixture(merchantPlan,
                Map.of(AssessmentCategory.MERCHANT_FIRST_OBSERVED_IN_WINDOW.name(), 0));

        assertThat(fixture.verifier().verify(merchantPlan, fixture.proof, fixture.sourceEvidence, NOW).verified())
                .isTrue();
    }

    @Test
    void positiveFloorsRespectTheCanonicalBoundForMerchantGraphAndVelocityCategories() throws Exception {
        List<Map.Entry<String, AssessmentCategory>> overBound = List.of(
                Map.entry(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                        AssessmentCategory.MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE),
                Map.entry(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID,
                        AssessmentCategory.GRAPH_SHARED_DEVICE_WITH_INDEPENDENT_PRIOR_FRAUD_CORROBORATION),
                Map.entry(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, AssessmentCategory.VELOCITY_HIGH_RATE));
        for (Map.Entry<String, AssessmentCategory> entry : overBound) {
            EngineActivationPlan plan = planFor(entry.getKey());
            Fixture fixture = new Fixture(plan, Map.of(entry.getValue().name(), 3));

            assertThat(fixture.verifier().verify(plan, fixture.proof, fixture.sourceEvidence, NOW).denialReason())
                    .as("over-bound floor for %s", entry.getValue())
                    .isEqualTo(ActivationAuthorityVerifier.DenialReason.CATEGORICAL_MAPPING_INVALID);
        }
    }

    @Test
    void positiveMappedCategoryMustHaveItsOwnIndependentlySupportedCount() throws Exception {
        Fixture fixture = new Fixture();
        ActivationAuthorityProof.Assessment a = fixture.proof.assessment();
        ActivationAuthorityProof.Assessment unsupportedPositiveCategory = fixture.signAssessment(
                new ActivationAuthorityProof.Assessment(
                        a.issuer(), a.keyId(), a.audience(), a.purpose(), a.origin(), a.planBinding(), a.policyId(),
                        a.policyRevision(), a.evaluatorId(), a.evaluatorRevision(), a.evidenceSnapshotReference(),
                        a.methodReference(), a.qualityEvidenceReference(), a.evidenceGroupingReference(),
                        a.qualityEvidenceSource(), a.populationReference(), a.cohortReference(),
                        a.contributionMethod(), a.outcomeSemantics(), a.categoricalMapping(),
                        Map.of(AssessmentCategory.VELOCITY_HIGH_RATE.name(), 2), 2, 2,
                        a.maximumMissingRate(), a.observedMissingRate(), a.maximumOperationalFailureRate(),
                        a.observedOperationalFailureRate(), a.calibrationSampleCount(), a.maximumCalibrationError(),
                        a.observedCalibrationError(), a.missingnessTreatment(), a.fallbackTreatment(), a.assessedAt(),
                        a.validUntil(), signature("placeholder")));
        ActivationAuthorityProof proof = fixture.signApprovalFor(fixture.proof.policy(), unsupportedPositiveCategory);

        assertThat(fixture.verifier().verify(fixture.plan, proof, fixture.sourceEvidence, NOW).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.CATEGORICAL_MAPPING_INVALID);
    }

    @Test
    void assessmentMustUseOwnerApprovedCorrelatedEvidenceGrouping() throws Exception {
        Fixture fixture = new Fixture();
        ActivationAuthorityProof.Assessment assessment = fixture.signAssessment(
                fixture.assessment("signal-correlation-group-b"));
        ActivationAuthorityProof proof = fixture.signApprovalFor(fixture.proof.policy(), assessment);

        assertDenied(fixture, proof, fixture.plan, fixture.sourceEvidence,
                ActivationAuthorityVerifier.DenialReason.ASSESSMENT_BINDING_INVALID);
    }

    @Test
    void diagnosticExecutionCanBeApprovedWithoutContributionQualityEvidence() throws Exception {
        Fixture fixture = new Fixture();
        EngineActivationPlan diagnosticPlan = diagnosticPlan(fixture.plan);
        ActivationAuthorityProof.ContributionPolicy policy = fixture.signPolicy(
                fixture.diagnosticPolicy(diagnosticPlan));
        ActivationAuthorityProof proof = fixture.signApprovalFor(diagnosticPlan, policy, null);
        EngineActivationPlanResolver resolver = new EngineActivationPlanResolver(fixture.verifier());

        EngineActivationPlanResolver.Resolution resolution = resolver.resolve(
                diagnosticPlan, observed(diagnosticPlan), proof, null, NOW);

        assertThat(resolution.eligible()).isTrue();
        assertThat(resolution.effectivePlan().orElseThrow().contributionMethod()).isNull();
    }

    @Test
    void currentSourceVerifierRevocationDeniesPreviouslyVerifiedSyntheticEvidence() throws Exception {
        Fixture fixture = new Fixture();
        ActivationAuthorityVerifier verifier = new ActivationAuthorityVerifier(fixture::revokedSourceTrust);
        assertThat(verifier.verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.SOURCE_EVIDENCE_REVOKED_OR_STALE);
    }

    @Test
    void configuredTrustFileIsReloadedForCurrentRevocationAndMissingFileDenies(@TempDir Path tempDirectory) throws Exception {
        Fixture fixture = new Fixture();
        Path absentFile = tempDirectory.resolve("missing-activation-trust.json");
        ActivationAuthorityTrustFileProvider missing = new ActivationAuthorityTrustFileProvider(
                JsonMapper.builder().build(), absentFile);
        assertThat(missing.current().keys()).isEmpty();

        Path trustFile = tempDirectory.resolve("activation-trust.json");
        var objectMapper = JsonMapper.builder().build();
        Files.write(trustFile, objectMapper.writeValueAsBytes(fixture.trust()));
        ActivationAuthorityTrustFileProvider provider = new ActivationAuthorityTrustFileProvider(objectMapper, trustFile);
        ActivationAuthorityVerifier verifier = new ActivationAuthorityVerifier(provider);
        assertThat(verifier.verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW).verified()).isTrue();

        Files.write(trustFile, objectMapper.writeValueAsBytes(new ActivationAuthorityTrust.Snapshot(
                1, 6, fixture.trust().keys())));
        assertThat(verifier.verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.TRUST_MATERIAL_UNAVAILABLE);

        Files.write(trustFile, objectMapper.writeValueAsBytes(fixture.revokedApproverTrust()));
        assertThat(verifier.verify(fixture.plan, fixture.proof, fixture.sourceEvidence, NOW).denialReason())
                .isEqualTo(ActivationAuthorityVerifier.DenialReason.APPROVER_NOT_CURRENTLY_AUTHORIZED);
    }

    @Test
    void signedActivationArtifactProviderLoadsExactOccurrenceAndRejectsTamperingAndRevocation(@TempDir Path tempDirectory)
            throws Exception {
        Fixture fixture = new Fixture();
        Path artifacts = Files.createDirectory(tempDirectory.resolve("artifacts"));
        Path trustFile = tempDirectory.resolve("activation-trust.json");
        var objectMapper = JsonMapper.builder().build();
        Files.write(trustFile, objectMapper.writeValueAsBytes(fixture.trust()));
        ActivationAuthorityTrustProvider trustProvider = new ActivationAuthorityTrustFileProvider(
                objectMapper, trustFile);
        EngineActivationPlanResolver resolver = new EngineActivationPlanResolver(
                new ActivationAuthorityVerifier(trustProvider));
        SignedActivationArtifactFileProvider provider = new SignedActivationArtifactFileProvider(
                artifacts, trustProvider, resolver);
        SignedActivationArtifactFileProvider.SignedArtifactDocument document = localDocument(fixture, 7, fixture.proof);
        Path documentPath = ActivationArtifactFilePublisher.publish(artifacts, document, objectMapper);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                ActivationArtifactFilePublisher.publish(artifacts, document, objectMapper))
                .isInstanceOf(java.io.IOException.class)
                .hasMessage("ACTIVATION_ARTIFACT_ALREADY_PUBLISHED");

        EngineActivationPlan.ObservedExecutionBinding runtimeObservation = localRuntimeObservation();
        ActivationArtifactProvider.Resolution resolved = provider.resolve(runtimeObservation, NOW);
        assertThat(resolved.status()).isEqualTo(ActivationArtifactProvider.Status.VERIFIED);
        assertThat(resolved.capability().approvedPlan()).isEqualTo(fixture.plan);
        assertThat(resolved.capability().currentlyValidFor(runtimeObservation, NOW)).isTrue();

        EngineActivationPlan.ObservedExecutionBinding wrongRuntimeObservation = new EngineActivationPlan.ObservedExecutionBinding(
                runtimeObservation.engineId(), runtimeObservation.engineType(), runtimeObservation.scope(),
                runtimeObservation.executionPhase(), runtimeObservation.informationTimeBasis(),
                new EngineActivationPlan.EngineIdentity("build-1", "artifact-current-other", "features-a"),
                runtimeObservation.occurrence(), runtimeObservation.policyEvidence(), runtimeObservation.evidenceWindow(),
                runtimeObservation.permittedInfluence(), runtimeObservation.contributionMethod(),
                runtimeObservation.resourceRequirements());
        assertThat(provider.resolve(wrongRuntimeObservation, NOW).denialReason())
                .isEqualTo(EngineActivationPlanResolver.DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);
        assertThat(resolved.capability().currentlyValidFor(wrongRuntimeObservation, NOW)).isFalse();

        ActivationAuthorityProof.Approval approval = fixture.proof.approval();
        ActivationAuthorityProof tampered = new ActivationAuthorityProof(new ActivationAuthorityProof.Approval(
                approval.issuer(), approval.keyId(), approval.audience(), approval.purpose(), approval.approvalReference(),
                approval.planBinding(), approval.policyBinding(), approval.assessmentBinding(), approval.policyId(),
                approval.policyRevision(), approval.environment(), approval.institution(), approval.source(),
                approval.sourceEpoch(), approval.validFrom(), approval.validUntil(), signature("invalid")),
                fixture.proof.policy(), fixture.proof.assessment());
        Files.write(documentPath, objectMapper.writeValueAsBytes(localDocument(fixture, 7, tampered)));
        assertThat(provider.resolve(runtimeObservation, NOW).denialReason())
                .isEqualTo(EngineActivationPlanResolver.DenialReason.AUTHORITY_EVIDENCE_INVALID);

        Files.write(trustFile, objectMapper.writeValueAsBytes(fixture.revokedApproverTrust()));
        Files.write(documentPath, objectMapper.writeValueAsBytes(localDocument(fixture, 8, fixture.proof)));
        assertThat(provider.resolve(runtimeObservation, NOW).status()).isEqualTo(ActivationArtifactProvider.Status.REVOKED);
    }

    @Test
    void signedActivationArtifactProviderReturnsTypedMissingWhenNoOccurrenceBundleExists(@TempDir Path tempDirectory)
            throws Exception {
        Fixture fixture = new Fixture();
        SignedActivationArtifactFileProvider provider = new SignedActivationArtifactFileProvider(
                tempDirectory, fixture::trust, new EngineActivationPlanResolver(fixture.verifier()));

        assertThat(provider.resolve(localRuntimeObservation(), NOW).status()).isEqualTo(ActivationArtifactProvider.Status.MISSING);
    }

    @Test
    void runtimeConfigurationWiresTheSignedArtifactProviderFromAbsoluteExternalPath(@TempDir Path tempDirectory) {
        new ApplicationContextRunner()
                .withUserConfiguration(ActivationAuthorityRuntimeConfiguration.class)
                .withBean(ObjectMapper.class, JsonMapper.builder()::build)
                .withPropertyValues("fraud.scoring.activation.artifacts-directory=" + tempDirectory.toAbsolutePath())
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).hasSingleBean(ActivationArtifactProvider.class);
                    assertThat(context.getBean(ActivationArtifactProvider.class))
                            .isInstanceOf(SignedActivationArtifactFileProvider.class);
                });
    }

    private static EngineActivationPlan.ObservedExecutionBinding localRuntimeObservation() {
        EngineActivationPlan.PolicyEvidence policy = new EngineActivationPlan.PolicyEvidence(
                "local-policy", "r1", "fixture-evaluator", "r1", "snapshot-1", "population-1", "cohort-1",
                "ordinal-method-v1", "quality-report-1");
        return new EngineActivationPlan.ObservedExecutionBinding(
                FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, FraudEngineType.VELOCITY, SCOPE,
                ExecutionPhase.POST_PUBLICATION, InformationTimeBasis.PRE_SCORE_SNAPSHOT,
                new EngineActivationPlan.EngineIdentity("build-1", "artifact-a", "features-a"),
                occurrenceBinding(SCOPE.environment()),
                policy,
                new EngineActivationPlan.EvidenceWindow(NOW.minusSeconds(60), NOW.minusSeconds(5), WINDOW),
                java.util.Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT, PermittedInfluence.LATER_RISK_ASSESSMENT),
                ContributionMethod.CATEGORICAL_EVIDENCE,
                new EngineActivationPlan.ResourceRequirements(Duration.ofSeconds(2), Duration.ofMillis(500), 1, 1));
    }

    private static SignedActivationArtifactFileProvider.SignedArtifactDocument localDocument(
            Fixture fixture, long generation, ActivationAuthorityProof proof) throws Exception {
        return new SignedActivationArtifactFileProvider.SignedArtifactDocument(
                SignedActivationArtifactFileProvider.DOCUMENT_VERSION, generation, fixture.plan, proof,
                Base64.getUrlEncoder().withoutPadding().encodeToString(fixture.sourceProof()),
                Base64.getUrlEncoder().withoutPadding().encodeToString(fixture.sourcePayload));
    }

    private static EngineActivationPlan.ObservedExecutionBinding observed(EngineActivationPlan plan) {
        return new EngineActivationPlan.ObservedExecutionBinding(
                plan.engineId(), plan.engineType(), plan.scope(), plan.executionPhase(), plan.informationTimeBasis(),
                plan.engineIdentity(), plan.occurrence(), plan.policyEvidence(), plan.evidenceWindow(),
                plan.permittedInfluence(), plan.contributionMethod(), plan.resourceRequirements());
    }

    private static EngineActivationPlan copyPlan(
            EngineActivationPlan plan, EngineActivationPlan.Scope scope, String artifact, String methodReference) {
        EngineActivationPlan.PolicyEvidence old = plan.policyEvidence();
        EngineActivationPlan.PolicyEvidence policy = new EngineActivationPlan.PolicyEvidence(
                old.policyId(), old.policyRevision(), old.evaluatorId(), old.evaluatorRevision(),
                old.evidenceSnapshotReference(), old.populationReference(), old.cohortReference(),
                methodReference, old.qualityEvidenceReference());
        EngineActivationPlan.OccurrenceBinding oldOccurrence = plan.occurrence();
        EngineActivationPlan.OccurrenceBinding occurrence = new EngineActivationPlan.OccurrenceBinding(
                transactionSource(scope), oldOccurrence.sourceReceiptId(), oldOccurrence.enrichedCommitment(),
                oldOccurrence.inputSnapshotCommitment(), oldOccurrence.scoredEventId(), oldOccurrence.scoredCreatedAt(),
                oldOccurrence.scoredFingerprint(), oldOccurrence.runId());
        return new EngineActivationPlan(plan.engineId(), plan.engineType(), scope, plan.executionPhase(),
                plan.informationTimeBasis(), new EngineActivationPlan.EngineIdentity(
                        plan.engineIdentity().implementationRevision(), artifact, plan.engineIdentity().featureSetReference()),
                occurrence, policy, plan.approvalReference(), plan.validFrom(), plan.validUntil(),
                plan.evidenceWindow(), plan.permittedInfluence(), plan.contributionMethod(), plan.resourceRequirements());
    }

    private static EngineActivationPlan diagnosticPlan(EngineActivationPlan source) {
        EngineActivationPlan.PolicyEvidence old = source.policyEvidence();
        EngineActivationPlan.PolicyEvidence policy = new EngineActivationPlan.PolicyEvidence(
                old.policyId(), old.policyRevision(), old.evaluatorId(), old.evaluatorRevision(), old.evidenceSnapshotReference(),
                old.populationReference(), old.cohortReference(), null, null);
        return new EngineActivationPlan(source.engineId(), source.engineType(), source.scope(), source.executionPhase(),
                source.informationTimeBasis(), source.engineIdentity(), source.occurrence(), policy,
                source.approvalReference(), source.validFrom(), source.validUntil(), source.evidenceWindow(),
                java.util.Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT), null, source.resourceRequirements());
    }

    private static void assertDenied(
            Fixture fixture,
            ActivationAuthorityProof proof,
            EngineActivationPlan plan,
            SourceSignatureVerifier.Verified sourceEvidence,
            ActivationAuthorityVerifier.DenialReason reason
    ) {
        assertThat(fixture.verifier().verify(plan, proof, sourceEvidence, NOW).denialReason()).isEqualTo(reason);
    }

    private static String signature(String value) {
        return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    private static EngineActivationPlan withEnvironment(EngineActivationPlan plan,
                                                         EngineActivationPlan.Environment environment) {
        EngineActivationPlan.Scope scope = new EngineActivationPlan.Scope(plan.scope().institution(),
                plan.scope().source(), plan.scope().sourceEpoch(), environment);
        EngineActivationPlan.OccurrenceBinding old = plan.occurrence();
        EngineActivationPlan.OccurrenceBinding occurrence = new EngineActivationPlan.OccurrenceBinding(
                transactionSource(scope), old.sourceReceiptId(), old.enrichedCommitment(), old.inputSnapshotCommitment(),
                old.scoredEventId(), old.scoredCreatedAt(), old.scoredFingerprint(), old.runId());
        return new EngineActivationPlan(plan.engineId(), plan.engineType(), scope, plan.executionPhase(),
                plan.informationTimeBasis(), plan.engineIdentity(), occurrence, plan.policyEvidence(),
                plan.approvalReference(), plan.validFrom(), plan.validUntil(), plan.evidenceWindow(),
                plan.permittedInfluence(), plan.contributionMethod(), plan.resourceRequirements());
    }

    private static EngineActivationPlan planFor(String engineId) {
        var definition = FraudEngineIdentityContract.engineDefinitionFor(engineId).orElseThrow();
        EngineActivationPlan.PolicyEvidence policy = new EngineActivationPlan.PolicyEvidence(
                "local-policy", "r1", "fixture-evaluator", "r1", "snapshot-1", "population-1", "cohort-1",
                "ordinal-method-v1", "quality-report-1");
        return new EngineActivationPlan(
                engineId, definition.engineType(), SCOPE, definition.executionPhase(), definition.informationTimeBasis(),
                new EngineActivationPlan.EngineIdentity("build-1", "artifact-a", "features-a"),
                occurrenceBinding(SCOPE.environment()), policy, "approval-a", NOW.minusSeconds(30), NOW.plusSeconds(90),
                new EngineActivationPlan.EvidenceWindow(NOW.minusSeconds(60), NOW.minusSeconds(5), WINDOW),
                java.util.Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT, PermittedInfluence.LATER_RISK_ASSESSMENT),
                ContributionMethod.CATEGORICAL_EVIDENCE,
                new EngineActivationPlan.ResourceRequirements(Duration.ofSeconds(2), Duration.ofMillis(500), 1, 1));
    }

    private static final class Fixture {
        private final KeyPair approver = keyPair();
        private final KeyPair policyOwner = keyPair();
        private final KeyPair evaluator = keyPair();
        private final KeyPair source = keyPair();
        private final KeyPair transactionSource = keyPair();
        private final EngineActivationPlan plan;
        private final SourceScope sourceScope;
        private final byte[] sourcePayload;
        private final Map<String, Integer> categoricalMapping;
        private final SourceSignatureVerifier.Verified sourceEvidence;
        private final SourceSignatureVerifier.Verified transactionEvidence;
        private final ActivationAuthorityProof proof;

        private Fixture() throws Exception {
            this(plan(), Map.of(AssessmentCategory.VELOCITY_RAPID_BURST.name(), 4,
                    AssessmentCategory.VELOCITY_HIGH_RATE.name(), 0));
        }

        private Fixture(EngineActivationPlan plan, Map<String, Integer> categoricalMapping) throws Exception {
            this.plan = plan;
            this.categoricalMapping = Map.copyOf(categoricalMapping);
            this.sourcePayload = sourcePayload("quality-event-a");
            sourceScope = new SourceScope("fixture-quality-source", plan.scope().institution(), plan.scope().source(),
                    plan.scope().sourceEpoch(), "quality-key-1", "quality-event-a", NOW.minusSeconds(60),
                    plan.scope().environment() == EngineActivationPlan.Environment.LOCAL_SIMULATION
                            ? ActivationAuthorityProof.SYNTHETIC_SOURCE_PURPOSE : "engine-activation-quality-source",
                    ActivationAuthorityProof.AUDIENCE, SourceSignedInput.payloadCommitment(sourcePayload));
            if (sourceScope.payloadCommitment().equals(plan.occurrence().transactionSource().payloadCommitment())) {
                throw new IllegalArgumentException("test quality and transaction commitments must be distinct");
            }
            SourceSignatureVerifier.Result sourceResult = sourceVerifier().verify(
                    sourceProof(), sourcePayload,
                    new SourceSignatureVerifier.Context(sourceScope.purpose(), sourceScope.audience()));
            if (!(sourceResult instanceof SourceSignatureVerifier.Verified verified)) {
                throw new IllegalStateException("test synthetic source evidence was not verified");
            }
            sourceEvidence = verified;
            SourceScope transactionScope = plan.occurrence().transactionSource();
            SourceSignatureVerifier.Result transactionResult = sourceVerifier(
                    transactionScope, transactionSource, false).verify(
                    sourceProof(transactionScope, TRANSACTION_PAYLOAD, transactionSource), TRANSACTION_PAYLOAD,
                    new SourceSignatureVerifier.Context(transactionScope.purpose(), transactionScope.audience()));
            if (!(transactionResult instanceof SourceSignatureVerifier.Verified verifiedTransaction)) {
                throw new IllegalStateException("test transaction source evidence was not verified");
            }
            transactionEvidence = verifiedTransaction;
            ActivationAuthorityProof.ContributionPolicy policy = signPolicy(policy());
            ActivationAuthorityProof.Assessment assessment = signAssessment(assessment());
            proof = signApprovalFor(policy, assessment);
        }

        ActivationAuthorityVerifier verifier() {
            return new ActivationAuthorityVerifier(this::trust);
        }

        ActivationAuthorityTrust.Snapshot trust() {
            return trust(7, false, false);
        }

        ActivationAuthorityTrust.Snapshot revokedApproverTrust() {
            return trust(8, true, false);
        }

        ActivationAuthorityTrust.Snapshot revokedSourceTrust() {
            return trust(8, false, true);
        }

        ActivationAuthorityTrust.Snapshot trust(long generation, boolean revokedApprover, boolean revokedSource) {
            return new ActivationAuthorityTrust.Snapshot(1, generation, List.of(
                    trusted("fixture-approver", "approval-key-1", ActivationAuthorityTrust.Role.INDEPENDENT_ACTIVATION_APPROVER,
                            approver, revokedApprover),
                    trusted("fixture-policy-owner", "policy-key-1", ActivationAuthorityTrust.Role.ACTIVATION_POLICY_OWNER,
                            policyOwner, false),
                    trusted("fixture-evaluator", "evaluator-key-1", ActivationAuthorityTrust.Role.QUALITY_EVALUATOR,
                            evaluator, false),
                    trusted(sourceScope.issuer(), sourceScope.signingKeyVersion(),
                            ActivationAuthorityTrust.Role.SOURCE_EVIDENCE_SIGNER, source, revokedSource)));
        }

        SourceSignatureVerifier sourceVerifier() { return sourceVerifier(false); }

        SourceSignatureVerifier sourceVerifier(boolean revoked) {
            return sourceVerifier(sourceScope, source, revoked);
        }

        private SourceSignatureVerifier sourceVerifier(SourceScope scope, KeyPair pair, boolean revoked) {
            boolean localSimulation = SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION
                    .equals(scope.purpose());
            SourceVerificationProperties properties = new SourceVerificationProperties(List.of(
                    new SourceVerificationProperties.TrustedKey(
                            scope.issuer(), scope.institution(), scope.source(), scope.sourceEpoch(),
                            scope.signingKeyVersion(), "Ed25519", publicKey(pair), NOW.minus(Duration.ofDays(1)),
                            NOW.plus(Duration.ofDays(1)), revoked, scope.purpose(), scope.audience(),
                            "activation-trust-g7")),
                    localSimulation ? "LOCAL_SIMULATION" : "PRODUCTION", localSimulation);
            return new SourceSignatureVerifier(properties, Clock.fixed(NOW, ZoneOffset.UTC));
        }

        ActivationAuthorityProof.Assessment signAssessment(ActivationAuthorityProof.Assessment input) {
            String signature = sign(evaluator, ActivationAuthorityProof.assessmentSigningBytes(input));
            return new ActivationAuthorityProof.Assessment(
                    input.issuer(), input.keyId(), input.audience(), input.purpose(), input.origin(), input.planBinding(),
                    input.policyId(), input.policyRevision(), input.evaluatorId(), input.evaluatorRevision(),
                    input.evidenceSnapshotReference(), input.methodReference(), input.qualityEvidenceReference(),
                    input.evidenceGroupingReference(),
                    input.qualityEvidenceSource(), input.populationReference(), input.cohortReference(),
                    input.contributionMethod(), input.outcomeSemantics(), input.categoricalMapping(), input.categoryCounts(),
                    input.totalObservations(), input.supportedObservations(), input.maximumMissingRate(),
                    input.observedMissingRate(), input.maximumOperationalFailureRate(), input.observedOperationalFailureRate(),
                    input.calibrationSampleCount(), input.maximumCalibrationError(), input.observedCalibrationError(),
                    input.missingnessTreatment(), input.fallbackTreatment(), input.assessedAt(), input.validUntil(), signature);
        }

        ActivationAuthorityProof.ContributionPolicy signPolicy(ActivationAuthorityProof.ContributionPolicy input) {
            return new ActivationAuthorityProof.ContributionPolicy(
                    input.issuer(), input.keyId(), input.audience(), input.purpose(), input.planBinding(),
                    input.policyId(), input.policyRevision(), input.evaluatorId(), input.evaluatorRevision(),
                    input.evidenceSnapshotReference(), input.populationReference(), input.cohortReference(),
                    input.evidenceGroupingReference(),
                    input.permittedInfluences(), input.contributionMethod(), input.methodReference(),
                    input.qualityEvidenceReference(), input.outcomeSemantics(), input.categoricalMapping(),
                    input.minimumSupport(), input.maximumMissingRate(), input.maximumOperationalFailureRate(),
                    input.maximumCalibrationError(), input.missingnessTreatment(), input.fallbackTreatment(),
                    input.validFrom(), input.validUntil(), sign(policyOwner, ActivationAuthorityProof.policySigningBytes(input)));
        }

        ActivationAuthorityProof signApprovalFor(
                ActivationAuthorityProof.ContributionPolicy policy,
                ActivationAuthorityProof.Assessment assessment
        ) {
            return signApprovalFor(plan, policy, assessment);
        }

        ActivationAuthorityProof signApprovalFor(
                EngineActivationPlan approvedPlan,
                ActivationAuthorityProof.ContributionPolicy policy,
                ActivationAuthorityProof.Assessment assessment
        ) {
            ActivationAuthorityProof.Approval unsigned = new ActivationAuthorityProof.Approval(
                    "fixture-approver", "approval-key-1", ActivationAuthorityProof.AUDIENCE,
                    ActivationAuthorityProof.PURPOSE, approvedPlan.approvalReference(),
                    ActivationAuthorityProof.planBinding(approvedPlan), policy.digest(),
                    assessment == null ? null : assessment.digest(), approvedPlan.policyEvidence().policyId(),
                    approvedPlan.policyEvidence().policyRevision(), approvedPlan.scope().environment(),
                    approvedPlan.scope().institution(), approvedPlan.scope().source(), approvedPlan.scope().sourceEpoch(),
                    NOW.minusSeconds(30), NOW.plusSeconds(90), signature("placeholder"));
            ActivationAuthorityProof.Approval signed = new ActivationAuthorityProof.Approval(
                    unsigned.issuer(), unsigned.keyId(), unsigned.audience(), unsigned.purpose(), unsigned.approvalReference(),
                    unsigned.planBinding(), unsigned.policyBinding(), unsigned.assessmentBinding(), unsigned.policyId(), unsigned.policyRevision(),
                    unsigned.environment(), unsigned.institution(), unsigned.source(), unsigned.sourceEpoch(),
                    unsigned.validFrom(), unsigned.validUntil(), sign(approver, ActivationAuthorityProof.approvalSigningBytes(unsigned)));
            return new ActivationAuthorityProof(signed, policy, assessment);
        }

        private ActivationAuthorityProof.ContributionPolicy policy() {
            return new ActivationAuthorityProof.ContributionPolicy(
                    "fixture-policy-owner", "policy-key-1", ActivationAuthorityProof.AUDIENCE,
                    ActivationAuthorityProof.PURPOSE, ActivationAuthorityProof.planBinding(plan),
                    plan.policyEvidence().policyId(), plan.policyEvidence().policyRevision(),
                    plan.policyEvidence().evaluatorId(), plan.policyEvidence().evaluatorRevision(),
                    plan.policyEvidence().evidenceSnapshotReference(), plan.policyEvidence().populationReference(),
                    plan.policyEvidence().cohortReference(), "signal-correlation-group-a",
                    plan.permittedInfluence(), plan.contributionMethod(),
                    plan.policyEvidence().contributionMethodReference(), plan.policyEvidence().qualityEvidenceReference(),
                    outcomeSemantics(), categoricalMapping, 1,
                    new BigDecimal("0.10"), new BigDecimal("0.05"), null,
                    "EXCLUDE_AND_REPORT", "NO_ZERO_IMPUTATION", NOW.minusSeconds(30), NOW.plusSeconds(90),
                    signature("placeholder"));
        }

        private ActivationAuthorityProof.ContributionPolicy diagnosticPolicy(EngineActivationPlan diagnosticPlan) {
            return new ActivationAuthorityProof.ContributionPolicy(
                    "fixture-policy-owner", "policy-key-1", ActivationAuthorityProof.AUDIENCE,
                    ActivationAuthorityProof.PURPOSE, ActivationAuthorityProof.planBinding(diagnosticPlan),
                    diagnosticPlan.policyEvidence().policyId(), diagnosticPlan.policyEvidence().policyRevision(),
                    diagnosticPlan.policyEvidence().evaluatorId(), diagnosticPlan.policyEvidence().evaluatorRevision(),
                    diagnosticPlan.policyEvidence().evidenceSnapshotReference(), diagnosticPlan.policyEvidence().populationReference(),
                    diagnosticPlan.policyEvidence().cohortReference(), null, diagnosticPlan.permittedInfluence(), null,
                    null, null, null, Map.of(), 0, null, null, null, null, null,
                    NOW.minusSeconds(30), NOW.plusSeconds(90), signature("placeholder"));
        }

        private ActivationAuthorityProof.Assessment assessment() {
            return assessment("signal-correlation-group-a");
        }

        private ActivationAuthorityProof.Assessment assessment(String evidenceGroupingReference) {
            return new ActivationAuthorityProof.Assessment(
                    "fixture-evaluator", "evaluator-key-1", ActivationAuthorityProof.AUDIENCE,
                    ActivationAuthorityProof.PURPOSE,
                    plan.scope().environment() == EngineActivationPlan.Environment.LOCAL_SIMULATION
                            ? LOCAL_SIMULATION_FIXTURE : REAL_OWNER_EVIDENCE,
                    ActivationAuthorityProof.planBinding(plan), plan.policyEvidence().policyId(),
                    plan.policyEvidence().policyRevision(), plan.policyEvidence().evaluatorId(),
                    plan.policyEvidence().evaluatorRevision(), plan.policyEvidence().evidenceSnapshotReference(),
                    plan.policyEvidence().contributionMethodReference(), plan.policyEvidence().qualityEvidenceReference(),
                    evidenceGroupingReference,
                    sourceScope, plan.policyEvidence().populationReference(),
                    plan.policyEvidence().cohortReference(), ContributionMethod.CATEGORICAL_EVIDENCE,
                    outcomeSemantics(), categoricalMapping, categoryCounts(),
                    categoricalMapping.size(), categoricalMapping.size(),
                    new BigDecimal("0.10"), BigDecimal.ZERO, new BigDecimal("0.05"), BigDecimal.ZERO,
                    0, null, null, "EXCLUDE_AND_REPORT", "NO_ZERO_IMPUTATION",
                    NOW.minusSeconds(20), NOW.plusSeconds(60), signature("placeholder"));
        }

        private String outcomeSemantics() {
            return plan.scope().environment() == EngineActivationPlan.Environment.LOCAL_SIMULATION
                    ? "SYNTHETIC_ORDINAL_RISK_MAX_V1" : "AUTHORIZED_CATEGORICAL_EVIDENCE";
        }

        private byte[] sourceProof() throws Exception {
            return sourceProof(sourceScope, sourcePayload, source);
        }

        private byte[] sourceProof(SourceScope scope, byte[] payload, KeyPair pair) throws Exception {
            Signature signer = Signature.getInstance("Ed25519");
            signer.initSign(pair.getPrivate());
            signer.update(SourceSignedInput.encode(scope, payload));
            String signed = Base64.getUrlEncoder().withoutPadding().encodeToString(signer.sign());
            String json = "{\"protocolVersion\":1,\"algorithm\":\"Ed25519\",\"issuer\":\"" + scope.issuer()
                    + "\",\"institution\":\"" + scope.institution() + "\",\"source\":\"" + scope.source()
                    + "\",\"sourceEpoch\":\"" + scope.sourceEpoch() + "\",\"signingKeyVersion\":\""
                    + scope.signingKeyVersion() + "\",\"sourceEventId\":\"" + scope.sourceEventId()
                    + "\",\"eventTime\":\"" + scope.eventTime() + "\",\"purpose\":\"" + scope.purpose()
                    + "\",\"audience\":\"" + scope.audience() + "\",\"payloadCommitment\":\""
                    + scope.payloadCommitment() + "\",\"signature\":\"" + signed + "\"}";
            return json.getBytes(StandardCharsets.UTF_8);
        }

        private Map<String, Integer> categoryCounts() {
            java.util.LinkedHashMap<String, Integer> counts = new java.util.LinkedHashMap<>();
            categoricalMapping.keySet().stream().sorted().forEach(category -> counts.put(category, 1));
            return Map.copyOf(counts);
        }

        private static byte[] sourcePayload(String eventId) {
            return ("{\"event\":\"" + eventId + "\",\"population\":\"population-1\",\"cohort\":\"cohort-1\","
                    + "\"observations\":[\"LOW\",\"MEDIUM\",\"HIGH\"]}")
                    .getBytes(StandardCharsets.UTF_8);
        }

        private ActivationAuthorityTrust.TrustedKey trusted(
                String issuer, String keyId, ActivationAuthorityTrust.Role role, KeyPair pair, boolean revoked) {
            String purpose = role == ActivationAuthorityTrust.Role.SOURCE_EVIDENCE_SIGNER
                    ? sourceScope.purpose() : ActivationAuthorityProof.PURPOSE;
            return new ActivationAuthorityTrust.TrustedKey(issuer, keyId, role, plan.scope().environment(),
                    plan.scope().institution(), plan.scope().source(), plan.scope().sourceEpoch(),
                    ActivationAuthorityProof.AUDIENCE,
                    purpose, publicKey(pair), NOW.minus(Duration.ofDays(1)),
                    NOW.plus(Duration.ofDays(1)), revoked);
        }

        private static EngineActivationPlan plan() {
            EngineActivationPlan.PolicyEvidence policy = new EngineActivationPlan.PolicyEvidence(
                    "local-policy", "r1", "fixture-evaluator", "r1", "snapshot-1", "population-1", "cohort-1",
                    "ordinal-method-v1", "quality-report-1");
            return new EngineActivationPlan(
                    FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, FraudEngineType.VELOCITY,
                    SCOPE, ExecutionPhase.POST_PUBLICATION, InformationTimeBasis.PRE_SCORE_SNAPSHOT,
                    new EngineActivationPlan.EngineIdentity("build-1", "artifact-a", "features-a"),
                    occurrenceBinding(SCOPE.environment()),
                    policy, "approval-a", NOW.minusSeconds(30), NOW.plusSeconds(90),
                    new EngineActivationPlan.EvidenceWindow(NOW.minusSeconds(60), NOW.minusSeconds(5), WINDOW),
                    java.util.Set.of(PermittedInfluence.DIAGNOSTIC_OUTPUT, PermittedInfluence.LATER_RISK_ASSESSMENT),
                    ContributionMethod.CATEGORICAL_EVIDENCE,
                    new EngineActivationPlan.ResourceRequirements(Duration.ofSeconds(2), Duration.ofMillis(500), 1, 1));
        }
    }

    private static EngineActivationPlan.OccurrenceBinding occurrenceBinding(
            EngineActivationPlan.Environment environment) {
        return new EngineActivationPlan.OccurrenceBinding(
                transactionSource(new EngineActivationPlan.Scope("institution-a", "source-a", "epoch-1", environment)),
                "e".repeat(64), TRANSACTION_COMMITMENT, "f".repeat(64),
                SCORED_EVENT_ID, SCORED_CREATED_AT, SCORED_FINGERPRINT, "initial");
    }

    private static SourceScope transactionSource(EngineActivationPlan.Scope scope) {
        return new SourceScope("fixture-transaction-source", scope.institution(), scope.source(), scope.sourceEpoch(),
                "transaction-key-1", "event-a", NOW.minusSeconds(60),
                scope.environment() == EngineActivationPlan.Environment.LOCAL_SIMULATION
                        ? SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION
                        : SourcePurpose.TRANSACTION_SOURCE_ATTESTATION,
                SourcePurpose.TRANSACTION_INGRESS_AUDIENCE, TRANSACTION_COMMITMENT);
    }

    private static KeyPair keyPair() {
        try {
            return KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        } catch (Exception unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

    private static String publicKey(KeyPair pair) {
        return Base64.getEncoder().encodeToString(pair.getPublic().getEncoded());
    }

    private static String sign(KeyPair pair, byte[] input) {
        try {
            Signature signer = Signature.getInstance("Ed25519");
            signer.initSign(pair.getPrivate());
            signer.update(input);
            return Base64.getEncoder().encodeToString(signer.sign());
        } catch (Exception unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }
}
