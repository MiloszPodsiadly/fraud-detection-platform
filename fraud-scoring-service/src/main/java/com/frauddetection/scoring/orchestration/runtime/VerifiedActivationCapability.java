package com.frauddetection.scoring.orchestration.runtime;

import java.time.Instant;
import java.util.Objects;

/**
 * Opaque private handoff from an independent activation verifier. A plan or
 * configuration value is not a capability. No owner verifier or approved
 * handoff exists yet, so this type deliberately has no construction path.
 */
final class VerifiedActivationCapability {
    private final EngineActivationPlan approvedPlan;
    private final String approvalReference;
    private final String issuerReference;
    private final AuthorityRole authorityRole;
    private final VerificationState verificationState;
    private final EvidenceOrigin evidenceOrigin;
    private final Instant verifiedAt;

    private VerifiedActivationCapability(
            EngineActivationPlan approvedPlan,
            String approvalReference,
            String issuerReference,
            AuthorityRole authorityRole,
            VerificationState verificationState,
            EvidenceOrigin evidenceOrigin,
            Instant verifiedAt
    ) {
        this.approvedPlan = Objects.requireNonNull(approvedPlan, "ACTIVATION_APPROVED_PLAN_REQUIRED");
        EngineActivationPlan.requireReference(approvalReference, "ACTIVATION_APPROVAL_REFERENCE_INVALID");
        EngineActivationPlan.requireReference(issuerReference, "ACTIVATION_ISSUER_REFERENCE_INVALID");
        this.approvalReference = approvalReference;
        this.issuerReference = issuerReference;
        this.authorityRole = Objects.requireNonNull(authorityRole, "ACTIVATION_AUTHORITY_ROLE_REQUIRED");
        this.verificationState = Objects.requireNonNull(verificationState, "ACTIVATION_VERIFICATION_STATE_REQUIRED");
        this.evidenceOrigin = Objects.requireNonNull(evidenceOrigin, "ACTIVATION_EVIDENCE_ORIGIN_REQUIRED");
        this.verifiedAt = Objects.requireNonNull(verifiedAt, "ACTIVATION_VERIFIED_AT_REQUIRED");
    }

    EngineActivationPlan approvedPlan() { return approvedPlan; }
    String approvalReference() { return approvalReference; }
    String issuerReference() { return issuerReference; }
    AuthorityRole authorityRole() { return authorityRole; }
    VerificationState verificationState() { return verificationState; }
    EvidenceOrigin evidenceOrigin() { return evidenceOrigin; }
    Instant verifiedAt() { return verifiedAt; }

    enum AuthorityRole { INDEPENDENT_ACTIVATION_APPROVER, OTHER }

    enum VerificationState { VERIFIED, UNVERIFIED, REVOKED, AMBIGUOUS }

    enum EvidenceOrigin { REAL_AUTHORITY, LOCAL_SIMULATION_FIXTURE }

    @Override public String toString() { return "VerifiedActivationCapability[redacted]"; }
}
