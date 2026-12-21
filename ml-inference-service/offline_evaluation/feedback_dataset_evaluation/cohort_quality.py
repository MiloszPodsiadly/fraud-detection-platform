"""Raw quality and coverage metrics over an admitted feedback cohort."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
import math

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    EngineIdentity,
    ExecutionObservation,
    ReasonCode,
    canonical_engine_identities,
)
from offline_evaluation.feedback_dataset_evaluation.artifact_integrity import is_lowercase_sha256
from offline_evaluation.feedback_dataset_evaluation.classification_policy import (
    RISK_CLASSIFICATION_POLICY,
    is_positive_risk,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_builder import (
    CohortMember,
    CohortPurpose,
    CohortRequest,
    CohortReasonCount,
    CohortResult,
    CohortStatus,
    EngineCohortSummary,
    ModelIdentity,
)
from offline_evaluation.feedback_dataset_evaluation.dataset_schema import MAX_DATASET_RECORDS
from offline_evaluation.feedback_dataset_evaluation.metrics import build_binary_classification_metrics


_CANONICAL_ENGINES = canonical_engine_identities()
_RULES_ENGINE = _CANONICAL_ENGINES[0]
_ML_ENGINE = _CANONICAL_ENGINES[1]
_GRAPH_ENGINE = _CANONICAL_ENGINES[5]
_MAX_POPULATION_DENOMINATOR = 1_000_000_000_000


class EngineOutputSemantics(str, Enum):
    DECISION_CONTRIBUTOR = "DECISION_CONTRIBUTOR"
    EXACT_ML_PREDICTION = "EXACT_ML_PREDICTION"
    BOUNDED_DIAGNOSTIC = "BOUNDED_DIAGNOSTIC"
    RETROSPECTIVE_DIAGNOSTIC = "RETROSPECTIVE_DIAGNOSTIC"


class QualityMetricState(str, Enum):
    APPLICABLE = "APPLICABLE"
    UNAVAILABLE = "UNAVAILABLE"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class QualityMetricKind(str, Enum):
    PRECISION = "PRECISION"
    RECALL = "RECALL"
    SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE = "SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE"
    PRECISION_AT_K = "PRECISION_AT_K"
    RECALL_AT_K = "RECALL_AT_K"
    DISAGREEMENT_RATE = "DISAGREEMENT_RATE"
    FALSE_POSITIVE_OVERLAP_RATE = "FALSE_POSITIVE_OVERLAP_RATE"
    POPULATION_FALSE_POSITIVE_RATE = "POPULATION_FALSE_POSITIVE_RATE"
    CALIBRATION_ERROR = "CALIBRATION_ERROR"
    EXECUTION_COVERAGE = "EXECUTION_COVERAGE"
    EVIDENCE_COVERAGE = "EVIDENCE_COVERAGE"
    EVALUATED_COVERAGE = "EVALUATED_COVERAGE"
    LABEL_COVERAGE = "LABEL_COVERAGE"
    FEEDBACK_COVERAGE = "FEEDBACK_COVERAGE"
    FALLBACK_RATE = "FALLBACK_RATE"
    ABSTENTION_RATE = "ABSTENTION_RATE"
    SAMPLE_ADEQUACY = "SAMPLE_ADEQUACY"
    DIAGNOSTIC_SIGNAL_COUNT = "DIAGNOSTIC_SIGNAL_COUNT"


class QualityMetricReason(str, Enum):
    EMPTY_DENOMINATOR = "EMPTY_DENOMINATOR"
    NO_PREDICTED_POSITIVES = "NO_PREDICTED_POSITIVES"
    NO_ACTUAL_POSITIVES = "NO_ACTUAL_POSITIVES"
    NO_ACTUAL_NEGATIVES = "NO_ACTUAL_NEGATIVES"
    UNKNOWN_POPULATION_DENOMINATOR = "UNKNOWN_POPULATION_DENOMINATOR"
    POPULATION_LABEL_COVERAGE_UNAVAILABLE = "POPULATION_LABEL_COVERAGE_UNAVAILABLE"
    EXACT_CLASSIFIER_OUTPUT_UNAVAILABLE = "EXACT_CLASSIFIER_OUTPUT_UNAVAILABLE"
    SCORE_IS_RANKING_ONLY = "SCORE_IS_RANKING_ONLY"
    EXECUTION_OBSERVATIONS_INCOMPLETE = "EXECUTION_OBSERVATIONS_INCOMPLETE"
    FALLBACK_EVENTS_UNOBSERVED = "FALLBACK_EVENTS_UNOBSERVED"
    ABSTENTION_EVENTS_UNOBSERVED = "ABSTENTION_EVENTS_UNOBSERVED"
    NO_APPROVED_SAMPLE_ADEQUACY_POLICY = "NO_APPROVED_SAMPLE_ADEQUACY_POLICY"
    NO_ADMITTED_DIAGNOSTIC_SIGNAL_VALUES = "NO_ADMITTED_DIAGNOSTIC_SIGNAL_VALUES"
    METRIC_NOT_APPLICABLE = "METRIC_NOT_APPLICABLE"
    MODEL_IDENTITIES_NOT_HOMOGENEOUS = "MODEL_IDENTITIES_NOT_HOMOGENEOUS"
    NO_COMPARABLE_CLASSIFIER_EVIDENCE = "NO_COMPARABLE_CLASSIFIER_EVIDENCE"
    COHORT_NOT_COMPLETE = "COHORT_NOT_COMPLETE"
    NO_PREDECLARED_SEGMENT_POLICY = "NO_PREDECLARED_SEGMENT_POLICY"
    NO_AUTHORIZED_WORKLOAD_EVIDENCE = "NO_AUTHORIZED_WORKLOAD_EVIDENCE"
    NO_ADMITTED_AMOUNT_CURRENCY_EVIDENCE = "NO_ADMITTED_AMOUNT_CURRENCY_EVIDENCE"
    ENGINE_DID_NOT_EXECUTE = "ENGINE_DID_NOT_EXECUTE"


class MetricDenominatorBasis(str, Enum):
    RETURNED_FEEDBACK_CANDIDATES = "RETURNED_FEEDBACK_CANDIDATES"
    LABEL_ELIGIBLE_FEEDBACK_COHORT = "LABEL_ELIGIBLE_FEEDBACK_COHORT"
    INDEPENDENT_POPULATION = "INDEPENDENT_POPULATION"
    SCORED_LABEL_ELIGIBLE_COHORT = "SCORED_LABEL_ELIGIBLE_COHORT"
    DECLARED_ALERT_BUDGET_K = "DECLARED_ALERT_BUDGET_K"
    ML_RANKABLE_LABELLED_COHORT = "ML_RANKABLE_LABELLED_COHORT"
    PAIRED_LABELLED_ENGINE_INTERSECTION = "PAIRED_LABELLED_ENGINE_INTERSECTION"
    PAIRED_FALSE_POSITIVE_UNION = "PAIRED_FALSE_POSITIVE_UNION"


class CohortMetricError(ValueError):
    """Raised when admitted cohort inputs contradict metric invariants."""


@dataclass(frozen=True)
class QualityMetricResult:
    kind: QualityMetricKind
    state: QualityMetricState
    numerator: int | None
    denominator: int | None
    value: float | None
    reason: QualityMetricReason | None
    denominator_basis: MetricDenominatorBasis | None

    def __post_init__(self) -> None:
        if not isinstance(self.kind, QualityMetricKind) or not isinstance(self.state, QualityMetricState):
            raise CohortMetricError("QUALITY_METRIC_IDENTITY_INVALID")
        if self.denominator_basis is not None and not isinstance(self.denominator_basis, MetricDenominatorBasis):
            raise CohortMetricError("QUALITY_METRIC_DENOMINATOR_BASIS_INVALID")
        for field in ("numerator", "denominator"):
            count = getattr(self, field)
            maximum = (
                _MAX_POPULATION_DENOMINATOR
                if field == "denominator" and self.denominator_basis == MetricDenominatorBasis.INDEPENDENT_POPULATION
                else MAX_DATASET_RECORDS
            )
            if count is not None and (type(count) is not int or not 0 <= count <= maximum):
                raise CohortMetricError("QUALITY_METRIC_COUNT_INVALID")
        if self.numerator is not None and self.denominator is not None and self.numerator > self.denominator:
            raise CohortMetricError("QUALITY_METRIC_COUNTS_INVALID")
        if (self.numerator is not None or self.denominator is not None) and self.denominator_basis is None:
            raise CohortMetricError("QUALITY_METRIC_DENOMINATOR_BASIS_REQUIRED")
        if self.state == QualityMetricState.APPLICABLE:
            if (
                self.numerator is None
                or self.denominator is None
                or self.denominator < 1
                or self.value is None
                or isinstance(self.value, bool)
                or self.reason is not None
                or self.denominator_basis is None
                or not math.isfinite(self.value)
                or not 0.0 <= self.value <= 1.0
                or self.value != self.numerator / self.denominator
            ):
                raise CohortMetricError("APPLICABLE_QUALITY_METRIC_INVALID")
        else:
            if self.value is not None or not isinstance(self.reason, QualityMetricReason):
                raise CohortMetricError("INAPPLICABLE_QUALITY_METRIC_INVALID")
            if self.state == QualityMetricState.NOT_APPLICABLE and (
                self.numerator is not None or self.denominator is not None
            ):
                raise CohortMetricError("NOT_APPLICABLE_QUALITY_METRIC_HAS_COUNTS")


@dataclass(frozen=True)
class ConfusionMatrix:
    true_positive: int
    false_positive: int
    true_negative: int
    false_negative: int

    def __post_init__(self) -> None:
        values = (self.true_positive, self.false_positive, self.true_negative, self.false_negative)
        if any(type(value) is not int or not 0 <= value <= MAX_DATASET_RECORDS for value in values):
            raise CohortMetricError("CONFUSION_MATRIX_COUNT_INVALID")
        if sum(values) > MAX_DATASET_RECORDS:
            raise CohortMetricError("CONFUSION_MATRIX_TOTAL_INVALID")

    @property
    def evaluated_count(self) -> int:
        return self.true_positive + self.false_positive + self.true_negative + self.false_negative

    @property
    def positive_support(self) -> int:
        return self.true_positive + self.false_negative

    @property
    def negative_support(self) -> int:
        return self.true_negative + self.false_positive


@dataclass(frozen=True)
class EngineQualitySummary:
    engine: EngineIdentity
    eligible_subset_commitment: str
    output_semantics: EngineOutputSemantics
    model_identity: ModelIdentity | None
    model_identity_group_count: int
    candidate_count: int
    mature_label_count: int
    complete_admitted_evidence_count: int
    evaluated_count: int
    execution_counts: tuple[tuple[ExecutionObservation, int], ...]
    execution_unknown_count: int
    exclusions: tuple[CohortReasonCount, ...]
    confusion_matrix: ConfusionMatrix | None
    classification_policy: str | None
    metrics: tuple[QualityMetricResult, ...]
    sample_adequacy: QualityMetricResult

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity) or not isinstance(self.output_semantics, EngineOutputSemantics):
            raise CohortMetricError("ENGINE_QUALITY_IDENTITY_INVALID")
        if not is_lowercase_sha256(self.eligible_subset_commitment):
            raise CohortMetricError("ENGINE_QUALITY_SUBSET_COMMITMENT_INVALID")
        expected_semantics = _ENGINE_OUTPUT_SEMANTICS.get(self.engine.engine_id)
        if expected_semantics != self.output_semantics:
            raise CohortMetricError("ENGINE_QUALITY_OUTPUT_SEMANTICS_MISMATCH")
        if self.model_identity is not None and not isinstance(self.model_identity, ModelIdentity):
            raise CohortMetricError("ENGINE_QUALITY_MODEL_IDENTITY_INVALID")
        if self.engine != _ML_ENGINE and self.model_identity is not None:
            raise CohortMetricError("NON_ML_ENGINE_HAS_MODEL_IDENTITY")
        if (
            type(self.model_identity_group_count) is not int
            or not 0 <= self.model_identity_group_count <= MAX_DATASET_RECORDS
        ):
            raise CohortMetricError("ENGINE_QUALITY_MODEL_IDENTITY_COUNT_INVALID")
        if self.model_identity is not None and self.model_identity_group_count != 1:
            raise CohortMetricError("ENGINE_QUALITY_MODEL_IDENTITY_COUNT_MISMATCH")
        if self.model_identity_group_count == 1 and self.model_identity is None:
            raise CohortMetricError("ENGINE_QUALITY_MODEL_IDENTITY_REQUIRED")
        if self.engine != _ML_ENGINE and self.model_identity_group_count != 0:
            raise CohortMetricError("NON_ML_ENGINE_HAS_MODEL_IDENTITIES")
        for field in (
            "candidate_count",
            "mature_label_count",
            "complete_admitted_evidence_count",
            "evaluated_count",
            "execution_unknown_count",
        ):
            count = getattr(self, field)
            if type(count) is not int or not 0 <= count <= MAX_DATASET_RECORDS:
                raise CohortMetricError("ENGINE_QUALITY_COUNT_INVALID")
        if self.mature_label_count > self.candidate_count:
            raise CohortMetricError("ENGINE_QUALITY_LABEL_COUNT_INVALID")
        if self.complete_admitted_evidence_count > self.candidate_count:
            raise CohortMetricError("ENGINE_QUALITY_EVIDENCE_COUNT_INVALID")
        if self.evaluated_count > min(self.mature_label_count, self.complete_admitted_evidence_count):
            raise CohortMetricError("ENGINE_QUALITY_EVALUATED_COUNT_INVALID")
        if self.confusion_matrix is not None and not isinstance(self.confusion_matrix, ConfusionMatrix):
            raise CohortMetricError("ENGINE_QUALITY_CONFUSION_MATRIX_INVALID")
        if self.confusion_matrix is not None and self.confusion_matrix.evaluated_count != self.evaluated_count:
            raise CohortMetricError("ENGINE_QUALITY_CONFUSION_COUNT_INVALID")
        if self.confusion_matrix is not None and (self.engine != _ML_ENGINE or self.model_identity is None):
            raise CohortMetricError("ENGINE_QUALITY_CONFUSION_ENGINE_INVALID")
        if self.confusion_matrix is None and self.evaluated_count != 0:
            raise CohortMetricError("ENGINE_QUALITY_CONFUSION_MATRIX_REQUIRED")
        execution_counts = tuple(self.execution_counts)
        object.__setattr__(self, "execution_counts", execution_counts)
        if any(
            not isinstance(state, ExecutionObservation) or type(count) is not int or count < 1
            for state, count in execution_counts
        ):
            raise CohortMetricError("ENGINE_QUALITY_EXECUTION_COUNT_INVALID")
        if len({state for state, _ in execution_counts}) != len(execution_counts):
            raise CohortMetricError("ENGINE_QUALITY_EXECUTION_COUNT_DUPLICATED")
        if sum(count for _, count in execution_counts) + self.execution_unknown_count != self.candidate_count:
            raise CohortMetricError("ENGINE_QUALITY_EXECUTION_COUNTS_DO_NOT_RECONCILE")
        exclusions = tuple(self.exclusions)
        object.__setattr__(self, "exclusions", exclusions)
        if any(not isinstance(item, CohortReasonCount) for item in exclusions):
            raise CohortMetricError("ENGINE_QUALITY_EXCLUSION_INVALID")
        if len({item.reason for item in exclusions}) != len(exclusions):
            raise CohortMetricError("ENGINE_QUALITY_EXCLUSION_DUPLICATED")
        if self.complete_admitted_evidence_count + sum(item.count for item in exclusions) != self.candidate_count:
            raise CohortMetricError("ENGINE_QUALITY_EVIDENCE_COUNTS_DO_NOT_RECONCILE")
        metrics = tuple(self.metrics)
        object.__setattr__(self, "metrics", metrics)
        if any(not isinstance(item, QualityMetricResult) for item in metrics):
            raise CohortMetricError("ENGINE_QUALITY_METRIC_INVALID")
        if len({item.kind for item in metrics}) != len(metrics):
            raise CohortMetricError("ENGINE_QUALITY_METRIC_DUPLICATED")
        if (
            not isinstance(self.sample_adequacy, QualityMetricResult)
            or self.sample_adequacy.kind != QualityMetricKind.SAMPLE_ADEQUACY
        ):
            raise CohortMetricError("ENGINE_QUALITY_ADEQUACY_METRIC_INVALID")

    @property
    def actual_executed_count(self) -> int:
        return sum(count for state, count in self.execution_counts if state == ExecutionObservation.EXECUTED)


@dataclass(frozen=True)
class CohortQualityAssessment:
    request: CohortRequest
    dataset_snapshot_commitment: str
    scope_commitment: str
    population_definition_commitment: str
    purpose: CohortPurpose
    cohort_status: CohortStatus
    candidates_read: int
    cohort_member_count: int
    mature_label_count: int
    population_denominator: int | None
    population_denominator_reason: ReasonCode | None
    source_truncated: bool
    feedback_selection_biased: bool
    primary_exclusions: tuple[CohortReasonCount, ...]
    excluded_unresolved_count: int
    excluded_governance_review_count: int
    skipped_missing_source_count: int
    skipped_invalid_source_count: int
    label_coverage: QualityMetricResult
    feedback_coverage: QualityMetricResult
    engines: tuple[EngineQualitySummary, ...]
    limitations: tuple[str, ...]
    _source_cohort: CohortResult = field(repr=False, compare=False)

    def __post_init__(self) -> None:
        if not isinstance(self.request, CohortRequest):
            raise CohortMetricError("COHORT_QUALITY_REQUEST_INVALID")
        for name in (
            "dataset_snapshot_commitment",
            "scope_commitment",
            "population_definition_commitment",
        ):
            value = getattr(self, name)
            if (
                not isinstance(value, str)
                or len(value) != 64
                or any(character not in "0123456789abcdef" for character in value)
            ):
                raise CohortMetricError("COHORT_QUALITY_COMMITMENT_INVALID")
        if not isinstance(self.purpose, CohortPurpose) or not isinstance(self.cohort_status, CohortStatus):
            raise CohortMetricError("COHORT_QUALITY_IDENTITY_INVALID")
        if (
            self.dataset_snapshot_commitment != self.request.snapshot_commitment
            or self.scope_commitment != self.request.scope_commitment
            or self.population_definition_commitment != self.request.population_definition_commitment
            or self.purpose != self.request.purpose
        ):
            raise CohortMetricError("COHORT_QUALITY_REQUEST_BINDING_MISMATCH")
        if type(self.candidates_read) is not int or not 0 <= self.candidates_read <= MAX_DATASET_RECORDS:
            raise CohortMetricError("COHORT_QUALITY_CANDIDATE_COUNT_INVALID")
        if type(self.cohort_member_count) is not int or not 0 <= self.cohort_member_count <= self.candidates_read:
            raise CohortMetricError("COHORT_QUALITY_MEMBER_COUNT_INVALID")
        if type(self.mature_label_count) is not int or not 0 <= self.mature_label_count <= self.candidates_read:
            raise CohortMetricError("COHORT_QUALITY_LABEL_COUNT_INVALID")
        if self.purpose == CohortPurpose.ENGINE_EVALUATION and self.mature_label_count < self.cohort_member_count:
            raise CohortMetricError("COHORT_QUALITY_LABEL_COUNT_UNDERCOUNTS_MEMBERS")
        if self.purpose == CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC and self.mature_label_count != 0:
            raise CohortMetricError("COHORT_QUALITY_GRAPH_COHORT_HAS_LABELS")
        if self.population_denominator is None:
            if self.population_denominator_reason != ReasonCode.COVERAGE_UNKNOWN:
                raise CohortMetricError("COHORT_QUALITY_POPULATION_REASON_INVALID")
        elif (
            type(self.population_denominator) is not int
            or self.population_denominator < self.candidates_read
            or self.population_denominator > _MAX_POPULATION_DENOMINATOR
            or self.population_denominator_reason is not None
        ):
            raise CohortMetricError("COHORT_QUALITY_POPULATION_DENOMINATOR_INVALID")
        if not isinstance(self.label_coverage, QualityMetricResult) or not isinstance(
            self.feedback_coverage, QualityMetricResult
        ):
            raise CohortMetricError("COHORT_QUALITY_COVERAGE_METRIC_INVALID")
        expected_label_coverage = (
            _ratio(
                QualityMetricKind.LABEL_COVERAGE,
                self.mature_label_count,
                self.candidates_read,
                QualityMetricReason.EMPTY_DENOMINATOR,
                MetricDenominatorBasis.RETURNED_FEEDBACK_CANDIDATES,
            )
            if self.purpose == CohortPurpose.ENGINE_EVALUATION
            else _not_applicable(
                QualityMetricKind.LABEL_COVERAGE,
                QualityMetricReason.METRIC_NOT_APPLICABLE,
            )
        )
        if self.label_coverage != expected_label_coverage:
            raise CohortMetricError("COHORT_QUALITY_LABEL_COVERAGE_MISMATCH")
        expected_feedback_coverage = (
            _unavailable(
                QualityMetricKind.FEEDBACK_COVERAGE,
                QualityMetricReason.UNKNOWN_POPULATION_DENOMINATOR,
                numerator=self.candidates_read,
                denominator=None,
                denominator_basis=MetricDenominatorBasis.INDEPENDENT_POPULATION,
            )
            if self.population_denominator is None
            else _ratio(
                QualityMetricKind.FEEDBACK_COVERAGE,
                self.candidates_read,
                self.population_denominator,
                QualityMetricReason.EMPTY_DENOMINATOR,
                MetricDenominatorBasis.INDEPENDENT_POPULATION,
            )
        )
        if self.feedback_coverage != expected_feedback_coverage:
            raise CohortMetricError("COHORT_QUALITY_FEEDBACK_COVERAGE_MISMATCH")
        if type(self.source_truncated) is not bool or self.feedback_selection_biased is not True:
            raise CohortMetricError("COHORT_QUALITY_LIMITATIONS_INVALID")
        engines = tuple(self.engines)
        limitations = tuple(self.limitations)
        primary_exclusions = tuple(self.primary_exclusions)
        object.__setattr__(self, "engines", engines)
        object.__setattr__(self, "limitations", limitations)
        object.__setattr__(self, "primary_exclusions", primary_exclusions)
        if any(not isinstance(item, EngineQualitySummary) for item in engines):
            raise CohortMetricError("COHORT_QUALITY_ENGINE_SUMMARY_INVALID")
        if tuple(item.engine for item in engines) != _CANONICAL_ENGINES:
            raise CohortMetricError("COHORT_QUALITY_ENGINE_ORDER_INVALID")
        if any(item.candidate_count > self.cohort_member_count for item in engines):
            raise CohortMetricError("COHORT_QUALITY_ENGINE_CANDIDATE_COUNT_INVALID")
        if any(not isinstance(item, CohortReasonCount) for item in primary_exclusions):
            raise CohortMetricError("COHORT_QUALITY_PRIMARY_EXCLUSION_INVALID")
        if len({item.reason for item in primary_exclusions}) != len(primary_exclusions):
            raise CohortMetricError("COHORT_QUALITY_PRIMARY_EXCLUSION_DUPLICATED")
        if sum(item.count for item in primary_exclusions) != self.candidates_read - self.cohort_member_count:
            raise CohortMetricError("COHORT_QUALITY_PRIMARY_COUNTS_DO_NOT_RECONCILE")
        for field in (
            "excluded_unresolved_count",
            "excluded_governance_review_count",
            "skipped_missing_source_count",
            "skipped_invalid_source_count",
        ):
            count = getattr(self, field)
            if type(count) is not int or not 0 <= count <= MAX_DATASET_RECORDS:
                raise CohortMetricError("COHORT_QUALITY_SOURCE_COUNT_INVALID")
        if any(not isinstance(item, str) for item in limitations):
            raise CohortMetricError("COHORT_QUALITY_LIMITATION_INVALID")
        if len(set(limitations)) != len(limitations):
            raise CohortMetricError("COHORT_QUALITY_LIMITATION_INVALID")
        self._validate_source_cohort()

    @property
    def cohort_identity_commitment(self) -> str:
        return self._source_cohort.identity_commitment

    @property
    def engine_subset_commitments(self) -> tuple[tuple[EngineIdentity, str], ...]:
        return tuple((item.engine, item.eligible_subset_commitment) for item in self.engines)

    def _validate_source_cohort(self) -> None:
        source = self._source_cohort
        if not isinstance(source, CohortResult):
            raise CohortMetricError("COHORT_QUALITY_SOURCE_COHORT_REQUIRED")
        if (
            self.request != source.request
            or self.dataset_snapshot_commitment != source.dataset_snapshot_commitment
            or self.scope_commitment != source.request.scope_commitment
            or self.population_definition_commitment != source.request.population_definition_commitment
            or self.purpose != source.request.purpose
            or self.cohort_status != source.status
            or self.candidates_read != source.candidates_read
            or self.cohort_member_count != len(source.members)
            or self.mature_label_count != source.label_eligible_occurrence_count
            or self.population_denominator != source.population_denominator
            or self.population_denominator_reason != source.population_denominator_reason
            or self.source_truncated != source.truncated
            or self.feedback_selection_biased != source.feedback_selection_biased
            or self.primary_exclusions != source.primary_exclusions
            or self.excluded_unresolved_count != source.excluded_unresolved_count
            or self.excluded_governance_review_count != source.excluded_governance_review_count
            or self.skipped_missing_source_count != source.skipped_missing_source_count
            or self.skipped_invalid_source_count != source.skipped_invalid_source_count
        ):
            raise CohortMetricError("COHORT_QUALITY_SOURCE_COHORT_MISMATCH")
        members_by_id = {member.record.evaluation_record_id: member for member in source.members}
        expected_engines = tuple(
            _engine_quality_summary(summary, members_by_id, source)
            for summary in source.engine_summaries
        )
        if self.engines != expected_engines:
            raise CohortMetricError("COHORT_QUALITY_ENGINE_SOURCE_MISMATCH")
        expected_limitations = ["FEEDBACK_SELECTED_COHORT_IS_SELECTION_BIASED"]
        if source.truncated:
            expected_limitations.append("SOURCE_DATASET_TRUNCATED")
        if source.population_denominator is None:
            expected_limitations.append("INDEPENDENT_POPULATION_DENOMINATOR_UNAVAILABLE")
        if source.status != CohortStatus.ELIGIBLE_SAMPLE:
            expected_limitations.append(f"COHORT_STATUS_{source.status.value}")
        if self.limitations != tuple(sorted(expected_limitations)):
            raise CohortMetricError("COHORT_QUALITY_SOURCE_LIMITATIONS_MISMATCH")


_ENGINE_OUTPUT_SEMANTICS = {
    "rules.primary": EngineOutputSemantics.DECISION_CONTRIBUTOR,
    "ml.python.primary": EngineOutputSemantics.EXACT_ML_PREDICTION,
    "velocity.primary": EngineOutputSemantics.BOUNDED_DIAGNOSTIC,
    "device.primary": EngineOutputSemantics.BOUNDED_DIAGNOSTIC,
    "merchant.primary": EngineOutputSemantics.BOUNDED_DIAGNOSTIC,
    "graph.primary": EngineOutputSemantics.RETROSPECTIVE_DIAGNOSTIC,
}


def build_cohort_quality_assessment(cohort: CohortResult) -> CohortQualityAssessment:
    """Compute exact-output metrics without turning feedback selection into population quality."""
    if not isinstance(cohort, CohortResult):
        raise CohortMetricError("COHORT_QUALITY_INPUT_INVALID")
    members_by_id = {member.record.evaluation_record_id: member for member in cohort.members}
    label_count = cohort.label_eligible_occurrence_count
    label_coverage = (
        _ratio(
            QualityMetricKind.LABEL_COVERAGE,
            label_count,
            cohort.candidates_read,
            QualityMetricReason.EMPTY_DENOMINATOR,
            MetricDenominatorBasis.RETURNED_FEEDBACK_CANDIDATES,
        )
        if cohort.request.purpose == CohortPurpose.ENGINE_EVALUATION
        else _not_applicable(
            QualityMetricKind.LABEL_COVERAGE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        )
    )
    feedback_coverage = (
        _unavailable(
            QualityMetricKind.FEEDBACK_COVERAGE,
            QualityMetricReason.UNKNOWN_POPULATION_DENOMINATOR,
            numerator=cohort.candidates_read,
            denominator=None,
            denominator_basis=MetricDenominatorBasis.INDEPENDENT_POPULATION,
        )
        if cohort.population_denominator is None
        else _ratio(
            QualityMetricKind.FEEDBACK_COVERAGE,
            cohort.candidates_read,
            cohort.population_denominator,
            QualityMetricReason.EMPTY_DENOMINATOR,
            MetricDenominatorBasis.INDEPENDENT_POPULATION,
        )
    )
    summaries = tuple(
        _engine_quality_summary(summary, members_by_id, cohort)
        for summary in cohort.engine_summaries
    )
    limitations = ["FEEDBACK_SELECTED_COHORT_IS_SELECTION_BIASED"]
    if cohort.truncated:
        limitations.append("SOURCE_DATASET_TRUNCATED")
    if cohort.population_denominator is None:
        limitations.append("INDEPENDENT_POPULATION_DENOMINATOR_UNAVAILABLE")
    if cohort.status != CohortStatus.ELIGIBLE_SAMPLE:
        limitations.append(f"COHORT_STATUS_{cohort.status.value}")
    return CohortQualityAssessment(
        request=cohort.request,
        dataset_snapshot_commitment=cohort.dataset_snapshot_commitment,
        scope_commitment=cohort.request.scope_commitment,
        population_definition_commitment=cohort.request.population_definition_commitment,
        purpose=cohort.request.purpose,
        cohort_status=cohort.status,
        candidates_read=cohort.candidates_read,
        cohort_member_count=len(cohort.members),
        mature_label_count=cohort.label_eligible_occurrence_count,
        population_denominator=cohort.population_denominator,
        population_denominator_reason=cohort.population_denominator_reason,
        source_truncated=cohort.truncated,
        feedback_selection_biased=cohort.feedback_selection_biased,
        primary_exclusions=cohort.primary_exclusions,
        excluded_unresolved_count=cohort.excluded_unresolved_count,
        excluded_governance_review_count=cohort.excluded_governance_review_count,
        skipped_missing_source_count=cohort.skipped_missing_source_count,
        skipped_invalid_source_count=cohort.skipped_invalid_source_count,
        label_coverage=label_coverage,
        feedback_coverage=feedback_coverage,
        engines=summaries,
        limitations=tuple(sorted(limitations)),
        _source_cohort=cohort,
    )


def _engine_quality_summary(
    summary: EngineCohortSummary,
    members_by_id: dict[str, CohortMember],
    cohort: CohortResult,
) -> EngineQualitySummary:
    semantics = _ENGINE_OUTPUT_SEMANTICS.get(summary.engine.engine_id)
    if semantics is None:
        raise CohortMetricError("ENGINE_OUTPUT_SEMANTICS_UNDECLARED")
    if any(record_id not in members_by_id for record_id in summary.eligible_record_ids):
        raise CohortMetricError("ENGINE_EVIDENCE_MEMBER_MISSING")
    eligible_members = tuple(members_by_id[record_id] for record_id in summary.eligible_record_ids)
    mature_label_count = sum(1 for member in members_by_id.values() if member.evaluation_label is not None)
    confusion: ConfusionMatrix | None = None
    classification_policy: str | None = None
    model_identity = None
    model_identity_mixed = False
    model_identity_group_count = 0
    if summary.engine == _ML_ENGINE and cohort.request.purpose == CohortPurpose.ENGINE_EVALUATION:
        identities = {ModelIdentity.from_record(member.record) for member in eligible_members}
        if None in identities:
            raise CohortMetricError("ML_ELIGIBLE_MODEL_IDENTITY_MISSING")
        model_identity_group_count = len(identities)
        model_identity_mixed = len(identities) > 1
        if len(identities) == 1:
            model_identity = next(iter(identities))
            confusion = _ml_confusion_matrix(eligible_members)
            classification_policy = RISK_CLASSIFICATION_POLICY
    evaluated_count = confusion.evaluated_count if confusion is not None else 0
    metrics = _engine_metrics(
        summary,
        semantics,
        confusion,
        cohort,
        mature_label_count,
        evaluated_count,
        model_identity_mixed,
    )
    sample_adequacy = QualityMetricResult(
        QualityMetricKind.SAMPLE_ADEQUACY,
        QualityMetricState.INSUFFICIENT_EVIDENCE,
        evaluated_count,
        None,
        None,
        QualityMetricReason.NO_APPROVED_SAMPLE_ADEQUACY_POLICY,
        MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
    )
    return EngineQualitySummary(
        engine=summary.engine,
        eligible_subset_commitment=cohort.engine_subset_commitment(summary.engine),
        output_semantics=semantics,
        model_identity=model_identity,
        model_identity_group_count=model_identity_group_count,
        candidate_count=summary.candidate_count,
        mature_label_count=mature_label_count,
        complete_admitted_evidence_count=len(summary.eligible_record_ids),
        evaluated_count=evaluated_count,
        execution_counts=tuple((item.state, item.count) for item in summary.execution_counts),
        execution_unknown_count=summary.execution_unknown_count,
        exclusions=summary.exclusions,
        confusion_matrix=confusion,
        classification_policy=classification_policy,
        metrics=metrics,
        sample_adequacy=sample_adequacy,
    )


def _ml_confusion_matrix(members: tuple[CohortMember, ...]) -> ConfusionMatrix | None:
    outcomes: list[tuple[bool, bool]] = []
    for member in members:
        record = member.record
        if member.evaluation_label not in (0, 1):
            raise CohortMetricError("ML_EVALUATION_LABEL_INVALID")
        score = record.ml_prediction_score
        if (
            isinstance(score, bool)
            or not isinstance(score, (int, float))
            or not math.isfinite(float(score))
            or not 0.0 <= float(score) <= 1.0
        ):
            raise CohortMetricError("ML_EXACT_SCORE_INVALID")
        if record.ml_prediction_risk_level is None:
            raise CohortMetricError("ML_EXACT_RISK_LEVEL_MISSING")
        try:
            predicted_positive = is_positive_risk(record.ml_prediction_risk_level)
        except ValueError as exception:
            raise CohortMetricError("ML_EXACT_RISK_LEVEL_INVALID") from exception
        outcomes.append((member.evaluation_label == 1, predicted_positive))
    if not outcomes:
        return None
    counts = build_binary_classification_metrics(outcomes)
    return ConfusionMatrix(
        true_positive=counts["truePositive"],
        false_positive=counts["falsePositive"],
        true_negative=counts["trueNegative"],
        false_negative=counts["falseNegative"],
    )


def _engine_metrics(
    summary: EngineCohortSummary,
    semantics: EngineOutputSemantics,
    confusion: ConfusionMatrix | None,
    cohort: CohortResult,
    mature_label_count: int,
    evaluated_count: int,
    model_identity_mixed: bool,
) -> tuple[QualityMetricResult, ...]:
    metrics: list[QualityMetricResult] = []
    if semantics == EngineOutputSemantics.EXACT_ML_PREDICTION:
        metrics.extend(
            _unavailable_classifier_metrics(QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS)
            if model_identity_mixed
            else _classification_metrics(confusion)
            if confusion is not None
            else _unavailable_classifier_metrics()
        )
        metrics.append(_unavailable(
            QualityMetricKind.CALIBRATION_ERROR,
            QualityMetricReason.SCORE_IS_RANKING_ONLY,
        ))
    elif semantics == EngineOutputSemantics.DECISION_CONTRIBUTOR:
        metrics.extend(_unavailable_classifier_metrics())
        metrics.append(_not_applicable(
            QualityMetricKind.CALIBRATION_ERROR,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        ))
    else:
        metrics.extend(_not_applicable_classifier_metrics())
        metrics.append(_not_applicable(
            QualityMetricKind.CALIBRATION_ERROR,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        ))
        metrics.append(_unavailable(
            QualityMetricKind.DIAGNOSTIC_SIGNAL_COUNT,
            QualityMetricReason.NO_ADMITTED_DIAGNOSTIC_SIGNAL_VALUES,
        ))
    metrics.append(_ratio(
        QualityMetricKind.EVIDENCE_COVERAGE,
        len(summary.eligible_record_ids),
        summary.candidate_count,
        QualityMetricReason.EMPTY_DENOMINATOR,
        MetricDenominatorBasis.LABEL_ELIGIBLE_FEEDBACK_COHORT,
    ))
    metrics.append(
        _not_applicable(
            QualityMetricKind.EXECUTION_COVERAGE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        )
        if cohort.request.purpose == CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC and summary.engine == _GRAPH_ENGINE
        else _execution_coverage(summary)
    )
    if (
        semantics == EngineOutputSemantics.EXACT_ML_PREDICTION
        and cohort.request.purpose == CohortPurpose.ENGINE_EVALUATION
    ):
        metrics.append(
            _unavailable(
                QualityMetricKind.EVALUATED_COVERAGE,
                QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS,
                numerator=evaluated_count,
                denominator=mature_label_count,
                denominator_basis=MetricDenominatorBasis.LABEL_ELIGIBLE_FEEDBACK_COHORT,
            )
            if model_identity_mixed
            else _ratio(
                QualityMetricKind.EVALUATED_COVERAGE,
                evaluated_count,
                mature_label_count,
                QualityMetricReason.EMPTY_DENOMINATOR,
                MetricDenominatorBasis.LABEL_ELIGIBLE_FEEDBACK_COHORT,
            )
        )
    else:
        metrics.append(_not_applicable(
            QualityMetricKind.EVALUATED_COVERAGE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        ))
    metrics.append(_unavailable(
        QualityMetricKind.FALLBACK_RATE,
        QualityMetricReason.FALLBACK_EVENTS_UNOBSERVED,
    ))
    metrics.append(_unavailable(
        QualityMetricKind.ABSTENTION_RATE,
        QualityMetricReason.ABSTENTION_EVENTS_UNOBSERVED,
    ))
    population_fpr_reason = (
        QualityMetricReason.UNKNOWN_POPULATION_DENOMINATOR
        if cohort.population_denominator is None
        else QualityMetricReason.POPULATION_LABEL_COVERAGE_UNAVAILABLE
    )
    if semantics == EngineOutputSemantics.EXACT_ML_PREDICTION:
        metrics.append(
            _unavailable(
                QualityMetricKind.POPULATION_FALSE_POSITIVE_RATE,
                population_fpr_reason
                if confusion is not None
                else (
                    QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS
                    if model_identity_mixed
                    else QualityMetricReason.EXACT_CLASSIFIER_OUTPUT_UNAVAILABLE
                ),
                numerator=confusion.false_positive if confusion is not None else None,
                denominator=cohort.population_denominator,
                denominator_basis=MetricDenominatorBasis.INDEPENDENT_POPULATION,
            )
        )
    else:
        metrics.append(_not_applicable(
            QualityMetricKind.POPULATION_FALSE_POSITIVE_RATE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        ))
    return tuple(metrics)


def _classification_metrics(confusion: ConfusionMatrix) -> tuple[QualityMetricResult, ...]:
    return (
        _ratio(
            QualityMetricKind.PRECISION,
            confusion.true_positive,
            confusion.true_positive + confusion.false_positive,
            QualityMetricReason.NO_PREDICTED_POSITIVES,
            MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
        ),
        _ratio(
            QualityMetricKind.RECALL,
            confusion.true_positive,
            confusion.true_positive + confusion.false_negative,
            QualityMetricReason.NO_ACTUAL_POSITIVES,
            MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
        ),
        _ratio(
            QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE,
            confusion.false_positive,
            confusion.false_positive + confusion.true_negative,
            QualityMetricReason.NO_ACTUAL_NEGATIVES,
            MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
        ),
    )


def _unavailable_classifier_metrics(
    reason: QualityMetricReason = QualityMetricReason.EXACT_CLASSIFIER_OUTPUT_UNAVAILABLE,
) -> tuple[QualityMetricResult, ...]:
    return tuple(
        _unavailable(kind, reason)
        for kind in (
            QualityMetricKind.PRECISION,
            QualityMetricKind.RECALL,
            QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE,
        )
    )


def _not_applicable_classifier_metrics() -> tuple[QualityMetricResult, ...]:
    return tuple(
        _not_applicable(kind, QualityMetricReason.METRIC_NOT_APPLICABLE)
        for kind in (
            QualityMetricKind.PRECISION,
            QualityMetricKind.RECALL,
            QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE,
        )
    )


def _execution_coverage(summary: EngineCohortSummary) -> QualityMetricResult:
    executed_count = sum(
        item.count for item in summary.execution_counts if item.state == ExecutionObservation.EXECUTED
    )
    if summary.candidate_count == 0:
        return _unavailable(
            QualityMetricKind.EXECUTION_COVERAGE,
            QualityMetricReason.EMPTY_DENOMINATOR,
            numerator=executed_count,
            denominator=0,
            denominator_basis=MetricDenominatorBasis.LABEL_ELIGIBLE_FEEDBACK_COHORT,
        )
    if summary.execution_unknown_count or any(
        item.state not in {ExecutionObservation.EXECUTED, ExecutionObservation.NOT_REGISTERED}
        for item in summary.execution_counts
    ):
        return _unavailable(
            QualityMetricKind.EXECUTION_COVERAGE,
            QualityMetricReason.EXECUTION_OBSERVATIONS_INCOMPLETE,
            numerator=executed_count,
            denominator=summary.candidate_count,
            denominator_basis=MetricDenominatorBasis.LABEL_ELIGIBLE_FEEDBACK_COHORT,
        )
    return _ratio(
        QualityMetricKind.EXECUTION_COVERAGE,
        executed_count,
        summary.candidate_count,
        QualityMetricReason.EMPTY_DENOMINATOR,
        MetricDenominatorBasis.LABEL_ELIGIBLE_FEEDBACK_COHORT,
    )


def _ratio(
    kind: QualityMetricKind,
    numerator: int,
    denominator: int,
    unavailable_reason: QualityMetricReason,
    denominator_basis: MetricDenominatorBasis,
) -> QualityMetricResult:
    if type(numerator) is not int or type(denominator) is not int or numerator < 0 or denominator < 0:
        raise CohortMetricError("QUALITY_RATIO_COUNT_INVALID")
    if numerator > denominator:
        raise CohortMetricError("QUALITY_RATIO_COUNTS_INVALID")
    if denominator == 0:
        return _unavailable(
            kind,
            unavailable_reason,
            numerator=numerator,
            denominator=denominator,
            denominator_basis=denominator_basis,
        )
    return QualityMetricResult(
        kind,
        QualityMetricState.APPLICABLE,
        numerator,
        denominator,
        numerator / denominator,
        None,
        denominator_basis,
    )


def _unavailable(
    kind: QualityMetricKind,
    reason: QualityMetricReason,
    *,
    numerator: int | None = None,
    denominator: int | None = None,
    denominator_basis: MetricDenominatorBasis | None = None,
) -> QualityMetricResult:
    return QualityMetricResult(
        kind,
        QualityMetricState.UNAVAILABLE,
        numerator,
        denominator,
        None,
        reason,
        denominator_basis,
    )


def _not_applicable(kind: QualityMetricKind, reason: QualityMetricReason) -> QualityMetricResult:
    return QualityMetricResult(kind, QualityMetricState.NOT_APPLICABLE, None, None, None, reason, None)
