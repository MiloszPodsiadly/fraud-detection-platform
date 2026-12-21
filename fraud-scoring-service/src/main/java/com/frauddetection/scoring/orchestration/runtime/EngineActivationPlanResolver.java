package com.frauddetection.scoring.orchestration.runtime;

import java.time.Instant;
import java.util.Objects;
import java.util.Optional;

/**
 * Pure binding check; it never changes registration, execution or decision state.
 * No verified capability can currently be issued, so every candidate remains denied.
 */
final class EngineActivationPlanResolver {

    Resolution resolve(
            EngineActivationPlan requestedPlan,
            EngineActivationPlan.ExecutionBinding currentExecution,
            VerifiedActivationCapability capability,
            Instant now
    ) {
        if (requestedPlan == null || currentExecution == null || now == null) {
            return Resolution.denied(DenialReason.REQUIRED_INPUT_MISSING);
        }
        if (!requestedPlan.executionBinding().equals(currentExecution)) {
            return Resolution.denied(DenialReason.CURRENT_EXECUTION_BINDING_MISMATCH);
        }
        if (capability == null) {
            return Resolution.denied(DenialReason.VERIFIED_AUTHORITY_MISSING);
        }
        if (capability.verificationState() != VerifiedActivationCapability.VerificationState.VERIFIED) {
            return Resolution.denied(switch (capability.verificationState()) {
                case UNVERIFIED -> DenialReason.AUTHORITY_UNVERIFIED;
                case REVOKED -> DenialReason.AUTHORITY_REVOKED;
                case AMBIGUOUS -> DenialReason.AUTHORITY_AMBIGUOUS;
                case VERIFIED -> throw new IllegalStateException("ACTIVATION_STATE_HANDLING_INVALID");
            });
        }
        if (capability.authorityRole() != VerifiedActivationCapability.AuthorityRole.INDEPENDENT_ACTIVATION_APPROVER) {
            return Resolution.denied(DenialReason.INDEPENDENT_APPROVER_REQUIRED);
        }
        if (!requestedPlan.equals(capability.approvedPlan())
                || !requestedPlan.approvalReference().equals(capability.approvalReference())) {
            return Resolution.denied(DenialReason.APPROVED_PLAN_BINDING_MISMATCH);
        }
        if (capability.verifiedAt().isAfter(now)) {
            return Resolution.denied(DenialReason.VERIFICATION_TIME_INVALID);
        }
        if (now.isBefore(requestedPlan.validFrom())) {
            return Resolution.denied(DenialReason.PLAN_NOT_YET_VALID);
        }
        if (!now.isBefore(requestedPlan.validUntil())) {
            return Resolution.denied(DenialReason.PLAN_EXPIRED);
        }
        if (requestedPlan.scope().environment() == EngineActivationPlan.Environment.LOCAL_SIMULATION
                && capability.evidenceOrigin() != VerifiedActivationCapability.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE) {
            return Resolution.denied(DenialReason.SIMULATION_FIXTURE_AUTHORITY_REQUIRED);
        }
        if (requestedPlan.scope().environment() != EngineActivationPlan.Environment.LOCAL_SIMULATION
                && capability.evidenceOrigin() == VerifiedActivationCapability.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE) {
            return Resolution.denied(DenialReason.SYNTHETIC_AUTHORITY_IN_LIVE_SCOPE);
        }
        return Resolution.eligible(requestedPlan);
    }

    enum DenialReason {
        NONE,
        REQUIRED_INPUT_MISSING,
        CURRENT_EXECUTION_BINDING_MISMATCH,
        VERIFIED_AUTHORITY_MISSING,
        AUTHORITY_UNVERIFIED,
        AUTHORITY_REVOKED,
        AUTHORITY_AMBIGUOUS,
        INDEPENDENT_APPROVER_REQUIRED,
        APPROVED_PLAN_BINDING_MISMATCH,
        VERIFICATION_TIME_INVALID,
        PLAN_NOT_YET_VALID,
        PLAN_EXPIRED,
        SIMULATION_FIXTURE_AUTHORITY_REQUIRED,
        SYNTHETIC_AUTHORITY_IN_LIVE_SCOPE
    }

    record Resolution(Optional<EngineActivationPlan> effectivePlan, DenialReason denialReason) {
        Resolution {
            Objects.requireNonNull(effectivePlan, "ACTIVATION_EFFECTIVE_PLAN_REQUIRED");
            Objects.requireNonNull(denialReason, "ACTIVATION_DENIAL_REASON_REQUIRED");
            if (effectivePlan.isPresent() == (denialReason != DenialReason.NONE)) {
                throw new IllegalArgumentException("ACTIVATION_RESOLUTION_INCONSISTENT");
            }
        }

        boolean eligible() { return effectivePlan.isPresent(); }

        private static Resolution eligible(EngineActivationPlan plan) {
            return new Resolution(Optional.of(plan), DenialReason.NONE);
        }

        private static Resolution denied(DenialReason reason) {
            return new Resolution(Optional.empty(), reason);
        }
    }
}
