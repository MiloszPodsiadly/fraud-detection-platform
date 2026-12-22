package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.source.SourceSignatureVerifier;

import java.time.Instant;
import java.time.Duration;
import java.util.Objects;
import java.util.Optional;

/**
 * Pure binding check. Authority proof and revocation material are reverified on every call.
 */
final class EngineActivationPlanResolver {
    private final ActivationAuthorityVerifier authorityVerifier;

    EngineActivationPlanResolver(ActivationAuthorityVerifier authorityVerifier) {
        this.authorityVerifier = Objects.requireNonNull(authorityVerifier);
    }

    Resolution resolve(
            EngineActivationPlan requestedPlan,
            EngineActivationPlan.ObservedExecutionBinding currentExecution,
            ActivationAuthorityProof authorityProof,
            SourceSignatureVerifier.Verified sourceEvidence,
            Instant now
    ) {
        if (requestedPlan == null || currentExecution == null || now == null) {
            return Resolution.denied(DenialReason.REQUIRED_INPUT_MISSING);
        }
        if (!matches(requestedPlan, currentExecution)) {
            return Resolution.denied(DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);
        }
        EngineActivationPlan.EvidenceWindow evidenceWindow = requestedPlan.evidenceWindow();
        if (evidenceWindow.inputAvailableAt().isAfter(evidenceWindow.cutoffAt())) {
            return Resolution.denied(DenialReason.INPUT_AFTER_CUTOFF);
        }
        if (evidenceWindow.cutoffAt().isAfter(now)) {
            return Resolution.denied(DenialReason.CUTOFF_IN_FUTURE);
        }
        if (Duration.between(evidenceWindow.inputAvailableAt(), now)
                .compareTo(evidenceWindow.maximumInputAge()) > 0) {
            return Resolution.denied(DenialReason.EVIDENCE_STALE);
        }
        if (now.isBefore(requestedPlan.validFrom())) {
            return Resolution.denied(DenialReason.PLAN_NOT_YET_VALID);
        }
        if (!now.isBefore(requestedPlan.validUntil())) {
            return Resolution.denied(DenialReason.PLAN_EXPIRED);
        }
        if (authorityProof == null) {
            return Resolution.denied(DenialReason.VERIFIED_AUTHORITY_MISSING);
        }
        ActivationAuthorityVerifier.Verification verification = authorityVerifier.verify(
                requestedPlan, authorityProof, sourceEvidence, now);
        if (!verification.verified()) {
            return Resolution.denied(mapDenial(verification.denialReason()));
        }
        VerifiedActivationCapability capability = verification.capability();
        if (!requestedPlan.equals(capability.approvedPlan())
                || !requestedPlan.approvalReference().equals(capability.approvalReference())) {
            return Resolution.denied(DenialReason.APPROVED_PLAN_BINDING_MISMATCH);
        }
        if (capability.verifiedAt().isAfter(now)) {
            return Resolution.denied(DenialReason.VERIFICATION_TIME_INVALID);
        }
        if (!now.isBefore(capability.validUntil())) {
            return Resolution.denied(DenialReason.AUTHORITY_REVOKED);
        }
        if (requestedPlan.scope().environment() == EngineActivationPlan.Environment.LOCAL_SIMULATION
                && capability.evidenceOrigin() != ActivationAuthorityProof.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE) {
            return Resolution.denied(DenialReason.SIMULATION_FIXTURE_AUTHORITY_REQUIRED);
        }
        if (requestedPlan.scope().environment() != EngineActivationPlan.Environment.LOCAL_SIMULATION
                && capability.evidenceOrigin() == ActivationAuthorityProof.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE) {
            return Resolution.denied(DenialReason.SYNTHETIC_AUTHORITY_IN_LIVE_SCOPE);
        }
        return Resolution.eligible(requestedPlan, capability);
    }

    private DenialReason mapDenial(ActivationAuthorityVerifier.DenialReason reason) {
        return switch (reason) {
            case TRUST_MATERIAL_UNAVAILABLE -> DenialReason.VERIFIED_AUTHORITY_MISSING;
            case APPROVER_NOT_CURRENTLY_AUTHORIZED, POLICY_OWNER_NOT_CURRENTLY_AUTHORIZED,
                    EVALUATOR_NOT_CURRENTLY_AUTHORIZED,
                    SOURCE_EVIDENCE_REVOKED_OR_STALE -> DenialReason.AUTHORITY_REVOKED;
            case INDEPENDENT_ASSESSOR_REQUIRED -> DenialReason.INDEPENDENT_APPROVER_REQUIRED;
            default -> DenialReason.AUTHORITY_EVIDENCE_INVALID;
        };
    }

    private static boolean matches(
            EngineActivationPlan plan,
            EngineActivationPlan.ObservedExecutionBinding current
    ) {
        return plan.engineId().equals(current.engineId())
                && plan.engineType() == current.engineType()
                && plan.scope().equals(current.scope())
                && plan.executionPhase() == current.executionPhase()
                && plan.informationTimeBasis() == current.informationTimeBasis()
                && plan.engineIdentity().equals(current.engineIdentity())
                && plan.occurrence().equals(current.occurrence())
                && plan.policyEvidence().equals(current.policyEvidence())
                && plan.evidenceWindow().equals(current.evidenceWindow())
                && plan.permittedInfluence().equals(current.permittedInfluence())
                && plan.contributionMethod() == current.contributionMethod()
                && plan.resourceRequirements().equals(current.resourceRequirements());
    }

    enum DenialReason {
        NONE,
        REQUIRED_INPUT_MISSING,
        CURRENT_EXECUTION_BINDING_MISMATCH,
        VERIFIED_AUTHORITY_MISSING,
        AUTHORITY_REVOKED,
        INDEPENDENT_APPROVER_REQUIRED,
        AUTHORITY_EVIDENCE_INVALID,
        APPROVED_PLAN_BINDING_MISMATCH,
        VERIFICATION_TIME_INVALID,
        PLAN_NOT_YET_VALID,
        PLAN_EXPIRED,
        INPUT_AFTER_CUTOFF,
        CUTOFF_IN_FUTURE,
        EVIDENCE_STALE,
        SIMULATION_FIXTURE_AUTHORITY_REQUIRED,
        SYNTHETIC_AUTHORITY_IN_LIVE_SCOPE
    }

    record Resolution(
            Optional<EngineActivationPlan> effectivePlan,
            VerifiedActivationCapability capability,
            DenialReason denialReason
    ) {
        Resolution {
            Objects.requireNonNull(effectivePlan, "ACTIVATION_EFFECTIVE_PLAN_REQUIRED");
            Objects.requireNonNull(denialReason, "ACTIVATION_DENIAL_REASON_REQUIRED");
            if (effectivePlan.isPresent() == (denialReason != DenialReason.NONE)
                    || effectivePlan.isPresent() != (capability != null)
                    || capability != null && !capability.approvedPlan().equals(effectivePlan.orElseThrow())) {
                throw new IllegalArgumentException("ACTIVATION_RESOLUTION_INCONSISTENT");
            }
        }

        boolean eligible() { return capability != null; }

        private static Resolution eligible(EngineActivationPlan plan, VerifiedActivationCapability capability) {
            return new Resolution(Optional.of(plan), Objects.requireNonNull(capability), DenialReason.NONE);
        }

        private static Resolution denied(DenialReason reason) {
            return new Resolution(Optional.empty(), null, reason);
        }
    }
}
