"""Paired comparison metrics over one exact, owner-admitted cohort."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from enum import Enum

from offline_evaluation.feedback_dataset_evaluation.artifact_integrity import is_lowercase_sha256
from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    EngineIdentity,
    EvidenceTimeBasis,
    ExecutionObservation,
    ReasonCode,
    canonical_engine_identities,
)
from offline_evaluation.feedback_dataset_evaluation.classification_policy import (
    RISK_CLASSIFICATION_POLICY,
    is_positive_risk,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_builder import (
    CohortMember,
    CohortPurpose,
    CohortResult,
    CohortStatus,
    ModelIdentity,
    _canonical_identity_commitment,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_quality import (
    CohortMetricError,
    ConfusionMatrix,
    EngineOutputSemantics,
    MetricDenominatorBasis,
    QualityMetricKind,
    QualityMetricReason,
    QualityMetricResult,
    QualityMetricState,
    _ENGINE_OUTPUT_SEMANTICS,
    _classification_metrics,
    _not_applicable,
    _ratio,
    _unavailable,
)
from offline_evaluation.feedback_dataset_evaluation.dataset_schema import MAX_DATASET_RECORDS
from offline_evaluation.feedback_dataset_evaluation.metrics import DEFAULT_TOP_K_VALUES
from offline_evaluation.feedback_dataset_evaluation.model_evaluation import ML_SCORE_RANKING_POLICY


_ENGINES = canonical_engine_identities()
_RULES_ENGINE = _ENGINES[0]
_ML_ENGINE = _ENGINES[1]
_MAX_TOP_K_COUNT = 10
_COMPARISON_SELECTION_RULE = "EXACT_ADMITTED_ENGINE_INTERSECTION_BY_RECORD_AND_OCCURRENCE_V1"
_EVALUATION_PARAMETER_KEYS = (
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


class ComparisonEvidenceKind(str, Enum):
    DIAGNOSTIC_CONTRIBUTION = "DIAGNOSTIC_CONTRIBUTION"
    SEGMENT_REFERENCE = "SEGMENT_REFERENCE"
    ANALYST_WORKLOAD = "ANALYST_WORKLOAD"
    ACTUAL_ALERT_VOLUME = "ACTUAL_ALERT_VOLUME"
    FRAUD_AMOUNT_CAPTURE = "FRAUD_AMOUNT_CAPTURE"


@dataclass(frozen=True)
class ComparisonEvidenceAvailability:
    kind: ComparisonEvidenceKind
    state: QualityMetricState
    reason: QualityMetricReason
    observed_count: int | None = None
    executed_count: int | None = None
    execution_unknown_count: int | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.kind, ComparisonEvidenceKind):
            raise CohortMetricError("COMPARISON_EVIDENCE_KIND_INVALID")
        if not isinstance(self.state, QualityMetricState) or self.state not in {
            QualityMetricState.UNAVAILABLE,
            QualityMetricState.INSUFFICIENT_EVIDENCE,
            QualityMetricState.NOT_APPLICABLE,
        }:
            raise CohortMetricError("COMPARISON_EVIDENCE_STATE_INVALID")
        if not isinstance(self.reason, QualityMetricReason):
            raise CohortMetricError("COMPARISON_EVIDENCE_REASON_INVALID")
        for field in ("observed_count", "executed_count", "execution_unknown_count"):
            count = getattr(self, field)
            if count is not None and (type(count) is not int or not 0 <= count <= MAX_DATASET_RECORDS):
                raise CohortMetricError("COMPARISON_EVIDENCE_COUNT_INVALID")
        if self.kind != ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION and (
            self.executed_count is not None or self.execution_unknown_count is not None
        ):
            raise CohortMetricError("COMPARISON_EVIDENCE_EXECUTION_COUNT_INVALID")


@dataclass(frozen=True)
class EngineComparisonMetrics:
    engine: EngineIdentity
    evaluated_count: int
    model_identity: ModelIdentity | None
    confusion_matrix: ConfusionMatrix
    metrics: tuple[QualityMetricResult, ...]

    def __post_init__(self) -> None:
        if self.engine not in {_RULES_ENGINE, _ML_ENGINE}:
            raise CohortMetricError("COMPARISON_CLASSIFIER_ENGINE_INVALID")
        if type(self.evaluated_count) is not int or not 0 <= self.evaluated_count <= MAX_DATASET_RECORDS:
            raise CohortMetricError("COMPARISON_ENGINE_COUNT_INVALID")
        if self.engine == _ML_ENGINE and not isinstance(self.model_identity, ModelIdentity):
            raise CohortMetricError("COMPARISON_ML_MODEL_IDENTITY_REQUIRED")
        if self.engine == _RULES_ENGINE and self.model_identity is not None:
            raise CohortMetricError("COMPARISON_RULES_MODEL_IDENTITY_INVALID")
        if not isinstance(self.confusion_matrix, ConfusionMatrix):
            raise CohortMetricError("COMPARISON_CONFUSION_MATRIX_INVALID")
        metrics = tuple(self.metrics)
        object.__setattr__(self, "metrics", metrics)
        if any(not isinstance(metric, QualityMetricResult) for metric in metrics):
            raise CohortMetricError("COMPARISON_CLASSIFIER_METRICS_INVALID")
        expected = {
            QualityMetricKind.PRECISION,
            QualityMetricKind.RECALL,
            QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE,
        }
        if len(metrics) != len(expected) or {metric.kind for metric in metrics} != expected:
            raise CohortMetricError("COMPARISON_CLASSIFIER_METRICS_INVALID")
        if self.confusion_matrix.evaluated_count != self.evaluated_count:
            raise CohortMetricError("COMPARISON_CLASSIFIER_COUNT_MISMATCH")
        expected_metrics = _classification_metrics(self.confusion_matrix)
        if {metric.kind: metric for metric in metrics} != {metric.kind: metric for metric in expected_metrics}:
            raise CohortMetricError("COMPARISON_CLASSIFIER_METRICS_MISMATCH")
        if any(metric.state == QualityMetricState.APPLICABLE for metric in metrics) and (
            self.confusion_matrix.evaluated_count < 1
        ):
            raise CohortMetricError("COMPARISON_CLASSIFIER_METRICS_WITHOUT_ROWS")


@dataclass(frozen=True)
class AlertBudgetResult:
    requested_k: int
    effective_k: int | None
    ranked_count: int
    positive_at_k: int | None
    actual_positive_count: int | None
    ranked_cohort_commitment: str
    ranking_policy: str
    rank_direction: str
    tie_break_policy: str
    budget_unit: str
    precision_at_k: QualityMetricResult
    recall_at_k: QualityMetricResult

    @property
    def positive_support(self) -> int | None:
        return self.actual_positive_count

    @property
    def negative_support(self) -> int | None:
        if self.actual_positive_count is None:
            return None
        return self.ranked_count - self.actual_positive_count

    def __post_init__(self) -> None:
        if type(self.requested_k) is not int or not 0 <= self.requested_k <= MAX_DATASET_RECORDS:
            raise CohortMetricError("ALERT_BUDGET_K_INVALID")
        if type(self.ranked_count) is not int or not 0 <= self.ranked_count <= MAX_DATASET_RECORDS:
            raise CohortMetricError("ALERT_BUDGET_RANKED_COUNT_INVALID")
        if self.effective_k is not None and (
            type(self.effective_k) is not int
            or not 0 <= self.effective_k <= min(self.requested_k, self.ranked_count)
        ):
            raise CohortMetricError("ALERT_BUDGET_EFFECTIVE_K_INVALID")
        for field in ("positive_at_k", "actual_positive_count"):
            value = getattr(self, field)
            if value is not None and (type(value) is not int or not 0 <= value <= MAX_DATASET_RECORDS):
                raise CohortMetricError("ALERT_BUDGET_LABEL_COUNT_INVALID")
        if self.effective_k is not None and (
            self.positive_at_k is None
            or self.actual_positive_count is None
            or self.positive_at_k > self.effective_k
            or self.positive_at_k > self.actual_positive_count
            or self.actual_positive_count > self.ranked_count
        ):
            raise CohortMetricError("ALERT_BUDGET_LABEL_COUNTS_INVALID")
        if not is_lowercase_sha256(self.ranked_cohort_commitment):
            raise CohortMetricError("ALERT_BUDGET_COHORT_COMMITMENT_INVALID")
        if (
            self.ranking_policy != ML_SCORE_RANKING_POLICY
            or self.rank_direction != "HIGHER_EXACT_ML_SCORE_FIRST"
            or self.tie_break_policy != "EVALUATION_RECORD_ID_ASC"
            or self.budget_unit != "HYPOTHETICAL_COHORT_RECORD_COUNT"
        ):
            raise CohortMetricError("ALERT_BUDGET_POLICY_INVALID")
        if not isinstance(self.precision_at_k, QualityMetricResult) or not isinstance(
            self.recall_at_k, QualityMetricResult
        ):
            raise CohortMetricError("ALERT_BUDGET_METRIC_INVALID")
        if (
            self.precision_at_k.kind != QualityMetricKind.PRECISION_AT_K
            or self.recall_at_k.kind != QualityMetricKind.RECALL_AT_K
        ):
            raise CohortMetricError("ALERT_BUDGET_METRIC_KIND_INVALID")
        if self.effective_k is not None:
            expected_precision = _ratio(
                QualityMetricKind.PRECISION_AT_K,
                self.positive_at_k,
                self.effective_k,
                QualityMetricReason.EMPTY_DENOMINATOR,
                MetricDenominatorBasis.DECLARED_ALERT_BUDGET_K,
            )
            expected_recall = _ratio(
                QualityMetricKind.RECALL_AT_K,
                self.positive_at_k,
                self.actual_positive_count,
                QualityMetricReason.NO_ACTUAL_POSITIVES,
                MetricDenominatorBasis.ML_RANKABLE_LABELLED_COHORT,
            )
            if self.precision_at_k != expected_precision or self.recall_at_k != expected_recall:
                raise CohortMetricError("ALERT_BUDGET_METRIC_COUNTS_MISMATCH")
        elif self.ranked_count != 0 or self.positive_at_k is not None or self.actual_positive_count is not None:
            raise CohortMetricError("ALERT_BUDGET_UNAVAILABLE_COUNTS_INVALID")


@dataclass(frozen=True)
class CohortComparisonAssessment:
    request_snapshot_commitment: str
    scope_commitment: str
    population_definition_commitment: str
    source_candidate_count: int
    admitted_member_count: int
    evaluation_parameters: tuple[tuple[str, str], ...]
    evaluation_as_of: datetime
    information_time_basis: EvidenceTimeBasis | None
    baseline_engine: EngineIdentity
    candidate_engine: EngineIdentity
    baseline_model_identity: ModelIdentity | None
    candidate_model_identity: ModelIdentity | None
    baseline_model_identity_group_count: int
    candidate_model_identity_group_count: int
    classification_policy: str | None
    baseline_eligible_count: int
    candidate_eligible_count: int
    common_evidence_count: int
    common_labelled_count: int
    unlabelled_common_count: int
    compared_count: int
    missing_paired_output_count: int
    common_cohort_commitment: str
    measured_output_cohort_commitment: str
    selection_rule: str
    comparison_state: QualityMetricState
    comparison_reason: QualityMetricReason | None
    baseline_metrics: EngineComparisonMetrics | None
    candidate_metrics: EngineComparisonMetrics | None
    disagreement_metric: QualityMetricResult
    false_positive_overlap_metric: QualityMetricResult
    alert_budgets: tuple[AlertBudgetResult, ...]
    calibration_metric: QualityMetricResult
    evidence_availability: tuple[ComparisonEvidenceAvailability, ...]
    cohort_status: CohortStatus
    source_truncated: bool
    feedback_selection_biased: bool
    training_population_commitment: str | None
    training_cutoff: datetime | None
    split_leakage_exclusion_count: int
    _source_cohort: CohortResult = field(repr=False, compare=False)
    _requested_top_k_values: tuple[int, ...] = field(repr=False, compare=False)

    @property
    def cohort_identity_commitment(self) -> str:
        return self._source_cohort.identity_commitment

    def __post_init__(self) -> None:
        for field in (
            "request_snapshot_commitment",
            "scope_commitment",
            "population_definition_commitment",
            "common_cohort_commitment",
            "measured_output_cohort_commitment",
        ):
            if not is_lowercase_sha256(getattr(self, field)):
                raise CohortMetricError("COHORT_COMPARISON_COMMITMENT_INVALID")
        if (
            not isinstance(self.evaluation_as_of, datetime)
            or self.evaluation_as_of.tzinfo is None
            or self.evaluation_as_of.utcoffset() != timedelta(0)
        ):
            raise CohortMetricError("COHORT_COMPARISON_AS_OF_INVALID")
        for field in ("source_candidate_count", "admitted_member_count"):
            count = getattr(self, field)
            if type(count) is not int or not 0 <= count <= MAX_DATASET_RECORDS:
                raise CohortMetricError("COHORT_COMPARISON_POPULATION_COUNT_INVALID")
        if self.admitted_member_count > self.source_candidate_count:
            raise CohortMetricError("COHORT_COMPARISON_POPULATION_COUNT_INVALID")
        if not isinstance(self.evaluation_parameters, (tuple, list)):
            raise CohortMetricError("COHORT_COMPARISON_PARAMETERS_INVALID")
        parameters = tuple(self.evaluation_parameters)
        if any(not isinstance(item, (tuple, list)) or len(item) != 2 for item in parameters):
            raise CohortMetricError("COHORT_COMPARISON_PARAMETERS_INVALID")
        parameters = tuple((item[0], item[1]) for item in parameters)
        object.__setattr__(self, "evaluation_parameters", parameters)
        if (
            len(parameters) != len(_EVALUATION_PARAMETER_KEYS)
            or tuple(item[0] for item in parameters) != _EVALUATION_PARAMETER_KEYS
            or any(
                not isinstance(key, str)
                or not isinstance(value, str)
                or not value
                or len(value) > 128
                for key, value in parameters
            )
        ):
            raise CohortMetricError("COHORT_COMPARISON_PARAMETERS_INVALID")
        if self.baseline_engine not in _ENGINES or self.candidate_engine not in _ENGINES:
            raise CohortMetricError("COHORT_COMPARISON_ENGINE_INVALID")
        if self.baseline_engine == self.candidate_engine:
            raise CohortMetricError("COHORT_COMPARISON_ENGINE_DUPLICATED")
        if self.information_time_basis is not None and not isinstance(self.information_time_basis, EvidenceTimeBasis):
            raise CohortMetricError("COHORT_COMPARISON_TIME_BASIS_INVALID")
        if self.information_time_basis is not None and self.information_time_basis != EvidenceTimeBasis.SCORING_TIME:
            raise CohortMetricError("COHORT_COMPARISON_TIME_BASIS_INVALID")
        for count_name in (
            "baseline_model_identity_group_count",
            "candidate_model_identity_group_count",
            "baseline_eligible_count",
            "candidate_eligible_count",
            "common_evidence_count",
            "common_labelled_count",
            "unlabelled_common_count",
            "compared_count",
            "missing_paired_output_count",
            "split_leakage_exclusion_count",
        ):
            count = getattr(self, count_name)
            if type(count) is not int or not 0 <= count <= MAX_DATASET_RECORDS:
                raise CohortMetricError("COHORT_COMPARISON_COUNT_INVALID")
        if self.common_evidence_count > min(self.baseline_eligible_count, self.candidate_eligible_count):
            raise CohortMetricError("COHORT_COMPARISON_INTERSECTION_INVALID")
        if self.common_labelled_count + self.unlabelled_common_count != self.common_evidence_count:
            raise CohortMetricError("COHORT_COMPARISON_LABEL_COUNTS_INVALID")
        if self.compared_count + self.missing_paired_output_count != self.common_labelled_count:
            raise CohortMetricError("COHORT_COMPARISON_OUTPUT_COUNTS_INVALID")
        if self.selection_rule != _COMPARISON_SELECTION_RULE:
            raise CohortMetricError("COHORT_COMPARISON_SELECTION_RULE_INVALID")
        if not isinstance(self.comparison_state, QualityMetricState):
            raise CohortMetricError("COHORT_COMPARISON_STATE_INVALID")
        if (self.comparison_state == QualityMetricState.APPLICABLE) != (self.comparison_reason is None):
            raise CohortMetricError("COHORT_COMPARISON_REASON_INVALID")
        if self.comparison_reason is not None and not isinstance(self.comparison_reason, QualityMetricReason):
            raise CohortMetricError("COHORT_COMPARISON_REASON_INVALID")
        if self.baseline_metrics is not None and not isinstance(self.baseline_metrics, EngineComparisonMetrics):
            raise CohortMetricError("COHORT_COMPARISON_BASELINE_METRICS_INVALID")
        if self.candidate_metrics is not None and not isinstance(self.candidate_metrics, EngineComparisonMetrics):
            raise CohortMetricError("COHORT_COMPARISON_CANDIDATE_METRICS_INVALID")
        if self.baseline_metrics is not None and self.baseline_metrics.engine != self.baseline_engine:
            raise CohortMetricError("COHORT_COMPARISON_BASELINE_METRIC_IDENTITY_INVALID")
        if self.candidate_metrics is not None and self.candidate_metrics.engine != self.candidate_engine:
            raise CohortMetricError("COHORT_COMPARISON_CANDIDATE_METRIC_IDENTITY_INVALID")
        if self.comparison_state == QualityMetricState.APPLICABLE and (
            self.baseline_metrics is None
            or self.candidate_metrics is None
            or self.compared_count < 1
            or self.baseline_metrics.confusion_matrix.evaluated_count != self.compared_count
            or self.candidate_metrics.confusion_matrix.evaluated_count != self.compared_count
        ):
            raise CohortMetricError("COHORT_COMPARISON_APPLICABLE_METRICS_INCOMPLETE")
        is_rules_ml = {self.baseline_engine, self.candidate_engine} == {_RULES_ENGINE, _ML_ENGINE}
        if self.classification_policy != (RISK_CLASSIFICATION_POLICY if is_rules_ml else None):
            raise CohortMetricError("COHORT_COMPARISON_CLASSIFICATION_POLICY_INVALID")
        for engine, identity, group_count in (
            (self.baseline_engine, self.baseline_model_identity, self.baseline_model_identity_group_count),
            (self.candidate_engine, self.candidate_model_identity, self.candidate_model_identity_group_count),
        ):
            if engine != _ML_ENGINE and (identity is not None or group_count != 0):
                raise CohortMetricError("COHORT_COMPARISON_NON_ML_IDENTITY_INVALID")
            if (group_count == 1) != (identity is not None):
                raise CohortMetricError("COHORT_COMPARISON_MODEL_IDENTITY_COUNT_MISMATCH")
        if not isinstance(self.disagreement_metric, QualityMetricResult) or (
            self.disagreement_metric.kind != QualityMetricKind.DISAGREEMENT_RATE
        ):
            raise CohortMetricError("COHORT_COMPARISON_DISAGREEMENT_METRIC_INVALID")
        if not isinstance(self.false_positive_overlap_metric, QualityMetricResult) or (
            self.false_positive_overlap_metric.kind != QualityMetricKind.FALSE_POSITIVE_OVERLAP_RATE
        ):
            raise CohortMetricError("COHORT_COMPARISON_FP_OVERLAP_METRIC_INVALID")
        budgets = tuple(self.alert_budgets)
        availability = tuple(self.evidence_availability)
        object.__setattr__(self, "alert_budgets", budgets)
        object.__setattr__(self, "evidence_availability", availability)
        if any(not isinstance(item, AlertBudgetResult) for item in budgets):
            raise CohortMetricError("COHORT_COMPARISON_ALERT_BUDGET_INVALID")
        if len({item.requested_k for item in budgets}) != len(budgets):
            raise CohortMetricError("COHORT_COMPARISON_ALERT_BUDGET_DUPLICATED")
        if any(not isinstance(item, ComparisonEvidenceAvailability) for item in availability):
            raise CohortMetricError("COHORT_COMPARISON_EVIDENCE_AVAILABILITY_INVALID")
        if len({item.kind for item in availability}) != len(availability):
            raise CohortMetricError("COHORT_COMPARISON_EVIDENCE_AVAILABILITY_DUPLICATED")
        if not isinstance(self.calibration_metric, QualityMetricResult) or (
            self.calibration_metric.kind != QualityMetricKind.CALIBRATION_ERROR
        ):
            raise CohortMetricError("COHORT_COMPARISON_CALIBRATION_METRIC_INVALID")
        if not isinstance(self.cohort_status, CohortStatus):
            raise CohortMetricError("COHORT_COMPARISON_COHORT_STATUS_INVALID")
        if type(self.source_truncated) is not bool or self.feedback_selection_biased is not True:
            raise CohortMetricError("COHORT_COMPARISON_LIMITATION_INVALID")
        if self.training_population_commitment is not None and not is_lowercase_sha256(
            self.training_population_commitment
        ):
            raise CohortMetricError("COHORT_COMPARISON_TRAINING_COMMITMENT_INVALID")
        if (self.training_population_commitment is None) != (self.training_cutoff is None):
            raise CohortMetricError("COHORT_COMPARISON_TRAINING_SPLIT_INVALID")
        if self.training_cutoff is not None and (
            not isinstance(self.training_cutoff, datetime)
            or self.training_cutoff.tzinfo is None
            or self.training_cutoff.utcoffset() != timedelta(0)
        ):
            raise CohortMetricError("COHORT_COMPARISON_TRAINING_CUTOFF_INVALID")
        if not isinstance(self._source_cohort, CohortResult):
            raise CohortMetricError("COHORT_COMPARISON_SOURCE_COHORT_REQUIRED")
        requested_ks = _validate_top_k_values(self._requested_top_k_values)
        object.__setattr__(self, "_requested_top_k_values", requested_ks)
        expected = _comparison_assessment_values(
            self._source_cohort,
            self.baseline_engine,
            self.candidate_engine,
            requested_ks,
        )
        if any(getattr(self, field_name) != value for field_name, value in expected.items()):
            raise CohortMetricError("COHORT_COMPARISON_SOURCE_COHORT_MISMATCH")


def build_cohort_comparison_assessment(
    cohort: CohortResult,
    baseline_engine: EngineIdentity = _RULES_ENGINE,
    candidate_engine: EngineIdentity = _ML_ENGINE,
    top_k_values: tuple[int, ...] = DEFAULT_TOP_K_VALUES,
) -> CohortComparisonAssessment:
    """Compare only exact engine evidence present on the same mature occurrences."""
    if not isinstance(cohort, CohortResult):
        raise CohortMetricError("COHORT_COMPARISON_INPUT_INVALID")
    if baseline_engine not in _ENGINES or candidate_engine not in _ENGINES or baseline_engine == candidate_engine:
        raise CohortMetricError("COHORT_COMPARISON_ENGINE_INVALID")
    requested_ks = _validate_top_k_values(top_k_values)
    values = _comparison_assessment_values(cohort, baseline_engine, candidate_engine, requested_ks)
    return CohortComparisonAssessment(
        **values,
        _source_cohort=cohort,
        _requested_top_k_values=requested_ks,
    )


def _comparison_assessment_values(
    cohort: CohortResult,
    baseline_engine: EngineIdentity,
    candidate_engine: EngineIdentity,
    requested_ks: tuple[int, ...],
) -> dict[str, object]:
    summaries = {summary.engine: summary for summary in cohort.engine_summaries}
    members = {member.record.evaluation_record_id: member for member in cohort.members}
    baseline_ids = set(summaries[baseline_engine].eligible_record_ids)
    candidate_ids = set(summaries[candidate_engine].eligible_record_ids)
    common_ids = tuple(sorted(baseline_ids.intersection(candidate_ids)))
    common_members = tuple(members[item] for item in common_ids)
    common_labeled = tuple(member for member in common_members if member.evaluation_label in (0, 1))
    unlabelled_count = len(common_members) - len(common_labeled)

    ml_summary = summaries.get(_ML_ENGINE)
    ml_ids = set(ml_summary.eligible_record_ids) if ml_summary is not None else set()
    ml_members = tuple(members[item] for item in sorted(ml_ids) if members[item].evaluation_label in (0, 1))
    ml_identity_groups = _identity_groups(ml_members)
    homogeneous_ml_identity = next(iter(ml_identity_groups)) if len(ml_identity_groups) == 1 else None
    includes_ml = _ML_ENGINE in {baseline_engine, candidate_engine}
    ml_identity_group_count = len(ml_identity_groups)
    baseline_group_count = ml_identity_group_count if baseline_engine == _ML_ENGINE else 0
    candidate_group_count = ml_identity_group_count if candidate_engine == _ML_ENGINE else 0
    baseline_identity = homogeneous_ml_identity if baseline_engine == _ML_ENGINE else None
    candidate_identity = homogeneous_ml_identity if candidate_engine == _ML_ENGINE else None

    paired_outputs: list[tuple[CohortMember, bool, bool]] = []
    missing_output_count = 0
    pair_is_rules_ml = {baseline_engine, candidate_engine} == {_RULES_ENGINE, _ML_ENGINE}
    if pair_is_rules_ml and cohort.request.purpose == CohortPurpose.ENGINE_EVALUATION and (
        not includes_ml or homogeneous_ml_identity is not None
    ):
        for member in common_labeled:
            baseline_prediction = _prediction(member, baseline_engine)
            candidate_prediction = _prediction(member, candidate_engine)
            if baseline_prediction is None or candidate_prediction is None:
                missing_output_count += 1
                continue
            _validate_ml_score(member) if includes_ml else None
            paired_outputs.append((member, baseline_prediction, candidate_prediction))
    elif pair_is_rules_ml:
        missing_output_count = len(common_labeled)
    else:
        missing_output_count = len(common_labeled)

    compared_members = tuple(item[0] for item in paired_outputs)
    pair_commitment = _occurrence_set_commitment(
        cohort,
        baseline_engine,
        candidate_engine,
        compared_members,
        "PAIRED_CLASSIFICATION",
    )
    classifier_state, classifier_reason, baseline_metrics, candidate_metrics, disagreement, fp_overlap = (
        _paired_classifier_metrics(
            baseline_engine,
            candidate_engine,
            paired_outputs,
            missing_output_count,
            ml_identity_groups,
            cohort,
        )
    )

    budgets = _ml_alert_budgets(cohort, ml_members, homogeneous_ml_identity, requested_ks) if includes_ml else ()
    calibration = _calibration_metric(includes_ml, ml_members, homogeneous_ml_identity)
    availability = _evidence_availability(candidate_engine, summaries[candidate_engine])
    overall_state = classifier_state
    overall_reason = classifier_reason
    if cohort.status != CohortStatus.ELIGIBLE_SAMPLE and pair_is_rules_ml:
        overall_state = QualityMetricState.INSUFFICIENT_EVIDENCE
        overall_reason = QualityMetricReason.COHORT_NOT_COMPLETE
    if not pair_is_rules_ml:
        overall_state = QualityMetricState.NOT_APPLICABLE
        overall_reason = QualityMetricReason.METRIC_NOT_APPLICABLE
    return {
        "request_snapshot_commitment": cohort.dataset_snapshot_commitment,
        "scope_commitment": cohort.request.scope_commitment,
        "population_definition_commitment": cohort.request.population_definition_commitment,
        "source_candidate_count": cohort.candidates_read,
        "admitted_member_count": len(cohort.members),
        "evaluation_parameters": _evaluation_parameters(cohort, pair_is_rules_ml, includes_ml),
        "evaluation_as_of": cohort.request.evaluation_as_of,
        "information_time_basis": EvidenceTimeBasis.SCORING_TIME if pair_is_rules_ml else None,
        "baseline_engine": baseline_engine,
        "candidate_engine": candidate_engine,
        "baseline_model_identity": baseline_identity,
        "candidate_model_identity": candidate_identity,
        "baseline_model_identity_group_count": baseline_group_count,
        "candidate_model_identity_group_count": candidate_group_count,
        "classification_policy": RISK_CLASSIFICATION_POLICY if pair_is_rules_ml else None,
        "baseline_eligible_count": len(baseline_ids),
        "candidate_eligible_count": len(candidate_ids),
        "common_evidence_count": len(common_members),
        "common_labelled_count": len(common_labeled),
        "unlabelled_common_count": unlabelled_count,
        "compared_count": len(paired_outputs),
        "missing_paired_output_count": missing_output_count,
        "common_cohort_commitment": _occurrence_set_commitment(
            cohort,
            baseline_engine,
            candidate_engine,
            common_labeled,
            "COMMON_LABELLED_EVIDENCE_INTERSECTION",
        ),
        "measured_output_cohort_commitment": pair_commitment,
        "selection_rule": _COMPARISON_SELECTION_RULE,
        "comparison_state": overall_state,
        "comparison_reason": overall_reason,
        "baseline_metrics": baseline_metrics,
        "candidate_metrics": candidate_metrics,
        "disagreement_metric": disagreement,
        "false_positive_overlap_metric": fp_overlap,
        "alert_budgets": budgets,
        "calibration_metric": calibration,
        "evidence_availability": availability,
        "cohort_status": cohort.status,
        "source_truncated": cohort.truncated,
        "feedback_selection_biased": cohort.feedback_selection_biased,
        "training_population_commitment": cohort.request.training_population_commitment,
        "training_cutoff": cohort.request.training_cutoff,
        "split_leakage_exclusion_count": sum(
            item.count for item in cohort.primary_exclusions if item.reason == ReasonCode.SPLIT_LEAKAGE
        ),
    }


def _paired_classifier_metrics(
    baseline_engine: EngineIdentity,
    candidate_engine: EngineIdentity,
    paired_outputs: list[tuple[CohortMember, bool, bool]],
    missing_output_count: int,
    model_identity_groups: set[ModelIdentity],
    cohort: CohortResult,
) -> tuple[
    QualityMetricState,
    QualityMetricReason | None,
    EngineComparisonMetrics | None,
    EngineComparisonMetrics | None,
    QualityMetricResult,
    QualityMetricResult,
]:
    if {baseline_engine, candidate_engine} != {_RULES_ENGINE, _ML_ENGINE}:
        unavailable = _not_applicable(
            QualityMetricKind.DISAGREEMENT_RATE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        )
        overlap = _not_applicable(
            QualityMetricKind.FALSE_POSITIVE_OVERLAP_RATE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        )
        return (
            QualityMetricState.NOT_APPLICABLE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
            None,
            None,
            unavailable,
            overlap,
        )

    if cohort.request.purpose != CohortPurpose.ENGINE_EVALUATION:
        state = QualityMetricState.INSUFFICIENT_EVIDENCE
        reason = QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE
    elif len(model_identity_groups) > 1:
        state = QualityMetricState.INSUFFICIENT_EVIDENCE
        reason = QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS
    elif len(model_identity_groups) != 1 or not paired_outputs:
        state = QualityMetricState.INSUFFICIENT_EVIDENCE
        reason = QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE
    elif missing_output_count:
        state = QualityMetricState.INSUFFICIENT_EVIDENCE
        reason = QualityMetricReason.COHORT_NOT_COMPLETE
    elif cohort.status != CohortStatus.ELIGIBLE_SAMPLE:
        state = QualityMetricState.INSUFFICIENT_EVIDENCE
        reason = QualityMetricReason.COHORT_NOT_COMPLETE
    else:
        state = QualityMetricState.APPLICABLE
        reason = None

    if (
        not paired_outputs
        or len(model_identity_groups) != 1
        or cohort.request.purpose != CohortPurpose.ENGINE_EVALUATION
    ):
        unavailable_reason = (
            QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS
            if len(model_identity_groups) > 1 and cohort.request.purpose == CohortPurpose.ENGINE_EVALUATION
            else QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE
        )
        baseline_metric_results = ()
        candidate_metric_results = ()
        baseline_matrix = candidate_matrix = None
        disagreement = _unavailable(QualityMetricKind.DISAGREEMENT_RATE, unavailable_reason)
        overlap = _unavailable(QualityMetricKind.FALSE_POSITIVE_OVERLAP_RATE, unavailable_reason)
    else:
        baseline_counts = [0, 0, 0, 0]
        candidate_counts = [0, 0, 0, 0]
        disagree_count = 0
        false_positive_overlap_count = 0
        false_positive_union_count = 0
        for member, baseline_positive, candidate_positive in paired_outputs:
            actual_positive = member.evaluation_label == 1
            if baseline_positive != candidate_positive:
                disagree_count += 1
            if actual_positive:
                baseline_counts[0 if baseline_positive else 3] += 1
                candidate_counts[0 if candidate_positive else 3] += 1
            else:
                baseline_counts[1 if baseline_positive else 2] += 1
                candidate_counts[1 if candidate_positive else 2] += 1
                if baseline_positive or candidate_positive:
                    false_positive_union_count += 1
                if baseline_positive and candidate_positive:
                    false_positive_overlap_count += 1
        baseline_matrix = ConfusionMatrix(*baseline_counts)
        candidate_matrix = ConfusionMatrix(*candidate_counts)
        baseline_metric_results = _classification_metrics(baseline_matrix)
        candidate_metric_results = _classification_metrics(candidate_matrix)
        disagreement = _ratio(
            QualityMetricKind.DISAGREEMENT_RATE,
            disagree_count,
            len(paired_outputs),
            QualityMetricReason.EMPTY_DENOMINATOR,
            MetricDenominatorBasis.PAIRED_LABELLED_ENGINE_INTERSECTION,
        )
        overlap = _ratio(
            QualityMetricKind.FALSE_POSITIVE_OVERLAP_RATE,
            false_positive_overlap_count,
            false_positive_union_count,
            QualityMetricReason.EMPTY_DENOMINATOR,
            MetricDenominatorBasis.PAIRED_FALSE_POSITIVE_UNION,
        )
    if baseline_matrix is None or candidate_matrix is None:
        baseline_result = candidate_result = None
    else:
        eligible_count = len(paired_outputs)
        baseline_result = EngineComparisonMetrics(
            baseline_engine,
            eligible_count,
            _one_ml_identity(baseline_engine, model_identity_groups),
            baseline_matrix,
            baseline_metric_results,
        )
        candidate_result = EngineComparisonMetrics(
            candidate_engine,
            eligible_count,
            _one_ml_identity(candidate_engine, model_identity_groups),
            candidate_matrix,
            candidate_metric_results,
        )
    return state, reason, baseline_result, candidate_result, disagreement, overlap


def _ml_alert_budgets(
    cohort: CohortResult,
    members: tuple[CohortMember, ...],
    identity: ModelIdentity | None,
    requested_ks: tuple[int, ...],
) -> tuple[AlertBudgetResult, ...]:
    ranked = []
    eligible_members = tuple(member for member in members if member.evaluation_label in (0, 1))
    if identity is not None:
        for member in eligible_members:
            score = member.record.ml_prediction_score
            if score is None or isinstance(score, bool) or not isinstance(score, (int, float)):
                raise CohortMetricError("ML_RANKING_SCORE_INVALID")
            numeric_score = float(score)
            if not 0.0 <= numeric_score <= 1.0 or numeric_score != numeric_score or numeric_score in (
                float("inf"),
                float("-inf"),
            ):
                raise CohortMetricError("ML_RANKING_SCORE_INVALID")
            ranked.append((member, numeric_score))
        ranked.sort(key=lambda item: (-item[1], item[0].record.evaluation_record_id))
    rank_commitment = _occurrence_set_commitment(
        cohort,
        _RULES_ENGINE,
        _ML_ENGINE,
        tuple(member for member, _ in ranked) if identity is not None else (),
        "ML_SCORE_RANKING",
    )
    actual_positive_count = sum(member.evaluation_label == 1 for member, _ in ranked)
    result = []
    for requested_k in requested_ks:
        if identity is None or not ranked:
            reason = (
                QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS
                if identity is None and eligible_members
                else QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE
            )
            precision = _unavailable(QualityMetricKind.PRECISION_AT_K, reason)
            recall = _unavailable(QualityMetricKind.RECALL_AT_K, reason)
            effective_k = None
            positive_at_k = None
            positives = None
        else:
            effective_k = min(requested_k, len(ranked))
            positive_at_k = sum(member.evaluation_label == 1 for member, _ in ranked[:effective_k])
            positives = actual_positive_count
            precision = _ratio(
                QualityMetricKind.PRECISION_AT_K,
                positive_at_k,
                effective_k,
                QualityMetricReason.EMPTY_DENOMINATOR,
                MetricDenominatorBasis.DECLARED_ALERT_BUDGET_K,
            )
            recall = _ratio(
                QualityMetricKind.RECALL_AT_K,
                positive_at_k,
                actual_positive_count,
                QualityMetricReason.NO_ACTUAL_POSITIVES,
                MetricDenominatorBasis.ML_RANKABLE_LABELLED_COHORT,
            )
        result.append(
            AlertBudgetResult(
                requested_k=requested_k,
                effective_k=effective_k,
                ranked_count=len(ranked),
                positive_at_k=positive_at_k,
                actual_positive_count=positives,
                ranked_cohort_commitment=rank_commitment,
                ranking_policy=ML_SCORE_RANKING_POLICY,
                rank_direction="HIGHER_EXACT_ML_SCORE_FIRST",
                tie_break_policy="EVALUATION_RECORD_ID_ASC",
                budget_unit="HYPOTHETICAL_COHORT_RECORD_COUNT",
                precision_at_k=precision,
                recall_at_k=recall,
            )
        )
    return tuple(result)


def _calibration_metric(
    includes_ml: bool,
    ml_members: tuple[CohortMember, ...],
    identity: ModelIdentity | None,
) -> QualityMetricResult:
    if not includes_ml:
        return _not_applicable(QualityMetricKind.CALIBRATION_ERROR, QualityMetricReason.METRIC_NOT_APPLICABLE)
    if identity is not None and ml_members:
        reason = QualityMetricReason.SCORE_IS_RANKING_ONLY
    elif len(_identity_groups(ml_members)) > 1:
        reason = QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS
    else:
        reason = QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE
    return _unavailable(QualityMetricKind.CALIBRATION_ERROR, reason)


def _evidence_availability(
    candidate_engine: EngineIdentity,
    candidate_summary,
) -> tuple[ComparisonEvidenceAvailability, ...]:
    semantics = _ENGINE_OUTPUT_SEMANTICS[candidate_engine.engine_id]
    if semantics in {EngineOutputSemantics.BOUNDED_DIAGNOSTIC, EngineOutputSemantics.RETROSPECTIVE_DIAGNOSTIC}:
        executed = sum(
            item.count for item in candidate_summary.execution_counts if item.state == ExecutionObservation.EXECUTED
        )
        if candidate_summary.candidate_count == 0 and candidate_summary.not_applicable_count:
            diagnostic = ComparisonEvidenceAvailability(
                ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION,
                QualityMetricState.NOT_APPLICABLE,
                QualityMetricReason.METRIC_NOT_APPLICABLE,
            )
        else:
            if executed:
                diagnostic_state = QualityMetricState.UNAVAILABLE
                diagnostic_reason = QualityMetricReason.NO_ADMITTED_DIAGNOSTIC_SIGNAL_VALUES
            elif candidate_summary.execution_unknown_count or any(
                item.state not in {ExecutionObservation.EXECUTED, ExecutionObservation.NOT_REGISTERED}
                for item in candidate_summary.execution_counts
            ):
                diagnostic_state = QualityMetricState.UNAVAILABLE
                diagnostic_reason = QualityMetricReason.EXECUTION_OBSERVATIONS_INCOMPLETE
            else:
                diagnostic_state = QualityMetricState.INSUFFICIENT_EVIDENCE
                diagnostic_reason = QualityMetricReason.ENGINE_DID_NOT_EXECUTE
            diagnostic = ComparisonEvidenceAvailability(
                ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION,
                diagnostic_state,
                diagnostic_reason,
                observed_count=0,
                executed_count=executed,
                execution_unknown_count=candidate_summary.execution_unknown_count,
            )
    else:
        diagnostic = ComparisonEvidenceAvailability(
            ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION,
            QualityMetricState.NOT_APPLICABLE,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
        )
    return (
        diagnostic,
        ComparisonEvidenceAvailability(
            ComparisonEvidenceKind.SEGMENT_REFERENCE,
            QualityMetricState.INSUFFICIENT_EVIDENCE,
            QualityMetricReason.NO_PREDECLARED_SEGMENT_POLICY,
        ),
        ComparisonEvidenceAvailability(
            ComparisonEvidenceKind.ANALYST_WORKLOAD,
            QualityMetricState.UNAVAILABLE,
            QualityMetricReason.NO_AUTHORIZED_WORKLOAD_EVIDENCE,
        ),
        ComparisonEvidenceAvailability(
            ComparisonEvidenceKind.ACTUAL_ALERT_VOLUME,
            QualityMetricState.UNAVAILABLE,
            QualityMetricReason.NO_AUTHORIZED_WORKLOAD_EVIDENCE,
        ),
        ComparisonEvidenceAvailability(
            ComparisonEvidenceKind.FRAUD_AMOUNT_CAPTURE,
            QualityMetricState.UNAVAILABLE,
            QualityMetricReason.NO_ADMITTED_AMOUNT_CURRENCY_EVIDENCE,
        ),
    )


def _identity_groups(members: tuple[CohortMember, ...]) -> set[ModelIdentity]:
    identities: set[ModelIdentity] = set()
    for member in members:
        identity = ModelIdentity.from_record(member.record)
        if identity is None:
            raise CohortMetricError("ML_COMPARISON_MODEL_IDENTITY_UNAVAILABLE")
        identities.add(identity)
    return identities


def _one_ml_identity(engine: EngineIdentity, identities: set[ModelIdentity]) -> ModelIdentity | None:
    return next(iter(identities)) if engine == _ML_ENGINE and len(identities) == 1 else None


def _prediction(member: CohortMember, engine: EngineIdentity) -> bool | None:
    risk_level = (
        member.record.rules_risk_level
        if engine == _RULES_ENGINE
        else member.record.ml_prediction_risk_level
        if engine == _ML_ENGINE
        else None
    )
    if risk_level is None:
        return None
    try:
        return is_positive_risk(risk_level)
    except ValueError as exception:
        raise CohortMetricError("COMPARISON_RISK_LEVEL_INVALID") from exception


def _validate_ml_score(member: CohortMember) -> None:
    score = member.record.ml_prediction_score
    if score is None or isinstance(score, bool) or not isinstance(score, (int, float)):
        raise CohortMetricError("ML_RANKING_SCORE_INVALID")
    numeric = float(score)
    if numeric != numeric or numeric in (float("inf"), float("-inf")) or not 0.0 <= numeric <= 1.0:
        raise CohortMetricError("ML_RANKING_SCORE_INVALID")


def _evaluation_parameters(
    cohort: CohortResult,
    pair_is_rules_ml: bool,
    includes_ml: bool,
) -> tuple[tuple[str, str], ...]:
    request = cohort.request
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
        RISK_CLASSIFICATION_POLICY if pair_is_rules_ml else "NOT_APPLICABLE",
        ML_SCORE_RANKING_POLICY if includes_ml else "NOT_APPLICABLE",
    )
    return tuple(zip(_EVALUATION_PARAMETER_KEYS, values))


def _occurrence_set_commitment(
    cohort: CohortResult,
    baseline_engine: EngineIdentity,
    candidate_engine: EngineIdentity,
    members: tuple[CohortMember, ...],
    purpose: str,
) -> str:
    return _canonical_identity_commitment({
        "purpose": purpose,
        "cohortIdentityCommitment": cohort.identity_commitment,
        "datasetSnapshotCommitment": cohort.dataset_snapshot_commitment,
        "request": cohort.request,
        "baselineEngine": baseline_engine,
        "candidateEngine": candidate_engine,
        "baselineEligibleSubsetCommitment": cohort.engine_subset_commitment(baseline_engine),
        "candidateEligibleSubsetCommitment": cohort.engine_subset_commitment(candidate_engine),
        "members": [
            {
                "recordId": member.record.evaluation_record_id,
                "occurrence": member.occurrence_commitment,
                "label": member.evaluation_label,
                "baselineOutput": _prediction(member, baseline_engine),
                "candidateOutput": _prediction(member, candidate_engine),
            }
            for member in sorted(
                members,
                key=lambda item: (item.occurrence_commitment, item.record.evaluation_record_id),
            )
        ],
    })


def _validate_top_k_values(top_k_values: tuple[int, ...]) -> tuple[int, ...]:
    if not isinstance(top_k_values, (tuple, list)):
        raise CohortMetricError("ALERT_BUDGET_VALUES_INVALID")
    values = tuple(top_k_values)
    if not values or len(values) > _MAX_TOP_K_COUNT or len(set(values)) != len(values):
        raise CohortMetricError("ALERT_BUDGET_VALUES_INVALID")
    if any(type(value) is not int or not 0 <= value <= MAX_DATASET_RECORDS for value in values):
        raise CohortMetricError("ALERT_BUDGET_K_INVALID")
    if values != tuple(sorted(values)):
        raise CohortMetricError("ALERT_BUDGET_ORDER_INVALID")
    return values
