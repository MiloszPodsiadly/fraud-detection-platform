"""Pure, fail-closed eligibility checks for owner-admitted offline evidence."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import Enum
import re

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    AssuranceContractError,
    AssuranceReason,
    AssessmentContext,
    AssessmentScopeKind,
    CoverageAssessment,
    CoverageCompleteness,
    CoverageFreshness,
    EngineIdentity,
    EvidenceObservation,
    EvidenceOwner,
    EvidenceState,
    EvidenceTimeBasis,
    ReasonCode,
    RetentionPolicyState,
)


_COMMITMENT_PATTERN = re.compile(r"[a-f0-9]{64}")


class EvidenceUse(str, Enum):
    SCORING_TIME_COMPARISON = "SCORING_TIME_COMPARISON"
    RETROSPECTIVE_DIAGNOSTIC = "RETROSPECTIVE_DIAGNOSTIC"


class EvidenceEligibilityState(str, Enum):
    ELIGIBLE = "ELIGIBLE"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    BLOCKED = "BLOCKED"


class EvidenceTemporalClassification(str, Enum):
    KNOWN_AT_DECISION = "KNOWN_AT_DECISION"
    LATER_OCCURRENCE_BINDING = "LATER_OCCURRENCE_BINDING"
    RETROSPECTIVE_DIAGNOSTIC = "RETROSPECTIVE_DIAGNOSTIC"
    POST_DECISION = "POST_DECISION"


@dataclass(frozen=True)
class EvidenceEligibility:
    state: EvidenceEligibilityState
    reason: AssuranceReason | None = None
    temporal_classification: EvidenceTemporalClassification | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.state, EvidenceEligibilityState):
            raise AssuranceContractError("EVIDENCE_ELIGIBILITY_STATE_INVALID")
        if self.reason is not None and not isinstance(self.reason, AssuranceReason):
            raise AssuranceContractError("EVIDENCE_ELIGIBILITY_REASON_INVALID")
        if self.temporal_classification is not None and not isinstance(
            self.temporal_classification, EvidenceTemporalClassification
        ):
            raise AssuranceContractError("EVIDENCE_TEMPORAL_CLASSIFICATION_INVALID")
        if self.state == EvidenceEligibilityState.ELIGIBLE:
            if self.reason is not None:
                raise AssuranceContractError("ELIGIBLE_EVIDENCE_HAS_REASON")
        elif self.reason is None:
            raise AssuranceContractError("INELIGIBLE_EVIDENCE_REASON_REQUIRED")


class EvidenceEligibilityPolicy:
    """Checks joins after an owner adapter has already verified its own evidence.

    This policy never reads private stores or establishes source authority. Its inputs
    must come from the corresponding owner admission/read path.
    """

    @staticmethod
    def assess_coverage(
        coverage: CoverageAssessment,
        context: AssessmentContext,
        expected_engine: EngineIdentity,
    ) -> EvidenceEligibility:
        if not isinstance(coverage, CoverageAssessment) or not isinstance(context, AssessmentContext):
            raise AssuranceContractError("EVIDENCE_COVERAGE_REQUEST_INVALID")
        if not isinstance(expected_engine, EngineIdentity):
            raise AssuranceContractError("EVIDENCE_COVERAGE_ENGINE_INVALID")
        if coverage.engine != expected_engine or coverage.scope_commitment != context.scope_commitment:
            return _insufficient(ReasonCode.COVERAGE_INVALID)
        if coverage.cutoff > context.as_of:
            return _blocked(ReasonCode.ASSESSMENT_INVALID)
        if coverage.completeness != CoverageCompleteness.COMPLETE:
            return _insufficient(_coverage_reason(coverage, ReasonCode.COVERAGE_INCOMPLETE))
        if coverage.freshness != CoverageFreshness.FRESH:
            return _insufficient(_coverage_reason(coverage, ReasonCode.COVERAGE_STALE))
        if (
            context.scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE
            and coverage.occurrence_commitment != context.occurrence_commitment
        ):
            return _insufficient(ReasonCode.COVERAGE_INVALID)
        if coverage.retention_policy_state != RetentionPolicyState.APPROVED:
            return _blocked(ReasonCode.POLICY_UNAPPROVED)
        coverage_commitments = {
            coverage.population_commitment,
            coverage.source_epoch_commitment,
            coverage.source_key_commitment,
        }
        if coverage_commitments.intersection(context.invalidation_commitments):
            return _insufficient(ReasonCode.COVERAGE_INVALID)
        if coverage.retention_policy_commitment in context.invalidation_commitments:
            return _blocked(ReasonCode.POLICY_UNAPPROVED)
        return EvidenceEligibility(EvidenceEligibilityState.ELIGIBLE)

    @staticmethod
    def assess_evidence(
        observation: EvidenceObservation,
        coverage: CoverageAssessment,
        context: AssessmentContext,
        expected_engine: EngineIdentity,
        expected_owner: EvidenceOwner,
        expected_occurrence_commitment: str,
        expected_source_binding_commitment: str,
        expected_evidence_identity_commitment: str,
        use: EvidenceUse,
        decision_cutoff: datetime | None = None,
    ) -> EvidenceEligibility:
        if (
            not isinstance(observation, EvidenceObservation)
            or not isinstance(coverage, CoverageAssessment)
            or not isinstance(context, AssessmentContext)
            or not isinstance(expected_engine, EngineIdentity)
            or not isinstance(expected_owner, EvidenceOwner)
            or not isinstance(use, EvidenceUse)
        ):
            raise AssuranceContractError("EVIDENCE_ELIGIBILITY_REQUEST_INVALID")
        _require_commitment(expected_occurrence_commitment, "expected_occurrence")
        _require_commitment(expected_source_binding_commitment, "expected_source_binding")
        _require_commitment(expected_evidence_identity_commitment, "expected_evidence_identity")
        if decision_cutoff is not None and (
            not isinstance(decision_cutoff, datetime)
            or decision_cutoff.tzinfo is None
            or decision_cutoff.utcoffset() != timedelta(0)
            or decision_cutoff > context.as_of
        ):
            raise AssuranceContractError("EVIDENCE_DECISION_CUTOFF_INVALID")
        if (
            context.scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE
            and decision_cutoff is not None
            and decision_cutoff != context.decision_cutoff
        ):
            raise AssuranceContractError("EVIDENCE_DECISION_CUTOFF_MISMATCH")
        effective_decision_cutoff = decision_cutoff or context.decision_cutoff

        subject = observation.subject
        if (
            subject.engine != expected_engine
            or subject.owner != expected_owner
            or subject.scope_commitment != context.scope_commitment
            or subject.occurrence_commitment != expected_occurrence_commitment
        ):
            return _insufficient(ReasonCode.EVIDENCE_INVALID)
        if (
            context.scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE
            and expected_occurrence_commitment != context.occurrence_commitment
        ):
            return _insufficient(ReasonCode.EVIDENCE_INVALID)
        if observation.state != EvidenceState.PRESENT:
            return _insufficient(_evidence_reason(observation.state))
        if (
            subject.source_binding_commitment != expected_source_binding_commitment
            or subject.evidence_identity_commitment != expected_evidence_identity_commitment
        ):
            return _insufficient(ReasonCode.EVIDENCE_INVALID)
        if any(
            instant > context.as_of
            for instant in (subject.effective_at, subject.observed_at, subject.committed_at)
        ):
            return _insufficient(ReasonCode.EVIDENCE_INVALID)

        coverage_result = EvidenceEligibilityPolicy.assess_coverage(coverage, context, expected_engine)
        if coverage_result.state != EvidenceEligibilityState.ELIGIBLE:
            return coverage_result
        if coverage.row_count == 0:
            return _insufficient(ReasonCode.EVIDENCE_INVALID)
        if (
            subject.coverage_population_commitment != coverage.population_commitment
            or subject.source_epoch_commitment != coverage.source_epoch_commitment
            or subject.source_key_commitment != coverage.source_key_commitment
        ):
            return _insufficient(ReasonCode.EVIDENCE_INVALID)

        subject_commitments = {
            subject.source_binding_commitment,
            subject.evidence_identity_commitment,
            subject.coverage_population_commitment,
            subject.source_epoch_commitment,
            subject.source_key_commitment,
        }
        if subject_commitments.intersection(context.invalidation_commitments):
            return _insufficient(ReasonCode.EVIDENCE_INVALID)

        if use == EvidenceUse.SCORING_TIME_COMPARISON:
            if subject.time_basis != EvidenceTimeBasis.SCORING_TIME or effective_decision_cutoff is None:
                return _insufficient(
                    ReasonCode.EVIDENCE_INVALID,
                    EvidenceTemporalClassification.RETROSPECTIVE_DIAGNOSTIC
                    if subject.time_basis == EvidenceTimeBasis.RETROSPECTIVE
                    else None,
                )
            if subject.effective_at > effective_decision_cutoff or subject.observed_at > effective_decision_cutoff:
                return _insufficient(ReasonCode.EVIDENCE_INVALID, EvidenceTemporalClassification.POST_DECISION)
            classification = (
                EvidenceTemporalClassification.KNOWN_AT_DECISION
                if subject.committed_at <= effective_decision_cutoff
                else EvidenceTemporalClassification.LATER_OCCURRENCE_BINDING
            )
        elif subject.time_basis == EvidenceTimeBasis.RETROSPECTIVE:
            classification = EvidenceTemporalClassification.RETROSPECTIVE_DIAGNOSTIC
        elif effective_decision_cutoff is None:
            classification = EvidenceTemporalClassification.KNOWN_AT_DECISION
        elif subject.effective_at > effective_decision_cutoff or subject.observed_at > effective_decision_cutoff:
            classification = EvidenceTemporalClassification.POST_DECISION
        elif subject.committed_at <= effective_decision_cutoff:
            classification = EvidenceTemporalClassification.KNOWN_AT_DECISION
        else:
            classification = EvidenceTemporalClassification.LATER_OCCURRENCE_BINDING

        return EvidenceEligibility(
            EvidenceEligibilityState.ELIGIBLE,
            temporal_classification=classification,
        )


def _insufficient(
    code: ReasonCode,
    temporal_classification: EvidenceTemporalClassification | None = None,
) -> EvidenceEligibility:
    return EvidenceEligibility(
        EvidenceEligibilityState.INSUFFICIENT_EVIDENCE,
        AssuranceReason(code),
        temporal_classification,
    )


def _blocked(code: ReasonCode) -> EvidenceEligibility:
    return EvidenceEligibility(EvidenceEligibilityState.BLOCKED, AssuranceReason(code))


def _coverage_reason(coverage: CoverageAssessment, fallback: ReasonCode) -> ReasonCode:
    if coverage.reason is not None:
        return coverage.reason.code
    return fallback


def _evidence_reason(state: EvidenceState) -> ReasonCode:
    return {
        EvidenceState.ABSENT: ReasonCode.EVIDENCE_ABSENT,
        EvidenceState.PENDING: ReasonCode.EVIDENCE_PENDING,
        EvidenceState.DENIED: ReasonCode.EVIDENCE_DENIED,
        EvidenceState.CONFLICTING: ReasonCode.EVIDENCE_CONFLICTING,
        EvidenceState.INVALID: ReasonCode.EVIDENCE_INVALID,
        EvidenceState.UNAVAILABLE: ReasonCode.EVIDENCE_UNAVAILABLE,
    }[state]


def _require_commitment(value: str, field: str) -> None:
    if not isinstance(value, str) or _COMMITMENT_PATTERN.fullmatch(value) is None:
        raise AssuranceContractError(f"{field.upper()}_COMMITMENT_INVALID")
