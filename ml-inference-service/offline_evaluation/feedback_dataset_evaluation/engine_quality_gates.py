"""Private offline quality-gate assessment; it cannot authorize runtime activation."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import Enum
import math

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    AssuranceReason,
    EngineIdentity,
    GateAssessment,
    GateOutcome,
    MAX_ASSESSMENT_ENGINES,
    MAX_ASSESSMENT_REASONS,
    ReasonCode,
    canonical_engine_identities,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_builder import CohortPurpose, CohortStatus, ModelIdentity
from offline_evaluation.feedback_dataset_evaluation.cohort_comparison import CohortComparisonAssessment
from offline_evaluation.feedback_dataset_evaluation.classification_policy import RISK_CLASSIFICATION_POLICY
from offline_evaluation.feedback_dataset_evaluation.cohort_quality import (
    _ENGINE_OUTPUT_SEMANTICS,
    CohortQualityAssessment,
    EngineOutputSemantics,
    EngineQualitySummary,
    MetricDenominatorBasis,
    QualityMetricKind,
    QualityMetricReason,
    QualityMetricResult,
    QualityMetricState,
    MAX_DATASET_RECORDS,
)
from offline_evaluation.feedback_dataset_evaluation.model_evaluation import ML_SCORE_RANKING_POLICY


_ENGINES = canonical_engine_identities()
_COMMITMENT_PATTERN = set("0123456789abcdef")
_RATIO_METRICS = {
    QualityMetricKind.PRECISION,
    QualityMetricKind.RECALL,
    QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE,
    QualityMetricKind.PRECISION_AT_K,
    QualityMetricKind.RECALL_AT_K,
    QualityMetricKind.DISAGREEMENT_RATE,
    QualityMetricKind.FALSE_POSITIVE_OVERLAP_RATE,
    QualityMetricKind.POPULATION_FALSE_POSITIVE_RATE,
    QualityMetricKind.CALIBRATION_ERROR,
    QualityMetricKind.EXECUTION_COVERAGE,
    QualityMetricKind.EVIDENCE_COVERAGE,
    QualityMetricKind.EVALUATED_COVERAGE,
    QualityMetricKind.LABEL_COVERAGE,
    QualityMetricKind.FEEDBACK_COVERAGE,
    QualityMetricKind.FALLBACK_RATE,
    QualityMetricKind.ABSTENTION_RATE,
}
_CLASSIFIER_METRICS = {
    QualityMetricKind.PRECISION,
    QualityMetricKind.RECALL,
    QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE,
}
_GATE_DIMENSIONS = (
    "IMPLEMENTATION_READINESS",
    "EVIDENCE_DATA_READINESS",
    "OPERATIONAL_READINESS",
    "ACTIVATION_AUTHORIZATION",
)
_DIMENSION_CHECKS = {
    "IMPLEMENTATION_READINESS": ("IMPLEMENTATION_EVIDENCE",),
    "EVIDENCE_DATA_READINESS": ("QUALITY_GATE_POLICY", "POPULATION_EVIDENCE"),
    "OPERATIONAL_READINESS": ("OPERATIONAL_EVIDENCE",),
    "ACTIVATION_AUTHORIZATION": ("ACTIVATION_AUTHORIZATION",),
}
_POLICY_BINDING_KEYS = (
    "INCLUSION_POLICY",
    "LABEL_POLICY",
    "LABEL_MATURITY_POLICY",
)


class EngineQualityGateError(ValueError):
    """Raised when a private gate input violates its bounded identity contract."""


class GateDimension(str, Enum):
    IMPLEMENTATION_READINESS = "IMPLEMENTATION_READINESS"
    EVIDENCE_DATA_READINESS = "EVIDENCE_DATA_READINESS"
    OPERATIONAL_READINESS = "OPERATIONAL_READINESS"
    ACTIVATION_AUTHORIZATION = "ACTIVATION_AUTHORIZATION"


class GateCheckKind(str, Enum):
    IMPLEMENTATION_EVIDENCE = "IMPLEMENTATION_EVIDENCE"
    QUALITY_GATE_POLICY = "QUALITY_GATE_POLICY"
    POPULATION_EVIDENCE = "POPULATION_EVIDENCE"
    OPERATIONAL_EVIDENCE = "OPERATIONAL_EVIDENCE"
    ACTIVATION_AUTHORIZATION = "ACTIVATION_AUTHORIZATION"


class GateFreshness(str, Enum):
    CURRENT = "CURRENT"
    STALE = "STALE"
    EXPIRED = "EXPIRED"
    UNVERIFIED = "UNVERIFIED"


class GateAssessmentMode(str, Enum):
    UNVERIFIED_DEFAULT = "UNVERIFIED_DEFAULT"
    CONTROLLED_SYNTHETIC = "CONTROLLED_SYNTHETIC"


class CriterionDirection(str, Enum):
    AT_LEAST = "AT_LEAST"
    GREATER_THAN = "GREATER_THAN"
    AT_MOST = "AT_MOST"
    LESS_THAN = "LESS_THAN"


class SyntheticCriterionApplicability(str, Enum):
    REQUIRED = "REQUIRED"
    NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE = "NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE"


@dataclass(frozen=True)
class EngineModelBinding:
    engine: EngineIdentity
    eligible_subset_commitment: str
    model_identity: ModelIdentity | None
    model_identity_group_count: int

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity):
            raise EngineQualityGateError("GATE_ENGINE_IDENTITY_INVALID")
        _require_commitment(self.eligible_subset_commitment, "eligible_subset")
        if self.model_identity is not None and not isinstance(self.model_identity, ModelIdentity):
            raise EngineQualityGateError("GATE_MODEL_IDENTITY_INVALID")
        if (
            type(self.model_identity_group_count) is not int
            or not 0 <= self.model_identity_group_count <= MAX_DATASET_RECORDS
        ):
            raise EngineQualityGateError("GATE_MODEL_IDENTITY_COUNT_INVALID")
        if (self.model_identity is None) != (self.model_identity_group_count != 1):
            raise EngineQualityGateError("GATE_MODEL_IDENTITY_COUNT_MISMATCH")
        if self.engine != _ENGINES[1] and self.model_identity_group_count != 0:
            raise EngineQualityGateError("GATE_NON_ML_MODEL_IDENTITY_INVALID")


@dataclass(frozen=True)
class QualityGateContext:
    dataset_snapshot_commitment: str
    scope_commitment: str
    population_definition_commitment: str
    cohort_identity_commitment: str
    evaluation_as_of: datetime
    cohort_policy_commitments: tuple[tuple[str, str | None], ...]
    engine_models: tuple[EngineModelBinding, ...]
    gate_policy_identity: str | None = None
    evaluator_configuration_identity: str | None = None
    owner_authority_identity: str | None = None
    authoritative_expires_at: datetime | None = None
    comparison_assessment: CohortComparisonAssessment | None = None
    assessment_mode: GateAssessmentMode = GateAssessmentMode.UNVERIFIED_DEFAULT
    controlled_criteria: tuple[SyntheticMetricCriterion, ...] = ()

    def __post_init__(self) -> None:
        for field in (
            "dataset_snapshot_commitment",
            "scope_commitment",
            "population_definition_commitment",
            "cohort_identity_commitment",
        ):
            _require_commitment(getattr(self, field), field)
        _require_utc(self.evaluation_as_of, "evaluation_as_of")
        for field in ("gate_policy_identity", "evaluator_configuration_identity", "owner_authority_identity"):
            value = getattr(self, field)
            if value is not None:
                _require_commitment(value, field)
        if self.authoritative_expires_at is not None:
            _require_utc(self.authoritative_expires_at, "authoritative_expires_at")
            if self.authoritative_expires_at <= self.evaluation_as_of:
                raise EngineQualityGateError("GATE_EXPIRY_INVALID")
        policies = tuple(self.cohort_policy_commitments)
        object.__setattr__(self, "cohort_policy_commitments", policies)
        if any(
            not isinstance(item, (tuple, list))
            or len(item) != 2
            or not isinstance(item[0], str)
            or (item[1] is not None and not isinstance(item[1], str))
            for item in policies
        ) or tuple(key for key, _ in policies) != _POLICY_BINDING_KEYS:
            raise EngineQualityGateError("GATE_COHORT_POLICY_BINDINGS_INVALID")
        for _, commitment in policies:
            if commitment is not None:
                _require_commitment(commitment, "cohort_policy")

        engines = tuple(self.engine_models)
        object.__setattr__(self, "engine_models", engines)
        if any(not isinstance(item, EngineModelBinding) for item in engines):
            raise EngineQualityGateError("GATE_ENGINE_MODEL_BINDING_INVALID")
        if len(engines) != MAX_ASSESSMENT_ENGINES or tuple(item.engine for item in engines) != _ENGINES:
            raise EngineQualityGateError("GATE_ENGINE_INVENTORY_INVALID")
        if self.comparison_assessment is not None:
            if not isinstance(self.comparison_assessment, CohortComparisonAssessment):
                raise EngineQualityGateError("GATE_COMPARISON_ASSESSMENT_INVALID")
            _validate_comparison_context(
                self.comparison_assessment,
                self.dataset_snapshot_commitment,
                self.scope_commitment,
                self.population_definition_commitment,
                self.evaluation_as_of,
                self.cohort_identity_commitment,
            )
        if not isinstance(self.assessment_mode, GateAssessmentMode):
            raise EngineQualityGateError("GATE_ASSESSMENT_MODE_INVALID")
        if not isinstance(self.controlled_criteria, (tuple, list)):
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_INVALID")
        criteria = tuple(self.controlled_criteria)
        if len(criteria) > MAX_ASSESSMENT_ENGINES * 32:
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_INVENTORY_INVALID")
        if any(not isinstance(item, SyntheticMetricCriterion) for item in criteria):
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_INVALID")
        if len({(item.engine, item.metric, item.budget_k) for item in criteria}) != len(criteria):
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_DUPLICATED")
        criteria = tuple(sorted(criteria, key=_controlled_criterion_order_key))
        object.__setattr__(self, "controlled_criteria", criteria)
        if self.assessment_mode == GateAssessmentMode.CONTROLLED_SYNTHETIC:
            if not criteria or self.owner_authority_identity is not None:
                raise EngineQualityGateError("GATE_CONTROLLED_CONTEXT_INVALID")
            policy_identities = {item.policy_identity for item in criteria}
            evaluator_identities = {item.evaluator_configuration_identity for item in criteria}
            if (
                len(policy_identities) != 1
                or len(evaluator_identities) != 1
                or self.gate_policy_identity not in policy_identities
                or self.evaluator_configuration_identity not in evaluator_identities
            ):
                raise EngineQualityGateError("GATE_CONTROLLED_POLICY_IDENTITY_MISMATCH")
        elif criteria:
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERIA_WITHOUT_MODE")


@dataclass(frozen=True)
class GateCheckAssessment:
    check: GateCheckKind
    assessment: GateAssessment

    def __post_init__(self) -> None:
        if not isinstance(self.check, GateCheckKind) or not isinstance(self.assessment, GateAssessment):
            raise EngineQualityGateError("GATE_CHECK_INVALID")


@dataclass(frozen=True)
class GateDimensionAssessment:
    dimension: GateDimension
    checks: tuple[GateCheckAssessment, ...]
    gate: GateAssessment

    def __post_init__(self) -> None:
        if not isinstance(self.dimension, GateDimension) or not isinstance(self.gate, GateAssessment):
            raise EngineQualityGateError("GATE_DIMENSION_INVALID")
        checks = tuple(self.checks)
        object.__setattr__(self, "checks", checks)
        expected = _DIMENSION_CHECKS[self.dimension.value]
        if tuple(check.check.value for check in checks) != expected:
            raise EngineQualityGateError("GATE_DIMENSION_CHECK_INVENTORY_INVALID")
        for check in checks:
            if check.assessment.outcome == GateOutcome.NOT_APPLICABLE and not (
                self.dimension == GateDimension.EVIDENCE_DATA_READINESS
                and check.check == GateCheckKind.QUALITY_GATE_POLICY
                and check.assessment.reasons
                and all(reason.code == ReasonCode.METRIC_NOT_APPLICABLE for reason in check.assessment.reasons)
            ):
                raise EngineQualityGateError("GATE_MANDATORY_DIMENSION_CHECK_NOT_APPLICABLE")
        expected_gate = _aggregate_gates(tuple(check.assessment for check in checks))
        if self.gate != expected_gate:
            raise EngineQualityGateError("GATE_DIMENSION_AGGREGATE_MISMATCH")


@dataclass(frozen=True)
class EngineQualityGateAssessment:
    engine: EngineIdentity
    model_identity: ModelIdentity | None
    candidate_count: int
    executed_count: int
    execution_unknown_count: int
    metrics: tuple[QualityMetricResult, ...]
    comparison_metrics: tuple[QualityMetricResult, ...]
    dimensions: tuple[GateDimensionAssessment, ...]
    gate: GateAssessment

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity) or not isinstance(self.gate, GateAssessment):
            raise EngineQualityGateError("GATE_ENGINE_ASSESSMENT_INVALID")
        if self.engine not in _ENGINES:
            raise EngineQualityGateError("GATE_ENGINE_IDENTITY_INVALID")
        if self.model_identity is not None and not isinstance(self.model_identity, ModelIdentity):
            raise EngineQualityGateError("GATE_MODEL_IDENTITY_INVALID")
        if self.engine != _ENGINES[1] and self.model_identity is not None:
            raise EngineQualityGateError("GATE_NON_ML_MODEL_IDENTITY_INVALID")
        if type(self.candidate_count) is not int or not 0 <= self.candidate_count <= MAX_DATASET_RECORDS:
            raise EngineQualityGateError("GATE_CANDIDATE_COUNT_INVALID")
        for field in ("executed_count", "execution_unknown_count"):
            count = getattr(self, field)
            if type(count) is not int or count < 0 or count > self.candidate_count:
                raise EngineQualityGateError("GATE_EXECUTION_COUNT_INVALID")
        if self.executed_count + self.execution_unknown_count > self.candidate_count:
            raise EngineQualityGateError("GATE_EXECUTION_COUNT_INVALID")
        metrics = tuple(self.metrics)
        comparison_metrics = tuple(self.comparison_metrics)
        dimensions = tuple(self.dimensions)
        object.__setattr__(self, "metrics", metrics)
        object.__setattr__(self, "comparison_metrics", comparison_metrics)
        object.__setattr__(self, "dimensions", dimensions)
        if any(not isinstance(metric, QualityMetricResult) for metric in metrics + comparison_metrics):
            raise EngineQualityGateError("GATE_METRICS_INVALID")
        if any(not isinstance(item, GateDimensionAssessment) for item in dimensions):
            raise EngineQualityGateError("GATE_DIMENSION_INVALID")
        if tuple(item.dimension.value for item in dimensions) != _GATE_DIMENSIONS:
            raise EngineQualityGateError("GATE_DIMENSION_INVENTORY_INVALID")
        expected_gate = _aggregate_gates(tuple(item.gate for item in dimensions))
        if self.gate != expected_gate:
            raise EngineQualityGateError("GATE_ENGINE_AGGREGATE_MISMATCH")


@dataclass(frozen=True)
class QualityGateAssessment:
    context: QualityGateContext
    cohort_metrics: tuple[QualityMetricResult, ...]
    engines: tuple[EngineQualityGateAssessment, ...]
    gate: GateAssessment

    def __post_init__(self) -> None:
        if not isinstance(self.context, QualityGateContext) or not isinstance(self.gate, GateAssessment):
            raise EngineQualityGateError("GATE_ASSESSMENT_INVALID")
        cohort_metrics = tuple(self.cohort_metrics)
        engines = tuple(self.engines)
        object.__setattr__(self, "cohort_metrics", cohort_metrics)
        object.__setattr__(self, "engines", engines)
        if any(not isinstance(metric, QualityMetricResult) for metric in cohort_metrics):
            raise EngineQualityGateError("GATE_COHORT_METRICS_INVALID")
        if any(not isinstance(item, EngineQualityGateAssessment) for item in engines):
            raise EngineQualityGateError("GATE_ENGINE_ASSESSMENT_INVALID")
        if len(engines) != MAX_ASSESSMENT_ENGINES or tuple(item.engine for item in engines) != _ENGINES:
            raise EngineQualityGateError("GATE_ENGINE_INVENTORY_INVALID")
        if tuple(metric.kind for metric in cohort_metrics) != (
            QualityMetricKind.LABEL_COVERAGE,
            QualityMetricKind.FEEDBACK_COVERAGE,
        ):
            raise EngineQualityGateError("GATE_COHORT_METRIC_INVENTORY_INVALID")
        expected_gate = _aggregate_gates(tuple(item.gate for item in engines))
        if self.gate != expected_gate:
            raise EngineQualityGateError("GATE_ASSESSMENT_AGGREGATE_MISMATCH")


@dataclass(frozen=True)
class SyntheticMetricEvidence:
    """Identity-bound raw metric used only by the synthetic criterion comparator."""

    engine: EngineIdentity
    output_semantics: EngineOutputSemantics
    metric: QualityMetricResult
    dataset_snapshot_commitment: str
    scope_commitment: str
    population_definition_commitment: str
    metric_cohort_commitment: str
    budget_k: int | None
    as_of: datetime
    policy_identity: str
    evaluator_configuration_identity: str
    model_identity: ModelIdentity | None
    positive_support: int | None = None
    negative_support: int | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity) or not isinstance(self.output_semantics, EngineOutputSemantics):
            raise EngineQualityGateError("SYNTHETIC_METRIC_ENGINE_INVALID")
        if self.engine not in _ENGINES:
            raise EngineQualityGateError("SYNTHETIC_METRIC_ENGINE_INVALID")
        if not isinstance(self.metric, QualityMetricResult):
            raise EngineQualityGateError("SYNTHETIC_METRIC_VALUE_INVALID")
        for field in (
            "scope_commitment",
            "dataset_snapshot_commitment",
            "population_definition_commitment",
            "metric_cohort_commitment",
            "policy_identity",
            "evaluator_configuration_identity",
        ):
            _require_commitment(getattr(self, field), field)
        _require_utc(self.as_of, "as_of")
        _validate_budget_binding(self.metric.kind, self.budget_k)
        if self.model_identity is not None and not isinstance(self.model_identity, ModelIdentity):
            raise EngineQualityGateError("SYNTHETIC_METRIC_MODEL_IDENTITY_INVALID")
        if self.engine != _ENGINES[1] and self.model_identity is not None:
            raise EngineQualityGateError("SYNTHETIC_METRIC_MODEL_IDENTITY_INVALID")
        for field in ("positive_support", "negative_support"):
            support = getattr(self, field)
            if support is not None and (type(support) is not int or not 0 <= support <= MAX_DATASET_RECORDS):
                raise EngineQualityGateError("SYNTHETIC_METRIC_SUPPORT_INVALID")
        _validate_metric_pairing(self.engine, self.output_semantics, self.metric)


@dataclass(frozen=True)
class SyntheticMetricCriterion:
    """Explicit test fixture policy; the real gate entry point never consumes it."""

    engine: EngineIdentity
    output_semantics: EngineOutputSemantics
    applicability: SyntheticCriterionApplicability
    metric: QualityMetricKind
    direction: CriterionDirection
    threshold: float
    minimum_denominator: int
    denominator_basis: MetricDenominatorBasis
    dataset_snapshot_commitment: str
    scope_commitment: str
    population_definition_commitment: str
    metric_cohort_commitment: str
    budget_k: int | None
    as_of: datetime
    policy_identity: str
    evaluator_configuration_identity: str
    model_identity: ModelIdentity | None
    minimum_positive_support: int | None = None
    minimum_negative_support: int | None = None

    def __post_init__(self) -> None:
        if (
            not isinstance(self.engine, EngineIdentity)
            or not isinstance(self.output_semantics, EngineOutputSemantics)
            or not isinstance(self.applicability, SyntheticCriterionApplicability)
            or not isinstance(self.metric, QualityMetricKind)
        ):
            raise EngineQualityGateError("SYNTHETIC_CRITERION_IDENTITY_INVALID")
        if self.engine not in _ENGINES or _ENGINE_OUTPUT_SEMANTICS.get(self.engine.engine_id) != self.output_semantics:
            raise EngineQualityGateError("SYNTHETIC_CRITERION_ENGINE_SEMANTICS_INVALID")
        if self.metric not in _RATIO_METRICS:
            raise EngineQualityGateError("SYNTHETIC_CRITERION_METRIC_UNSUPPORTED")
        if self.applicability == SyntheticCriterionApplicability.NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE:
            if (
                self.metric != QualityMetricKind.CALIBRATION_ERROR
                or self.output_semantics == EngineOutputSemantics.EXACT_ML_PREDICTION
            ):
                raise EngineQualityGateError("SYNTHETIC_CRITERION_NOT_APPLICABLE_POLICY_INVALID")
        elif (
            self.metric == QualityMetricKind.CALIBRATION_ERROR
            and self.output_semantics != EngineOutputSemantics.EXACT_ML_PREDICTION
        ):
            raise EngineQualityGateError("SYNTHETIC_CRITERION_CALIBRATION_POLICY_INVALID")
        if not isinstance(self.direction, CriterionDirection):
            raise EngineQualityGateError("SYNTHETIC_CRITERION_DIRECTION_INVALID")
        if isinstance(self.threshold, bool) or not isinstance(self.threshold, (int, float)):
            raise EngineQualityGateError("SYNTHETIC_CRITERION_THRESHOLD_INVALID")
        if not math.isfinite(float(self.threshold)) or not 0.0 <= self.threshold <= 1.0:
            raise EngineQualityGateError("SYNTHETIC_CRITERION_THRESHOLD_INVALID")
        if (
            type(self.minimum_denominator) is not int
            or not 1 <= self.minimum_denominator <= MAX_DATASET_RECORDS
        ):
            raise EngineQualityGateError("SYNTHETIC_CRITERION_DENOMINATOR_INVALID")
        if not isinstance(self.denominator_basis, MetricDenominatorBasis):
            raise EngineQualityGateError("SYNTHETIC_CRITERION_DENOMINATOR_BASIS_INVALID")
        for field in (
            "dataset_snapshot_commitment",
            "scope_commitment",
            "population_definition_commitment",
            "metric_cohort_commitment",
            "policy_identity",
            "evaluator_configuration_identity",
        ):
            _require_commitment(getattr(self, field), field)
        _require_utc(self.as_of, "as_of")
        _validate_budget_binding(self.metric, self.budget_k)
        if self.model_identity is not None and not isinstance(self.model_identity, ModelIdentity):
            raise EngineQualityGateError("SYNTHETIC_CRITERION_MODEL_IDENTITY_INVALID")
        if self.engine != _ENGINES[1] and self.model_identity is not None:
            raise EngineQualityGateError("SYNTHETIC_CRITERION_MODEL_IDENTITY_INVALID")
        for field in ("minimum_positive_support", "minimum_negative_support"):
            support = getattr(self, field)
            if support is not None and (type(support) is not int or not 0 <= support <= MAX_DATASET_RECORDS):
                raise EngineQualityGateError("SYNTHETIC_CRITERION_SUPPORT_INVALID")


def _controlled_criterion_order_key(
    criterion: SyntheticMetricCriterion,
) -> tuple[int, str, int, int]:
    budget_is_present = criterion.budget_k is not None
    return (
        criterion.engine.canonical_order,
        criterion.metric.value,
        1 if budget_is_present else 0,
        criterion.budget_k if budget_is_present else 0,
    )


def assess_engine_quality_gates(
    quality: CohortQualityAssessment,
    comparison: CohortComparisonAssessment | None = None,
    *,
    controlled_criteria: tuple[SyntheticMetricCriterion, ...] = (),
) -> QualityGateAssessment:
    """Assess all six engines; controlled criteria are admitted only for synthetic fixtures."""
    if not isinstance(quality, CohortQualityAssessment):
        raise EngineQualityGateError("GATE_QUALITY_INPUT_INVALID")
    if tuple(item.engine for item in quality.engines) != _ENGINES:
        raise EngineQualityGateError("GATE_ENGINE_INVENTORY_INVALID")
    if comparison is not None and not isinstance(comparison, CohortComparisonAssessment):
        raise EngineQualityGateError("GATE_COMPARISON_ASSESSMENT_INVALID")
    if comparison is not None and comparison.evaluation_parameters != _expected_comparison_parameters(quality):
        raise EngineQualityGateError("GATE_COMPARISON_PARAMETERS_MISMATCH")
    if comparison is not None and comparison.cohort_identity_commitment != quality.cohort_identity_commitment:
        raise EngineQualityGateError("GATE_COMPARISON_COHORT_MISMATCH")
    criteria = _validate_controlled_criteria(quality, controlled_criteria, comparison)

    context = _context_from_quality(quality, comparison, criteria)
    engine_results = tuple(
        _assess_engine_quality(
            summary,
            quality,
            _comparison_metrics(comparison, summary.engine),
            criteria,
            comparison,
        )
        for summary in quality.engines
    )
    gate = _aggregate_gates(tuple(item.gate for item in engine_results))
    return QualityGateAssessment(
        context=context,
        cohort_metrics=(quality.label_coverage, quality.feedback_coverage),
        engines=engine_results,
        gate=gate,
    )


def compare_synthetic_metric_criterion(
    evidence: SyntheticMetricEvidence,
    criterion: SyntheticMetricCriterion,
) -> GateAssessment:
    """Compare a raw value against a synthetic-only, identity-bound test criterion."""
    if not isinstance(evidence, SyntheticMetricEvidence) or not isinstance(criterion, SyntheticMetricCriterion):
        raise EngineQualityGateError("SYNTHETIC_CRITERION_INPUT_INVALID")
    if (
        evidence.engine != criterion.engine
        or evidence.output_semantics != criterion.output_semantics
        or evidence.metric.kind != criterion.metric
        or evidence.dataset_snapshot_commitment != criterion.dataset_snapshot_commitment
        or evidence.scope_commitment != criterion.scope_commitment
        or evidence.population_definition_commitment != criterion.population_definition_commitment
        or evidence.metric_cohort_commitment != criterion.metric_cohort_commitment
        or evidence.budget_k != criterion.budget_k
        or evidence.as_of != criterion.as_of
        or evidence.policy_identity != criterion.policy_identity
        or evidence.evaluator_configuration_identity != criterion.evaluator_configuration_identity
        or evidence.model_identity != criterion.model_identity
    ):
        raise EngineQualityGateError("SYNTHETIC_CRITERION_CONTEXT_MISMATCH")

    if (
        criterion.minimum_positive_support is not None
        and (evidence.positive_support is None or evidence.positive_support < criterion.minimum_positive_support)
    ) or (
        criterion.minimum_negative_support is not None
        and (evidence.negative_support is None or evidence.negative_support < criterion.minimum_negative_support)
    ):
        return GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
        )

    return _evaluate_metric_criterion(
        evidence.metric,
        evidence.output_semantics,
        criterion.applicability,
        criterion.direction,
        criterion.threshold,
        criterion.minimum_denominator,
        criterion.denominator_basis,
    )


def _evaluate_metric_criterion(
    result: QualityMetricResult,
    output_semantics: EngineOutputSemantics,
    applicability: SyntheticCriterionApplicability,
    direction: CriterionDirection,
    threshold: float,
    minimum_denominator: int,
    denominator_basis: MetricDenominatorBasis,
) -> GateAssessment:
    """Apply checked numerical semantics shared by controlled and future admitted policy paths."""
    if (
        not isinstance(result, QualityMetricResult)
        or not isinstance(output_semantics, EngineOutputSemantics)
        or not isinstance(applicability, SyntheticCriterionApplicability)
        or not isinstance(direction, CriterionDirection)
        or isinstance(threshold, bool)
        or not isinstance(threshold, (int, float))
        or not math.isfinite(float(threshold))
        or not 0.0 <= threshold <= 1.0
        or type(minimum_denominator) is not int
        or not 1 <= minimum_denominator <= MAX_DATASET_RECORDS
        or not isinstance(denominator_basis, MetricDenominatorBasis)
    ):
        raise EngineQualityGateError("SYNTHETIC_METRIC_VALUE_INVALID")
    if result.state == QualityMetricState.NOT_APPLICABLE:
        if (
            result.kind == QualityMetricKind.CALIBRATION_ERROR
            and applicability == SyntheticCriterionApplicability.NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE
            and output_semantics != EngineOutputSemantics.EXACT_ML_PREDICTION
            and result.reason == QualityMetricReason.METRIC_NOT_APPLICABLE
        ):
            return GateAssessment(GateOutcome.NOT_APPLICABLE, (AssuranceReason(ReasonCode.METRIC_NOT_APPLICABLE),))
        raise EngineQualityGateError("SYNTHETIC_REQUIRED_METRIC_MARKED_NOT_APPLICABLE")
    if result.state != QualityMetricState.APPLICABLE:
        return GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(_metric_reason_code(result.reason)),),
        )
    if result.denominator_basis != denominator_basis:
        raise EngineQualityGateError("SYNTHETIC_CRITERION_DENOMINATOR_MISMATCH")
    if result.denominator is None or result.denominator < minimum_denominator:
        return GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
        )
    if result.value is None or isinstance(result.value, bool) or not math.isfinite(result.value):
        raise EngineQualityGateError("SYNTHETIC_METRIC_RAW_VALUE_INVALID")

    meets_criterion = {
        CriterionDirection.AT_LEAST: result.value >= threshold,
        CriterionDirection.GREATER_THAN: result.value > threshold,
        CriterionDirection.AT_MOST: result.value <= threshold,
        CriterionDirection.LESS_THAN: result.value < threshold,
    }[direction]
    if meets_criterion:
        return GateAssessment(GateOutcome.PASS)
    return GateAssessment(
        GateOutcome.FAIL,
        (AssuranceReason(ReasonCode.GATE_CRITERION_FAILED),),
    )


def validate_gate_assessment_freshness(
    assessment: QualityGateAssessment,
    current_context: QualityGateContext,
    now: datetime,
) -> GateFreshness:
    """Check bound identities and only enforce expiry supplied by an authority."""
    if not isinstance(assessment, QualityGateAssessment) or not isinstance(current_context, QualityGateContext):
        raise EngineQualityGateError("GATE_FRESHNESS_INPUT_INVALID")
    _require_utc(now, "freshness_now")
    if assessment.context != current_context:
        return GateFreshness.STALE
    if current_context.authoritative_expires_at is not None and now >= current_context.authoritative_expires_at:
        return GateFreshness.EXPIRED
    # This package has no independently verified gate-policy/owner adapter. Digests
    # in a caller-built context therefore cannot attest that the bound evidence is current.
    return GateFreshness.UNVERIFIED


def _assess_engine_quality(
    summary: EngineQualitySummary,
    quality: CohortQualityAssessment,
    comparison_metrics: tuple[QualityMetricResult, ...],
    controlled_criteria: tuple[SyntheticMetricCriterion, ...],
    comparison: CohortComparisonAssessment | None,
) -> EngineQualityGateAssessment:
    implementation = _blocked(ReasonCode.IMPLEMENTATION_EVIDENCE_UNAVAILABLE)
    policy = _quality_policy_gate(summary, quality, controlled_criteria, comparison)
    evidence = _population_evidence_gate(summary, quality)
    operational = _blocked(ReasonCode.OPERATIONAL_EVIDENCE_UNAVAILABLE)
    activation = _blocked(ReasonCode.ACTIVATION_AUTHORIZATION_UNAVAILABLE)

    dimensions = (
        _dimension(GateDimension.IMPLEMENTATION_READINESS, ((GateCheckKind.IMPLEMENTATION_EVIDENCE, implementation),)),
        _dimension(
            GateDimension.EVIDENCE_DATA_READINESS,
            (
                (GateCheckKind.QUALITY_GATE_POLICY, policy),
                (GateCheckKind.POPULATION_EVIDENCE, evidence),
            ),
        ),
        _dimension(GateDimension.OPERATIONAL_READINESS, ((GateCheckKind.OPERATIONAL_EVIDENCE, operational),)),
        _dimension(
            GateDimension.ACTIVATION_AUTHORIZATION,
            ((GateCheckKind.ACTIVATION_AUTHORIZATION, activation),),
        ),
    )
    gate = _aggregate_gates(tuple(item.gate for item in dimensions))
    return EngineQualityGateAssessment(
        engine=summary.engine,
        model_identity=summary.model_identity,
        candidate_count=summary.candidate_count,
        executed_count=summary.actual_executed_count,
        execution_unknown_count=summary.execution_unknown_count,
        metrics=summary.metrics + (summary.sample_adequacy,),
        comparison_metrics=comparison_metrics,
        dimensions=dimensions,
        gate=gate,
    )


def _population_evidence_gate(
    summary: EngineQualitySummary,
    quality: CohortQualityAssessment,
) -> GateAssessment:
    if quality.source_truncated:
        return GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(ReasonCode.COVERAGE_INCOMPLETE),),
        )
    if quality.population_denominator is None or quality.feedback_coverage.state != QualityMetricState.APPLICABLE:
        return GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(ReasonCode.COVERAGE_UNKNOWN),),
        )
    if (
        quality.feedback_selection_biased
        or summary.sample_adequacy.state != QualityMetricState.APPLICABLE
        or quality.cohort_status != CohortStatus.ELIGIBLE_SAMPLE
    ):
        return GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
        )
    return GateAssessment(GateOutcome.PASS)


def _validate_controlled_criteria(
    quality: CohortQualityAssessment,
    controlled_criteria: tuple[SyntheticMetricCriterion, ...],
    comparison: CohortComparisonAssessment | None,
) -> tuple[SyntheticMetricCriterion, ...]:
    if not isinstance(controlled_criteria, tuple) or len(controlled_criteria) > MAX_ASSESSMENT_ENGINES * 32:
        raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_INVENTORY_INVALID")
    criteria = tuple(controlled_criteria)
    if any(not isinstance(item, SyntheticMetricCriterion) for item in criteria):
        raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_INVALID")
    if not criteria:
        return ()
    if not quality.request.synthetic_fixture:
        raise EngineQualityGateError("GATE_CONTROLLED_POLICY_REQUIRES_SYNTHETIC_FIXTURE")
    if len({(item.engine, item.metric, item.budget_k) for item in criteria}) != len(criteria):
        raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_DUPLICATED")
    if len({item.policy_identity for item in criteria}) != 1 or len(
        {item.evaluator_configuration_identity for item in criteria}
    ) != 1:
        raise EngineQualityGateError("GATE_CONTROLLED_POLICY_IDENTITY_MISMATCH")
    summaries = {item.engine: item for item in quality.engines}
    for criterion in criteria:
        summary = summaries[criterion.engine]
        if (
            criterion.dataset_snapshot_commitment != quality.dataset_snapshot_commitment
            or criterion.scope_commitment != quality.scope_commitment
            or criterion.population_definition_commitment != quality.population_definition_commitment
            or criterion.as_of != quality.request.evaluation_as_of
            or criterion.output_semantics != summary.output_semantics
            or criterion.model_identity != summary.model_identity
        ):
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_CONTEXT_MISMATCH")
        if _controlled_metric_source(summary, quality, criterion, comparison) is None:
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_METRIC_UNAVAILABLE")
    return tuple(sorted(criteria, key=_controlled_criterion_order_key))


def _quality_policy_gate(
    summary: EngineQualitySummary,
    quality: CohortQualityAssessment,
    controlled_criteria: tuple[SyntheticMetricCriterion, ...],
    comparison: CohortComparisonAssessment | None,
) -> GateAssessment:
    criteria = tuple(item for item in controlled_criteria if item.engine == summary.engine)
    if not criteria:
        return _blocked(ReasonCode.QUALITY_GATE_POLICY_UNAVAILABLE)
    outcomes = []
    for criterion in criteria:
        source = _controlled_metric_source(summary, quality, criterion, comparison)
        if source is None:
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_METRIC_UNAVAILABLE")
        if (
            source.metric.denominator_basis is not None
            and criterion.denominator_basis != source.metric.denominator_basis
        ):
            raise EngineQualityGateError("GATE_CONTROLLED_CRITERION_DENOMINATOR_MISMATCH")
        evidence = SyntheticMetricEvidence(
            engine=summary.engine,
            output_semantics=summary.output_semantics,
            metric=source.metric,
            dataset_snapshot_commitment=quality.dataset_snapshot_commitment,
            scope_commitment=quality.scope_commitment,
            population_definition_commitment=quality.population_definition_commitment,
            metric_cohort_commitment=source.metric_cohort_commitment,
            budget_k=source.budget_k,
            as_of=quality.request.evaluation_as_of,
            policy_identity=criterion.policy_identity,
            evaluator_configuration_identity=criterion.evaluator_configuration_identity,
            model_identity=summary.model_identity,
            positive_support=source.positive_support,
            negative_support=source.negative_support,
        )
        outcomes.append(compare_synthetic_metric_criterion(evidence, criterion))
    return _aggregate_gates(tuple(outcomes))


@dataclass(frozen=True)
class _ControlledMetricSource:
    metric: QualityMetricResult
    metric_cohort_commitment: str
    budget_k: int | None
    positive_support: int | None
    negative_support: int | None


def _controlled_metric_source(
    summary: EngineQualitySummary,
    quality: CohortQualityAssessment,
    criterion: SyntheticMetricCriterion,
    comparison: CohortComparisonAssessment | None,
) -> _ControlledMetricSource | None:
    if criterion.metric_cohort_commitment == summary.eligible_subset_commitment:
        metric = next((item for item in summary.metrics if item.kind == criterion.metric), None)
        if metric is not None and criterion.budget_k is None:
            confusion = summary.confusion_matrix
            return _ControlledMetricSource(
                metric,
                summary.eligible_subset_commitment,
                None,
                confusion.positive_support if confusion is not None else None,
                confusion.negative_support if confusion is not None else None,
            )
    if comparison is None:
        return None
    if criterion.metric in {QualityMetricKind.PRECISION_AT_K, QualityMetricKind.RECALL_AT_K}:
        if criterion.engine != comparison.candidate_engine:
            return None
        for budget in comparison.alert_budgets:
            if (
                budget.requested_k == criterion.budget_k
                and budget.ranked_cohort_commitment == criterion.metric_cohort_commitment
            ):
                if budget.effective_k is None or budget.effective_k < 1:
                    return None
                metric = (
                    budget.precision_at_k
                    if criterion.metric == QualityMetricKind.PRECISION_AT_K
                    else budget.recall_at_k
                )
                return _ControlledMetricSource(
                    metric,
                    budget.ranked_cohort_commitment,
                    budget.requested_k,
                    budget.positive_support,
                    budget.negative_support,
                )
        return None
    if criterion.engine == comparison.baseline_engine:
        selected = comparison.baseline_metrics
    elif criterion.engine == comparison.candidate_engine:
        selected = comparison.candidate_metrics
    else:
        return None
    if selected is None or criterion.metric_cohort_commitment != comparison.cohort_identity_commitment:
        return None
    metric = next((item for item in selected.metrics if item.kind == criterion.metric), None)
    if metric is None or criterion.budget_k is not None:
        return None
    confusion = selected.confusion_matrix
    return _ControlledMetricSource(
        metric,
        comparison.cohort_identity_commitment,
        None,
        confusion.positive_support if confusion is not None else None,
        confusion.negative_support if confusion is not None else None,
    )


def _dimension(
    dimension: GateDimension,
    checks: tuple[tuple[GateCheckKind, GateAssessment], ...],
) -> GateDimensionAssessment:
    check_assessments = tuple(GateCheckAssessment(kind, gate) for kind, gate in checks)
    return GateDimensionAssessment(dimension, check_assessments, _aggregate_gates(tuple(gate for _, gate in checks)))


def _aggregate_gates(gates: tuple[GateAssessment, ...]) -> GateAssessment:
    if not gates:
        return _blocked(ReasonCode.QUALITY_GATE_POLICY_UNAVAILABLE)
    precedence = (
        GateOutcome.FAIL,
        GateOutcome.BLOCKED,
        GateOutcome.INSUFFICIENT_EVIDENCE,
    )
    selected = next((outcome for outcome in precedence if any(gate.outcome == outcome for gate in gates)), None)
    if selected is None:
        if all(gate.outcome == GateOutcome.NOT_APPLICABLE for gate in gates):
            selected = GateOutcome.NOT_APPLICABLE
        elif all(gate.outcome in {GateOutcome.PASS, GateOutcome.NOT_APPLICABLE} for gate in gates):
            selected = GateOutcome.PASS
        else:
            raise EngineQualityGateError("GATE_OUTCOME_AGGREGATION_INVALID")
    reasons = tuple(sorted(
        {reason for gate in gates if gate.outcome == selected for reason in gate.reasons},
        key=lambda item: item.code.value,
    ))
    if selected == GateOutcome.PASS:
        return GateAssessment(GateOutcome.PASS)
    if selected == GateOutcome.NOT_APPLICABLE:
        return GateAssessment(GateOutcome.NOT_APPLICABLE, reasons)
    return GateAssessment(selected, reasons[:MAX_ASSESSMENT_REASONS])


def _blocked(reason: ReasonCode) -> GateAssessment:
    return GateAssessment(GateOutcome.BLOCKED, (AssuranceReason(reason),))


def _context_from_quality(
    quality: CohortQualityAssessment,
    comparison: CohortComparisonAssessment | None,
    controlled_criteria: tuple[SyntheticMetricCriterion, ...],
) -> QualityGateContext:
    request = quality.request
    controlled = bool(controlled_criteria)
    return QualityGateContext(
        dataset_snapshot_commitment=quality.dataset_snapshot_commitment,
        scope_commitment=quality.scope_commitment,
        population_definition_commitment=quality.population_definition_commitment,
        cohort_identity_commitment=quality.cohort_identity_commitment,
        evaluation_as_of=request.evaluation_as_of,
        cohort_policy_commitments=(
            ("INCLUSION_POLICY", request.inclusion_policy_commitment),
            ("LABEL_POLICY", request.label_policy_commitment),
            ("LABEL_MATURITY_POLICY", request.label_maturity_policy_commitment),
        ),
        engine_models=tuple(
            EngineModelBinding(
                item.engine,
                item.eligible_subset_commitment,
                item.model_identity,
                item.model_identity_group_count,
            )
            for item in quality.engines
        ),
        comparison_assessment=comparison,
        gate_policy_identity=controlled_criteria[0].policy_identity if controlled else None,
        evaluator_configuration_identity=controlled_criteria[0].evaluator_configuration_identity if controlled else None,
        assessment_mode=(
            GateAssessmentMode.CONTROLLED_SYNTHETIC if controlled else GateAssessmentMode.UNVERIFIED_DEFAULT
        ),
        controlled_criteria=controlled_criteria,
    )


def _comparison_metrics(
    comparison: CohortComparisonAssessment | None,
    engine: EngineIdentity,
) -> tuple[QualityMetricResult, ...]:
    if comparison is None:
        return ()
    if comparison.baseline_engine == engine and comparison.baseline_metrics is not None:
        return comparison.baseline_metrics.metrics
    if comparison.candidate_engine == engine and comparison.candidate_metrics is not None:
        return comparison.candidate_metrics.metrics
    return ()


def _validate_comparison_context(
    comparison: CohortComparisonAssessment,
    dataset_snapshot_commitment: str,
    scope_commitment: str,
    population_definition_commitment: str,
    evaluation_as_of: datetime,
    cohort_identity_commitment: str,
) -> None:
    if (
        comparison.request_snapshot_commitment != dataset_snapshot_commitment
        or comparison.scope_commitment != scope_commitment
        or comparison.population_definition_commitment != population_definition_commitment
        or comparison.evaluation_as_of != evaluation_as_of
        or comparison.cohort_identity_commitment != cohort_identity_commitment
        or comparison.baseline_engine != _ENGINES[0]
        or comparison.candidate_engine != _ENGINES[1]
    ):
        raise EngineQualityGateError("GATE_COMPARISON_CONTEXT_MISMATCH")


def _expected_comparison_parameters(quality: CohortQualityAssessment) -> tuple[tuple[str, str], ...]:
    request = quality.request
    includes_classifiers = request.purpose == CohortPurpose.ENGINE_EVALUATION
    values = (
        request.feedback_from_inclusive.isoformat(),
        request.feedback_to_inclusive.isoformat(),
        request.event_from_inclusive.isoformat(),
        request.event_to_inclusive.isoformat(),
        request.decision_from_inclusive.isoformat(),
        request.decision_to_inclusive.isoformat(),
        request.label_as_of.isoformat(),
        request.evidence_cutoff.isoformat(),
        request.evaluation_as_of.isoformat(),
        request.inclusion_policy_commitment,
        request.label_policy_commitment or "UNAVAILABLE",
        request.label_maturity_policy_commitment or "UNAVAILABLE",
        RISK_CLASSIFICATION_POLICY if includes_classifiers else "NOT_APPLICABLE",
        ML_SCORE_RANKING_POLICY if includes_classifiers else "NOT_APPLICABLE",
    )
    keys = (
        "FEEDBACK_FROM",
        "FEEDBACK_TO",
        "EVENT_FROM",
        "EVENT_TO",
        "DECISION_FROM",
        "DECISION_TO",
        "LABEL_AS_OF",
        "EVIDENCE_CUTOFF",
        "EVALUATION_AS_OF",
        "INCLUSION_POLICY",
        "LABEL_POLICY",
        "LABEL_MATURITY_POLICY",
        "CLASSIFICATION_POLICY",
        "RANKING_POLICY",
    )
    return tuple(zip(keys, values))


def _validate_metric_pairing(
    engine: EngineIdentity,
    semantics: EngineOutputSemantics,
    metric: QualityMetricResult,
) -> None:
    expected_semantics = _ENGINE_OUTPUT_SEMANTICS.get(engine.engine_id)
    if expected_semantics != semantics:
        raise EngineQualityGateError("GATE_ENGINE_SEMANTICS_MISMATCH")
    kind = metric.kind
    if kind in _CLASSIFIER_METRICS and semantics not in {
        EngineOutputSemantics.DECISION_CONTRIBUTOR,
        EngineOutputSemantics.EXACT_ML_PREDICTION,
    } and metric.state != QualityMetricState.NOT_APPLICABLE:
        raise EngineQualityGateError("GATE_METRIC_ENGINE_PAIRING_INVALID")
    if kind == QualityMetricKind.CALIBRATION_ERROR:
        if semantics != EngineOutputSemantics.EXACT_ML_PREDICTION and metric.state != QualityMetricState.NOT_APPLICABLE:
            raise EngineQualityGateError("GATE_METRIC_ENGINE_PAIRING_INVALID")
    if kind == QualityMetricKind.DIAGNOSTIC_SIGNAL_COUNT and semantics not in {
        EngineOutputSemantics.BOUNDED_DIAGNOSTIC,
        EngineOutputSemantics.RETROSPECTIVE_DIAGNOSTIC,
    }:
        raise EngineQualityGateError("GATE_METRIC_ENGINE_PAIRING_INVALID")
    if (
        kind == QualityMetricKind.POPULATION_FALSE_POSITIVE_RATE
        and semantics != EngineOutputSemantics.EXACT_ML_PREDICTION
    ):
        if metric.state != QualityMetricState.NOT_APPLICABLE:
            raise EngineQualityGateError("GATE_METRIC_ENGINE_PAIRING_INVALID")
    if kind in _RATIO_METRICS and metric.state == QualityMetricState.APPLICABLE:
        if metric.value is None or not 0.0 <= metric.value <= 1.0:
            raise EngineQualityGateError("GATE_METRIC_VALUE_OUT_OF_RANGE")


def _metric_reason_code(reason: QualityMetricReason | None) -> ReasonCode:
    if reason in {
        QualityMetricReason.UNKNOWN_POPULATION_DENOMINATOR,
        QualityMetricReason.POPULATION_LABEL_COVERAGE_UNAVAILABLE,
    }:
        return ReasonCode.COVERAGE_UNKNOWN
    if reason == QualityMetricReason.COHORT_NOT_COMPLETE:
        return ReasonCode.COVERAGE_INCOMPLETE
    if reason == QualityMetricReason.METRIC_NOT_APPLICABLE:
        raise EngineQualityGateError("GATE_METRIC_NOT_APPLICABLE_REASON_INVALID")
    return ReasonCode.INSUFFICIENT_SAMPLE


def _require_commitment(value: object, field: str) -> None:
    if (
        not isinstance(value, str)
        or len(value) != 64
        or any(character not in _COMMITMENT_PATTERN for character in value)
    ):
        raise EngineQualityGateError(f"{field.upper()}_COMMITMENT_INVALID")


def _require_utc(value: object, field: str) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() != timedelta(0):
        raise EngineQualityGateError(f"{field.upper()}_TIMESTAMP_INVALID")


def _validate_budget_binding(metric: QualityMetricKind, budget_k: int | None) -> None:
    if metric in {QualityMetricKind.PRECISION_AT_K, QualityMetricKind.RECALL_AT_K}:
        if type(budget_k) is not int or not 0 <= budget_k <= MAX_DATASET_RECORDS:
            raise EngineQualityGateError("SYNTHETIC_BUDGET_BINDING_REQUIRED")
    elif budget_k is not None:
        raise EngineQualityGateError("SYNTHETIC_BUDGET_BINDING_UNEXPECTED")
