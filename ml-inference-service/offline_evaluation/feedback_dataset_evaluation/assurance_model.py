"""Private offline assessment values; these objects never authorize evidence reads."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import Enum
import json
import math
from pathlib import Path
import re
from typing import Any

from offline_evaluation.feedback_dataset_evaluation.dataset_schema import MAX_DATASET_RECORDS

MAX_ASSESSMENT_ENGINES = 6
MAX_EVIDENCE_REFERENCES_PER_ENGINE = MAX_DATASET_RECORDS
MAX_ASSESSMENT_REASONS = 10
MAX_COVERAGE_ROWS = MAX_DATASET_RECORDS
_COMMITMENT_PATTERN = re.compile(r"[a-f0-9]{64}")
_REGISTRY_PATH = (
    Path(__file__).resolve().parents[3]
    / "common-events"
    / "src"
    / "test"
    / "resources"
    / "fixtures"
    / "engine-intelligence"
    / "engine_registry_contract.json"
)


class AssuranceContractError(ValueError):
    """Raised when a private assurance value violates its bounded contract."""


def _bounded_tuple(value: object, maximum: int, code: str) -> tuple[Any, ...]:
    if not isinstance(value, (tuple, list)) or len(value) > maximum:
        raise AssuranceContractError(code)
    return tuple(value)


class _DuplicateJsonField(ValueError):
    pass


def _unique_json_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise _DuplicateJsonField("ENGINE_REGISTRY_DUPLICATE_FIELD")
        result[key] = value
    return result


def _load_canonical_engine_definitions() -> tuple[tuple[str, str], ...]:
    try:
        raw = _REGISTRY_PATH.read_bytes()
        if not raw or len(raw) > 16_384:
            raise AssuranceContractError("ENGINE_REGISTRY_SIZE_INVALID")
        contract = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_json_object)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, _DuplicateJsonField) as exc:
        raise AssuranceContractError("ENGINE_REGISTRY_UNAVAILABLE_OR_INVALID") from exc

    if not isinstance(contract, dict) or set(contract) != {"maxEngineCount", "order", "comparison", "engines"}:
        raise AssuranceContractError("ENGINE_REGISTRY_SHAPE_INVALID")
    if type(contract["maxEngineCount"]) is not int or contract["maxEngineCount"] != MAX_ASSESSMENT_ENGINES:
        raise AssuranceContractError("ENGINE_REGISTRY_COUNT_INVALID")

    order = contract["order"]
    entries = contract["engines"]
    comparison = contract["comparison"]
    if (
        not isinstance(order, list)
        or not isinstance(entries, list)
        or len(order) != MAX_ASSESSMENT_ENGINES
        or len(entries) != MAX_ASSESSMENT_ENGINES
    ):
        raise AssuranceContractError("ENGINE_REGISTRY_INVENTORY_INVALID")
    if any(not isinstance(engine_id, str) or not engine_id for engine_id in order) or len(set(order)) != len(order):
        raise AssuranceContractError("ENGINE_REGISTRY_ORDER_INVALID")
    if not isinstance(comparison, dict) or set(comparison) != {"comparisonType", "comparedEngineIds"}:
        raise AssuranceContractError("ENGINE_REGISTRY_COMPARISON_INVALID")
    if comparison["comparisonType"] != "RULES_VS_ML" or comparison["comparedEngineIds"] != order[:2]:
        raise AssuranceContractError("ENGINE_REGISTRY_COMPARISON_INVALID")

    definitions: list[tuple[str, str]] = []
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict) or not {"engineId", "engineType", "order"}.issubset(entry):
            raise AssuranceContractError("ENGINE_REGISTRY_ENTRY_INVALID")
        if type(entry["order"]) is not int or entry["order"] != index or entry["engineId"] != order[index]:
            raise AssuranceContractError("ENGINE_REGISTRY_ORDER_INVALID")
        if not isinstance(entry["engineType"], str) or not entry["engineType"]:
            raise AssuranceContractError("ENGINE_REGISTRY_TYPE_INVALID")
        definitions.append((entry["engineId"], entry["engineType"]))

    if len({engine_id for engine_id, _ in definitions}) != MAX_ASSESSMENT_ENGINES:
        raise AssuranceContractError("ENGINE_REGISTRY_DUPLICATE_ENGINE_ID")
    return tuple(definitions)


_ENGINE_DEFINITIONS = _load_canonical_engine_definitions()
_ENGINE_TYPES = dict(_ENGINE_DEFINITIONS)
CANONICAL_ENGINE_ORDER = tuple(engine_id for engine_id, _ in _ENGINE_DEFINITIONS)


@dataclass(frozen=True)
class EngineIdentity:
    engine_id: str
    engine_type: str

    def __post_init__(self) -> None:
        if not isinstance(self.engine_id, str) or not self.engine_id or not isinstance(self.engine_type, str):
            raise AssuranceContractError("ENGINE_ID_OR_TYPE_INVALID")
        expected_type = _ENGINE_TYPES.get(self.engine_id)
        if expected_type is None:
            raise AssuranceContractError("ENGINE_ID_UNKNOWN")
        if self.engine_type != expected_type:
            raise AssuranceContractError("ENGINE_TYPE_MISMATCH")

    @property
    def canonical_order(self) -> int:
        return CANONICAL_ENGINE_ORDER.index(self.engine_id)


def canonical_engine_identities() -> tuple[EngineIdentity, ...]:
    return tuple(EngineIdentity(engine_id, engine_type) for engine_id, engine_type in _ENGINE_DEFINITIONS)


class ExecutionObservation(str, Enum):
    EXECUTED = "EXECUTED"
    NOT_REGISTERED = "NOT_REGISTERED"
    PENDING = "PENDING"
    UNAVAILABLE = "UNAVAILABLE"
    CONFLICTING = "CONFLICTING"
    INVALID = "INVALID"


class EvidenceOwner(str, Enum):
    FEATURE_ENRICHER_SERVICE = "FEATURE_ENRICHER_SERVICE"
    FRAUD_SCORING_SERVICE = "FRAUD_SCORING_SERVICE"
    ALERT_SERVICE = "ALERT_SERVICE"
    OFFLINE_EVALUATOR = "OFFLINE_EVALUATOR"


class EvidenceTimeBasis(str, Enum):
    SCORING_TIME = "SCORING_TIME"
    RETROSPECTIVE = "RETROSPECTIVE"


class EvidenceState(str, Enum):
    PRESENT = "PRESENT"
    ABSENT = "ABSENT"
    PENDING = "PENDING"
    DENIED = "DENIED"
    CONFLICTING = "CONFLICTING"
    INVALID = "INVALID"
    UNAVAILABLE = "UNAVAILABLE"


class EvidenceCollectionState(str, Enum):
    PRESENT = "PRESENT"
    ABSENT = "ABSENT"
    PENDING = "PENDING"
    DENIED = "DENIED"
    CONFLICTING = "CONFLICTING"
    INVALID = "INVALID"
    UNAVAILABLE = "UNAVAILABLE"
    NOT_ASSESSED = "NOT_ASSESSED"


class CoverageCompleteness(str, Enum):
    COMPLETE = "COMPLETE"
    INCOMPLETE = "INCOMPLETE"
    UNKNOWN = "UNKNOWN"
    CONFLICTING = "CONFLICTING"
    INVALID = "INVALID"


class CoverageFreshness(str, Enum):
    FRESH = "FRESH"
    STALE = "STALE"
    UNKNOWN = "UNKNOWN"
    INVALID = "INVALID"


class RetentionPolicyState(str, Enum):
    APPROVED = "APPROVED"
    UNAPPROVED = "UNAPPROVED"
    NOT_CONFIGURED = "NOT_CONFIGURED"


class MetricKind(str, Enum):
    PRECISION = "PRECISION"
    RECALL = "RECALL"
    FALSE_POSITIVE_RATE = "FALSE_POSITIVE_RATE"
    DISAGREEMENT_RATE = "DISAGREEMENT_RATE"
    COVERAGE_RATE = "COVERAGE_RATE"
    CALIBRATION_ERROR = "CALIBRATION_ERROR"
    OBSERVATION_COUNT = "OBSERVATION_COUNT"


MAX_METRICS_PER_ENGINE = len(MetricKind)


class MetricApplicability(str, Enum):
    APPLICABLE = "APPLICABLE"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    BLOCKED = "BLOCKED"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class MetricCollectionState(str, Enum):
    ASSESSED = "ASSESSED"
    NOT_ASSESSED = "NOT_ASSESSED"


class GateOutcome(str, Enum):
    PASS = "PASS"
    FAIL = "FAIL"
    BLOCKED = "BLOCKED"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class AssessmentScopeKind(str, Enum):
    EXACT_OCCURRENCE = "EXACT_OCCURRENCE"
    COHORT = "COHORT"
    ENGINE = "ENGINE"


class ReasonOwner(str, Enum):
    EVIDENCE = "EVIDENCE"
    COVERAGE = "COVERAGE"
    LABEL = "LABEL"
    METRIC = "METRIC"
    POLICY = "POLICY"
    TRANSPORT = "TRANSPORT"
    STORAGE = "STORAGE"
    ASSESSMENT = "ASSESSMENT"


class ReasonCode(str, Enum):
    EVIDENCE_ABSENT = "EVIDENCE_ABSENT"
    EVIDENCE_PENDING = "EVIDENCE_PENDING"
    EVIDENCE_DENIED = "EVIDENCE_DENIED"
    EVIDENCE_CONFLICTING = "EVIDENCE_CONFLICTING"
    EVIDENCE_INVALID = "EVIDENCE_INVALID"
    EVIDENCE_UNAVAILABLE = "EVIDENCE_UNAVAILABLE"
    COVERAGE_INCOMPLETE = "COVERAGE_INCOMPLETE"
    COVERAGE_UNKNOWN = "COVERAGE_UNKNOWN"
    COVERAGE_STALE = "COVERAGE_STALE"
    COVERAGE_CONFLICTING = "COVERAGE_CONFLICTING"
    COVERAGE_INVALID = "COVERAGE_INVALID"
    LABELS_UNAVAILABLE = "LABELS_UNAVAILABLE"
    LABELS_IMMATURE = "LABELS_IMMATURE"
    LABELS_UNRESOLVED = "LABELS_UNRESOLVED"
    LABELS_REVOKED = "LABELS_REVOKED"
    SPLIT_LEAKAGE = "SPLIT_LEAKAGE"
    INSUFFICIENT_SAMPLE = "INSUFFICIENT_SAMPLE"
    METRIC_NOT_APPLICABLE = "METRIC_NOT_APPLICABLE"
    POLICY_UNAPPROVED = "POLICY_UNAPPROVED"
    GATE_CRITERION_FAILED = "GATE_CRITERION_FAILED"
    TRANSPORT_FAILURE = "TRANSPORT_FAILURE"
    STORAGE_FAILURE = "STORAGE_FAILURE"
    ASSESSMENT_INVALID = "ASSESSMENT_INVALID"
    ASSESSMENT_EXPIRED = "ASSESSMENT_EXPIRED"
    IMPLEMENTATION_EVIDENCE_UNAVAILABLE = "IMPLEMENTATION_EVIDENCE_UNAVAILABLE"
    OPERATIONAL_EVIDENCE_UNAVAILABLE = "OPERATIONAL_EVIDENCE_UNAVAILABLE"
    ACTIVATION_AUTHORIZATION_UNAVAILABLE = "ACTIVATION_AUTHORIZATION_UNAVAILABLE"
    QUALITY_GATE_POLICY_UNAVAILABLE = "QUALITY_GATE_POLICY_UNAVAILABLE"
    QUALITY_GATE_CONTEXT_MISMATCH = "QUALITY_GATE_CONTEXT_MISMATCH"
    QUALITY_GATE_REVALIDATION_REQUIRED = "QUALITY_GATE_REVALIDATION_REQUIRED"


_REASON_OWNERS = {
    ReasonCode.EVIDENCE_ABSENT: ReasonOwner.EVIDENCE,
    ReasonCode.EVIDENCE_PENDING: ReasonOwner.EVIDENCE,
    ReasonCode.EVIDENCE_DENIED: ReasonOwner.EVIDENCE,
    ReasonCode.EVIDENCE_CONFLICTING: ReasonOwner.EVIDENCE,
    ReasonCode.EVIDENCE_INVALID: ReasonOwner.EVIDENCE,
    ReasonCode.EVIDENCE_UNAVAILABLE: ReasonOwner.EVIDENCE,
    ReasonCode.COVERAGE_INCOMPLETE: ReasonOwner.COVERAGE,
    ReasonCode.COVERAGE_UNKNOWN: ReasonOwner.COVERAGE,
    ReasonCode.COVERAGE_STALE: ReasonOwner.COVERAGE,
    ReasonCode.COVERAGE_CONFLICTING: ReasonOwner.COVERAGE,
    ReasonCode.COVERAGE_INVALID: ReasonOwner.COVERAGE,
    ReasonCode.LABELS_UNAVAILABLE: ReasonOwner.LABEL,
    ReasonCode.LABELS_IMMATURE: ReasonOwner.LABEL,
    ReasonCode.LABELS_UNRESOLVED: ReasonOwner.LABEL,
    ReasonCode.LABELS_REVOKED: ReasonOwner.LABEL,
    ReasonCode.SPLIT_LEAKAGE: ReasonOwner.POLICY,
    ReasonCode.INSUFFICIENT_SAMPLE: ReasonOwner.METRIC,
    ReasonCode.METRIC_NOT_APPLICABLE: ReasonOwner.METRIC,
    ReasonCode.POLICY_UNAPPROVED: ReasonOwner.POLICY,
    ReasonCode.GATE_CRITERION_FAILED: ReasonOwner.POLICY,
    ReasonCode.TRANSPORT_FAILURE: ReasonOwner.TRANSPORT,
    ReasonCode.STORAGE_FAILURE: ReasonOwner.STORAGE,
    ReasonCode.ASSESSMENT_INVALID: ReasonOwner.ASSESSMENT,
    ReasonCode.ASSESSMENT_EXPIRED: ReasonOwner.ASSESSMENT,
    ReasonCode.IMPLEMENTATION_EVIDENCE_UNAVAILABLE: ReasonOwner.ASSESSMENT,
    ReasonCode.OPERATIONAL_EVIDENCE_UNAVAILABLE: ReasonOwner.ASSESSMENT,
    ReasonCode.ACTIVATION_AUTHORIZATION_UNAVAILABLE: ReasonOwner.POLICY,
    ReasonCode.QUALITY_GATE_POLICY_UNAVAILABLE: ReasonOwner.POLICY,
    ReasonCode.QUALITY_GATE_CONTEXT_MISMATCH: ReasonOwner.ASSESSMENT,
    ReasonCode.QUALITY_GATE_REVALIDATION_REQUIRED: ReasonOwner.ASSESSMENT,
}


@dataclass(frozen=True)
class AssuranceReason:
    code: ReasonCode

    def __post_init__(self) -> None:
        if not isinstance(self.code, ReasonCode):
            raise AssuranceContractError("ASSURANCE_REASON_CODE_INVALID")

    @property
    def owner(self) -> ReasonOwner:
        return _REASON_OWNERS[self.code]


def _require_commitment(value: str, field: str) -> None:
    if not isinstance(value, str) or _COMMITMENT_PATTERN.fullmatch(value) is None:
        raise AssuranceContractError(f"{field.upper()}_COMMITMENT_INVALID")


def _require_utc_instant(value: datetime, field: str) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() != timedelta(0):
        raise AssuranceContractError(f"{field.upper()}_TIMESTAMP_INVALID")


@dataclass(frozen=True)
class EvidenceSubject:
    engine: EngineIdentity
    owner: EvidenceOwner
    occurrence_commitment: str
    scope_commitment: str
    time_basis: EvidenceTimeBasis
    source_binding_commitment: str | None = None
    evidence_identity_commitment: str | None = None
    coverage_population_commitment: str | None = None
    source_epoch_commitment: str | None = None
    source_key_commitment: str | None = None
    effective_at: datetime | None = None
    observed_at: datetime | None = None
    committed_at: datetime | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity) or not isinstance(self.owner, EvidenceOwner):
            raise AssuranceContractError("EVIDENCE_SUBJECT_OWNER_OR_ENGINE_INVALID")
        if not isinstance(self.time_basis, EvidenceTimeBasis):
            raise AssuranceContractError("EVIDENCE_TIME_BASIS_INVALID")
        _require_commitment(self.occurrence_commitment, "occurrence")
        _require_commitment(self.scope_commitment, "scope")
        for field in (
            "source_binding_commitment",
            "evidence_identity_commitment",
            "coverage_population_commitment",
            "source_epoch_commitment",
            "source_key_commitment",
        ):
            value = getattr(self, field)
            if value is not None:
                _require_commitment(value, field.removesuffix("_commitment"))
        for field in ("effective_at", "observed_at", "committed_at"):
            value = getattr(self, field)
            if value is not None:
                _require_utc_instant(value, field)
        if (
            self.observed_at is not None
            and self.committed_at is not None
            and self.observed_at > self.committed_at
        ):
            raise AssuranceContractError("EVIDENCE_TIME_ORDER_INVALID")


@dataclass(frozen=True)
class EvidenceObservation:
    subject: EvidenceSubject
    state: EvidenceState
    reason: AssuranceReason | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.subject, EvidenceSubject) or not isinstance(self.state, EvidenceState):
            raise AssuranceContractError("EVIDENCE_OBSERVATION_INVALID")
        if self.reason is not None and not isinstance(self.reason, AssuranceReason):
            raise AssuranceContractError("EVIDENCE_REASON_INVALID")
        expected_reason = {
            EvidenceState.ABSENT: ReasonCode.EVIDENCE_ABSENT,
            EvidenceState.PENDING: ReasonCode.EVIDENCE_PENDING,
            EvidenceState.DENIED: ReasonCode.EVIDENCE_DENIED,
            EvidenceState.CONFLICTING: ReasonCode.EVIDENCE_CONFLICTING,
            EvidenceState.INVALID: ReasonCode.EVIDENCE_INVALID,
            EvidenceState.UNAVAILABLE: ReasonCode.EVIDENCE_UNAVAILABLE,
        }.get(self.state)
        if expected_reason is None and self.reason is not None:
            raise AssuranceContractError("EVIDENCE_REASON_UNEXPECTED")
        if expected_reason is not None and (self.reason is None or self.reason.code != expected_reason):
            raise AssuranceContractError("EVIDENCE_REASON_REQUIRED_OR_MISMATCHED")
        if self.state == EvidenceState.PRESENT and (
            self.subject.source_binding_commitment is None
            or self.subject.evidence_identity_commitment is None
            or self.subject.coverage_population_commitment is None
            or self.subject.source_epoch_commitment is None
            or self.subject.source_key_commitment is None
            or self.subject.effective_at is None
            or self.subject.observed_at is None
            or self.subject.committed_at is None
        ):
            raise AssuranceContractError("PRESENT_EVIDENCE_BINDING_REQUIRED")


@dataclass(frozen=True)
class CoverageAssessment:
    engine: EngineIdentity
    scope_commitment: str
    population_commitment: str | None
    source_epoch_commitment: str | None
    source_key_commitment: str | None
    cutoff: datetime
    row_count: int
    completeness: CoverageCompleteness
    freshness: CoverageFreshness
    reason: AssuranceReason | None = None
    occurrence_commitment: str | None = None
    retention_policy_state: RetentionPolicyState = RetentionPolicyState.NOT_CONFIGURED
    retention_policy_commitment: str | None = None
    owner: EvidenceOwner | None = None
    evaluation_population_commitment: str | None = None
    population_mapping_commitment: str | None = None
    window_start: datetime | None = None
    cutoff_inclusive: bool = False
    published_at: datetime | None = None
    coverage_policy_commitment: str | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity):
            raise AssuranceContractError("COVERAGE_ENGINE_INVALID")
        _require_commitment(self.scope_commitment, "scope")
        for name in ("population", "source_epoch", "source_key"):
            value = getattr(self, f"{name}_commitment")
            if value is not None:
                _require_commitment(value, name)
        if self.occurrence_commitment is not None:
            _require_commitment(self.occurrence_commitment, "coverage_occurrence")
        if self.owner is not None and not isinstance(self.owner, EvidenceOwner):
            raise AssuranceContractError("COVERAGE_OWNER_INVALID")
        for field in (
            "evaluation_population_commitment",
            "population_mapping_commitment",
            "coverage_policy_commitment",
        ):
            value = getattr(self, field)
            if value is not None:
                _require_commitment(value, field.removesuffix("_commitment"))
        if (self.evaluation_population_commitment is None) != (self.population_mapping_commitment is None):
            raise AssuranceContractError("COVERAGE_POPULATION_MAPPING_INCOMPLETE")
        _require_utc_instant(self.cutoff, "coverage_cutoff")
        if self.window_start is not None:
            _require_utc_instant(self.window_start, "coverage_window_start")
            if self.window_start > self.cutoff:
                raise AssuranceContractError("COVERAGE_WINDOW_INVALID")
        if type(self.cutoff_inclusive) is not bool:
            raise AssuranceContractError("COVERAGE_CUTOFF_BOUNDARY_INVALID")
        if self.published_at is not None:
            _require_utc_instant(self.published_at, "coverage_published_at")
        if not isinstance(self.retention_policy_state, RetentionPolicyState):
            raise AssuranceContractError("COVERAGE_RETENTION_POLICY_STATE_INVALID")
        if self.retention_policy_commitment is not None:
            _require_commitment(self.retention_policy_commitment, "retention_policy")
        if self.retention_policy_state == RetentionPolicyState.APPROVED and self.retention_policy_commitment is None:
            raise AssuranceContractError("APPROVED_RETENTION_POLICY_IDENTITY_REQUIRED")
        if self.retention_policy_state == RetentionPolicyState.NOT_CONFIGURED and self.retention_policy_commitment is not None:
            raise AssuranceContractError("UNCONFIGURED_RETENTION_POLICY_HAS_IDENTITY")
        if type(self.row_count) is not int or not 0 <= self.row_count <= MAX_COVERAGE_ROWS:
            raise AssuranceContractError("COVERAGE_ROW_COUNT_INVALID")
        if not isinstance(self.completeness, CoverageCompleteness) or not isinstance(self.freshness, CoverageFreshness):
            raise AssuranceContractError("COVERAGE_STATUS_INVALID")
        if self.reason is not None and not isinstance(self.reason, AssuranceReason):
            raise AssuranceContractError("COVERAGE_REASON_INVALID")
        complete_and_fresh = (
            self.completeness == CoverageCompleteness.COMPLETE
            and self.freshness == CoverageFreshness.FRESH
        )
        if complete_and_fresh and (
            self.population_commitment is None
            or self.source_epoch_commitment is None
            or self.source_key_commitment is None
            or self.owner is None
            or self.window_start is None
            or self.published_at is None
            or self.coverage_policy_commitment is None
        ):
            raise AssuranceContractError("COMPLETE_COVERAGE_IDENTITY_REQUIRED")
        if complete_and_fresh and self.reason is not None:
            raise AssuranceContractError("COVERAGE_REASON_UNEXPECTED")
        if not complete_and_fresh and self.reason is None:
            raise AssuranceContractError("COVERAGE_REASON_REQUIRED")
        if self.reason is not None:
            expected_reason = {
                CoverageCompleteness.INCOMPLETE: ReasonCode.COVERAGE_INCOMPLETE,
                CoverageCompleteness.UNKNOWN: ReasonCode.COVERAGE_UNKNOWN,
                CoverageCompleteness.CONFLICTING: ReasonCode.COVERAGE_CONFLICTING,
                CoverageCompleteness.INVALID: ReasonCode.COVERAGE_INVALID,
            }.get(self.completeness)
            if expected_reason is None:
                expected_reason = {
                    CoverageFreshness.STALE: ReasonCode.COVERAGE_STALE,
                    CoverageFreshness.UNKNOWN: ReasonCode.COVERAGE_UNKNOWN,
                    CoverageFreshness.INVALID: ReasonCode.COVERAGE_INVALID,
                }.get(self.freshness)
            if self.reason.owner != ReasonOwner.COVERAGE or self.reason.code != expected_reason:
                raise AssuranceContractError("COVERAGE_REASON_OWNER_OR_CODE_INVALID")


_RATIO_METRICS = {
    MetricKind.PRECISION,
    MetricKind.RECALL,
    MetricKind.FALSE_POSITIVE_RATE,
    MetricKind.DISAGREEMENT_RATE,
    MetricKind.COVERAGE_RATE,
    MetricKind.CALIBRATION_ERROR,
}


@dataclass(frozen=True)
class MetricEvidence:
    engine: EngineIdentity
    metric: MetricKind
    applicability: MetricApplicability
    sample_size: int
    value: float | int | None = None
    reason: AssuranceReason | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity) or not isinstance(self.metric, MetricKind):
            raise AssuranceContractError("METRIC_IDENTITY_INVALID")
        if not isinstance(self.applicability, MetricApplicability):
            raise AssuranceContractError("METRIC_APPLICABILITY_INVALID")
        if type(self.sample_size) is not int or not 0 <= self.sample_size <= MAX_COVERAGE_ROWS:
            raise AssuranceContractError("METRIC_SAMPLE_SIZE_INVALID")
        if self.applicability == MetricApplicability.APPLICABLE:
            if self.reason is not None or self.value is None or self.sample_size < 1:
                raise AssuranceContractError("APPLICABLE_METRIC_VALUE_REQUIRED")
            if isinstance(self.value, bool) or not isinstance(self.value, (int, float)):
                raise AssuranceContractError("METRIC_VALUE_INVALID")
            try:
                finite_value = math.isfinite(float(self.value))
            except (OverflowError, ValueError):
                finite_value = False
            if not finite_value or self.value < 0:
                raise AssuranceContractError("METRIC_VALUE_INVALID")
            if self.metric in _RATIO_METRICS and self.value > 1:
                raise AssuranceContractError("METRIC_RATIO_OUT_OF_RANGE")
            if self.metric == MetricKind.OBSERVATION_COUNT and (
                type(self.value) is not int or self.value > MAX_COVERAGE_ROWS
            ):
                raise AssuranceContractError("METRIC_COUNT_OUT_OF_RANGE")
            if self.metric == MetricKind.CALIBRATION_ERROR and self.engine.engine_type != "ML_MODEL":
                raise AssuranceContractError("CALIBRATION_METRIC_ENGINE_NOT_APPLICABLE")
        else:
            allowed_reasons = {
                MetricApplicability.INSUFFICIENT_EVIDENCE: {
                    ReasonCode.INSUFFICIENT_SAMPLE,
                    ReasonCode.LABELS_UNAVAILABLE,
                    ReasonCode.LABELS_IMMATURE,
                    ReasonCode.LABELS_UNRESOLVED,
                    ReasonCode.LABELS_REVOKED,
                    ReasonCode.EVIDENCE_ABSENT,
                    ReasonCode.EVIDENCE_PENDING,
                    ReasonCode.EVIDENCE_DENIED,
                    ReasonCode.EVIDENCE_CONFLICTING,
                    ReasonCode.EVIDENCE_INVALID,
                    ReasonCode.EVIDENCE_UNAVAILABLE,
                    ReasonCode.COVERAGE_INCOMPLETE,
                    ReasonCode.COVERAGE_UNKNOWN,
                    ReasonCode.COVERAGE_STALE,
                    ReasonCode.COVERAGE_CONFLICTING,
                    ReasonCode.COVERAGE_INVALID,
                },
                MetricApplicability.BLOCKED: {
                    ReasonCode.POLICY_UNAPPROVED,
                    ReasonCode.TRANSPORT_FAILURE,
                    ReasonCode.STORAGE_FAILURE,
                },
                MetricApplicability.NOT_APPLICABLE: {ReasonCode.METRIC_NOT_APPLICABLE},
            }[self.applicability]
            if (
                self.value is not None
                or not isinstance(self.reason, AssuranceReason)
                or self.reason.code not in allowed_reasons
            ):
                raise AssuranceContractError("INAPPLICABLE_METRIC_REASON_INVALID")


@dataclass(frozen=True)
class GateAssessment:
    outcome: GateOutcome
    reasons: tuple[AssuranceReason, ...] = ()

    def __post_init__(self) -> None:
        if not isinstance(self.outcome, GateOutcome):
            raise AssuranceContractError("GATE_OUTCOME_INVALID")
        reasons = _bounded_tuple(self.reasons, MAX_ASSESSMENT_REASONS, "GATE_REASONS_INVALID")
        object.__setattr__(self, "reasons", reasons)
        if any(not isinstance(reason, AssuranceReason) for reason in reasons):
            raise AssuranceContractError("GATE_REASONS_INVALID")
        if len(set(reasons)) != len(reasons):
            raise AssuranceContractError("GATE_REASONS_DUPLICATED")
        if (self.outcome == GateOutcome.PASS) != (not reasons):
            raise AssuranceContractError("GATE_REASON_OUTCOME_MISMATCH")
        allowed_owners = {
            GateOutcome.FAIL: {ReasonOwner.POLICY},
            GateOutcome.BLOCKED: {ReasonOwner.POLICY, ReasonOwner.TRANSPORT, ReasonOwner.STORAGE, ReasonOwner.ASSESSMENT},
            GateOutcome.INSUFFICIENT_EVIDENCE: {
                ReasonOwner.EVIDENCE, ReasonOwner.COVERAGE, ReasonOwner.LABEL, ReasonOwner.METRIC,
            },
            GateOutcome.NOT_APPLICABLE: {ReasonOwner.METRIC},
            GateOutcome.PASS: set(),
        }[self.outcome]
        if any(reason.owner not in allowed_owners for reason in reasons):
            raise AssuranceContractError("GATE_REASON_OWNER_OUTCOME_MISMATCH")
        if self.outcome == GateOutcome.FAIL and any(
            reason.code != ReasonCode.GATE_CRITERION_FAILED for reason in reasons
        ):
            raise AssuranceContractError("GATE_FAILURE_REASON_INVALID")
        if self.outcome == GateOutcome.NOT_APPLICABLE and any(
            reason.code != ReasonCode.METRIC_NOT_APPLICABLE for reason in reasons
        ):
            raise AssuranceContractError("GATE_NOT_APPLICABLE_REASON_INVALID")


@dataclass(frozen=True)
class AssessmentContext:
    scope_commitment: str
    scope_kind: AssessmentScopeKind
    as_of: datetime
    policy_identity: str
    evaluator_configuration_identity: str
    expires_at: datetime
    occurrence_commitment: str | None = None
    invalidation_commitments: tuple[str, ...] = ()
    decision_cutoff: datetime | None = None
    occurrence_published_at: datetime | None = None
    label_available_at: datetime | None = None

    def __post_init__(self) -> None:
        _require_commitment(self.scope_commitment, "scope")
        if not isinstance(self.scope_kind, AssessmentScopeKind):
            raise AssuranceContractError("ASSESSMENT_SCOPE_KIND_INVALID")
        if self.scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE:
            _require_commitment(self.occurrence_commitment, "occurrence")
        elif self.occurrence_commitment is not None:
            raise AssuranceContractError("ASSESSMENT_OCCURRENCE_SCOPE_MISMATCH")
        _require_commitment(self.policy_identity, "policy_identity")
        _require_commitment(self.evaluator_configuration_identity, "evaluator_configuration_identity")
        _require_utc_instant(self.as_of, "assessment_as_of")
        _require_utc_instant(self.expires_at, "assessment_expires_at")
        if self.expires_at <= self.as_of:
            raise AssuranceContractError("ASSESSMENT_EXPIRY_INVALID")
        for field in ("decision_cutoff", "occurrence_published_at", "label_available_at"):
            value = getattr(self, field)
            if value is not None:
                _require_utc_instant(value, field)
                if value > self.as_of:
                    raise AssuranceContractError(f"ASSESSMENT_{field.upper()}_AFTER_AS_OF")
        if self.scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE:
            if self.decision_cutoff is None or self.occurrence_published_at is None:
                raise AssuranceContractError("EXACT_OCCURRENCE_TEMPORAL_BINDING_REQUIRED")
            if self.occurrence_published_at < self.decision_cutoff:
                raise AssuranceContractError("OCCURRENCE_PUBLISHED_BEFORE_DECISION")
        elif self.decision_cutoff is not None or self.occurrence_published_at is not None:
            raise AssuranceContractError("COHORT_CONTEXT_HAS_OCCURRENCE_TIMES")
        commitments = _bounded_tuple(
            self.invalidation_commitments,
            MAX_ASSESSMENT_REASONS,
            "ASSESSMENT_INVALIDATION_REFERENCES_INVALID",
        )
        object.__setattr__(self, "invalidation_commitments", commitments)
        for commitment in commitments:
            _require_commitment(commitment, "invalidation")
        if len(set(commitments)) != len(commitments):
            raise AssuranceContractError("ASSESSMENT_INVALIDATION_REFERENCES_INVALID")


@dataclass(frozen=True)
class EngineAssessment:
    engine: EngineIdentity
    execution: ExecutionObservation
    evidence_state: EvidenceCollectionState
    evidence: tuple[EvidenceObservation, ...]
    evidence_reason: AssuranceReason | None
    coverage: CoverageAssessment
    metrics_state: MetricCollectionState
    metrics: tuple[MetricEvidence, ...]
    gate: GateAssessment

    def __post_init__(self) -> None:
        if (
            not isinstance(self.engine, EngineIdentity)
            or not isinstance(self.execution, ExecutionObservation)
            or not isinstance(self.evidence_state, EvidenceCollectionState)
            or not isinstance(self.metrics_state, MetricCollectionState)
        ):
            raise AssuranceContractError("ENGINE_ASSESSMENT_IDENTITY_INVALID")
        evidence = _bounded_tuple(
            self.evidence,
            MAX_EVIDENCE_REFERENCES_PER_ENGINE,
            "ENGINE_ASSESSMENT_EVIDENCE_INVALID",
        )
        metrics = _bounded_tuple(self.metrics, MAX_METRICS_PER_ENGINE, "ENGINE_ASSESSMENT_METRICS_INVALID")
        object.__setattr__(self, "evidence", evidence)
        object.__setattr__(self, "metrics", metrics)
        if any(
            not isinstance(item, EvidenceObservation) or item.subject.engine != self.engine for item in evidence
        ):
            raise AssuranceContractError("ENGINE_ASSESSMENT_EVIDENCE_INVALID")
        expected_evidence_reason = {
            EvidenceCollectionState.ABSENT: ReasonCode.EVIDENCE_ABSENT,
            EvidenceCollectionState.PENDING: ReasonCode.EVIDENCE_PENDING,
            EvidenceCollectionState.DENIED: ReasonCode.EVIDENCE_DENIED,
            EvidenceCollectionState.CONFLICTING: ReasonCode.EVIDENCE_CONFLICTING,
            EvidenceCollectionState.INVALID: ReasonCode.EVIDENCE_INVALID,
            EvidenceCollectionState.UNAVAILABLE: ReasonCode.EVIDENCE_UNAVAILABLE,
        }.get(self.evidence_state)
        if self.evidence_reason is not None and not isinstance(self.evidence_reason, AssuranceReason):
            raise AssuranceContractError("ENGINE_ASSESSMENT_EVIDENCE_REASON_INVALID")
        if self.evidence_state == EvidenceCollectionState.PRESENT:
            if not evidence or self.evidence_reason is not None:
                raise AssuranceContractError("ENGINE_ASSESSMENT_EVIDENCE_COLLECTION_INVALID")
        elif self.evidence_state == EvidenceCollectionState.NOT_ASSESSED:
            if evidence or self.evidence_reason is not None:
                raise AssuranceContractError("ENGINE_ASSESSMENT_EVIDENCE_COLLECTION_INVALID")
        elif evidence or self.evidence_reason is None or self.evidence_reason.code != expected_evidence_reason:
            raise AssuranceContractError("ENGINE_ASSESSMENT_EVIDENCE_COLLECTION_INVALID")
        if not isinstance(self.coverage, CoverageAssessment) or self.coverage.engine != self.engine:
            raise AssuranceContractError("ENGINE_ASSESSMENT_COVERAGE_INVALID")
        if any(
            not isinstance(item, MetricEvidence) or item.engine != self.engine for item in metrics
        ):
            raise AssuranceContractError("ENGINE_ASSESSMENT_METRICS_INVALID")
        if len({item.metric for item in metrics}) != len(metrics):
            raise AssuranceContractError("ENGINE_ASSESSMENT_METRIC_DUPLICATED")
        if (self.metrics_state == MetricCollectionState.ASSESSED) != bool(metrics):
            raise AssuranceContractError("ENGINE_ASSESSMENT_METRIC_COLLECTION_INVALID")
        if not isinstance(self.gate, GateAssessment):
            raise AssuranceContractError("ENGINE_ASSESSMENT_GATE_INVALID")


@dataclass(frozen=True)
class AssuranceAssessment:
    context: AssessmentContext
    engines: tuple[EngineAssessment, ...]

    def __post_init__(self) -> None:
        engines = _bounded_tuple(self.engines, MAX_ASSESSMENT_ENGINES, "ASSESSMENT_INVENTORY_INVALID")
        object.__setattr__(self, "engines", engines)
        if not isinstance(self.context, AssessmentContext) or len(engines) != MAX_ASSESSMENT_ENGINES:
            raise AssuranceContractError("ASSESSMENT_INVENTORY_INVALID")
        if any(not isinstance(item, EngineAssessment) for item in engines):
            raise AssuranceContractError("ASSESSMENT_ENGINE_INVALID")
        actual_order = tuple(item.engine.engine_id for item in engines)
        if actual_order != CANONICAL_ENGINE_ORDER:
            raise AssuranceContractError("ASSESSMENT_ENGINE_ORDER_INVALID")
        for engine in engines:
            if engine.coverage.scope_commitment != self.context.scope_commitment:
                raise AssuranceContractError("ASSESSMENT_COVERAGE_SCOPE_MISMATCH")
            if engine.coverage.cutoff > self.context.as_of:
                raise AssuranceContractError("ASSESSMENT_COVERAGE_AFTER_AS_OF")
            for observation in engine.evidence:
                if observation.subject.scope_commitment != self.context.scope_commitment:
                    raise AssuranceContractError("ASSESSMENT_EVIDENCE_SCOPE_MISMATCH")
                if (
                    self.context.scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE
                    and observation.subject.occurrence_commitment != self.context.occurrence_commitment
                ):
                    raise AssuranceContractError("ASSESSMENT_EVIDENCE_OCCURRENCE_MISMATCH")
                if any(
                    instant is not None and instant > self.context.as_of
                    for instant in (
                        observation.subject.effective_at,
                        observation.subject.observed_at,
                        observation.subject.committed_at,
                    )
                ):
                    raise AssuranceContractError("ASSESSMENT_EVIDENCE_AFTER_AS_OF")
