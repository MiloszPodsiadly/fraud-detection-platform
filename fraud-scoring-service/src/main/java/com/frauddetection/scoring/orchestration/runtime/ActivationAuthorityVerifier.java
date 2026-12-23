package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract.ContributionMethod;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.PermittedInfluence;
import com.frauddetection.common.events.source.SourceSignatureVerifier;
import com.frauddetection.common.events.source.SourceScope;

import java.math.BigDecimal;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Objects;

/** Verifies owner approval, evaluator assessment, source evidence and the current deployment trust snapshot. */
final class ActivationAuthorityVerifier {
    private final ActivationAuthorityTrustProvider trustProvider;

    ActivationAuthorityVerifier(ActivationAuthorityTrustProvider trustProvider) {
        this.trustProvider = Objects.requireNonNull(trustProvider);
    }

    Verification verify(
            EngineActivationPlan plan,
            ActivationAuthorityProof proof,
            SourceSignatureVerifier.Verified sourceEvidence,
            Instant now
    ) {
        if (plan == null || proof == null || proof.approval() == null || now == null) {
            return Verification.denied(DenialReason.EVIDENCE_REQUIRED);
        }
        final ActivationAuthorityTrust.Snapshot trust;
        try {
            trust = trustProvider.current();
        } catch (RuntimeException unavailable) {
            return Verification.denied(DenialReason.TRUST_MATERIAL_UNAVAILABLE);
        }
        if (trust == null || trust.keys().isEmpty()) {
            return Verification.denied(DenialReason.TRUST_MATERIAL_UNAVAILABLE);
        }
        String planBinding = ActivationAuthorityProof.planBinding(plan);
        ActivationAuthorityProof.ContributionPolicy policy = proof.policy();
        ActivationAuthorityTrust.TrustedKey policyOwner = trustedKey(
                trust, policy.issuer(), policy.keyId(), ActivationAuthorityTrust.Role.ACTIVATION_POLICY_OWNER,
                plan, policy.audience(), policy.purpose(), now);
        if (policyOwner == null) {
            return Verification.denied(DenialReason.POLICY_OWNER_NOT_CURRENTLY_AUTHORIZED);
        }
        if (!ActivationAuthorityProof.AUDIENCE.equals(policy.audience())
                || !ActivationAuthorityProof.PURPOSE.equals(policy.purpose())
                || !policy.planBinding().equals(planBinding)
                || !policy.policyId().equals(plan.policyEvidence().policyId())
                || !policy.policyRevision().equals(plan.policyEvidence().policyRevision())
                || !policy.evaluatorId().equals(plan.policyEvidence().evaluatorId())
                || !policy.evaluatorRevision().equals(plan.policyEvidence().evaluatorRevision())
                || !policy.evidenceSnapshotReference().equals(plan.policyEvidence().evidenceSnapshotReference())
                || !policy.populationReference().equals(plan.policyEvidence().populationReference())
                || !policy.cohortReference().equals(plan.policyEvidence().cohortReference())
                || policy.contributionMethod() != null && !policy.evidenceGroupingReference().matches("[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}")
                || !policy.permittedInfluences().containsAll(plan.permittedInfluence())
                || policy.contributionMethod() != plan.contributionMethod()
                || !Objects.equals(policy.methodReference(), plan.policyEvidence().contributionMethodReference())
                || !Objects.equals(policy.qualityEvidenceReference(), plan.policyEvidence().qualityEvidenceReference())
                || policy.validFrom().isBefore(plan.validFrom()) || policy.validUntil().isAfter(plan.validUntil())
                || now.isBefore(policy.validFrom()) || !now.isBefore(policy.validUntil())) {
            return Verification.denied(DenialReason.POLICY_BINDING_INVALID);
        }
        if (!signatureValid(policyOwner, ActivationAuthorityProof.policySigningBytes(policy), policy.signature())) {
            return Verification.denied(DenialReason.POLICY_SIGNATURE_INVALID);
        }
        ActivationAuthorityProof.Approval approval = proof.approval();
        ActivationAuthorityTrust.TrustedKey approver = trustedKey(
                trust, approval.issuer(), approval.keyId(), ActivationAuthorityTrust.Role.INDEPENDENT_ACTIVATION_APPROVER,
                plan, approval.audience(), approval.purpose(), now);
        if (approver == null) {
            return Verification.denied(DenialReason.APPROVER_NOT_CURRENTLY_AUTHORIZED);
        }
        if (!ActivationAuthorityProof.AUDIENCE.equals(approval.audience())
                || !ActivationAuthorityProof.PURPOSE.equals(approval.purpose())
                || !approval.approvalReference().equals(plan.approvalReference())
                || !approval.planBinding().equals(planBinding)
                || !approval.policyBinding().equals(policy.digest())
                || !approval.policyId().equals(plan.policyEvidence().policyId())
                || !approval.policyRevision().equals(plan.policyEvidence().policyRevision())
                || approval.environment() != plan.scope().environment()
                || !approval.institution().equals(plan.scope().institution())
                || !approval.source().equals(plan.scope().source())
                || !approval.sourceEpoch().equals(plan.scope().sourceEpoch())
                || approval.validFrom().isBefore(plan.validFrom())
                || approval.validUntil().isAfter(plan.validUntil())
                || now.isBefore(approval.validFrom()) || !now.isBefore(approval.validUntil())) {
            return Verification.denied(DenialReason.APPROVAL_BINDING_INVALID);
        }
        if (!signatureValid(approver, ActivationAuthorityProof.approvalSigningBytes(approval), approval.signature())) {
            return Verification.denied(DenialReason.APPROVAL_SIGNATURE_INVALID);
        }
        if (policyOwner.issuer().equals(approver.issuer()) || policyOwner.keyId().equals(approver.keyId())) {
            return Verification.denied(DenialReason.INDEPENDENT_APPROVER_REQUIRED);
        }

        boolean contributionAuthorized = plan.permittedInfluence().contains(PermittedInfluence.LATER_RISK_ASSESSMENT);
        ActivationAuthorityProof.EvidenceOrigin origin = plan.scope().environment()
                == EngineActivationPlan.Environment.LOCAL_SIMULATION
                ? ActivationAuthorityProof.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE
                : ActivationAuthorityProof.EvidenceOrigin.REAL_OWNER_EVIDENCE;
        if (!contributionAuthorized) {
            if (proof.assessment() != null || approval.assessmentBinding() != null) {
                return Verification.denied(DenialReason.UNEXPECTED_CONTRIBUTION_ASSESSMENT);
            }
            return Verification.verified(new VerifiedClaim(
                    plan, approval.approvalReference(), approval.issuer(), origin, now,
                    approval.validUntil(), trust.generation(), policy, null, null, this, proof, sourceEvidence));
        }

        ActivationAuthorityProof.Assessment assessment = proof.assessment();
        if (assessment == null || sourceEvidence == null) {
            return Verification.denied(DenialReason.QUALITY_EVIDENCE_REQUIRED);
        }
        ActivationAuthorityTrust.TrustedKey evaluator = trustedKey(
                trust, assessment.issuer(), assessment.keyId(), ActivationAuthorityTrust.Role.QUALITY_EVALUATOR,
                plan, assessment.audience(), assessment.purpose(), now);
        if (evaluator == null) {
            return Verification.denied(DenialReason.EVALUATOR_NOT_CURRENTLY_AUTHORIZED);
        }
        if (approver.issuer().equals(evaluator.issuer()) || approver.keyId().equals(evaluator.keyId())) {
            return Verification.denied(DenialReason.INDEPENDENT_ASSESSOR_REQUIRED);
        }
        if (!ActivationAuthorityProof.AUDIENCE.equals(assessment.audience())
                || !ActivationAuthorityProof.PURPOSE.equals(assessment.purpose())
                || !approval.approvalReference().equals(plan.approvalReference())
                || !assessment.planBinding().equals(planBinding)
                || !approval.planBinding().equals(planBinding)
                || !assessment.policyId().equals(plan.policyEvidence().policyId())
                || !assessment.policyRevision().equals(plan.policyEvidence().policyRevision())
                || !assessment.evaluatorId().equals(plan.policyEvidence().evaluatorId())
                || !assessment.evaluatorRevision().equals(plan.policyEvidence().evaluatorRevision())
                || !assessment.evidenceSnapshotReference().equals(plan.policyEvidence().evidenceSnapshotReference())
                || !assessment.populationReference().equals(plan.policyEvidence().populationReference())
                || !assessment.cohortReference().equals(plan.policyEvidence().cohortReference())
                || assessment.contributionMethod() != plan.contributionMethod()
                || !assessment.methodReference().equals(plan.policyEvidence().contributionMethodReference())
                || !assessment.qualityEvidenceReference().equals(plan.policyEvidence().qualityEvidenceReference())
                || !assessment.evidenceGroupingReference().equals(policy.evidenceGroupingReference())
                || !approval.policyId().equals(assessment.policyId())
                || !approval.policyRevision().equals(assessment.policyRevision())
                || !Objects.equals(approval.assessmentBinding(), assessment.digest())
                || assessment.origin() != origin
                || policyOwner.issuer().equals(evaluator.issuer()) || policyOwner.keyId().equals(evaluator.keyId())
                || assessment.assessedAt().isAfter(now) || !now.isBefore(assessment.validUntil())
                || assessment.validUntil().isAfter(approval.validUntil())
                || assessment.validUntil().isAfter(policy.validUntil())) {
            return Verification.denied(DenialReason.ASSESSMENT_BINDING_INVALID);
        }
        if (!signatureValid(evaluator, ActivationAuthorityProof.assessmentSigningBytes(assessment), assessment.signature())) {
            return Verification.denied(DenialReason.ASSESSMENT_SIGNATURE_INVALID);
        }

        DenialReason sourceDenial = verifySourceEvidence(trust, plan, assessment, sourceEvidence, now);
        if (sourceDenial != DenialReason.NONE) {
            return Verification.denied(sourceDenial);
        }
        if (sourceEvidence.scope().issuer().equals(approver.issuer())
                || sourceEvidence.scope().issuer().equals(evaluator.issuer())) {
            return Verification.denied(DenialReason.INDEPENDENT_ASSESSOR_REQUIRED);
        }
        DenialReason qualityDenial = verifyQualitySemantics(plan, policy, assessment);
        if (qualityDenial != DenialReason.NONE) {
            return Verification.denied(qualityDenial);
        }
        return Verification.verified(new VerifiedClaim(
                plan, approval.approvalReference(), approval.issuer(), origin, now,
                min(min(approval.validUntil(), assessment.validUntil()), policy.validUntil()), trust.generation(),
                policy, sourceEvidence.scope(), assessment.digest(), this, proof, sourceEvidence));
    }

    private DenialReason verifySourceEvidence(
            ActivationAuthorityTrust.Snapshot trust,
            EngineActivationPlan plan,
            ActivationAuthorityProof.Assessment assessment,
            SourceSignatureVerifier.Verified sourceEvidence,
            Instant now
    ) {
        SourceScope source = sourceEvidence.scope();
        if (!source.issuer().equals(assessment.sourceIssuer())
                || !source.sourceEventId().equals(plan.occurrence().sourceEventId())
                || !source.institution().equals(plan.scope().institution())
                || !source.institution().equals(assessment.institution())
                || !source.source().equals(plan.scope().source())
                || !source.source().equals(assessment.source())
                || !source.sourceEpoch().equals(plan.scope().sourceEpoch())
                || !source.sourceEpoch().equals(assessment.sourceEpoch())
                || !source.payloadCommitment().equals(plan.occurrence().eventCommitment())
                || !source.payloadCommitment().equals(assessment.sourcePayloadCommitment())
                || source.eventTime().isAfter(plan.evidenceWindow().cutoffAt())
                || source.eventTime().isAfter(now)) {
            return DenialReason.SOURCE_EVIDENCE_BINDING_INVALID;
        }
        String expectedPurpose = assessment.origin() == ActivationAuthorityProof.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE
                ? ActivationAuthorityProof.SYNTHETIC_SOURCE_PURPOSE : "engine-activation-quality-source";
        if (!expectedPurpose.equals(source.purpose())) {
            return DenialReason.SOURCE_EVIDENCE_PURPOSE_INVALID;
        }
        try {
            SourceSignatureVerifier verifier = new SourceSignatureVerifier(
                    trust.sourceVerificationProperties(), Clock.fixed(now, ZoneOffset.UTC));
            if (verifier.currentDenial(sourceEvidence) != null) {
                return DenialReason.SOURCE_EVIDENCE_REVOKED_OR_STALE;
            }
        } catch (RuntimeException unavailable) {
            return DenialReason.SOURCE_EVIDENCE_REVOKED_OR_STALE;
        }
        return DenialReason.NONE;
    }

    private DenialReason verifyQualitySemantics(
            EngineActivationPlan plan,
            ActivationAuthorityProof.ContributionPolicy policy,
            ActivationAuthorityProof.Assessment assessment
    ) {
        if (assessment.supportedObservations() < policy.minimumSupport()
                || assessment.maximumMissingRate().compareTo(policy.maximumMissingRate()) != 0
                || assessment.maximumOperationalFailureRate().compareTo(policy.maximumOperationalFailureRate()) != 0
                || assessment.observedMissingRate().compareTo(policy.maximumMissingRate()) > 0
                || assessment.observedOperationalFailureRate()
                .compareTo(policy.maximumOperationalFailureRate()) > 0) {
            return DenialReason.QUALITY_SUPPORT_INSUFFICIENT;
        }
        BigDecimal actualMissingRate = BigDecimal.valueOf(
                assessment.totalObservations() - assessment.supportedObservations())
                .divide(BigDecimal.valueOf(assessment.totalObservations()), 6, java.math.RoundingMode.HALF_UP);
        if (actualMissingRate.compareTo(assessment.observedMissingRate()) != 0) {
            return DenialReason.QUALITY_EVIDENCE_INCONSISTENT;
        }
        if ("EXCLUDE_AND_REPORT".equals(assessment.missingnessTreatment()) == false
                || "NO_ZERO_IMPUTATION".equals(assessment.fallbackTreatment()) == false) {
            return DenialReason.QUALITY_FALLBACK_UNSAFE;
        }
        if (plan.contributionMethod() == ContributionMethod.CATEGORICAL_EVIDENCE) {
            if (!categoricalSemanticsValid(assessment)
                    || !assessment.categoricalMapping().equals(policy.categoricalMapping())
                    || !assessment.missingnessTreatment().equals(policy.missingnessTreatment())
                    || !assessment.fallbackTreatment().equals(policy.fallbackTreatment())
                    || !assessment.outcomeSemantics().equals(policy.outcomeSemantics())) {
                return DenialReason.CATEGORICAL_MAPPING_INVALID;
            }
            String expectedSemantics = assessment.origin()
                    == ActivationAuthorityProof.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE
                    ? "SYNTHETIC_ORDINAL_RISK_MAX_V1" : "AUTHORIZED_CATEGORICAL_EVIDENCE";
            return expectedSemantics.equals(assessment.outcomeSemantics())
                    ? DenialReason.NONE : DenialReason.CATEGORICAL_MAPPING_INVALID;
        }
        if (plan.contributionMethod() == ContributionMethod.CALIBRATED_NUMERIC) {
            if (assessment.contributionMethod() != ContributionMethod.CALIBRATED_NUMERIC
                    || !"CALIBRATED_PROBABILITY".equals(assessment.outcomeSemantics())
                    || assessment.calibrationSampleCount() < assessment.supportedObservations()
                    || policy.maximumCalibrationError() == null || assessment.maximumCalibrationError() == null
                    || assessment.observedCalibrationError() == null
                    || assessment.maximumCalibrationError().compareTo(policy.maximumCalibrationError()) != 0
                    || assessment.observedCalibrationError().compareTo(policy.maximumCalibrationError()) > 0
                    || !assessment.outcomeSemantics().equals(policy.outcomeSemantics())
                    || !assessment.missingnessTreatment().equals(policy.missingnessTreatment())
                    || !assessment.fallbackTreatment().equals(policy.fallbackTreatment())
                    || !assessment.categoricalMapping().isEmpty() || !assessment.categoryCounts().isEmpty()) {
                return DenialReason.NUMERIC_QUALITY_UNSUPPORTED;
            }
            return DenialReason.NONE;
        }
        return DenialReason.QUALITY_METHOD_UNSUPPORTED;
    }

    private boolean categoricalSemanticsValid(ActivationAuthorityProof.Assessment assessment) {
        if (assessment.contributionMethod() != ContributionMethod.CATEGORICAL_EVIDENCE
                || assessment.categoricalMapping().size() < 2 || assessment.categoricalMapping().size() > 16
                || assessment.categoryCounts().isEmpty() || assessment.categoryCounts().size() > 16
                || assessment.calibrationSampleCount() != 0
                || assessment.maximumCalibrationError() != null || assessment.observedCalibrationError() != null) {
            return false;
        }
        var ordinals = new java.util.HashSet<Integer>();
        int support = 0;
        for (var mapping : assessment.categoricalMapping().entrySet()) {
            if (mapping.getKey() == null || !mapping.getKey().matches("[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}")
                    || mapping.getValue() == null || mapping.getValue() < 0 || mapping.getValue() > 4) {
                return false;
            }
            ordinals.add(mapping.getValue());
        }
        if (ordinals.size() < 2) {
            return false;
        }
        for (var count : assessment.categoryCounts().entrySet()) {
            if (!assessment.categoricalMapping().containsKey(count.getKey())
                    || count.getValue() == null || count.getValue() < 1) {
                return false;
            }
            support += count.getValue();
        }
        return support == assessment.supportedObservations();
    }

    private ActivationAuthorityTrust.TrustedKey trustedKey(
            ActivationAuthorityTrust.Snapshot trust,
            String issuer,
            String keyId,
            ActivationAuthorityTrust.Role expectedRole,
            EngineActivationPlan plan,
            String audience,
            String purpose,
            Instant now
    ) {
        ActivationAuthorityTrust.TrustedKey key = trust.find(issuer, keyId);
        if (key == null || key.revoked() || key.role() != expectedRole
                || key.environment() != plan.scope().environment()
                || !key.institution().equals(plan.scope().institution())
                || !key.source().equals(plan.scope().source())
                || !key.sourceEpoch().equals(plan.scope().sourceEpoch())
                || !key.audience().equals(audience) || !key.purpose().equals(purpose)
                || now.isBefore(key.validFrom()) || !now.isBefore(key.validUntil())) {
            return null;
        }
        return key;
    }

    private boolean signatureValid(ActivationAuthorityTrust.TrustedKey trustKey, byte[] input, String signatureBase64) {
        try {
            byte[] encodedKey = Base64.getDecoder().decode(trustKey.publicKeyBase64());
            if (!Base64.getEncoder().encodeToString(encodedKey).equals(trustKey.publicKeyBase64())) {
                return false;
            }
            PublicKey key = KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(encodedKey));
            byte[] signatureBytes = Base64.getDecoder().decode(signatureBase64);
            if (signatureBytes.length != 64 || !Base64.getEncoder().encodeToString(signatureBytes).equals(signatureBase64)) {
                return false;
            }
            Signature verifier = Signature.getInstance("Ed25519");
            verifier.initVerify(key);
            verifier.update(input);
            return verifier.verify(signatureBytes);
        } catch (GeneralSecurityException | IllegalArgumentException invalid) {
            return false;
        }
    }

    private Instant min(Instant left, Instant right) { return left.isBefore(right) ? left : right; }

    enum DenialReason {
        NONE,
        EVIDENCE_REQUIRED,
        TRUST_MATERIAL_UNAVAILABLE,
        APPROVER_NOT_CURRENTLY_AUTHORIZED,
        APPROVAL_BINDING_INVALID,
        APPROVAL_SIGNATURE_INVALID,
        INDEPENDENT_APPROVER_REQUIRED,
        UNEXPECTED_CONTRIBUTION_ASSESSMENT,
        QUALITY_EVIDENCE_REQUIRED,
        EVALUATOR_NOT_CURRENTLY_AUTHORIZED,
        INDEPENDENT_ASSESSOR_REQUIRED,
        POLICY_OWNER_NOT_CURRENTLY_AUTHORIZED,
        POLICY_BINDING_INVALID,
        POLICY_SIGNATURE_INVALID,
        ASSESSMENT_BINDING_INVALID,
        ASSESSMENT_SIGNATURE_INVALID,
        SOURCE_EVIDENCE_BINDING_INVALID,
        SOURCE_EVIDENCE_PURPOSE_INVALID,
        SOURCE_EVIDENCE_REVOKED_OR_STALE,
        QUALITY_SUPPORT_INSUFFICIENT,
        QUALITY_EVIDENCE_INCONSISTENT,
        QUALITY_FALLBACK_UNSAFE,
        CATEGORICAL_MAPPING_INVALID,
        NUMERIC_QUALITY_UNSUPPORTED,
        QUALITY_METHOD_UNSUPPORTED
    }

    record Verification(VerifiedActivationCapability capability, DenialReason denialReason) {
        Verification {
            Objects.requireNonNull(denialReason);
            if ((capability == null) != (denialReason != DenialReason.NONE)) {
                throw new IllegalArgumentException("ACTIVATION_VERIFICATION_RESULT_INVALID");
            }
        }

        boolean verified() { return capability != null; }
        private static Verification verified(VerifiedClaim claim) {
            return new Verification(VerifiedActivationCapability.issue(claim), DenialReason.NONE);
        }
        private static Verification denied(DenialReason reason) { return new Verification(null, reason); }
    }

    static final class VerifiedClaim {
        private final EngineActivationPlan plan;
        private final String approvalReference;
        private final String issuerReference;
        private final ActivationAuthorityProof.EvidenceOrigin evidenceOrigin;
        private final Instant verifiedAt;
        private final Instant validUntil;
        private final long trustGeneration;
        private final ActivationAuthorityProof.ContributionPolicy contributionPolicy;
        private final SourceScope sourceScope;
        private final String assessmentBinding;
        private final ActivationAuthorityVerifier verifier;
        private final ActivationAuthorityProof authorityProof;
        private final SourceSignatureVerifier.Verified sourceEvidence;

        private VerifiedClaim(EngineActivationPlan plan, String approvalReference, String issuerReference,
                ActivationAuthorityProof.EvidenceOrigin evidenceOrigin, Instant verifiedAt, Instant validUntil,
                long trustGeneration, ActivationAuthorityProof.ContributionPolicy contributionPolicy,
                SourceScope sourceScope, String assessmentBinding, ActivationAuthorityVerifier verifier,
                ActivationAuthorityProof authorityProof, SourceSignatureVerifier.Verified sourceEvidence) {
            this.plan = plan;
            this.approvalReference = approvalReference;
            this.issuerReference = issuerReference;
            this.evidenceOrigin = evidenceOrigin;
            this.verifiedAt = verifiedAt;
            this.validUntil = validUntil;
            this.trustGeneration = trustGeneration;
            this.contributionPolicy = Objects.requireNonNull(contributionPolicy);
            this.sourceScope = sourceScope;
            this.assessmentBinding = assessmentBinding;
            this.verifier = Objects.requireNonNull(verifier);
            this.authorityProof = Objects.requireNonNull(authorityProof);
            this.sourceEvidence = sourceEvidence;
        }

        EngineActivationPlan plan() { return plan; }
        String approvalReference() { return approvalReference; }
        String issuerReference() { return issuerReference; }
        ActivationAuthorityProof.EvidenceOrigin evidenceOrigin() { return evidenceOrigin; }
        Instant verifiedAt() { return verifiedAt; }
        Instant validUntil() { return validUntil; }
        long trustGeneration() { return trustGeneration; }
        ActivationAuthorityProof.ContributionPolicy contributionPolicy() { return contributionPolicy; }
        SourceScope sourceScope() { return sourceScope; }
        String assessmentBinding() { return assessmentBinding; }
        ActivationAuthorityVerifier verifier() { return verifier; }
        ActivationAuthorityProof authorityProof() { return authorityProof; }
        SourceSignatureVerifier.Verified sourceEvidence() { return sourceEvidence; }
    }
}
