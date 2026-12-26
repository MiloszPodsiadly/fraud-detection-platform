package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.common.events.source.SourceSignatureVerifier;

import java.time.Instant;
import java.util.Objects;

/** Opaque in-process result that only the cryptographic authority verifier can issue. */
final class VerifiedActivationCapability {
    private final EngineActivationPlan approvedPlan;
    private final String approvalReference;
    private final String issuerReference;
    private final ActivationAuthorityProof.EvidenceOrigin evidenceOrigin;
    private final Instant verifiedAt;
    private final Instant validUntil;
    private final long trustGeneration;
    private final ActivationAuthorityProof.ContributionPolicy contributionPolicy;
    private final SourceScope qualityEvidenceSource;
    private final String assessmentBinding;
    private final ActivationAuthorityVerifier authorityVerifier;
    private final ActivationAuthorityProof authorityProof;
    private final SourceSignatureVerifier.Verified sourceEvidence;

    private VerifiedActivationCapability(ActivationAuthorityVerifier.VerifiedClaim claim) {
        Objects.requireNonNull(claim, "ACTIVATION_VERIFIED_CLAIM_REQUIRED");
        this.approvedPlan = claim.plan();
        this.approvalReference = claim.approvalReference();
        this.issuerReference = claim.issuerReference();
        this.evidenceOrigin = claim.evidenceOrigin();
        this.verifiedAt = claim.verifiedAt();
        this.validUntil = claim.validUntil();
        this.trustGeneration = claim.trustGeneration();
        this.contributionPolicy = claim.contributionPolicy();
        this.qualityEvidenceSource = claim.qualityEvidenceSource();
        this.assessmentBinding = claim.assessmentBinding();
        this.authorityVerifier = claim.verifier();
        this.authorityProof = claim.authorityProof();
        this.sourceEvidence = claim.sourceEvidence();
    }

    static VerifiedActivationCapability issue(ActivationAuthorityVerifier.VerifiedClaim claim) {
        return new VerifiedActivationCapability(claim);
    }

    EngineActivationPlan approvedPlan() { return approvedPlan; }
    String approvalReference() { return approvalReference; }
    String issuerReference() { return issuerReference; }
    ActivationAuthorityProof.EvidenceOrigin evidenceOrigin() { return evidenceOrigin; }
    Instant verifiedAt() { return verifiedAt; }
    Instant validUntil() { return validUntil; }
    long trustGeneration() { return trustGeneration; }
    ActivationAuthorityProof.ContributionPolicy contributionPolicy() { return contributionPolicy; }
    SourceScope qualityEvidenceSource() { return qualityEvidenceSource; }
    String assessmentBinding() { return assessmentBinding; }
    boolean currentlyValidAt(Instant now) {
        return authorityVerifier.verify(approvedPlan, authorityProof, sourceEvidence, now).verified();
    }
    boolean currentlyValidFor(EngineActivationPlan.ObservedExecutionBinding currentExecution, Instant now) {
        return currentExecution != null && now != null
                && EngineActivationPlanResolver.matches(approvedPlan, currentExecution)
                && currentlyValidAt(now);
    }

    @Override public String toString() { return "VerifiedActivationCapability[redacted]"; }
}
