"""Bounded private cohorts over the existing exact feedback dataset."""

from __future__ import annotations

from dataclasses import dataclass, field, fields, is_dataclass
from datetime import datetime, timedelta
from enum import Enum
import math
import re

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    AssuranceContractError,
    AssessmentContext,
    AssessmentScopeKind,
    CoverageAssessment,
    EngineIdentity,
    ExecutionObservation,
    EvidenceObservation,
    EvidenceOwner,
    EvidenceState,
    ReasonCode,
    canonical_engine_identities,
)
from offline_evaluation.feedback_dataset_evaluation.dataset_schema import DATASET_TIME_BASIS, MAX_DATASET_RECORDS
from offline_evaluation.feedback_dataset_evaluation.artifact_integrity import sha256_hex
from offline_evaluation.feedback_dataset_evaluation.evidence_eligibility import (
    CoverageWindowRequirement,
    EvidenceEligibilityPolicy,
    EvidenceEligibilityState,
    EvidenceUse,
)
from offline_evaluation.feedback_dataset_evaluation.models import (
    FeedbackDataset,
    FeedbackDatasetRecord,
)
from offline_evaluation.json_contract import dumps_strict_json


_COMMITMENT_PATTERN = re.compile(r"[a-f0-9]{64}")
_EVALUATION_RECORD_ID_PATTERN = re.compile(r"eval_[a-f0-9]{32}")
_TRANSACTION_REFERENCE_PATTERN = re.compile(r"txnref_[a-f0-9]{32}")
_CANONICAL_ENGINES = canonical_engine_identities()
_ML_ENGINE = _CANONICAL_ENGINES[1]
_GRAPH_ENGINE = _CANONICAL_ENGINES[5]
_EVIDENCE_SOURCE_OWNERS = {
    _CANONICAL_ENGINES[0]: EvidenceOwner.FRAUD_SCORING_SERVICE,
    _CANONICAL_ENGINES[1]: EvidenceOwner.FRAUD_SCORING_SERVICE,
    _CANONICAL_ENGINES[2]: EvidenceOwner.FEATURE_ENRICHER_SERVICE,
    _CANONICAL_ENGINES[3]: EvidenceOwner.FEATURE_ENRICHER_SERVICE,
    _CANONICAL_ENGINES[4]: EvidenceOwner.FEATURE_ENRICHER_SERVICE,
    _CANONICAL_ENGINES[5]: EvidenceOwner.FEATURE_ENRICHER_SERVICE,
}


class CohortPurpose(str, Enum):
    ENGINE_EVALUATION = "ENGINE_EVALUATION"
    RETROSPECTIVE_GRAPH_DIAGNOSTIC = "RETROSPECTIVE_GRAPH_DIAGNOSTIC"


class CohortStatus(str, Enum):
    ELIGIBLE_SAMPLE = "ELIGIBLE_SAMPLE"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    BLOCKED = "BLOCKED"
    PARTIAL = "PARTIAL"


class CohortLabelState(str, Enum):
    CONFIRMED_FRAUD = "CONFIRMED_FRAUD"
    CONFIRMED_LEGITIMATE = "CONFIRMED_LEGITIMATE"
    INCONCLUSIVE = "INCONCLUSIVE"
    NEEDS_MORE_INFO = "NEEDS_MORE_INFO"
    UNRESOLVED = "UNRESOLVED"
    MISSING = "MISSING"
    UNVERIFIED = "UNVERIFIED"
    REVOKED = "REVOKED"
    CONFLICTING = "CONFLICTING"


class CohortBuildError(ValueError):
    """Raised when a bounded cohort request contradicts its source dataset."""


def _require_commitment(value: str, field: str) -> None:
    if not isinstance(value, str) or _COMMITMENT_PATTERN.fullmatch(value) is None:
        raise AssuranceContractError(f"{field.upper()}_COMMITMENT_INVALID")


def _require_utc(value: datetime, field: str) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() != timedelta(0):
        raise AssuranceContractError(f"{field.upper()}_TIMESTAMP_INVALID")


def _instant(value: str | None, field: str) -> datetime | None:
    if value is None:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, ValueError) as exception:
        raise CohortBuildError(f"{field.upper()}_TIMESTAMP_INVALID") from exception
    if parsed.tzinfo is None or parsed.utcoffset() != timedelta(0):
        raise CohortBuildError(f"{field.upper()}_TIMESTAMP_INVALID")
    return parsed


@dataclass(frozen=True)
class CohortRequest:
    scope_commitment: str
    population_definition_commitment: str
    snapshot_commitment: str
    inclusion_policy_commitment: str
    feedback_from_inclusive: datetime
    feedback_to_inclusive: datetime
    event_from_inclusive: datetime
    event_to_inclusive: datetime
    decision_from_inclusive: datetime
    decision_to_inclusive: datetime
    label_as_of: datetime
    evidence_cutoff: datetime
    evaluation_as_of: datetime
    purpose: CohortPurpose
    synthetic_fixture: bool = False
    max_records: int = MAX_DATASET_RECORDS
    label_policy_commitment: str | None = None
    label_maturity_cutoff: datetime | None = None
    label_maturity_policy_commitment: str | None = None
    training_population_commitment: str | None = None
    training_cutoff: datetime | None = None
    training_transaction_references: tuple[str, ...] | None = None

    def __post_init__(self) -> None:
        for field in (
            "scope_commitment",
            "population_definition_commitment",
            "snapshot_commitment",
            "inclusion_policy_commitment",
        ):
            _require_commitment(getattr(self, field), field)
        if not isinstance(self.purpose, CohortPurpose):
            raise AssuranceContractError("COHORT_PURPOSE_INVALID")
        if type(self.synthetic_fixture) is not bool:
            raise AssuranceContractError("COHORT_SYNTHETIC_FIXTURE_FLAG_INVALID")
        if type(self.max_records) is not int or not 1 <= self.max_records <= MAX_DATASET_RECORDS:
            raise AssuranceContractError("COHORT_RECORD_LIMIT_INVALID")
        for field in (
            "feedback_from_inclusive",
            "feedback_to_inclusive",
            "event_from_inclusive",
            "event_to_inclusive",
            "decision_from_inclusive",
            "decision_to_inclusive",
            "label_as_of",
            "evidence_cutoff",
            "evaluation_as_of",
        ):
            _require_utc(getattr(self, field), field)
        if self.feedback_from_inclusive > self.feedback_to_inclusive:
            raise AssuranceContractError("COHORT_FEEDBACK_WINDOW_INVALID")
        if self.event_from_inclusive > self.event_to_inclusive:
            raise AssuranceContractError("COHORT_EVENT_WINDOW_INVALID")
        if self.decision_from_inclusive > self.decision_to_inclusive:
            raise AssuranceContractError("COHORT_DECISION_WINDOW_INVALID")
        if self.decision_to_inclusive > self.evidence_cutoff:
            raise AssuranceContractError("COHORT_DECISION_AFTER_EVIDENCE_CUTOFF")
        if self.label_as_of > self.evaluation_as_of or self.evidence_cutoff > self.evaluation_as_of:
            raise AssuranceContractError("COHORT_CUTOFF_AFTER_EVALUATION_AS_OF")
        if self.label_policy_commitment is not None:
            _require_commitment(self.label_policy_commitment, "label_policy")
        if (self.label_maturity_cutoff is None) != (self.label_maturity_policy_commitment is None):
            raise AssuranceContractError("COHORT_LABEL_MATURITY_POLICY_INCOMPLETE")
        if self.label_maturity_cutoff is not None:
            _require_utc(self.label_maturity_cutoff, "label_maturity_cutoff")
            if self.label_maturity_cutoff > self.label_as_of:
                raise AssuranceContractError("COHORT_LABEL_MATURITY_AFTER_LABEL_AS_OF")
            _require_commitment(self.label_maturity_policy_commitment, "label_maturity_policy")
        split_values = (
            self.training_population_commitment,
            self.training_cutoff,
            self.training_transaction_references,
        )
        if any(value is None for value in split_values) and any(value is not None for value in split_values):
            raise AssuranceContractError("COHORT_TRAINING_SPLIT_INCOMPLETE")
        if self.training_population_commitment is not None:
            _require_commitment(self.training_population_commitment, "training_population")
            _require_utc(self.training_cutoff, "training_cutoff")
            if self.training_cutoff >= self.decision_from_inclusive:
                raise AssuranceContractError("COHORT_TRAINING_AND_EVALUATION_WINDOWS_OVERLAP")
            references = self.training_transaction_references
            if not isinstance(references, (tuple, list)) or len(references) > MAX_DATASET_RECORDS:
                raise AssuranceContractError("COHORT_TRAINING_GROUP_LIMIT_INVALID")
            if any(
                not isinstance(reference, str) or _TRANSACTION_REFERENCE_PATTERN.fullmatch(reference) is None
                for reference in references
            ) or len(set(references)) != len(references):
                raise AssuranceContractError("COHORT_TRAINING_GROUP_IDENTITY_INVALID")
            object.__setattr__(self, "training_transaction_references", tuple(sorted(references)))


@dataclass(frozen=True)
class CohortLabelObservation:
    state: CohortLabelState
    owner: EvidenceOwner
    scope_commitment: str | None
    occurrence_commitment: str | None
    label_commitment: str | None
    authority_commitment: str | None
    policy_commitment: str | None
    available_at: datetime | None
    committed_at: datetime | None

    def __post_init__(self) -> None:
        if not isinstance(self.state, CohortLabelState) or not isinstance(self.owner, EvidenceOwner):
            raise AssuranceContractError("COHORT_LABEL_IDENTITY_INVALID")
        for field in (
            "scope_commitment",
            "occurrence_commitment",
            "label_commitment",
            "authority_commitment",
            "policy_commitment",
        ):
            value = getattr(self, field)
            if value is not None:
                _require_commitment(value, f"label_{field}")
        for field in ("available_at", "committed_at"):
            value = getattr(self, field)
            if value is not None:
                _require_utc(value, f"label_{field}")
        if self.state in {CohortLabelState.CONFIRMED_FRAUD, CohortLabelState.CONFIRMED_LEGITIMATE} and (
            self.scope_commitment is None
            or self.occurrence_commitment is None
            or self.label_commitment is None
            or self.authority_commitment is None
            or self.policy_commitment is None
            or self.available_at is None
            or self.committed_at is None
        ):
            raise AssuranceContractError("AUTHORIZED_LABEL_BINDING_REQUIRED")
        if self.available_at is not None and self.committed_at is not None and self.available_at > self.committed_at:
            raise AssuranceContractError("COHORT_LABEL_TIME_ORDER_INVALID")


@dataclass(frozen=True)
class ModelIdentity:
    model_name: str
    model_version: str
    feature_contract_version: str
    artifact_sha256: str

    def __post_init__(self) -> None:
        if any(not isinstance(value, str) or not value.strip() for value in (
            self.model_name,
            self.model_version,
            self.feature_contract_version,
        )):
            raise AssuranceContractError("COHORT_MODEL_IDENTITY_INVALID")
        if not isinstance(self.artifact_sha256, str) or _COMMITMENT_PATTERN.fullmatch(self.artifact_sha256) is None:
            raise AssuranceContractError("COHORT_MODEL_ARTIFACT_IDENTITY_INVALID")

    @classmethod
    def from_record(cls, record: FeedbackDatasetRecord) -> ModelIdentity | None:
        if record.ml_prediction_evidence_status != "AVAILABLE":
            return None
        if (
            record.ml_model_name is None
            or record.ml_model_version is None
            or record.ml_feature_contract_version is None
            or record.ml_model_artifact_sha256 is None
        ):
            return None
        return cls(
            record.ml_model_name,
            record.ml_model_version,
            record.ml_feature_contract_version,
            record.ml_model_artifact_sha256,
        )


@dataclass(frozen=True)
class EngineEvidenceBinding:
    engine: EngineIdentity
    owner: EvidenceOwner
    observation: EvidenceObservation | None
    coverage: CoverageAssessment | None
    source_binding_commitment: str | None
    evidence_identity_commitment: str | None
    use: EvidenceUse
    model_identity: ModelIdentity | None = None
    execution: ExecutionObservation | None = None
    coverage_requirement: CoverageWindowRequirement | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity) or not isinstance(self.owner, EvidenceOwner):
            raise AssuranceContractError("COHORT_ENGINE_EVIDENCE_IDENTITY_INVALID")
        if self.observation is not None and not isinstance(self.observation, EvidenceObservation):
            raise AssuranceContractError("COHORT_ENGINE_EVIDENCE_INVALID")
        if self.coverage is not None and not isinstance(self.coverage, CoverageAssessment):
            raise AssuranceContractError("COHORT_ENGINE_COVERAGE_INVALID")
        if not isinstance(self.use, EvidenceUse):
            raise AssuranceContractError("COHORT_ENGINE_EVIDENCE_USE_INVALID")
        if self.execution is not None and not isinstance(self.execution, ExecutionObservation):
            raise AssuranceContractError("COHORT_ENGINE_EXECUTION_INVALID")
        if self.coverage_requirement is not None and not isinstance(
            self.coverage_requirement, CoverageWindowRequirement
        ):
            raise AssuranceContractError("COHORT_ENGINE_COVERAGE_REQUIREMENT_INVALID")
        for field in ("source_binding_commitment", "evidence_identity_commitment"):
            value = getattr(self, field)
            if value is not None:
                _require_commitment(value, field)
        if self.observation is not None and self.observation.state == EvidenceState.PRESENT and (
            self.coverage is None
            or self.source_binding_commitment is None
            or self.evidence_identity_commitment is None
            or self.coverage_requirement is None
        ):
            raise AssuranceContractError("COHORT_PRESENT_ENGINE_BINDING_INCOMPLETE")


@dataclass(frozen=True)
class CohortOwnerContext:
    evaluation_record_id: str
    scope_commitment: str
    occurrence_commitment: str | None
    source_binding_commitment: str | None
    occurrence_published_at: datetime | None
    label: CohortLabelObservation | None
    engine_evidence: tuple[EngineEvidenceBinding, ...] = ()
    invalidation_commitments: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if not isinstance(self.evaluation_record_id, str) or _EVALUATION_RECORD_ID_PATTERN.fullmatch(
            self.evaluation_record_id
        ) is None:
            raise AssuranceContractError("COHORT_EVALUATION_RECORD_ID_INVALID")
        _require_commitment(self.scope_commitment, "cohort_scope")
        for field in ("occurrence_commitment", "source_binding_commitment"):
            value = getattr(self, field)
            if value is not None:
                _require_commitment(value, field)
        if self.occurrence_published_at is not None:
            _require_utc(self.occurrence_published_at, "occurrence_published_at")
        if self.label is not None and not isinstance(self.label, CohortLabelObservation):
            raise AssuranceContractError("COHORT_LABEL_INVALID")
        if not isinstance(self.engine_evidence, (tuple, list)) or len(self.engine_evidence) > len(_CANONICAL_ENGINES):
            raise AssuranceContractError("COHORT_ENGINE_EVIDENCE_LIMIT_INVALID")
        evidence = tuple(self.engine_evidence)
        if any(not isinstance(item, EngineEvidenceBinding) for item in evidence):
            raise AssuranceContractError("COHORT_ENGINE_EVIDENCE_INVALID")
        if len({item.engine for item in evidence}) != len(evidence):
            raise AssuranceContractError("COHORT_ENGINE_EVIDENCE_DUPLICATED")
        object.__setattr__(self, "engine_evidence", tuple(sorted(evidence, key=lambda item: item.engine.canonical_order)))
        if not isinstance(self.invalidation_commitments, (tuple, list)):
            raise AssuranceContractError("COHORT_INVALIDATION_REFERENCES_INVALID")
        invalidations = tuple(self.invalidation_commitments)
        if len(invalidations) > 10 or len(set(invalidations)) != len(invalidations):
            raise AssuranceContractError("COHORT_INVALIDATION_REFERENCES_INVALID")
        for commitment in invalidations:
            _require_commitment(commitment, "cohort_invalidation")
        object.__setattr__(self, "invalidation_commitments", invalidations)


@dataclass(frozen=True)
class CohortMember:
    record: FeedbackDatasetRecord
    occurrence_commitment: str
    evaluation_label: int | None

    def __post_init__(self) -> None:
        if not isinstance(self.record, FeedbackDatasetRecord):
            raise AssuranceContractError("COHORT_MEMBER_RECORD_INVALID")
        _require_commitment(self.occurrence_commitment, "cohort_member_occurrence")
        if self.evaluation_label is not None and (
            type(self.evaluation_label) is not int or self.evaluation_label not in (0, 1)
        ):
            raise AssuranceContractError("COHORT_MEMBER_LABEL_INVALID")


@dataclass(frozen=True)
class CohortReasonCount:
    reason: ReasonCode
    count: int

    def __post_init__(self) -> None:
        if not isinstance(self.reason, ReasonCode) or type(self.count) is not int or self.count < 1:
            raise AssuranceContractError("COHORT_REASON_COUNT_INVALID")


@dataclass(frozen=True)
class ExecutionObservationCount:
    state: ExecutionObservation
    count: int

    def __post_init__(self) -> None:
        if not isinstance(self.state, ExecutionObservation) or type(self.count) is not int or self.count < 1:
            raise AssuranceContractError("COHORT_EXECUTION_COUNT_INVALID")


@dataclass(frozen=True)
class EngineCohortSummary:
    engine: EngineIdentity
    candidate_count: int
    eligible_record_ids: tuple[str, ...]
    exclusions: tuple[CohortReasonCount, ...]
    not_applicable_count: int = 0
    execution_counts: tuple[ExecutionObservationCount, ...] = ()
    execution_unknown_count: int = 0

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity):
            raise AssuranceContractError("COHORT_ENGINE_SUMMARY_INVALID")
        eligible = tuple(self.eligible_record_ids)
        exclusions = tuple(self.exclusions)
        execution_counts = tuple(self.execution_counts)
        object.__setattr__(self, "eligible_record_ids", eligible)
        object.__setattr__(self, "exclusions", exclusions)
        object.__setattr__(self, "execution_counts", execution_counts)
        if type(self.candidate_count) is not int or self.candidate_count < 0:
            raise AssuranceContractError("COHORT_ENGINE_CANDIDATE_COUNT_INVALID")
        if type(self.not_applicable_count) is not int or self.not_applicable_count < 0:
            raise AssuranceContractError("COHORT_ENGINE_NOT_APPLICABLE_COUNT_INVALID")
        if type(self.execution_unknown_count) is not int or self.execution_unknown_count < 0:
            raise AssuranceContractError("COHORT_ENGINE_EXECUTION_COUNT_INVALID")
        if len(set(eligible)) != len(eligible) or any(
            not isinstance(item, str) or _EVALUATION_RECORD_ID_PATTERN.fullmatch(item) is None for item in eligible
        ):
            raise AssuranceContractError("COHORT_ENGINE_MEMBERSHIP_INVALID")
        if any(not isinstance(item, CohortReasonCount) for item in exclusions):
            raise AssuranceContractError("COHORT_ENGINE_EXCLUSION_INVALID")
        if len({item.reason for item in exclusions}) != len(exclusions):
            raise AssuranceContractError("COHORT_ENGINE_EXCLUSION_DUPLICATED")
        if any(not isinstance(item, ExecutionObservationCount) for item in execution_counts):
            raise AssuranceContractError("COHORT_ENGINE_EXECUTION_COUNT_INVALID")
        if len({item.state for item in execution_counts}) != len(execution_counts):
            raise AssuranceContractError("COHORT_ENGINE_EXECUTION_COUNT_DUPLICATED")
        if len(eligible) + sum(item.count for item in exclusions) != self.candidate_count:
            raise AssuranceContractError("COHORT_ENGINE_COUNTS_DO_NOT_RECONCILE")
        if sum(item.count for item in execution_counts) + self.execution_unknown_count != self.candidate_count:
            raise AssuranceContractError("COHORT_ENGINE_EXECUTION_COUNTS_DO_NOT_RECONCILE")


@dataclass(frozen=True)
class CohortResult:
    status: CohortStatus
    request: CohortRequest
    dataset_snapshot_commitment: str
    candidates_read: int
    label_eligible_occurrence_count: int
    members: tuple[CohortMember, ...]
    primary_exclusions: tuple[CohortReasonCount, ...]
    engine_summaries: tuple[EngineCohortSummary, ...]
    excluded_unresolved_count: int
    excluded_governance_review_count: int
    skipped_missing_source_count: int
    skipped_invalid_source_count: int
    truncated: bool
    population_denominator: int | None
    population_denominator_reason: ReasonCode | None
    feedback_selection_biased: bool
    _owner_contexts: tuple[CohortOwnerContext, ...] = field(repr=False, compare=False)

    @property
    def identity_commitment(self) -> str:
        contexts = {item.evaluation_record_id: item for item in self._owner_contexts}
        payload = {
            "datasetSnapshotCommitment": self.dataset_snapshot_commitment,
            "request": _identity_value(self.request),
            "status": self.status.value,
            "members": [
                _identity_value(member)
                for member in sorted(self.members, key=lambda item: (item.occurrence_commitment,
                                                                      item.record.evaluation_record_id))
            ],
            "ownerAdmissions": [
                _identity_value(contexts[record_id])
                for record_id in sorted(contexts)
            ],
            "engineSummaries": [_engine_summary_identity(item) for item in self.engine_summaries],
            "primaryExclusions": _identity_value(tuple(sorted(self.primary_exclusions, key=lambda item: item.reason.value))),
            "counts": {
                "candidatesRead": self.candidates_read,
                "labelEligibleOccurrences": self.label_eligible_occurrence_count,
                "excludedUnresolved": self.excluded_unresolved_count,
                "excludedGovernanceReview": self.excluded_governance_review_count,
                "skippedMissingSource": self.skipped_missing_source_count,
                "skippedInvalidSource": self.skipped_invalid_source_count,
                "truncated": self.truncated,
                "populationDenominator": self.population_denominator,
                "populationDenominatorReason": (
                    self.population_denominator_reason.value if self.population_denominator_reason else None
                ),
                "feedbackSelectionBiased": self.feedback_selection_biased,
            },
        }
        return _canonical_identity_commitment(payload)

    def engine_subset_commitment(self, engine: EngineIdentity) -> str:
        summary = next((item for item in self.engine_summaries if item.engine == engine), None)
        if summary is None:
            raise AssuranceContractError("COHORT_ENGINE_IDENTITY_UNKNOWN")
        members = {item.record.evaluation_record_id: item for item in self.members}
        contexts = {item.evaluation_record_id: item for item in self._owner_contexts}
        selected = []
        for record_id in sorted(summary.eligible_record_ids):
            member = members[record_id]
            context = contexts[record_id]
            binding = next(item for item in context.engine_evidence if item.engine == engine)
            selected.append({
                "member": _identity_value(member),
                "label": _identity_value(context.label),
                "scope": context.scope_commitment,
                "occurrence": context.occurrence_commitment,
                "sourceBinding": context.source_binding_commitment,
                "occurrencePublishedAt": _identity_value(context.occurrence_published_at),
                "invalidations": sorted(context.invalidation_commitments),
                "engineEvidence": _identity_value(binding),
            })
        return _canonical_identity_commitment({
            "datasetSnapshotCommitment": self.dataset_snapshot_commitment,
            "request": _identity_value(self.request),
            "engine": _identity_value(engine),
            "summary": _engine_summary_identity(summary),
            "eligibleMembers": selected,
        })

    def __post_init__(self) -> None:
        if not isinstance(self.status, CohortStatus):
            raise AssuranceContractError("COHORT_STATUS_INVALID")
        if not isinstance(self.request, CohortRequest):
            raise AssuranceContractError("COHORT_REQUEST_INVALID")
        _require_commitment(self.dataset_snapshot_commitment, "cohort_snapshot")
        if self.dataset_snapshot_commitment != self.request.snapshot_commitment:
            raise AssuranceContractError("COHORT_RESULT_SNAPSHOT_MISMATCH")
        members = tuple(self.members)
        exclusions = tuple(self.primary_exclusions)
        summaries = tuple(self.engine_summaries)
        object.__setattr__(self, "members", members)
        object.__setattr__(self, "primary_exclusions", exclusions)
        object.__setattr__(self, "engine_summaries", summaries)
        if not isinstance(self._owner_contexts, (tuple, list)):
            raise AssuranceContractError("COHORT_OWNER_ADMISSION_BINDING_INVALID")
        owner_contexts = tuple(self._owner_contexts)
        object.__setattr__(self, "_owner_contexts", owner_contexts)
        if type(self.candidates_read) is not int or not 0 <= self.candidates_read <= MAX_DATASET_RECORDS:
            raise AssuranceContractError("COHORT_CANDIDATE_COUNT_INVALID")
        if (
            type(self.label_eligible_occurrence_count) is not int
            or not 0 <= self.label_eligible_occurrence_count <= self.candidates_read
        ):
            raise AssuranceContractError("COHORT_LABEL_ELIGIBLE_COUNT_INVALID")
        if len(members) > self.candidates_read or any(not isinstance(item, CohortMember) for item in members):
            raise AssuranceContractError("COHORT_MEMBER_COUNT_INVALID")
        if len({item.occurrence_commitment for item in members}) != len(members):
            raise AssuranceContractError("COHORT_OCCURRENCE_DUPLICATED")
        if len(owner_contexts) > self.candidates_read or any(
            not isinstance(item, CohortOwnerContext) for item in owner_contexts
        ):
            raise AssuranceContractError("COHORT_OWNER_ADMISSION_BINDING_INVALID")
        member_bindings = {
            member.record.evaluation_record_id: member.occurrence_commitment for member in members
        }
        if len({item.evaluation_record_id for item in owner_contexts}) != len(owner_contexts) or any(
            member_bindings.get(item.evaluation_record_id, item.occurrence_commitment)
            != item.occurrence_commitment
            for item in owner_contexts
            if item.evaluation_record_id in member_bindings
        ):
            raise AssuranceContractError("COHORT_OWNER_ADMISSION_BINDING_INVALID")
        contexts_by_id = {item.evaluation_record_id: item for item in owner_contexts}
        if not set(member_bindings).issubset(contexts_by_id):
            raise AssuranceContractError("COHORT_OWNER_ADMISSION_BINDING_INVALID")
        derived_summaries = _engine_summaries(
            [
                (index, member.record, contexts_by_id[member.record.evaluation_record_id])
                for index, member in enumerate(members)
            ],
            self.request,
        )
        if summaries != derived_summaries:
            raise AssuranceContractError("COHORT_ENGINE_SUMMARY_SOURCE_MISMATCH")
        if sum(item.count for item in exclusions) != self.candidates_read - len(members):
            raise AssuranceContractError("COHORT_PRIMARY_COUNTS_DO_NOT_RECONCILE")
        if tuple(item.engine for item in summaries) != _CANONICAL_ENGINES:
            raise AssuranceContractError("COHORT_ENGINE_ORDER_INVALID")
        if any(not isinstance(item, EngineCohortSummary) for item in summaries):
            raise AssuranceContractError("COHORT_ENGINE_SUMMARY_INVALID")
        member_ids = {item.record.evaluation_record_id for item in members}
        for summary in summaries:
            if summary.candidate_count + summary.not_applicable_count != len(members):
                raise AssuranceContractError("COHORT_ENGINE_SOURCE_COUNTS_DO_NOT_RECONCILE")
            if not set(summary.eligible_record_ids).issubset(member_ids):
                raise AssuranceContractError("COHORT_ENGINE_MEMBER_OUTSIDE_COHORT")
            if self.request.purpose == CohortPurpose.ENGINE_EVALUATION:
                executed_count = sum(
                    item.count for item in summary.execution_counts if item.state == ExecutionObservation.EXECUTED
                )
                if len(summary.eligible_record_ids) > executed_count:
                    raise AssuranceContractError("COHORT_ENGINE_EXECUTION_EVIDENCE_INCONSISTENT")
        for count in (
            self.excluded_unresolved_count,
            self.excluded_governance_review_count,
            self.skipped_missing_source_count,
            self.skipped_invalid_source_count,
        ):
            if type(count) is not int or count < 0:
                raise AssuranceContractError("COHORT_PREEXCLUSION_COUNT_INVALID")
        if self.population_denominator is not None:
            raise AssuranceContractError("COHORT_POPULATION_ADMISSION_UNAVAILABLE")
        elif self.population_denominator_reason != ReasonCode.COVERAGE_UNKNOWN:
            raise AssuranceContractError("COHORT_DENOMINATOR_UNAVAILABLE_REASON_REQUIRED")
        if self.feedback_selection_biased is not True:
            raise AssuranceContractError("COHORT_FEEDBACK_SELECTION_BIAS_REQUIRED")


def _identity_value(value: object) -> object:
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, float):
        if not math.isfinite(value):
            raise AssuranceContractError("COHORT_IDENTITY_NONFINITE_NUMBER")
        return value.hex()
    if is_dataclass(value):
        return {
            item.name: (
                sorted(_identity_value(entry) for entry in getattr(value, item.name))
                if item.name == "invalidation_commitments"
                else _identity_value(getattr(value, item.name))
            )
            for item in fields(value)
            if not item.name.startswith("_")
        }
    if isinstance(value, (tuple, list)):
        return [_identity_value(item) for item in value]
    if isinstance(value, set):
        return sorted(_identity_value(item) for item in value)
    if isinstance(value, dict):
        if any(not isinstance(key, str) for key in value):
            raise AssuranceContractError("COHORT_IDENTITY_OBJECT_KEY_INVALID")
        return {key: _identity_value(value[key]) for key in sorted(value)}
    if value is None or isinstance(value, (str, bool, int)):
        return value
    raise AssuranceContractError("COHORT_IDENTITY_VALUE_INVALID")


def _canonical_identity_commitment(payload: object) -> str:
    serialized = dumps_strict_json(_identity_value(payload), sort_keys=True, separators=(",", ":"))
    return sha256_hex(serialized.encode("utf-8"))


def _engine_summary_identity(summary: EngineCohortSummary) -> dict[str, object]:
    return {
        "engine": _identity_value(summary.engine),
        "candidateCount": summary.candidate_count,
        "eligibleRecordIds": sorted(summary.eligible_record_ids),
        "exclusions": _identity_value(tuple(sorted(summary.exclusions, key=lambda item: item.reason.value))),
        "notApplicableCount": summary.not_applicable_count,
        "executionCounts": _identity_value(tuple(sorted(summary.execution_counts, key=lambda item: item.state.value))),
        "executionUnknownCount": summary.execution_unknown_count,
    }


class CohortBuilder:
    """Selects exact, mature members without treating feedback as a population census."""

    @staticmethod
    def build(
        dataset: FeedbackDataset,
        request: CohortRequest,
        owner_contexts: tuple[CohortOwnerContext, ...] = (),
    ) -> CohortResult:
        if not isinstance(dataset, FeedbackDataset) or not isinstance(request, CohortRequest):
            raise CohortBuildError("COHORT_INPUT_INVALID")
        if dataset.metadata.time_basis != DATASET_TIME_BASIS:
            raise CohortBuildError("COHORT_TIME_BASIS_MISMATCH")
        if dataset.source_sha256 != request.snapshot_commitment:
            raise CohortBuildError("COHORT_DATASET_SNAPSHOT_MISMATCH")
        metadata_from = _instant(dataset.metadata.from_inclusive, "dataset_from")
        metadata_to = _instant(dataset.metadata.to_inclusive, "dataset_to")
        if metadata_from != request.feedback_from_inclusive or metadata_to != request.feedback_to_inclusive:
            raise CohortBuildError("COHORT_FEEDBACK_WINDOW_MISMATCH")
        if len(dataset.records) != dataset.metadata.records_returned or len(dataset.records) > request.max_records:
            raise CohortBuildError("COHORT_DATASET_COUNT_OR_LIMIT_INVALID")
        if not isinstance(owner_contexts, (tuple, list)) or len(owner_contexts) > MAX_DATASET_RECORDS:
            raise CohortBuildError("COHORT_OWNER_CONTEXT_LIMIT_INVALID")
        if any(not isinstance(item, CohortOwnerContext) for item in owner_contexts):
            raise CohortBuildError("COHORT_OWNER_CONTEXT_INVALID")
        if owner_contexts and not request.synthetic_fixture:
            raise CohortBuildError("COHORT_OWNER_ADMISSION_UNAVAILABLE")

        record_ids = {record.evaluation_record_id for record in dataset.records}
        if any(item.evaluation_record_id not in record_ids for item in owner_contexts):
            raise CohortBuildError("COHORT_OWNER_CONTEXT_WITHOUT_DATASET_RECORD")
        contexts_by_record: dict[str, list[CohortOwnerContext]] = {}
        for owner_context in owner_contexts:
            contexts_by_record.setdefault(owner_context.evaluation_record_id, []).append(owner_context)

        indices_by_record: dict[str, list[int]] = {}
        for index, record in enumerate(dataset.records):
            indices_by_record.setdefault(record.evaluation_record_id, []).append(index)

        primary_exclusions: dict[ReasonCode, int] = {}
        eligible_candidates: list[tuple[int, FeedbackDatasetRecord, CohortOwnerContext]] = []
        eligible_label_occurrences: set[str] = set()
        label_group_exclusions = _label_group_exclusions(
            dataset.records,
            contexts_by_record,
            indices_by_record,
            request,
        )
        for index, record in enumerate(dataset.records):
            duplicate_record_id_indices = indices_by_record[record.evaluation_record_id]
            if len(duplicate_record_id_indices) > 1:
                if index == duplicate_record_id_indices[0]:
                    _increment(primary_exclusions, ReasonCode.EVIDENCE_CONFLICTING, len(duplicate_record_id_indices))
                continue
            owner_matches = contexts_by_record.get(record.evaluation_record_id, [])
            if not owner_matches:
                _increment(primary_exclusions, ReasonCode.EVIDENCE_ABSENT)
                continue
            if any(item != owner_matches[0] for item in owner_matches[1:]):
                _increment(primary_exclusions, ReasonCode.EVIDENCE_CONFLICTING)
                continue
            owner_context = owner_matches[0]
            label_reason = None
            if request.purpose == CohortPurpose.ENGINE_EVALUATION:
                occurrence = owner_context.occurrence_commitment
                if occurrence is not None:
                    label_reason = label_group_exclusions.get((owner_context.scope_commitment, occurrence))
                if label_reason is None:
                    label_reason = _label_exclusion(record, owner_context, request)
                if label_reason is None and occurrence is not None:
                    eligible_label_occurrences.add(occurrence)
            reason = _candidate_exclusion(record, owner_context, request, include_label=False)
            if reason is None:
                reason = label_reason
            if reason is not None:
                _increment(primary_exclusions, reason)
                continue
            eligible_candidates.append((index, record, owner_context))

        members = _deduplicate_occurrences(eligible_candidates, primary_exclusions, request.purpose)
        engine_summaries = _engine_summaries(members, request)
        excluded_counts = _reason_counts(primary_exclusions)
        if request.purpose == CohortPurpose.ENGINE_EVALUATION and (
            request.label_policy_commitment is None or request.label_maturity_policy_commitment is None
        ):
            status = CohortStatus.BLOCKED
        elif dataset.metadata.truncated:
            status = CohortStatus.PARTIAL
        elif not members:
            status = CohortStatus.INSUFFICIENT_EVIDENCE
        else:
            status = CohortStatus.ELIGIBLE_SAMPLE

        cohort_members = tuple(
            CohortMember(
                record=record,
                occurrence_commitment=owner_context.occurrence_commitment,
                evaluation_label=_evaluation_label(owner_context.label)
                if request.purpose == CohortPurpose.ENGINE_EVALUATION else None,
            )
            for _, record, owner_context in members
        )
        return CohortResult(
            status=status,
            request=request,
            dataset_snapshot_commitment=dataset.source_sha256,
            candidates_read=len(dataset.records),
            label_eligible_occurrence_count=len(eligible_label_occurrences),
            members=cohort_members,
            primary_exclusions=excluded_counts,
            engine_summaries=engine_summaries,
            excluded_unresolved_count=dataset.metadata.excluded_unresolved_count,
            excluded_governance_review_count=dataset.metadata.excluded_governance_review_count,
            skipped_missing_source_count=dataset.metadata.skipped_missing_required_field_count,
            skipped_invalid_source_count=dataset.metadata.skipped_invalid_source_record_count,
            truncated=dataset.metadata.truncated,
            population_denominator=None,
            population_denominator_reason=ReasonCode.COVERAGE_UNKNOWN,
            feedback_selection_biased=True,
            _owner_contexts=tuple(
                matches[0] for _, matches in sorted(contexts_by_record.items())
            ),
        )


def _candidate_exclusion(
    record: FeedbackDatasetRecord,
    owner_context: CohortOwnerContext,
    request: CohortRequest,
    *,
    include_label: bool = True,
) -> ReasonCode | None:
    if owner_context.scope_commitment != request.scope_commitment:
        return ReasonCode.EVIDENCE_INVALID
    if owner_context.occurrence_commitment is None or owner_context.source_binding_commitment is None:
        return ReasonCode.EVIDENCE_INVALID
    if owner_context.occurrence_published_at is None:
        return ReasonCode.EVIDENCE_PENDING
    feedback_created_at = _instant(record.feedback_created_at, "record_feedback_created_at")
    if feedback_created_at is None or not (
        request.feedback_from_inclusive <= feedback_created_at <= request.feedback_to_inclusive
    ):
        return ReasonCode.ASSESSMENT_INVALID
    scored_at = _instant(record.scored_at, "record_scored_at")
    if scored_at is None or not request.decision_from_inclusive <= scored_at <= request.decision_to_inclusive:
        return ReasonCode.ASSESSMENT_INVALID
    transaction_at = _instant(record.transaction_timestamp, "record_transaction_timestamp")
    if transaction_at is None or not request.event_from_inclusive <= transaction_at <= request.event_to_inclusive:
        return ReasonCode.ASSESSMENT_INVALID
    if (
        request.training_transaction_references is not None
        and record.transaction_reference in request.training_transaction_references
    ):
        return ReasonCode.SPLIT_LEAKAGE
    if owner_context.occurrence_published_at < scored_at or owner_context.occurrence_published_at > request.evidence_cutoff:
        return ReasonCode.EVIDENCE_INVALID
    if request.purpose == CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC:
        return None
    if not include_label:
        return None
    return _label_exclusion(record, owner_context, request)


def _label_group_exclusions(
    records: tuple[FeedbackDatasetRecord, ...],
    contexts_by_record: dict[str, list[CohortOwnerContext]],
    indices_by_record: dict[str, list[int]],
    request: CohortRequest,
) -> dict[tuple[str, str], ReasonCode]:
    labels_by_occurrence: dict[tuple[str, str], list[CohortOwnerContext]] = {}
    for record in records:
        if len(indices_by_record[record.evaluation_record_id]) != 1:
            continue
        matches = contexts_by_record.get(record.evaluation_record_id, [])
        if not matches or any(context != matches[0] for context in matches[1:]):
            continue
        owner_context = matches[0]
        label = owner_context.label
        occurrence = owner_context.occurrence_commitment
        if (
            owner_context.scope_commitment != request.scope_commitment
            or occurrence is None
            or label is None
            or label.owner != EvidenceOwner.ALERT_SERVICE
            or label.scope_commitment != request.scope_commitment
            or label.occurrence_commitment != occurrence
            or label.policy_commitment != request.label_policy_commitment
        ):
            continue
        if (
            (label.available_at is not None and label.available_at > request.label_as_of)
            or (label.committed_at is not None and label.committed_at > request.label_as_of)
        ):
            continue
        labels_by_occurrence.setdefault((owner_context.scope_commitment, occurrence), []).append(owner_context)

    exclusions: dict[tuple[str, str], ReasonCode] = {}
    invalidated_policies = {
        request.label_policy_commitment,
        request.label_maturity_policy_commitment,
    }
    invalidated_policies.discard(None)
    for key, owner_contexts in labels_by_occurrence.items():
        labels = [owner_context.label for owner_context in owner_contexts if owner_context.label is not None]
        if any(
            invalidated_policies.intersection(owner_context.invalidation_commitments)
            for owner_context in owner_contexts
        ):
            exclusions[key] = ReasonCode.POLICY_UNAPPROVED
            continue
        if any(
            {label.label_commitment, label.authority_commitment}.intersection(owner_context.invalidation_commitments)
            for owner_context, label in zip(owner_contexts, labels)
        ) or any(label.state == CohortLabelState.REVOKED for label in labels):
            exclusions[key] = ReasonCode.LABELS_REVOKED
            continue
        if len({_label_fingerprint(label) for label in labels}) > 1:
            exclusions[key] = ReasonCode.EVIDENCE_CONFLICTING
    return exclusions


def _label_exclusion(
    record: FeedbackDatasetRecord,
    owner_context: CohortOwnerContext,
    request: CohortRequest,
) -> ReasonCode | None:
    if (
        request.label_policy_commitment is None
        or request.label_maturity_policy_commitment is None
        or request.label_maturity_cutoff is None
    ):
        return ReasonCode.POLICY_UNAPPROVED
    label = owner_context.label
    if label is None:
        return ReasonCode.LABELS_UNAVAILABLE
    if label.owner != EvidenceOwner.ALERT_SERVICE or (
        label.scope_commitment != request.scope_commitment
        or label.occurrence_commitment != owner_context.occurrence_commitment
        or label.policy_commitment != request.label_policy_commitment
    ):
        return ReasonCode.EVIDENCE_INVALID
    if (
        label.available_at is None
        or label.committed_at is None
        or label.available_at > request.label_as_of
        or label.committed_at > request.label_as_of
    ):
        return ReasonCode.LABELS_UNAVAILABLE
    if {request.label_policy_commitment, request.label_maturity_policy_commitment}.intersection(
        owner_context.invalidation_commitments
    ):
        return ReasonCode.POLICY_UNAPPROVED
    if {label.label_commitment, label.authority_commitment}.intersection(owner_context.invalidation_commitments):
        return ReasonCode.LABELS_REVOKED
    if label.state in {
        CohortLabelState.INCONCLUSIVE,
        CohortLabelState.NEEDS_MORE_INFO,
        CohortLabelState.UNRESOLVED,
    }:
        return ReasonCode.LABELS_UNRESOLVED
    if label.state == CohortLabelState.REVOKED:
        return ReasonCode.LABELS_REVOKED
    if label.state == CohortLabelState.CONFLICTING:
        return ReasonCode.EVIDENCE_CONFLICTING
    if label.state in {CohortLabelState.MISSING, CohortLabelState.UNVERIFIED}:
        return ReasonCode.LABELS_UNAVAILABLE
    expected_feedback_label = (
        "CONFIRMED_FRAUD" if label.state == CohortLabelState.CONFIRMED_FRAUD else "CONFIRMED_LEGITIMATE"
    )
    expected_evaluation_label = (
        "POSITIVE_FRAUD" if label.state == CohortLabelState.CONFIRMED_FRAUD else "NEGATIVE_LEGITIMATE"
    )
    if record.feedback_label != expected_feedback_label or record.evaluation_label != expected_evaluation_label:
        return ReasonCode.EVIDENCE_CONFLICTING
    if max(label.available_at, label.committed_at) > request.label_maturity_cutoff:
        return ReasonCode.LABELS_IMMATURE
    return None


def _label_fingerprint(label: CohortLabelObservation) -> tuple[object, ...]:
    return (
        label.state,
        label.scope_commitment,
        label.occurrence_commitment,
        label.label_commitment,
        label.authority_commitment,
        label.policy_commitment,
        label.available_at,
        label.committed_at,
    )


def _deduplicate_occurrences(
    candidates: list[tuple[int, FeedbackDatasetRecord, CohortOwnerContext]],
    exclusions: dict[ReasonCode, int],
    purpose: CohortPurpose,
) -> list[tuple[int, FeedbackDatasetRecord, CohortOwnerContext]]:
    grouped: dict[str, list[tuple[int, FeedbackDatasetRecord, CohortOwnerContext]]] = {}
    for candidate in candidates:
        grouped.setdefault(candidate[2].occurrence_commitment, []).append(candidate)
    retained: list[tuple[int, FeedbackDatasetRecord, CohortOwnerContext]] = []
    for occurrence in sorted(grouped):
        group = grouped[occurrence]
        if len(group) == 1:
            retained.append(group[0])
            continue
        fingerprints = {_candidate_fingerprint(record, owner_context, purpose) for _, record, owner_context in group}
        if len(fingerprints) == 1:
            selected = min(group, key=lambda item: item[1].evaluation_record_id)
            retained.append(selected)
            _increment(exclusions, ReasonCode.EVIDENCE_CONFLICTING, len(group) - 1)
        else:
            _increment(exclusions, ReasonCode.EVIDENCE_CONFLICTING, len(group))
    return sorted(retained, key=lambda item: (
        _instant(item[1].scored_at, "record_scored_at"),
        item[2].occurrence_commitment,
        item[1].evaluation_record_id,
    ))


def _candidate_fingerprint(
    record: FeedbackDatasetRecord,
    owner_context: CohortOwnerContext,
    purpose: CohortPurpose,
) -> tuple[object, ...]:
    record_values: tuple[object, ...] = (
        record.dataset_version,
        record.transaction_reference,
        record.feedback_created_at,
        record.scored_at,
        record.transaction_timestamp,
    )
    if purpose == CohortPurpose.ENGINE_EVALUATION:
        record_values += (
            record.feedback_label,
            record.evaluation_label,
            record.rules_evidence_status,
            record.ml_prediction_evidence_status,
            record.ml_prediction_evidence_resolution_provenance,
            record.ml_prediction_evidence_omission_reason,
            record.ml_prediction_score,
            record.ml_prediction_risk_level,
            record.ml_prediction_executed_at,
            record.ml_model_name,
            record.ml_model_version,
            record.ml_feature_contract_version,
            record.ml_model_artifact_sha256,
        )
    engine_evidence = (
        tuple(item for item in owner_context.engine_evidence if item.engine == _GRAPH_ENGINE)
        if purpose == CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC
        else owner_context.engine_evidence
    )
    owner_values = (
        owner_context.scope_commitment,
        owner_context.occurrence_commitment,
        owner_context.source_binding_commitment,
        owner_context.occurrence_published_at,
        owner_context.label if purpose == CohortPurpose.ENGINE_EVALUATION else None,
        engine_evidence,
        owner_context.invalidation_commitments,
    )
    return record_values + owner_values


def _engine_summaries(
    members: list[tuple[int, FeedbackDatasetRecord, CohortOwnerContext]],
    request: CohortRequest,
) -> tuple[EngineCohortSummary, ...]:
    summaries: list[EngineCohortSummary] = []
    for engine in _CANONICAL_ENGINES:
        if request.purpose == CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC and engine != _GRAPH_ENGINE:
            summaries.append(EngineCohortSummary(engine, 0, (), (), len(members)))
            continue
        eligible_ids: list[str] = []
        reasons: dict[ReasonCode, int] = {}
        executions: dict[ExecutionObservation, int] = {}
        execution_unknown_count = 0
        for _, record, owner_context in members:
            binding = next((item for item in owner_context.engine_evidence if item.engine == engine), None)
            if binding is None or binding.execution is None:
                execution_unknown_count += 1
            else:
                executions[binding.execution] = executions.get(binding.execution, 0) + 1
            reason = _engine_evidence_exclusion(engine, record, owner_context, request)
            if reason is None:
                eligible_ids.append(record.evaluation_record_id)
            else:
                _increment(reasons, reason)
        summaries.append(
            EngineCohortSummary(
                engine=engine,
                candidate_count=len(members),
                eligible_record_ids=tuple(sorted(eligible_ids)),
                exclusions=_reason_counts(reasons),
                execution_counts=tuple(
                    ExecutionObservationCount(state, executions[state])
                    for state in ExecutionObservation
                    if state in executions
                ),
                execution_unknown_count=execution_unknown_count,
            )
        )
    return tuple(summaries)


def _engine_evidence_exclusion(
    engine: EngineIdentity,
    record: FeedbackDatasetRecord,
    owner_context: CohortOwnerContext,
    request: CohortRequest,
) -> ReasonCode | None:
    binding = next((item for item in owner_context.engine_evidence if item.engine == engine), None)
    if binding is None or binding.observation is None:
        return ReasonCode.EVIDENCE_ABSENT
    expected_owner = _EVIDENCE_SOURCE_OWNERS.get(engine)
    if expected_owner is None or binding.owner != expected_owner:
        return ReasonCode.EVIDENCE_INVALID
    observation = binding.observation
    if engine == _ML_ENGINE:
        if record.ml_prediction_evidence_status != "AVAILABLE":
            return _ml_absence_reason(record.ml_prediction_evidence_status)
    elif observation.state == EvidenceState.PRESENT and engine.engine_id == "rules.primary":
        if record.rules_evidence_status != "AVAILABLE":
            return ReasonCode.EVIDENCE_CONFLICTING
    if observation.state != EvidenceState.PRESENT:
        return _evidence_state_reason(observation.state)
    if engine == _ML_ENGINE:
        expected_model = ModelIdentity.from_record(record)
        if expected_model is None or binding.model_identity != expected_model:
            return ReasonCode.EVIDENCE_INVALID
    if binding.coverage is None or binding.source_binding_commitment != owner_context.source_binding_commitment:
        return ReasonCode.COVERAGE_UNKNOWN if binding.coverage is None else ReasonCode.EVIDENCE_INVALID

    scored_at = _instant(record.scored_at, "record_scored_at")
    if scored_at is None or owner_context.occurrence_published_at is None:
        return ReasonCode.EVIDENCE_INVALID
    try:
        policy_context = AssessmentContext(
            scope_commitment=request.scope_commitment,
            scope_kind=AssessmentScopeKind.EXACT_OCCURRENCE,
            as_of=request.evidence_cutoff,
            policy_identity=request.inclusion_policy_commitment,
            evaluator_configuration_identity=request.snapshot_commitment,
            expires_at=request.evaluation_as_of + timedelta(milliseconds=1),
            occurrence_commitment=owner_context.occurrence_commitment,
            invalidation_commitments=owner_context.invalidation_commitments,
            decision_cutoff=scored_at,
            occurrence_published_at=owner_context.occurrence_published_at,
        )
    except AssuranceContractError:
        return ReasonCode.ASSESSMENT_INVALID
    intended_use = (
        EvidenceUse.RETROSPECTIVE_DIAGNOSTIC
        if request.purpose == CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC
        else EvidenceUse.SCORING_TIME_COMPARISON
    )
    if binding.use != intended_use:
        return ReasonCode.EVIDENCE_INVALID
    result = EvidenceEligibilityPolicy.assess_evidence(
        observation=observation,
        coverage=binding.coverage,
        context=policy_context,
        expected_engine=engine,
        expected_owner=expected_owner,
        expected_occurrence_commitment=owner_context.occurrence_commitment,
        expected_source_binding_commitment=owner_context.source_binding_commitment,
        expected_evidence_identity_commitment=binding.evidence_identity_commitment,
        use=intended_use,
        expected_population_commitment=request.population_definition_commitment,
        coverage_requirement=binding.coverage_requirement,
    )
    if result.state != EvidenceEligibilityState.ELIGIBLE:
        return result.reason.code
    if request.purpose == CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC:
        return None
    return _execution_evidence_exclusion(binding.execution)


def _execution_evidence_exclusion(execution: ExecutionObservation | None) -> ReasonCode | None:
    if execution == ExecutionObservation.EXECUTED:
        return None
    if execution in {None, ExecutionObservation.PENDING}:
        return ReasonCode.EVIDENCE_PENDING
    if execution == ExecutionObservation.UNAVAILABLE:
        return ReasonCode.EVIDENCE_UNAVAILABLE
    if execution in {ExecutionObservation.NOT_REGISTERED, ExecutionObservation.CONFLICTING}:
        return ReasonCode.EVIDENCE_CONFLICTING
    if execution == ExecutionObservation.INVALID:
        return ReasonCode.EVIDENCE_INVALID
    return ReasonCode.EVIDENCE_INVALID


def _ml_absence_reason(status: str) -> ReasonCode:
    return {
        "LEGITIMATELY_ABSENT": ReasonCode.EVIDENCE_ABSENT,
        "MISSING_UNEXPECTEDLY": ReasonCode.EVIDENCE_UNAVAILABLE,
        "MALFORMED": ReasonCode.EVIDENCE_INVALID,
        "IDENTITY_MISMATCH": ReasonCode.EVIDENCE_INVALID,
    }.get(status, ReasonCode.EVIDENCE_UNAVAILABLE)


def _evidence_state_reason(state: EvidenceState) -> ReasonCode:
    return {
        EvidenceState.ABSENT: ReasonCode.EVIDENCE_ABSENT,
        EvidenceState.PENDING: ReasonCode.EVIDENCE_PENDING,
        EvidenceState.DENIED: ReasonCode.EVIDENCE_DENIED,
        EvidenceState.CONFLICTING: ReasonCode.EVIDENCE_CONFLICTING,
        EvidenceState.INVALID: ReasonCode.EVIDENCE_INVALID,
        EvidenceState.UNAVAILABLE: ReasonCode.EVIDENCE_UNAVAILABLE,
        EvidenceState.PRESENT: ReasonCode.EVIDENCE_INVALID,
    }[state]


def _evaluation_label(label: CohortLabelObservation | None) -> int:
    if label is None:
        raise AssuranceContractError("COHORT_ELIGIBLE_LABEL_MISSING")
    return 1 if label.state == CohortLabelState.CONFIRMED_FRAUD else 0


def _increment(counts: dict[ReasonCode, int], reason: ReasonCode, count: int = 1) -> None:
    counts[reason] = counts.get(reason, 0) + count


def _reason_counts(counts: dict[ReasonCode, int]) -> tuple[CohortReasonCount, ...]:
    return tuple(CohortReasonCount(reason, counts[reason]) for reason in sorted(counts, key=lambda item: item.value))
