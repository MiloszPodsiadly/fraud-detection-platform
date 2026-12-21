"""Bounded in-memory private assurance view over cohort and gate assessments."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
import math

from app.model_identity_policy import (
    validate_feature_contract_version,
    validate_model_name,
    validate_model_version,
)
from offline_evaluation.feedback_dataset_evaluation.artifact_integrity import sha256_hex
from offline_evaluation.json_contract import dumps_strict_json
from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    AssuranceReason,
    EngineIdentity,
    GateAssessment,
    GateOutcome,
    MAX_ASSESSMENT_ENGINES,
    MAX_ASSESSMENT_REASONS,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_builder import CohortStatus, ModelIdentity
from offline_evaluation.feedback_dataset_evaluation.cohort_quality import (
    CohortQualityAssessment,
    EngineQualitySummary,
    MetricDenominatorBasis,
    QualityMetricKind,
    QualityMetricResult,
    _MAX_POPULATION_DENOMINATOR,
)
from offline_evaluation.feedback_dataset_evaluation.dataset_schema import MAX_DATASET_RECORDS
from offline_evaluation.feedback_dataset_evaluation.engine_quality_gates import (
    EngineQualityGateAssessment,
    EngineQualityGateError,
    GateDimensionAssessment,
    GateFreshness,
    QualityGateAssessment,
    SyntheticCriterionApplicability,
    SyntheticMetricCriterion,
    SyntheticMetricEvidence,
    assess_engine_quality_gates,
    compare_synthetic_metric_criterion,
    validate_gate_assessment_freshness,
)


class AssuranceProvenance(str, Enum):
    AUTHORIZED_ADMITTED_EMPIRICAL = "AUTHORIZED_ADMITTED_EMPIRICAL"
    CONTROLLED_OWNER_ISSUED_ISOLATED = "CONTROLLED_OWNER_ISSUED_ISOLATED"
    SYNTHETIC_ALGORITHM_FIXTURE = "SYNTHETIC_ALGORITHM_FIXTURE"
    UNAVAILABLE = "UNAVAILABLE"


class AssuranceReportError(ValueError):
    """Raised when a composed private assessment exceeds its safe report contract."""


@dataclass(frozen=True)
class SyntheticAlgorithmCheck:
    engine: EngineIdentity
    metric: QualityMetricKind
    applicability: SyntheticCriterionApplicability
    outcome: GateOutcome
    direction: str
    threshold: float
    minimum_denominator: int
    denominator_basis: str
    numerator: int | None
    denominator: int | None
    value: float | None
    reasons: tuple[AssuranceReason, ...]

    def __post_init__(self) -> None:
        if not isinstance(self.engine, EngineIdentity) or not isinstance(self.metric, QualityMetricKind):
            raise AssuranceReportError("SYNTHETIC_CHECK_IDENTITY_INVALID")
        if not isinstance(self.applicability, SyntheticCriterionApplicability):
            raise AssuranceReportError("SYNTHETIC_CHECK_APPLICABILITY_INVALID")
        if not isinstance(self.outcome, GateOutcome) or self.outcome == GateOutcome.BLOCKED:
            raise AssuranceReportError("SYNTHETIC_CHECK_OUTCOME_INVALID")
        if (
            self.direction not in {"AT_LEAST", "AT_MOST"}
            or isinstance(self.threshold, bool)
            or not isinstance(self.threshold, (int, float))
            or not math.isfinite(float(self.threshold))
            or not 0.0 <= self.threshold <= 1.0
        ):
            raise AssuranceReportError("SYNTHETIC_CHECK_CRITERION_INVALID")
        if type(self.minimum_denominator) is not int or not 1 <= self.minimum_denominator <= MAX_DATASET_RECORDS:
            raise AssuranceReportError("SYNTHETIC_CHECK_DENOMINATOR_INVALID")
        if not isinstance(self.denominator_basis, str) or self.denominator_basis not in {
            basis.value for basis in _DENOMINATOR_BASES
        }:
            raise AssuranceReportError("SYNTHETIC_CHECK_DENOMINATOR_BASIS_INVALID")
        if self.numerator is not None and (
            type(self.numerator) is not int or not 0 <= self.numerator <= MAX_DATASET_RECORDS
        ):
            raise AssuranceReportError("SYNTHETIC_CHECK_COUNT_INVALID")
        max_denominator = (
            _MAX_POPULATION_DENOMINATOR
            if self.denominator_basis == MetricDenominatorBasis.INDEPENDENT_POPULATION.value
            else MAX_DATASET_RECORDS
        )
        if self.denominator is not None and (
            type(self.denominator) is not int or not 0 <= self.denominator <= max_denominator
        ):
            raise AssuranceReportError("SYNTHETIC_CHECK_COUNT_INVALID")
        if self.value is not None and (
            isinstance(self.value, bool)
            or not isinstance(self.value, (int, float))
            or not math.isfinite(float(self.value))
            or not 0.0 <= self.value <= 1.0
        ):
            raise AssuranceReportError("SYNTHETIC_CHECK_VALUE_INVALID")
        reasons = tuple(self.reasons)
        if len(reasons) > MAX_ASSESSMENT_REASONS or any(not isinstance(item, AssuranceReason) for item in reasons):
            raise AssuranceReportError("SYNTHETIC_CHECK_REASONS_INVALID")
        reasons = tuple(sorted(reasons, key=lambda item: item.code.value))
        object.__setattr__(self, "reasons", reasons)
        if (self.outcome == GateOutcome.PASS) != (not reasons):
            raise AssuranceReportError("SYNTHETIC_CHECK_REASON_OUTCOME_MISMATCH")
        try:
            GateAssessment(self.outcome, reasons)
        except ValueError as exception:
            raise AssuranceReportError("SYNTHETIC_CHECK_REASON_OUTCOME_MISMATCH") from exception


@dataclass(frozen=True)
class PrivateAssuranceAssessment:
    quality: CohortQualityAssessment
    gates: QualityGateAssessment
    provenance: AssuranceProvenance
    freshness: GateFreshness
    synthetic_algorithm_checks: tuple[SyntheticAlgorithmCheck, ...] = ()

    def __post_init__(self) -> None:
        if not isinstance(self.quality, CohortQualityAssessment) or not isinstance(
            self.gates, QualityGateAssessment
        ):
            raise AssuranceReportError("ASSURANCE_INPUT_INVALID")
        if not isinstance(self.provenance, AssuranceProvenance) or not isinstance(self.freshness, GateFreshness):
            raise AssuranceReportError("ASSURANCE_PROVENANCE_OR_FRESHNESS_INVALID")
        if self.provenance not in {AssuranceProvenance.UNAVAILABLE, AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE}:
            raise AssuranceReportError("ASSURANCE_PROVENANCE_UNVERIFIED")
        checks = tuple(self.synthetic_algorithm_checks)
        object.__setattr__(self, "synthetic_algorithm_checks", checks)
        if len(checks) > MAX_ASSESSMENT_ENGINES * 3 or any(
            not isinstance(item, SyntheticAlgorithmCheck) for item in checks
        ):
            raise AssuranceReportError("SYNTHETIC_CHECK_INVENTORY_INVALID")
        checks = tuple(sorted(
            checks,
            key=lambda item: (
                item.engine.canonical_order,
                item.metric.value,
                item.direction,
                item.threshold,
                item.minimum_denominator,
                item.outcome.value,
            ),
        ))
        object.__setattr__(self, "synthetic_algorithm_checks", checks)
        if checks and self.provenance != AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE:
            raise AssuranceReportError("ASSURANCE_FIXTURE_PROVENANCE_MISMATCH")
        _validate_assessment_bindings(self.quality, self.gates)
        _validate_limitations(self.quality.limitations)
        expected_freshness = validate_gate_assessment_freshness(
            self.gates,
            self.gates.context,
            self.quality.request.evaluation_as_of,
        )
        if self.freshness != expected_freshness:
            raise AssuranceReportError("ASSURANCE_FRESHNESS_MISMATCH")

    def to_payload(self) -> dict[str, object]:
        return _payload_with_commitment(self)


_DENOMINATOR_BASES = tuple(MetricDenominatorBasis)
_ALLOWED_LIMITATIONS = {
    "FEEDBACK_SELECTED_COHORT_IS_SELECTION_BIASED",
    "SOURCE_DATASET_TRUNCATED",
    "INDEPENDENT_POPULATION_DENOMINATOR_UNAVAILABLE",
    *(f"COHORT_STATUS_{state.value}" for state in CohortStatus),
}


def build_private_assurance_assessment(
    quality: CohortQualityAssessment,
    gates: QualityGateAssessment,
) -> PrivateAssuranceAssessment:
    """Compose existing calculations without asserting dataset provenance."""
    if not isinstance(quality, CohortQualityAssessment) or not isinstance(gates, QualityGateAssessment):
        raise AssuranceReportError("ASSURANCE_INPUT_INVALID")
    freshness = validate_gate_assessment_freshness(gates, gates.context, quality.request.evaluation_as_of)
    provenance = (
        AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE
        if quality.request.synthetic_fixture
        else AssuranceProvenance.UNAVAILABLE
    )
    return PrivateAssuranceAssessment(quality, gates, provenance, freshness)


def build_synthetic_assurance_fixture(
    quality: CohortQualityAssessment,
    gates: QualityGateAssessment,
    checks: tuple[SyntheticAlgorithmCheck, ...],
) -> PrivateAssuranceAssessment:
    """Mark synthetic comparator results separately from the real-data gate outcome."""
    if not isinstance(quality, CohortQualityAssessment) or not isinstance(gates, QualityGateAssessment):
        raise AssuranceReportError("ASSURANCE_INPUT_INVALID")
    fixture_checks = tuple(checks)
    if not fixture_checks:
        raise AssuranceReportError("SYNTHETIC_CHECK_INVENTORY_INVALID")
    return PrivateAssuranceAssessment(
        quality,
        gates,
        AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE,
        validate_gate_assessment_freshness(gates, gates.context, quality.request.evaluation_as_of),
        fixture_checks,
    )


def evaluate_synthetic_algorithm_check(
    evidence: SyntheticMetricEvidence,
    criterion: SyntheticMetricCriterion,
) -> SyntheticAlgorithmCheck:
    """Run Prompt 09's pure comparator and preserve its exact fixture inputs and result."""
    result = compare_synthetic_metric_criterion(evidence, criterion)
    metric = evidence.metric
    return SyntheticAlgorithmCheck(
        engine=evidence.engine,
        metric=metric.kind,
        applicability=criterion.applicability,
        outcome=result.outcome,
        direction=criterion.direction.value,
        threshold=float(criterion.threshold),
        minimum_denominator=criterion.minimum_denominator,
        denominator_basis=criterion.denominator_basis.value,
        numerator=metric.numerator,
        denominator=metric.denominator,
        value=metric.value,
        reasons=result.reasons,
    )


def serialize_private_assurance_assessment(assessment: PrivateAssuranceAssessment) -> str:
    if not isinstance(assessment, PrivateAssuranceAssessment):
        raise AssuranceReportError("ASSURANCE_INPUT_INVALID")
    payload = dumps_strict_json(assessment.to_payload(), sort_keys=True, separators=(",", ":"))
    return payload + "\n"


def format_private_assurance_text(assessment: PrivateAssuranceAssessment) -> str:
    """Render safe aggregate text from the same fixed payload as the JSON serializer."""
    if not isinstance(assessment, PrivateAssuranceAssessment):
        raise AssuranceReportError("ASSURANCE_INPUT_INVALID")
    payload = assessment.to_payload()
    context = payload["assessmentContext"]
    summary = payload["summary"]
    lines = [
        f"Source classification: {context['sourceClassification']}",
        f"As of: {context['asOf']}",
        f"Freshness: {context['freshness']}",
        f"Measured gate outcome: {summary['measuredGateOutcome']} ({summary['authority']})",
    ]
    for engine in payload["engines"]:
        lines.append(
            f"Engine {engine['engineId']}: {engine['gateOutcome']} "
            f"(registered: {engine['runtimeRegistration']})"
        )
        counts = engine["counts"]
        lines.append(
            "  Candidates/admitted/evaluated/excluded/execution-unknown: "
            f"{counts['candidateCount']}/{counts['admittedEvidenceCount']}/"
            f"{counts['evaluatedCount']}/{counts['excludedEvidenceCount']}/"
            f"{counts['executionUnknownCount']}"
        )
        for dimension in engine["dimensions"]:
            lines.append(f"  {dimension['dimension']}: {dimension['outcome']}")
            for check in dimension["checks"]:
                reason_text = ",".join(check["reasonCodes"]) or "NONE"
                lines.append(f"    {check['checkKind']}: {check['outcome']} [{reason_text}]")
    for check in payload["syntheticAlgorithmFixtureChecks"]:
        lines.append(
            f"Synthetic fixture {check['engineId']} {check['metric']}: "
            f"{check['outcome']} at {check['direction']} {check['threshold']}"
        )
    return "\n".join(lines) + "\n"


def _validate_assessment_bindings(quality: CohortQualityAssessment, gates: QualityGateAssessment) -> None:
    context = gates.context
    if (
        context.dataset_snapshot_commitment != quality.dataset_snapshot_commitment
        or context.scope_commitment != quality.scope_commitment
        or context.population_definition_commitment != quality.population_definition_commitment
        or context.cohort_identity_commitment != quality.cohort_identity_commitment
        or context.evaluation_as_of != quality.request.evaluation_as_of
        or gates.cohort_metrics != (quality.label_coverage, quality.feedback_coverage)
    ):
        raise AssuranceReportError("ASSURANCE_CONTEXT_MISMATCH")
    if tuple(
        (binding.engine, binding.eligible_subset_commitment) for binding in context.engine_models
    ) != quality.engine_subset_commitments:
        raise AssuranceReportError("ASSURANCE_ENGINE_SUBSET_MISMATCH")
    if len(gates.engines) != MAX_ASSESSMENT_ENGINES or tuple(
        result.engine for result in gates.engines
    ) != tuple(summary.engine for summary in quality.engines):
        raise AssuranceReportError("ASSURANCE_ENGINE_INVENTORY_MISMATCH")
    for summary, result in zip(quality.engines, gates.engines):
        if (
            result.model_identity != summary.model_identity
            or result.candidate_count != summary.candidate_count
            or result.executed_count != summary.actual_executed_count
            or result.execution_unknown_count != summary.execution_unknown_count
            or result.metrics != summary.metrics + (summary.sample_adequacy,)
        ):
            raise AssuranceReportError("ASSURANCE_ENGINE_EVIDENCE_MISMATCH")
    try:
        expected_gates = assess_engine_quality_gates(quality, context.comparison_assessment)
    except EngineQualityGateError as exception:
        raise AssuranceReportError("ASSURANCE_GATE_RESULT_NOT_REPRODUCIBLE") from exception
    if gates != expected_gates:
        raise AssuranceReportError("ASSURANCE_GATE_RESULT_NOT_REPRODUCIBLE")


def _validate_limitations(limitations: tuple[str, ...]) -> None:
    if len(limitations) > len(_ALLOWED_LIMITATIONS) or any(
        not isinstance(value, str) or value not in _ALLOWED_LIMITATIONS for value in limitations
    ) or limitations != tuple(sorted(set(limitations))):
        raise AssuranceReportError("ASSURANCE_LIMITATIONS_INVALID")


def _engine_payload(
    summary: EngineQualitySummary,
    assessment: EngineQualityGateAssessment,
) -> dict[str, object]:
    excluded_count = sum(item.count for item in summary.exclusions)
    return {
        "engineId": assessment.engine.engine_id,
        "engineType": assessment.engine.engine_type,
        "outputSemantics": summary.output_semantics.value,
        "runtimeRegistration": "NOT_ASSESSED",
        "eligibleSubsetCommitment": summary.eligible_subset_commitment,
        "modelIdentity": _model_identity_payload(assessment.model_identity),
        "counts": {
            "candidateCount": assessment.candidate_count,
            "matureLabelCount": summary.mature_label_count,
            "admittedEvidenceCount": summary.complete_admitted_evidence_count,
            "evaluatedCount": summary.evaluated_count,
            "excludedEvidenceCount": excluded_count,
            "executionUnknownCount": assessment.execution_unknown_count,
            "actualExecutedCount": assessment.executed_count,
        },
        "executionCounts": [
            {"state": state.value, "count": count}
            for state, count in sorted(summary.execution_counts, key=lambda item: item[0].value)
        ],
        "exclusionReasons": [
            {"reason": item.reason.value, "count": item.count}
            for item in sorted(summary.exclusions, key=lambda item: item.reason.value)
        ],
        "metrics": [_metric_payload(item) for item in assessment.metrics],
        "comparisonMetrics": [_metric_payload(item) for item in assessment.comparison_metrics],
        "gateOutcome": assessment.gate.outcome.value,
        "dimensions": [_dimension_payload(item) for item in assessment.dimensions],
    }


def _metric_payload(metric: QualityMetricResult) -> dict[str, object]:
    return {
        "metric": metric.kind.value,
        "state": metric.state.value,
        "numerator": metric.numerator,
        "denominator": metric.denominator,
        "denominatorBasis": metric.denominator_basis.value if metric.denominator_basis is not None else None,
        "value": metric.value,
        "reason": metric.reason.value if metric.reason is not None else None,
    }


def _dimension_payload(dimension: GateDimensionAssessment) -> dict[str, object]:
    return {
        "dimension": dimension.dimension.value,
        "outcome": dimension.gate.outcome.value,
        "checks": [
            {
                "checkKind": check.check.value,
                "outcome": check.assessment.outcome.value,
                "applicability": "REQUIRED",
                "reasonCodes": [reason.code.value for reason in check.assessment.reasons],
            }
            for check in dimension.checks
        ],
    }


def _model_identity_payload(identity: ModelIdentity | None) -> dict[str, str] | None:
    if identity is None:
        return None
    try:
        validate_model_name(identity.model_name)
        validate_model_version(identity.model_version)
        validate_feature_contract_version(identity.feature_contract_version)
    except ValueError as exception:
        raise AssuranceReportError("ASSURANCE_MODEL_IDENTITY_INVALID") from exception
    return {
        "modelName": identity.model_name,
        "modelVersion": identity.model_version,
        "featureContractVersion": identity.feature_contract_version,
        "artifactSha256": identity.artifact_sha256,
    }


def _comparison_payload(comparison) -> dict[str, object] | None:
    if comparison is None:
        return None
    return {
        "cohortIdentityCommitment": comparison.cohort_identity_commitment,
        "state": comparison.comparison_state.value,
        "reason": comparison.comparison_reason.value if comparison.comparison_reason is not None else None,
        "baselineEngineId": comparison.baseline_engine.engine_id,
        "candidateEngineId": comparison.candidate_engine.engine_id,
        "comparedCount": comparison.compared_count,
        "commonCohortCommitment": comparison.common_cohort_commitment,
        "measuredOutputCohortCommitment": comparison.measured_output_cohort_commitment,
        "baselineModelIdentity": _model_identity_payload(comparison.baseline_model_identity),
        "candidateModelIdentity": _model_identity_payload(comparison.candidate_model_identity),
    }


def _synthetic_check_payload(check: SyntheticAlgorithmCheck) -> dict[str, object]:
    return {
        "engineId": check.engine.engine_id,
        "metric": check.metric.value,
        "applicability": check.applicability.value,
        "outcome": check.outcome.value,
        "direction": check.direction,
        "threshold": check.threshold,
        "minimumDenominator": check.minimum_denominator,
        "denominatorBasis": check.denominator_basis,
        "numerator": check.numerator,
        "denominator": check.denominator,
        "value": check.value,
        "reasonCodes": [reason.code.value for reason in check.reasons],
    }


def _outstanding_prerequisites(assessment: QualityGateAssessment) -> list[str]:
    return sorted({
        reason.code.value
        for engine in assessment.engines
        for dimension in engine.dimensions
        for check in dimension.checks
        for reason in check.assessment.reasons
        if check.assessment.outcome in {
            GateOutcome.FAIL,
            GateOutcome.BLOCKED,
            GateOutcome.INSUFFICIENT_EVIDENCE,
        }
    })


def _payload_with_commitment(assessment: PrivateAssuranceAssessment) -> dict[str, object]:
    payload = _assessment_payload_without_commitment(assessment)
    canonical = dumps_strict_json(payload, sort_keys=True, separators=(",", ":"))
    return {"assessmentCommitment": sha256_hex(canonical.encode("utf-8")), **payload}


def _assessment_payload_without_commitment(assessment: PrivateAssuranceAssessment) -> dict[str, object]:
    quality = assessment.quality
    gates = assessment.gates
    context = gates.context
    return {
        "schemaVersion": "PRIVATE_ENGINE_ASSURANCE_V1",
        "assessmentContext": {
            "datasetSnapshotCommitment": context.dataset_snapshot_commitment,
            "scopeCommitment": context.scope_commitment,
            "populationDefinitionCommitment": context.population_definition_commitment,
            "cohortIdentityCommitment": context.cohort_identity_commitment,
            "purpose": quality.purpose.value,
            "cohortStatus": quality.cohort_status.value,
            "asOf": context.evaluation_as_of.isoformat(),
            "sourceTruncated": quality.source_truncated,
            "feedbackSelectionBiased": quality.feedback_selection_biased,
            "cohortPolicyCommitments": {key: value for key, value in context.cohort_policy_commitments},
            "gatePolicyIdentity": context.gate_policy_identity,
            "evaluatorConfigurationIdentity": context.evaluator_configuration_identity,
            "ownerAuthorityIdentity": context.owner_authority_identity,
            "authoritativeExpiresAt": (
                context.authoritative_expires_at.isoformat() if context.authoritative_expires_at is not None else None
            ),
            "freshness": assessment.freshness.value,
            "sourceClassification": assessment.provenance.value,
        },
        "summary": {
            "measuredGateOutcome": gates.gate.outcome.value,
            "authority": "NON_AUTHORITATIVE",
            "outstandingPrerequisiteCodes": _outstanding_prerequisites(gates),
        },
        "cohort": {
            "candidatesRead": quality.candidates_read,
            "memberCount": quality.cohort_member_count,
            "matureLabelCount": quality.mature_label_count,
            "populationDenominator": quality.population_denominator,
            "populationDenominatorReason": (
                quality.population_denominator_reason.value
                if quality.population_denominator_reason is not None
                else None
            ),
            "excludedUnresolvedCount": quality.excluded_unresolved_count,
            "excludedGovernanceReviewCount": quality.excluded_governance_review_count,
            "skippedMissingSourceCount": quality.skipped_missing_source_count,
            "skippedInvalidSourceCount": quality.skipped_invalid_source_count,
        },
        "cohortMetrics": [_metric_payload(quality.label_coverage), _metric_payload(quality.feedback_coverage)],
        "limitations": list(quality.limitations),
        "pairedComparison": _comparison_payload(context.comparison_assessment),
        "engines": [
            _engine_payload(summary, result)
            for summary, result in zip(quality.engines, gates.engines)
        ],
        "syntheticAlgorithmFixtureChecks": [
            _synthetic_check_payload(check) for check in assessment.synthetic_algorithm_checks
        ],
    }
