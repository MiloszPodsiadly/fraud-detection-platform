"""Synthetic-only tests for bounded admitted cohort quality metrics."""

from dataclasses import replace
from copy import copy
from datetime import datetime, timedelta, timezone
import math
import unittest

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    CoverageAssessment,
    CoverageCompleteness,
    CoverageFreshness,
    EvidenceObservation,
    EvidenceOwner,
    EvidenceState,
    EvidenceSubject,
    EvidenceTimeBasis,
    ExecutionObservation,
    AssuranceReason,
    GateAssessment,
    GateOutcome,
    RetentionPolicyState,
    ReasonCode,
    canonical_engine_identities,
)
from offline_evaluation.feedback_dataset_evaluation.artifact_integrity import sha256_hex
from offline_evaluation.feedback_dataset_evaluation.cohort_builder import (
    CohortBuilder,
    CohortLabelObservation,
    CohortLabelState,
    CohortOwnerContext,
    CohortPurpose,
    CohortRequest,
    CohortStatus,
    ControlledPopulationDenominatorFixture,
    EngineExecutionEvidence,
    EngineEvidenceBinding,
    ExecutionObservationCount,
    ModelIdentity,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_comparison import (
    ComparisonEvidenceKind,
    build_cohort_comparison_assessment,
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
    build_cohort_quality_assessment,
)
from offline_evaluation.feedback_dataset_evaluation.assurance_report import (
    AssuranceProvenance,
    AssuranceReportError,
    build_private_assurance_assessment,
    build_synthetic_assurance_fixture,
    evaluate_synthetic_algorithm_check,
    format_private_assurance_text,
    serialize_private_assurance_assessment,
)
from offline_evaluation.feedback_dataset_evaluation.dataset_reader import read_feedback_dataset_jsonl
from offline_evaluation.feedback_dataset_evaluation.models import DatasetSourceOrigin
from offline_evaluation.feedback_dataset_evaluation.evidence_eligibility import (
    CoverageWindowRequirement,
    EvidenceUse,
)
from offline_evaluation.json_contract import dumps_strict_json, loads_strict_json
from offline_evaluation.feedback_dataset_evaluation.engine_quality_gates import (
    CriterionDirection,
    EngineQualityGateError,
    GateCheckAssessment,
    GateCheckKind,
    GateDimension,
    GateDimensionAssessment,
    GateFreshness,
    GateAssessmentMode,
    SyntheticCriterionApplicability,
    SyntheticMetricCriterion,
    SyntheticMetricEvidence,
    _aggregate_gates,
    assess_engine_quality_gates,
    compare_synthetic_metric_criterion,
    validate_gate_assessment_freshness,
)

try:
    from feedback_dataset_fixtures import jsonl, jsonl_file, record
except ModuleNotFoundError:
    from offline_evaluation.feedback_dataset_evaluation.feedback_dataset_fixtures import jsonl, jsonl_file, record


UTC = timezone.utc
FEEDBACK_FROM = datetime(2026, 6, 1, tzinfo=UTC)
FEEDBACK_TO = datetime(2026, 6, 9, 23, 59, 59, tzinfo=UTC)
EVENT_AT = datetime(2026, 6, 3, 11, 58, tzinfo=UTC)
DECISION_AT = datetime(2026, 6, 3, 11, 59, tzinfo=UTC)
PUBLISHED_AT = datetime(2026, 6, 3, 12, 1, tzinfo=UTC)
EVIDENCE_CUTOFF = datetime(2026, 6, 15, tzinfo=UTC)
LABEL_AS_OF = datetime(2026, 6, 15, tzinfo=UTC)
MATURITY_CUTOFF = datetime(2026, 6, 10, tzinfo=UTC)
EVALUATION_AS_OF = datetime(2026, 6, 16, tzinfo=UTC)
SCOPE = "a" * 64
POPULATION = "b" * 64
INCLUSION_POLICY = "c" * 64
LABEL_POLICY = "d" * 64
LABEL_MATURITY_POLICY = "e" * 64
SOURCE_BINDING = "f" * 64
EVIDENCE_IDENTITY = "1" * 64
EPOCH = "2" * 64
SOURCE_KEY = "3" * 64
LABEL_AUTHORITY = "4" * 64
SYNTHETIC_GATE_POLICY = "9" * 64
MODEL_NAME = "quality-fixture-model"
MODEL_VERSION = "model-1"
FEATURE_VERSION = "features-1"
MODEL_ARTIFACT = "5" * 64
ENGINES = canonical_engine_identities()
RULES_ENGINE = ENGINES[0]
ML_ENGINE = ENGINES[1]
GRAPH_ENGINE = ENGINES[5]


def commitment(value: int) -> str:
    return f"{value:064x}"


def build_dataset(
    rows,
    *,
    truncated=False,
    source_origin=DatasetSourceOrigin.SYNTHETIC_FIXTURE,
):
    overrides = {"truncated": True, "rawRowsRead": len(rows) + 1} if truncated else None
    payload = jsonl(*rows, metadata_overrides=overrides)
    with jsonl_file(payload) as path:
        return read_feedback_dataset_jsonl(path, source_origin=source_origin)


def cohort_request(dataset, purpose=CohortPurpose.ENGINE_EVALUATION, *, synthetic_fixture=True):
    return CohortRequest(
        scope_commitment=SCOPE,
        population_definition_commitment=POPULATION,
        snapshot_commitment=dataset.source_sha256,
        inclusion_policy_commitment=INCLUSION_POLICY,
        feedback_from_inclusive=FEEDBACK_FROM,
        feedback_to_inclusive=FEEDBACK_TO,
        event_from_inclusive=EVENT_AT,
        event_to_inclusive=EVENT_AT,
        decision_from_inclusive=DECISION_AT,
        decision_to_inclusive=DECISION_AT,
        label_as_of=LABEL_AS_OF,
        evidence_cutoff=EVIDENCE_CUTOFF,
        evaluation_as_of=EVALUATION_AS_OF,
        purpose=purpose,
        synthetic_fixture=synthetic_fixture,
        label_policy_commitment=LABEL_POLICY if purpose == CohortPurpose.ENGINE_EVALUATION else None,
        label_maturity_cutoff=MATURITY_CUTOFF if purpose == CohortPurpose.ENGINE_EVALUATION else None,
        label_maturity_policy_commitment=LABEL_MATURITY_POLICY if purpose == CohortPurpose.ENGINE_EVALUATION else None,
    )


def ml_row(index, actual_positive, predicted_positive):
    return record(
        evaluationRecordId=f"eval_{index:032x}",
        transactionReference=f"txnref_{index:032x}",
        feedbackLabel="CONFIRMED_FRAUD" if actual_positive else "CONFIRMED_LEGITIMATE",
        evaluationLabel="POSITIVE_FRAUD" if actual_positive else "NEGATIVE_LEGITIMATE",
        mlModelName=MODEL_NAME,
        mlModelVersion=MODEL_VERSION,
        mlFeatureContractVersion=FEATURE_VERSION,
        mlModelArtifactSha256=MODEL_ARTIFACT,
        mlPredictionScore=0.9 if predicted_positive else 0.1,
        mlPredictionRiskLevel="HIGH" if predicted_positive else "LOW",
    )


def exact_binding(row, occurrence, *, engine=ML_ENGINE, owner=None, execution_owner=None, execution=None):
    time_basis = (
        EvidenceTimeBasis.RETROSPECTIVE
        if engine == GRAPH_ENGINE
        else EvidenceTimeBasis.SCORING_TIME
    )
    effective_at = DECISION_AT + (timedelta(hours=1) if time_basis == EvidenceTimeBasis.RETROSPECTIVE else timedelta(0))
    observed_at = effective_at
    committed_at = effective_at + timedelta(minutes=1)
    owner_was_supplied = owner is not None
    if owner is None:
        owner = (
            EvidenceOwner.FRAUD_SCORING_SERVICE
            if engine in ENGINES[:2]
            else EvidenceOwner.FEATURE_ENRICHER_SERVICE
        )
    subject = EvidenceSubject(
        engine=engine,
        owner=owner,
        occurrence_commitment=occurrence,
        scope_commitment=SCOPE,
        time_basis=time_basis,
        source_binding_commitment=SOURCE_BINDING,
        evidence_identity_commitment=EVIDENCE_IDENTITY,
        coverage_population_commitment=POPULATION,
        source_epoch_commitment=EPOCH,
        source_key_commitment=SOURCE_KEY,
        effective_at=effective_at,
        observed_at=observed_at,
        committed_at=committed_at,
    )
    observation = EvidenceObservation(subject, EvidenceState.PRESENT)
    coverage = CoverageAssessment(
        engine=engine,
        scope_commitment=SCOPE,
        population_commitment=POPULATION,
        source_epoch_commitment=EPOCH,
        source_key_commitment=SOURCE_KEY,
        cutoff=EVIDENCE_CUTOFF,
        row_count=1,
        completeness=CoverageCompleteness.COMPLETE,
        freshness=CoverageFreshness.FRESH,
        occurrence_commitment=occurrence,
        retention_policy_state=RetentionPolicyState.APPROVED,
        retention_policy_commitment="6" * 64,
        owner=owner,
        window_start=FEEDBACK_FROM,
        cutoff_inclusive=True,
        published_at=EVIDENCE_CUTOFF,
        coverage_policy_commitment="7" * 64,
    )
    model_identity = (
        ModelIdentity(
            row["mlModelName"],
            row["mlModelVersion"],
            row["mlFeatureContractVersion"],
            row["mlModelArtifactSha256"],
        )
        if engine == ML_ENGINE and all(
            row.get(field) is not None
            for field in (
                "mlModelName",
                "mlModelVersion",
                "mlFeatureContractVersion",
                "mlModelArtifactSha256",
            )
        )
        else None
    )
    coverage_requirement = CoverageWindowRequirement(
        engine=engine,
        owner=owner,
        scope_commitment=SCOPE,
        occurrence_commitment=occurrence,
        policy_commitment="7" * 64,
        start=effective_at,
        end=observed_at,
        end_inclusive=True,
    )
    execution_evidence = None
    if execution is not None:
        if execution_owner is None:
            execution_owner = owner if owner_was_supplied else (
                EvidenceOwner.FRAUD_SCORING_SERVICE if engine in ENGINES[:4] else None
            )
        if execution_owner is not None:
            execution_identity = commitment(7002)
            execution_subject = EvidenceSubject(
                engine=engine,
                owner=execution_owner,
                occurrence_commitment=occurrence,
                scope_commitment=SCOPE,
                time_basis=EvidenceTimeBasis.SCORING_TIME,
                source_binding_commitment=SOURCE_BINDING,
                evidence_identity_commitment=execution_identity,
                coverage_population_commitment=POPULATION,
                source_epoch_commitment=EPOCH,
                source_key_commitment=SOURCE_KEY,
                effective_at=DECISION_AT,
                observed_at=DECISION_AT,
                committed_at=DECISION_AT + timedelta(minutes=1),
            )
            execution_coverage = CoverageAssessment(
                engine=engine,
                scope_commitment=SCOPE,
                population_commitment=POPULATION,
                source_epoch_commitment=EPOCH,
                source_key_commitment=SOURCE_KEY,
                cutoff=EVIDENCE_CUTOFF,
                row_count=1,
                completeness=CoverageCompleteness.COMPLETE,
                freshness=CoverageFreshness.FRESH,
                occurrence_commitment=occurrence,
                retention_policy_state=RetentionPolicyState.APPROVED,
                retention_policy_commitment=commitment(7003),
                owner=execution_owner,
                window_start=FEEDBACK_FROM,
                cutoff_inclusive=True,
                published_at=EVIDENCE_CUTOFF,
                coverage_policy_commitment=commitment(7004),
            )
            execution_evidence = EngineExecutionEvidence(
                execution=execution,
                owner=execution_owner,
                observation=EvidenceObservation(execution_subject, EvidenceState.PRESENT),
                coverage=execution_coverage,
                source_binding_commitment=SOURCE_BINDING,
                evidence_identity_commitment=execution_identity,
                coverage_requirement=CoverageWindowRequirement(
                    engine=engine,
                    owner=execution_owner,
                    scope_commitment=SCOPE,
                    occurrence_commitment=occurrence,
                    policy_commitment=execution_coverage.coverage_policy_commitment,
                    start=DECISION_AT,
                    end=DECISION_AT,
                    end_inclusive=True,
                ),
            )
    return EngineEvidenceBinding(
        engine=engine,
        owner=owner,
        observation=observation,
        coverage=coverage,
        source_binding_commitment=SOURCE_BINDING,
        evidence_identity_commitment=EVIDENCE_IDENTITY,
        use=(EvidenceUse.RETROSPECTIVE_DIAGNOSTIC if engine == GRAPH_ENGINE else EvidenceUse.SCORING_TIME_COMPARISON),
        model_identity=model_identity,
        execution=execution,
        coverage_requirement=coverage_requirement,
        execution_evidence=execution_evidence,
    )


def owner_context(row, occurrence, *, binding=None, actual_positive=True, graph_label=False):
    label = None
    if not graph_label:
        label = CohortLabelObservation(
            state=(CohortLabelState.CONFIRMED_FRAUD if actual_positive else CohortLabelState.CONFIRMED_LEGITIMATE),
            owner=EvidenceOwner.ALERT_SERVICE,
            scope_commitment=SCOPE,
            occurrence_commitment=occurrence,
            label_commitment=commitment(20 if actual_positive else 21),
            authority_commitment=LABEL_AUTHORITY,
            policy_commitment=LABEL_POLICY,
            available_at=datetime(2026, 6, 4, tzinfo=UTC),
            committed_at=datetime(2026, 6, 4, 0, 1, tzinfo=UTC),
        )
    return CohortOwnerContext(
        evaluation_record_id=row["evaluationRecordId"],
        scope_commitment=SCOPE,
        occurrence_commitment=occurrence,
        source_binding_commitment=SOURCE_BINDING,
        occurrence_published_at=PUBLISHED_AT,
        label=label,
        engine_evidence=() if binding is None else (binding,),
    )


def build_quality_case(outcomes, *, executions=None, purpose=CohortPurpose.ENGINE_EVALUATION, truncated=False):
    executions = executions or [None] * len(outcomes)
    rows = []
    contexts = []
    for index, (actual_positive, predicted_positive) in enumerate(outcomes, start=1):
        row = (
            record(
                evaluationRecordId=f"eval_{index:032x}",
                transactionReference=f"txnref_{index:032x}",
                feedbackLabel="CONFIRMED_FRAUD" if actual_positive else "CONFIRMED_LEGITIMATE",
                evaluationLabel="POSITIVE_FRAUD" if actual_positive else "NEGATIVE_LEGITIMATE",
            )
            if predicted_positive is None
            else ml_row(index, actual_positive, predicted_positive)
        )
        rows.append(row)
    dataset = build_dataset(rows, truncated=truncated)
    for index, (row, (actual_positive, predicted_positive), execution) in enumerate(
        zip(rows, outcomes, executions),
        start=1,
    ):
        occurrence = commitment(1000 + index)
        binding = (
            exact_binding(row, occurrence, execution=execution)
            if predicted_positive is not None
            else None
        )
        contexts.append(owner_context(row, occurrence, binding=binding, actual_positive=actual_positive))
    result = CohortBuilder.build(dataset, cohort_request(dataset, purpose), tuple(contexts))
    return dataset, result


def metric(engine_summary, kind):
    return next(item for item in engine_summary.metrics if item.kind == kind)


class CohortQualityMetricsTest(unittest.TestCase):
    def testWrongOwnerCannotInflateExecutionCoverage(self):
        row = ml_row(7001, True, True)
        dataset = build_dataset([row])
        occurrence = commitment(7001)
        binding = exact_binding(
            row,
            occurrence,
            owner=EvidenceOwner.OFFLINE_EVALUATOR,
            execution=ExecutionObservation.EXECUTED,
        )
        cohort = CohortBuilder.build(
            dataset,
            cohort_request(dataset),
            (owner_context(row, occurrence, binding=binding),),
        )

        model = build_cohort_quality_assessment(cohort).engines[ML_ENGINE.canonical_order]
        execution_coverage = metric(model, QualityMetricKind.EXECUTION_COVERAGE)

        self.assertEqual(0, model.actual_executed_count)
        self.assertEqual(((ExecutionObservation.INVALID, 1),), model.execution_counts)
        self.assertEqual(0, model.execution_unknown_count)
        self.assertEqual(QualityMetricState.UNAVAILABLE, execution_coverage.state)
        self.assertIsNone(execution_coverage.value)

    def testUnverifiedNotRegisteredDoesNotEstablishKnownExecutionCoverage(self):
        row = ml_row(7002, True, True)
        dataset = build_dataset([row])
        occurrence = commitment(7002)
        binding = exact_binding(row, occurrence, execution=ExecutionObservation.NOT_REGISTERED)
        binding = replace(binding, execution_evidence=None)
        cohort = CohortBuilder.build(
            dataset,
            cohort_request(dataset),
            (owner_context(row, occurrence, binding=binding),),
        )

        model = build_cohort_quality_assessment(cohort).engines[ML_ENGINE.canonical_order]
        execution_coverage = metric(model, QualityMetricKind.EXECUTION_COVERAGE)

        self.assertEqual(0, model.actual_executed_count)
        self.assertEqual(((ExecutionObservation.INVALID, 1),), model.execution_counts)
        self.assertEqual(0, model.execution_unknown_count)
        self.assertEqual(QualityMetricState.UNAVAILABLE, execution_coverage.state)
        self.assertIsNone(execution_coverage.value)

    def testKnownConfusionMatrixUsesExactMatureLabelsAndKeepsFprSampleConditional(self):
        outcomes = [(True, True)] * 8 + [(True, False)] * 2 + [(False, True)] * 2 + [(False, False)] * 18
        dataset, cohort = build_quality_case(
            outcomes,
            executions=[ExecutionObservation.EXECUTED] * len(outcomes),
        )

        assessment = build_cohort_quality_assessment(cohort)

        self.assertEqual(dataset.source_sha256, assessment.dataset_snapshot_commitment)
        self.assertEqual(CohortStatus.ELIGIBLE_SAMPLE, assessment.cohort_status)
        self.assertTrue(assessment.feedback_selection_biased)
        self.assertEqual(30, assessment.label_coverage.numerator)
        self.assertEqual(30, assessment.label_coverage.denominator)
        self.assertEqual(1.0, assessment.label_coverage.value)
        self.assertEqual(QualityMetricState.UNAVAILABLE, assessment.feedback_coverage.state)
        self.assertEqual(QualityMetricReason.UNKNOWN_POPULATION_DENOMINATOR, assessment.feedback_coverage.reason)
        self.assertEqual(tuple(item.engine for item in assessment.engines), ENGINES)
        model = assessment.engines[ML_ENGINE.canonical_order]
        self.assertEqual(EngineOutputSemantics.EXACT_ML_PREDICTION, model.output_semantics)
        self.assertEqual((8, 2, 18, 2), (
            model.confusion_matrix.true_positive,
            model.confusion_matrix.false_positive,
            model.confusion_matrix.true_negative,
            model.confusion_matrix.false_negative,
        ))
        self.assertEqual(30, model.evaluated_count)
        self.assertEqual(RISK_POLICY, model.classification_policy)
        self.assertEqual(0.8, metric(model, QualityMetricKind.PRECISION).value)
        self.assertEqual(0.8, metric(model, QualityMetricKind.RECALL).value)
        sample_fpr = metric(model, QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE)
        self.assertEqual(2, sample_fpr.numerator)
        self.assertEqual(20, sample_fpr.denominator)
        self.assertEqual(MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT, sample_fpr.denominator_basis)
        self.assertEqual(0.1, sample_fpr.value)
        self.assertEqual(30, model.actual_executed_count)
        self.assertEqual(
            QualityMetricState.UNAVAILABLE,
            metric(model, QualityMetricKind.POPULATION_FALSE_POSITIVE_RATE).state,
        )
        self.assertEqual(
            QualityMetricReason.SCORE_IS_RANKING_ONLY,
            metric(model, QualityMetricKind.CALIBRATION_ERROR).reason,
        )
        self.assertEqual(QualityMetricState.INSUFFICIENT_EVIDENCE, model.sample_adequacy.state)
        self.assertEqual(
            QualityMetricReason.NO_APPROVED_SAMPLE_ADEQUACY_POLICY,
            model.sample_adequacy.reason,
        )
        self.assertEqual(1.0, metric(model, QualityMetricKind.EXECUTION_COVERAGE).value)
        self.assertEqual(
            QualityMetricReason.EXACT_CLASSIFIER_OUTPUT_UNAVAILABLE,
            metric(assessment.engines[RULES_ENGINE.canonical_order], QualityMetricKind.PRECISION).reason,
        )
        velocity = assessment.engines[2]
        self.assertEqual(QualityMetricState.NOT_APPLICABLE, metric(velocity, QualityMetricKind.PRECISION).state)
        self.assertEqual(
            QualityMetricState.UNAVAILABLE,
            metric(velocity, QualityMetricKind.DIAGNOSTIC_SIGNAL_COUNT).state,
        )
        self.assertTrue(
            all(
                summary.sample_adequacy.state == QualityMetricState.INSUFFICIENT_EVIDENCE
                for summary in assessment.engines
            )
        )

    def testZeroPredictedPositivesAndNoEligibleNegativesHaveUndefinedRates(self):
        _, cohort = build_quality_case(
            [(True, False), (True, False)],
            executions=[ExecutionObservation.EXECUTED, ExecutionObservation.EXECUTED],
        )

        assessment = build_cohort_quality_assessment(cohort)

        model = assessment.engines[ML_ENGINE.canonical_order]
        precision = metric(model, QualityMetricKind.PRECISION)
        recall = metric(model, QualityMetricKind.RECALL)
        fpr = metric(model, QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE)
        self.assertEqual(QualityMetricState.UNAVAILABLE, precision.state)
        self.assertEqual(QualityMetricReason.NO_PREDICTED_POSITIVES, precision.reason)
        self.assertIsNone(precision.value)
        self.assertEqual((0, 2), (recall.numerator, recall.denominator))
        self.assertEqual(0.0, recall.value)
        self.assertEqual(QualityMetricState.UNAVAILABLE, fpr.state)
        self.assertEqual(QualityMetricReason.NO_ACTUAL_NEGATIVES, fpr.reason)
        self.assertIsNone(fpr.value)

    def testMissingPredictionDoesNotBecomeAConfusionMatrixNegativeAndExecutionNeedsEvidence(self):
        outcomes = [(True, True), (False, False), (True, None)]
        executions = [
            ExecutionObservation.EXECUTED,
            ExecutionObservation.NOT_REGISTERED,
            None,
        ]
        _, cohort = build_quality_case(outcomes, executions=executions)

        assessment = build_cohort_quality_assessment(cohort)

        model = assessment.engines[ML_ENGINE.canonical_order]
        self.assertEqual(3, model.mature_label_count)
        self.assertEqual(1, model.complete_admitted_evidence_count)
        self.assertEqual(1, model.evaluated_count)
        self.assertEqual((1, 0, 0, 0), (
            model.confusion_matrix.true_positive,
            model.confusion_matrix.false_positive,
            model.confusion_matrix.true_negative,
            model.confusion_matrix.false_negative,
        ))
        self.assertEqual(
            ((ExecutionObservation.EXECUTED, 1), (ExecutionObservation.NOT_REGISTERED, 1)),
            model.execution_counts,
        )
        self.assertEqual(1, model.execution_unknown_count)
        self.assertEqual(
            {ReasonCode.EVIDENCE_ABSENT: 1, ReasonCode.EVIDENCE_CONFLICTING: 1},
            {item.reason: item.count for item in model.exclusions},
        )
        self.assertEqual(
            QualityMetricReason.EXECUTION_OBSERVATIONS_INCOMPLETE,
            metric(model, QualityMetricKind.EXECUTION_COVERAGE).reason,
        )
        self.assertEqual(ReasonCode.EVIDENCE_ABSENT, model.exclusions[0].reason)
        self.assertEqual(
            QualityMetricReason.FALLBACK_EVENTS_UNOBSERVED,
            metric(model, QualityMetricKind.FALLBACK_RATE).reason,
        )
        self.assertEqual(
            QualityMetricReason.ABSTENTION_EVENTS_UNOBSERVED,
            metric(model, QualityMetricKind.ABSTENTION_RATE).reason,
        )

    def testNotRegisteredPresentMlCannotEnterConfusionMatrix(self):
        _, cohort = build_quality_case(
            [(True, True)],
            executions=[ExecutionObservation.NOT_REGISTERED],
        )

        assessment = build_cohort_quality_assessment(cohort)

        model = assessment.engines[ML_ENGINE.canonical_order]
        self.assertEqual(1, model.mature_label_count)
        self.assertEqual(0, model.complete_admitted_evidence_count)
        self.assertEqual(0, model.evaluated_count)
        self.assertIsNone(model.confusion_matrix)
        self.assertEqual(0, model.actual_executed_count)
        self.assertEqual(
            ((ExecutionObservation.NOT_REGISTERED, 1),),
            model.execution_counts,
        )
        self.assertEqual(ReasonCode.EVIDENCE_CONFLICTING, model.exclusions[0].reason)
        execution_coverage = metric(model, QualityMetricKind.EXECUTION_COVERAGE)
        self.assertEqual(QualityMetricState.APPLICABLE, execution_coverage.state)
        self.assertEqual((0, 1, 0.0), (
            execution_coverage.numerator,
            execution_coverage.denominator,
            execution_coverage.value,
        ))

    def testVerifiedExecutionWithMissingPredictionRemainsCounted(self):
        row = record(
            evaluationRecordId="eval_00000000000000000000000000007003",
            transactionReference="txnref_00000000000000000000000000007003",
        )
        dataset = build_dataset([row])
        occurrence = commitment(7003)
        binding = exact_binding(row, occurrence, execution=ExecutionObservation.EXECUTED)
        cohort = CohortBuilder.build(
            dataset,
            cohort_request(dataset),
            (owner_context(row, occurrence, binding=binding),),
        )

        model = build_cohort_quality_assessment(cohort).engines[ML_ENGINE.canonical_order]
        execution_coverage = metric(model, QualityMetricKind.EXECUTION_COVERAGE)

        self.assertEqual(1, model.actual_executed_count)
        self.assertEqual(0, model.evaluated_count)
        self.assertIsNone(model.confusion_matrix)
        self.assertEqual(QualityMetricState.APPLICABLE, execution_coverage.state)
        self.assertEqual(1.0, execution_coverage.value)

    def testCohortConstructorRejectsEligibleEvidenceWithoutExecutedObservation(self):
        _, cohort = build_quality_case(
            [(True, True)],
            executions=[ExecutionObservation.EXECUTED],
        )
        summaries = list(cohort.engine_summaries)
        model = summaries[ML_ENGINE.canonical_order]
        summaries[ML_ENGINE.canonical_order] = replace(
            model,
            execution_counts=(ExecutionObservationCount(ExecutionObservation.NOT_REGISTERED, 1),),
        )

        with self.assertRaisesRegex(ValueError, "COHORT_ENGINE_SUMMARY_SOURCE_MISMATCH"):
            replace(cohort, engine_summaries=tuple(summaries))

    def testUncertainExecutionStatesDoNotProduceNumericCoverage(self):
        for execution in (
            ExecutionObservation.PENDING,
            ExecutionObservation.UNAVAILABLE,
            ExecutionObservation.CONFLICTING,
            ExecutionObservation.INVALID,
        ):
            _, cohort = build_quality_case([(True, True)], executions=[execution])
            model = build_cohort_quality_assessment(cohort).engines[ML_ENGINE.canonical_order]

            execution_coverage = metric(model, QualityMetricKind.EXECUTION_COVERAGE)
            self.assertEqual(QualityMetricState.UNAVAILABLE, execution_coverage.state)
            self.assertIsNone(execution_coverage.value)
            self.assertEqual(
                QualityMetricReason.EXECUTION_OBSERVATIONS_INCOMPLETE,
                execution_coverage.reason,
            )

    def testDifferentExactModelIdentitiesAreNotPooledIntoOneMetric(self):
        first = ml_row(1, True, True)
        second = ml_row(2, False, False)
        second["mlModelVersion"] = "model-2"
        dataset = build_dataset([first, second])
        contexts = []
        for index, row in enumerate((first, second), start=1):
            occurrence = commitment(1500 + index)
            contexts.append(owner_context(
                row,
                occurrence,
                binding=exact_binding(row, occurrence, execution=ExecutionObservation.EXECUTED),
                actual_positive=index == 1,
            ))
        cohort = CohortBuilder.build(dataset, cohort_request(dataset), tuple(contexts))

        assessment = build_cohort_quality_assessment(cohort)

        model = assessment.engines[ML_ENGINE.canonical_order]
        self.assertEqual(2, model.complete_admitted_evidence_count)
        self.assertEqual(2, model.model_identity_group_count)
        self.assertIsNone(model.model_identity)
        self.assertIsNone(model.confusion_matrix)
        self.assertEqual(0, model.evaluated_count)
        self.assertEqual(
            QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS,
            metric(model, QualityMetricKind.PRECISION).reason,
        )
        self.assertEqual(
            QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS,
            metric(model, QualityMetricKind.EVALUATED_COVERAGE).reason,
        )

    def testRetrospectiveGraphMetricsStayLabelFreeAndClassifierMetricsAreNotApplicable(self):
        row = record(
            evaluationRecordId="eval_00000000000000000000000000000001",
            transactionReference="txnref_00000000000000000000000000000001",
        )
        dataset = build_dataset([row])
        occurrence = commitment(2001)
        graph_binding = exact_binding(row, occurrence, engine=GRAPH_ENGINE,
                                      execution=ExecutionObservation.NOT_REGISTERED)
        context = owner_context(row, occurrence, binding=graph_binding, graph_label=True)
        cohort = CohortBuilder.build(
            dataset,
            cohort_request(dataset, CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC),
            (context,),
        )

        assessment = build_cohort_quality_assessment(cohort)

        self.assertEqual(QualityMetricState.NOT_APPLICABLE, assessment.label_coverage.state)
        graph = assessment.engines[GRAPH_ENGINE.canonical_order]
        self.assertEqual(EngineOutputSemantics.RETROSPECTIVE_DIAGNOSTIC, graph.output_semantics)
        self.assertEqual(0, graph.mature_label_count)
        self.assertEqual(QualityMetricState.NOT_APPLICABLE, metric(graph, QualityMetricKind.PRECISION).state)
        self.assertEqual(1, graph.complete_admitted_evidence_count)
        self.assertEqual((), graph.execution_counts)
        self.assertEqual(1, graph.execution_unknown_count)
        self.assertEqual(0, graph.actual_executed_count)
        self.assertEqual(0, graph.evaluated_count)
        execution_coverage = metric(graph, QualityMetricKind.EXECUTION_COVERAGE)
        self.assertEqual(QualityMetricState.NOT_APPLICABLE, execution_coverage.state)
        self.assertIsNone(execution_coverage.value)

    def testMetricContractsRejectImpossibleCountsAndNonFiniteValues(self):
        with self.assertRaisesRegex(CohortMetricError, "QUALITY_METRIC_COUNTS_INVALID"):
            QualityMetricResult(
                QualityMetricKind.PRECISION,
                QualityMetricState.APPLICABLE,
                2,
                1,
                2.0,
                None,
                MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
            )
        with self.assertRaisesRegex(CohortMetricError, "APPLICABLE_QUALITY_METRIC_INVALID"):
            QualityMetricResult(
                QualityMetricKind.PRECISION,
                QualityMetricState.APPLICABLE,
                0,
                1,
                math.nan,
                None,
                MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
            )
        with self.assertRaisesRegex(CohortMetricError, "CONFUSION_MATRIX_TOTAL_INVALID"):
            ConfusionMatrix(1000, 1, 0, 0)

    def testNonFiniteExactModelScoreIsRejectedByTypedDatasetCommitment(self):
        row = ml_row(1, True, True)
        dataset = build_dataset([row])
        invalid_record = replace(dataset.records[0], ml_prediction_score=math.nan)
        with self.assertRaisesRegex(ValueError, "non-finite number"):
            replace(dataset, records=(invalid_record,))

    def testEmptyAndTruncatedCohortsKeepLimitationsAndNoAdequacyPass(self):
        _, empty_cohort = build_quality_case([])
        empty = build_cohort_quality_assessment(empty_cohort)
        self.assertEqual(CohortStatus.INSUFFICIENT_EVIDENCE, empty.cohort_status)
        self.assertEqual(QualityMetricState.UNAVAILABLE, empty.label_coverage.state)
        self.assertIsNone(empty.engines[ML_ENGINE.canonical_order].confusion_matrix)
        self.assertEqual(
            QualityMetricState.INSUFFICIENT_EVIDENCE,
            empty.engines[ML_ENGINE.canonical_order].sample_adequacy.state,
        )

        _, partial_cohort = build_quality_case([(True, True)], truncated=True)
        partial = build_cohort_quality_assessment(partial_cohort)
        self.assertEqual(CohortStatus.PARTIAL, partial.cohort_status)
        self.assertTrue(partial.source_truncated)
        self.assertIn("SOURCE_DATASET_TRUNCATED", partial.limitations)
        self.assertEqual(
            QualityMetricState.INSUFFICIENT_EVIDENCE,
            partial.engines[ML_ENGINE.canonical_order].sample_adequacy.state,
        )

    def testLabelCoverageIsSeparateFromScoringWindowAndEngineEvidenceCoverage(self):
        row = ml_row(1, True, True)
        dataset = build_dataset([row])
        occurrence = commitment(3101)
        request = replace(
            cohort_request(dataset),
            event_from_inclusive=EVENT_AT + timedelta(minutes=1),
            event_to_inclusive=EVENT_AT + timedelta(minutes=1),
        )
        cohort = CohortBuilder.build(
            dataset,
            request,
            (owner_context(row, occurrence, binding=exact_binding(row, occurrence)),),
        )

        assessment = build_cohort_quality_assessment(cohort)

        self.assertEqual(0, assessment.cohort_member_count)
        self.assertEqual(1, assessment.mature_label_count)
        self.assertEqual(1.0, assessment.label_coverage.value)
        self.assertEqual(
            QualityMetricState.UNAVAILABLE,
            metric(assessment.engines[ML_ENGINE.canonical_order], QualityMetricKind.EVIDENCE_COVERAGE).state,
        )


def build_comparison_case(specifications, *, truncated=False):
    rows = []
    for index, specification in enumerate(specifications, start=1):
        row = ml_row(index, specification["actual_positive"], specification["ml_positive"])
        row["transactionReference"] = f"txnref_{specification.get('transaction_group', index):032x}"
        row["rulesRiskLevel"] = "HIGH" if specification["rules_positive"] else "LOW"
        row["mlPredictionScore"] = specification.get("score", 0.9 if specification["ml_positive"] else 0.1)
        if "model_version" in specification:
            row["mlModelVersion"] = specification["model_version"]
            row["mlModelArtifactSha256"] = specification.get("model_artifact", "6" * 64)
        rows.append(row)
    dataset = build_dataset(rows, truncated=truncated)
    contexts = []
    for index, (row, specification) in enumerate(zip(rows, specifications), start=1):
        occurrence = commitment(5000 + index)
        bindings = []
        if specification.get("rules_admitted", True):
            bindings.append(exact_binding(
                row,
                occurrence,
                engine=RULES_ENGINE,
                execution=ExecutionObservation.EXECUTED,
            ))
        if specification.get("ml_admitted", True):
            evidence_occurrence = specification.get("ml_occurrence", occurrence)
            bindings.append(exact_binding(
                row,
                evidence_occurrence,
                engine=ML_ENGINE,
                execution=ExecutionObservation.EXECUTED,
            ))
        if specification.get("velocity_admitted", False):
            bindings.append(exact_binding(
                row,
                occurrence,
                engine=ENGINES[2],
                execution=specification.get("velocity_execution", ExecutionObservation.EXECUTED),
            ))
        context = owner_context(row, occurrence, actual_positive=specification["actual_positive"])
        contexts.append(replace(context, engine_evidence=tuple(bindings)))
    return dataset, CohortBuilder.build(dataset, cohort_request(dataset), tuple(contexts))


class CohortComparisonMetricsTest(unittest.TestCase):
    def testPairedRulesAndMlMetricsUseExactIntersectionAndStableTopKBudgets(self):
        specifications = [
            {"actual_positive": True, "rules_positive": True, "ml_positive": True, "score": 0.8},
            {"actual_positive": False, "rules_positive": False, "ml_positive": True, "score": 0.8},
            {"actual_positive": False, "rules_positive": True, "ml_positive": True, "score": 0.9},
            {"actual_positive": True, "rules_positive": False, "ml_positive": False, "score": 0.1},
        ]
        _, cohort = build_comparison_case(specifications)

        assessment = build_cohort_comparison_assessment(cohort, top_k_values=(0, 2, 100))

        self.assertEqual(RULES_ENGINE, assessment.baseline_engine)
        self.assertEqual(ML_ENGINE, assessment.candidate_engine)
        self.assertEqual(RISK_POLICY, assessment.classification_policy)
        self.assertEqual(4, assessment.baseline_eligible_count)
        self.assertEqual(4, assessment.candidate_eligible_count)
        self.assertEqual(4, assessment.common_evidence_count)
        self.assertEqual(4, assessment.common_labelled_count)
        self.assertEqual(4, assessment.compared_count)
        self.assertEqual(QualityMetricState.APPLICABLE, assessment.comparison_state)
        self.assertEqual((1, 1, 1, 1), (
            assessment.baseline_metrics.confusion_matrix.true_positive,
            assessment.baseline_metrics.confusion_matrix.false_positive,
            assessment.baseline_metrics.confusion_matrix.true_negative,
            assessment.baseline_metrics.confusion_matrix.false_negative,
        ))
        self.assertEqual((1, 2, 0, 1), (
            assessment.candidate_metrics.confusion_matrix.true_positive,
            assessment.candidate_metrics.confusion_matrix.false_positive,
            assessment.candidate_metrics.confusion_matrix.true_negative,
            assessment.candidate_metrics.confusion_matrix.false_negative,
        ))
        self.assertEqual((1, 4), (
            assessment.disagreement_metric.numerator,
            assessment.disagreement_metric.denominator,
        ))
        self.assertEqual(0.25, assessment.disagreement_metric.value)
        self.assertEqual(
            MetricDenominatorBasis.PAIRED_LABELLED_ENGINE_INTERSECTION,
            assessment.disagreement_metric.denominator_basis,
        )
        self.assertEqual((1, 2), (
            assessment.false_positive_overlap_metric.numerator,
            assessment.false_positive_overlap_metric.denominator,
        ))
        self.assertEqual(0.5, assessment.false_positive_overlap_metric.value)
        self.assertEqual(
            MetricDenominatorBasis.PAIRED_FALSE_POSITIVE_UNION,
            assessment.false_positive_overlap_metric.denominator_basis,
        )

        zero_budget, tied_budget, excess_budget = assessment.alert_budgets
        self.assertEqual(QualityMetricState.UNAVAILABLE, zero_budget.precision_at_k.state)
        self.assertEqual(0.0, zero_budget.recall_at_k.value)
        self.assertEqual((2, 4, 1), (
            tied_budget.effective_k,
            tied_budget.ranked_count,
            tied_budget.positive_at_k,
        ))
        self.assertEqual((1, 2), (tied_budget.precision_at_k.numerator, tied_budget.precision_at_k.denominator))
        self.assertEqual((1, 2), (tied_budget.recall_at_k.numerator, tied_budget.recall_at_k.denominator))
        self.assertEqual(0.5, tied_budget.precision_at_k.value)
        self.assertEqual(0.5, tied_budget.recall_at_k.value)
        self.assertEqual(
            MetricDenominatorBasis.DECLARED_ALERT_BUDGET_K,
            tied_budget.precision_at_k.denominator_basis,
        )
        self.assertEqual(
            MetricDenominatorBasis.ML_RANKABLE_LABELLED_COHORT,
            tied_budget.recall_at_k.denominator_basis,
        )
        self.assertEqual((4, 2, 1.0), (
            excess_budget.effective_k,
            excess_budget.precision_at_k.numerator,
            excess_budget.recall_at_k.value,
        ))
        self.assertEqual("HYPOTHETICAL_COHORT_RECORD_COUNT", tied_budget.budget_unit)
        self.assertEqual(
            QualityMetricReason.SCORE_IS_RANKING_ONLY,
            assessment.calibration_metric.reason,
        )
        self.assertEqual(
            assessment,
            build_cohort_comparison_assessment(cohort, top_k_values=(0, 2, 100)),
        )
        with self.assertRaisesRegex(CohortMetricError, "COHORT_COMPARISON_SOURCE_COHORT_MISMATCH"):
            replace(assessment, measured_output_cohort_commitment="9" * 64)
        with self.assertRaisesRegex(CohortMetricError, "COHORT_COMPARISON_SOURCE_COHORT_MISMATCH"):
            replace(assessment, alert_budgets=())

    def testPairedIntersectionMayBeSmallerThanTheWholeCohort(self):
        _, cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True},
            {
                "actual_positive": False,
                "rules_positive": False,
                "ml_positive": True,
                "rules_admitted": False,
            },
        ])

        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1,))

        self.assertEqual(2, comparison.admitted_member_count)
        self.assertEqual(1, comparison.common_evidence_count)
        self.assertEqual(1, comparison.compared_count)
        self.assertEqual(1, comparison.alert_budgets[0].requested_k)
        self.assertNotEqual(cohort.identity_commitment, comparison.measured_output_cohort_commitment)

    def testEmptyBudgetAndNoPositiveLabelsHaveUndefinedRates(self):
        _, empty_cohort = build_comparison_case([])
        empty = build_cohort_comparison_assessment(empty_cohort, top_k_values=(0, 5))
        self.assertIsNone(empty.alert_budgets[0].effective_k)
        self.assertEqual(
            QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE,
            empty.alert_budgets[0].precision_at_k.reason,
        )

        _, negatives_only = build_comparison_case([
            {"actual_positive": False, "rules_positive": False, "ml_positive": False},
        ])
        no_positive_assessment = build_cohort_comparison_assessment(negatives_only, top_k_values=(1,))
        budget = no_positive_assessment.alert_budgets[0]
        self.assertEqual(0.0, budget.precision_at_k.value)
        self.assertEqual(QualityMetricState.UNAVAILABLE, budget.recall_at_k.state)
        self.assertEqual(QualityMetricReason.NO_ACTUAL_POSITIVES, budget.recall_at_k.reason)

    def testSameTransactionWithDifferentScoredOccurrencesDoesNotCreatePair(self):
        _, cohort = build_comparison_case([
            {
                "actual_positive": True,
                "rules_positive": True,
                "ml_positive": True,
                "rules_admitted": True,
                "ml_admitted": False,
                "transaction_group": 77,
            },
            {
                "actual_positive": False,
                "rules_positive": False,
                "ml_positive": False,
                "rules_admitted": False,
                "ml_admitted": True,
                "transaction_group": 77,
            },
        ])

        assessment = build_cohort_comparison_assessment(cohort)

        self.assertEqual(1, assessment.baseline_eligible_count)
        self.assertEqual(1, assessment.candidate_eligible_count)
        self.assertEqual(0, assessment.common_evidence_count)
        self.assertEqual(0, assessment.compared_count)
        self.assertEqual(QualityMetricState.INSUFFICIENT_EVIDENCE, assessment.comparison_state)
        self.assertEqual(
            QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE,
            assessment.comparison_reason,
        )

    def testMixedModelIdentitiesAreNotPooledForComparisonOrRanking(self):
        _, cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True},
            {
                "actual_positive": False,
                "rules_positive": False,
                "ml_positive": False,
                "model_version": "model-2",
                "model_artifact": "7" * 64,
            },
        ])

        assessment = build_cohort_comparison_assessment(cohort, top_k_values=(1,))

        self.assertEqual(QualityMetricState.INSUFFICIENT_EVIDENCE, assessment.comparison_state)
        self.assertEqual(
            QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS,
            assessment.comparison_reason,
        )
        self.assertIsNone(assessment.baseline_metrics)
        self.assertIsNone(assessment.candidate_metrics)
        self.assertIsNone(assessment.alert_budgets[0].effective_k)
        self.assertEqual(
            QualityMetricReason.MODEL_IDENTITIES_NOT_HOMOGENEOUS,
            assessment.alert_budgets[0].precision_at_k.reason,
        )

    def testUnsupportedDiagnosticSegmentWorkloadAndAmountMetricsStayUnavailable(self):
        _, cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True},
            {"actual_positive": False, "rules_positive": False, "ml_positive": False},
        ])

        assessment = build_cohort_comparison_assessment(cohort, candidate_engine=ENGINES[2])
        availability = {item.kind: item for item in assessment.evidence_availability}

        self.assertEqual(QualityMetricState.NOT_APPLICABLE, assessment.comparison_state)
        self.assertEqual((), assessment.alert_budgets)
        self.assertEqual(
            QualityMetricState.UNAVAILABLE,
            availability[ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION].state,
        )
        self.assertEqual(
            QualityMetricReason.EXECUTION_OBSERVATIONS_INCOMPLETE,
            availability[ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION].reason,
        )
        self.assertEqual(0, availability[ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION].executed_count)
        self.assertEqual(2, availability[ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION].execution_unknown_count)
        self.assertEqual(
            QualityMetricState.INSUFFICIENT_EVIDENCE,
            availability[ComparisonEvidenceKind.SEGMENT_REFERENCE].state,
        )
        self.assertEqual(
            QualityMetricState.UNAVAILABLE,
            availability[ComparisonEvidenceKind.ANALYST_WORKLOAD].state,
        )
        self.assertEqual(
            QualityMetricState.UNAVAILABLE,
            availability[ComparisonEvidenceKind.ACTUAL_ALERT_VOLUME].state,
        )
        self.assertEqual(
            QualityMetricReason.NO_ADMITTED_AMOUNT_CURRENCY_EVIDENCE,
            availability[ComparisonEvidenceKind.FRAUD_AMOUNT_CAPTURE].reason,
        )

        _, admitted_diagnostic_cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True, "velocity_admitted": True},
            {"actual_positive": False, "rules_positive": False, "ml_positive": False},
        ])
        admitted_diagnostic = build_cohort_comparison_assessment(
            admitted_diagnostic_cohort,
            candidate_engine=ENGINES[2],
        )
        admitted_availability = {item.kind: item for item in admitted_diagnostic.evidence_availability}
        self.assertEqual(1, admitted_availability[ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION].executed_count)
        self.assertEqual(0, admitted_availability[ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION].observed_count)
        self.assertEqual(
            QualityMetricReason.NO_ADMITTED_DIAGNOSTIC_SIGNAL_VALUES,
            admitted_availability[ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION].reason,
        )

    def testComparisonDoesNotTreatPendingExecutionAsKnownNonExecution(self):
        _, cohort = build_comparison_case([
            {
                "actual_positive": True,
                "rules_positive": True,
                "ml_positive": True,
                "velocity_admitted": True,
                "velocity_execution": ExecutionObservation.PENDING,
            },
        ])

        assessment = build_cohort_comparison_assessment(cohort, candidate_engine=ENGINES[2])
        diagnostic = next(
            item for item in assessment.evidence_availability
            if item.kind == ComparisonEvidenceKind.DIAGNOSTIC_CONTRIBUTION
        )

        self.assertEqual(QualityMetricState.UNAVAILABLE, diagnostic.state)
        self.assertEqual(QualityMetricReason.EXECUTION_OBSERVATIONS_INCOMPLETE, diagnostic.reason)
        self.assertEqual(0, diagnostic.executed_count)
        self.assertEqual(0, diagnostic.observed_count)

    def testRetrospectiveGraphEvidenceCannotEnterScoringTimePairComparison(self):
        row = record(
            evaluationRecordId="eval_00000000000000000000000000000051",
            transactionReference="txnref_00000000000000000000000000000051",
        )
        dataset = build_dataset([row])
        occurrence = commitment(5051)
        graph_binding = exact_binding(
            row,
            occurrence,
            engine=GRAPH_ENGINE,
            execution=ExecutionObservation.NOT_REGISTERED,
        )
        context = owner_context(row, occurrence, binding=graph_binding, graph_label=True)
        graph_cohort = CohortBuilder.build(
            dataset,
            cohort_request(dataset, CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC),
            (context,),
        )

        assessment = build_cohort_comparison_assessment(
            graph_cohort,
            baseline_engine=GRAPH_ENGINE,
            candidate_engine=ML_ENGINE,
        )

        self.assertEqual(QualityMetricState.NOT_APPLICABLE, assessment.comparison_state)
        self.assertIsNone(assessment.information_time_basis)
        self.assertEqual(0, assessment.common_labelled_count)
        self.assertEqual(
            QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE,
            assessment.calibration_metric.reason,
        )

    def testTruncatedCohortAndTrainingSplitLeakageRemainExplicit(self):
        _, partial = build_comparison_case(
            [{"actual_positive": True, "rules_positive": True, "ml_positive": True}],
            truncated=True,
        )
        partial_assessment = build_cohort_comparison_assessment(partial)
        self.assertEqual(QualityMetricState.INSUFFICIENT_EVIDENCE, partial_assessment.comparison_state)
        self.assertEqual(QualityMetricReason.COHORT_NOT_COMPLETE, partial_assessment.comparison_reason)
        self.assertTrue(partial_assessment.source_truncated)

        row = ml_row(9, True, True)
        dataset = build_dataset([row])
        base_request = cohort_request(dataset)
        split_request = replace(
            base_request,
            training_population_commitment=commitment(9900),
            training_cutoff=datetime(2026, 6, 2, tzinfo=UTC),
            training_transaction_references=(row["transactionReference"],),
        )
        bindings = (
            exact_binding(row, commitment(9901), engine=RULES_ENGINE),
            exact_binding(row, commitment(9901), engine=ML_ENGINE),
        )
        context = replace(
            owner_context(row, commitment(9901), actual_positive=True),
            engine_evidence=bindings,
        )
        split_cohort = CohortBuilder.build(dataset, split_request, (context,))

        split_assessment = build_cohort_comparison_assessment(split_cohort)

        self.assertEqual(commitment(9900), split_assessment.training_population_commitment)
        self.assertEqual(1, split_assessment.split_leakage_exclusion_count)
        self.assertEqual(QualityMetricState.INSUFFICIENT_EVIDENCE, split_assessment.comparison_state)

    def testInvalidScoresAndInvalidBudgetOrderAreRejected(self):
        _, cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True},
        ])
        member = cohort.members[0]
        invalid_record = replace(member.record, ml_prediction_score=math.nan)
        with self.assertRaisesRegex(ValueError, "COHORT_SOURCE_MEMBER_MISMATCH"):
            replace(cohort, members=(replace(member, record=invalid_record),))
        with self.assertRaisesRegex(CohortMetricError, "ALERT_BUDGET_ORDER_INVALID"):
            build_cohort_comparison_assessment(cohort, top_k_values=(2, 1))


RISK_POLICY = "RISK_HIGH_OR_CRITICAL_POSITIVE_V1"


class EngineQualityGatesTest(unittest.TestCase):
    def testComposedQualityGateEvaluatesControlledPolicyThreshold(self):
        observed = []
        for true_positives, expected in (
            (79, GateOutcome.FAIL),
            (80, GateOutcome.PASS),
            (81, GateOutcome.PASS),
        ):
            _, cohort = build_quality_case(
                [(True, True)] * true_positives + [(False, True)] * (100 - true_positives),
                executions=[ExecutionObservation.EXECUTED] * 100,
            )
            quality = build_cohort_quality_assessment(cohort)
            summary = quality.engines[ML_ENGINE.canonical_order]
            precision = metric(summary, QualityMetricKind.PRECISION)
            self.assertEqual(true_positives / 100, precision.value)
            _, criterion = quality_bound_synthetic_case(quality, summary, precision)
            criterion = replace(criterion, threshold=0.8)

            assessment = assess_engine_quality_gates(
                quality,
                controlled_criteria=(criterion,),
            )

            check = assessment.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment
            observed.append(check.outcome)
            self.assertEqual(expected, check.outcome)
            aggregate_expected = GateOutcome.FAIL if expected == GateOutcome.FAIL else GateOutcome.BLOCKED
            self.assertEqual(aggregate_expected, assessment.gate.outcome)
            self.assertEqual(
                GateOutcome.BLOCKED,
                assessment.engines[ML_ENGINE.canonical_order].dimensions[3].gate.outcome,
            )
            self.assertEqual(GateAssessmentMode.CONTROLLED_SYNTHETIC, assessment.context.assessment_mode)
            if true_positives == 80:
                report = build_private_assurance_assessment(quality, assessment)
                rendered = serialize_private_assurance_assessment(report)
                payload = loads_strict_json(rendered)
                self.assertEqual(rendered, serialize_private_assurance_assessment(report))
                self.assertEqual(
                    AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE.value,
                    payload["assessmentContext"]["sourceClassification"],
                )
                self.assertEqual(
                    GateAssessmentMode.CONTROLLED_SYNTHETIC.value,
                    payload["assessmentContext"]["assessmentMode"],
                )
                self.assertEqual(0.8, payload["assessmentContext"]["controlledGateCriteria"][0]["threshold"])
                self.assertEqual(GateOutcome.BLOCKED.value, payload["summary"]["measuredGateOutcome"])
                self.assertEqual(GateFreshness.UNVERIFIED.value, payload["assessmentContext"]["freshness"])

        self.assertEqual([GateOutcome.FAIL, GateOutcome.PASS, GateOutcome.PASS], observed)

        _, equal_cohort = build_quality_case(
            [(True, True)] * 80 + [(False, True)] * 20,
            executions=[ExecutionObservation.EXECUTED] * 100,
        )
        equal_quality = build_cohort_quality_assessment(equal_cohort)
        equal_summary = equal_quality.engines[ML_ENGINE.canonical_order]
        _, equal_criterion = quality_bound_synthetic_case(
            equal_quality,
            equal_summary,
            metric(equal_summary, QualityMetricKind.PRECISION),
        )
        expected_directions = {
            CriterionDirection.AT_LEAST: GateOutcome.PASS,
            CriterionDirection.GREATER_THAN: GateOutcome.FAIL,
            CriterionDirection.AT_MOST: GateOutcome.PASS,
            CriterionDirection.LESS_THAN: GateOutcome.FAIL,
        }
        for direction, outcome in expected_directions.items():
            controlled = assess_engine_quality_gates(
                equal_quality,
                controlled_criteria=(replace(equal_criterion, direction=direction, threshold=0.8),),
            )
            self.assertEqual(
                outcome,
                controlled.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
            )

    def testRealAssessmentReportsFourDimensionsAndBlocksAllSixEngineSlots(self):
        _, cohort = build_quality_case([(True, None)])
        quality = build_cohort_quality_assessment(cohort)

        assessment = assess_engine_quality_gates(quality)

        self.assertEqual(ENGINES, tuple(item.engine for item in assessment.engines))
        self.assertEqual(GateOutcome.BLOCKED, assessment.gate.outcome)
        for result in assessment.engines:
            self.assertEqual(4, len(result.dimensions))
            self.assertEqual(GateOutcome.BLOCKED, result.gate.outcome)
            self.assertEqual(2, len(result.dimensions[1].checks))
            self.assertEqual(
                GateOutcome.BLOCKED,
                result.dimensions[1].checks[0].assessment.outcome,
            )
            self.assertEqual(
                ReasonCode.QUALITY_GATE_POLICY_UNAVAILABLE,
                result.dimensions[1].checks[0].assessment.reasons[0].code,
            )

    def testQualityGateBlocksWithoutAdmittedPolicy(self):
        _, cohort = build_quality_case(
            [(True, True), (False, True)],
            executions=[ExecutionObservation.EXECUTED] * 2,
        )
        quality = build_cohort_quality_assessment(cohort)

        assessment = assess_engine_quality_gates(quality)

        policy_check = assessment.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment
        self.assertEqual(GateOutcome.BLOCKED, policy_check.outcome)
        self.assertEqual(ReasonCode.QUALITY_GATE_POLICY_UNAVAILABLE, policy_check.reasons[0].code)
        self.assertEqual(GateAssessmentMode.UNVERIFIED_DEFAULT, assessment.context.assessment_mode)
        self.assertIsNone(assessment.context.gate_policy_identity)
        self.assertIsNone(assessment.context.owner_authority_identity)

    def testGatePopulationDenominatorAndSampleAdequacyAreEvidenceDriven(self):
        dataset, cohort = build_quality_case(
            [(True, True), (False, True)],
            executions=[ExecutionObservation.EXECUTED] * 2,
        )
        request = cohort.request
        population_fixture = ControlledPopulationDenominatorFixture(
            denominator=20,
            returned_candidate_count=2,
            dataset_snapshot_commitment=dataset.source_sha256,
            scope_commitment=request.scope_commitment,
            population_definition_commitment=request.population_definition_commitment,
            feedback_from_inclusive=request.feedback_from_inclusive,
            feedback_to_inclusive=request.feedback_to_inclusive,
            evaluation_as_of=request.evaluation_as_of,
            selection_policy_commitment=request.inclusion_policy_commitment,
            fixture_source_identity=commitment(9901),
        )
        denominator_cohort = CohortBuilder.build(
            dataset,
            request,
            cohort._owner_contexts,
            population_evidence=population_fixture,
        )
        quality = build_cohort_quality_assessment(denominator_cohort)
        summary = quality.engines[ML_ENGINE.canonical_order]
        precision = metric(summary, QualityMetricKind.PRECISION)
        _, criterion = quality_bound_synthetic_case(quality, summary, precision)
        criterion = replace(criterion, minimum_denominator=3, minimum_positive_support=2)
        gates = assess_engine_quality_gates(quality, controlled_criteria=(criterion,))
        report = build_private_assurance_assessment(quality, gates)
        payload = report.to_payload()

        self.assertEqual(20, quality.population_denominator)
        self.assertEqual((2, 20, 0.1), (
            quality.feedback_coverage.numerator,
            quality.feedback_coverage.denominator,
            quality.feedback_coverage.value,
        ))
        self.assertTrue(quality.feedback_selection_biased)
        self.assertEqual(
            QualityMetricState.UNAVAILABLE,
            metric(summary, QualityMetricKind.POPULATION_FALSE_POSITIVE_RATE).state,
        )
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            gates.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )
        self.assertEqual(20, payload["cohort"]["populationDenominator"])
        self.assertEqual(
            AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE.value,
            payload["assessmentContext"]["sourceClassification"],
        )
        self.assertEqual(
            QualityMetricState.APPLICABLE.value,
            next(item for item in payload["cohortMetrics"] if item["metric"] == "FEEDBACK_COVERAGE")["state"],
        )

        _, unknown_cohort = build_quality_case([(True, True)], executions=[ExecutionObservation.EXECUTED])
        unknown = build_cohort_quality_assessment(unknown_cohort)
        self.assertIsNone(unknown.population_denominator)
        self.assertEqual(QualityMetricState.UNAVAILABLE, unknown.feedback_coverage.state)

        bad_scope = replace(population_fixture, scope_commitment=commitment(9902))
        with self.assertRaisesRegex(ValueError, "COHORT_POPULATION_EVIDENCE_BINDING_INVALID"):
            CohortBuilder.build(dataset, request, cohort._owner_contexts, population_evidence=bad_scope)
        bad_count = replace(population_fixture, returned_candidate_count=1)
        with self.assertRaisesRegex(ValueError, "COHORT_POPULATION_EVIDENCE_BINDING_INVALID"):
            CohortBuilder.build(dataset, request, cohort._owner_contexts, population_evidence=bad_count)
        non_synthetic_request = replace(request, synthetic_fixture=False)
        with self.assertRaisesRegex(ValueError, "COHORT_POPULATION_ADMISSION_UNAVAILABLE"):
            CohortBuilder.build(dataset, non_synthetic_request, population_evidence=population_fixture)

    def testGateMandatoryCriteriaCannotBeBypassed(self):
        _, cohort = build_quality_case(
            [(True, True), (False, True)],
            executions=[ExecutionObservation.EXECUTED] * 2,
        )
        quality = build_cohort_quality_assessment(cohort)
        summary = quality.engines[ML_ENGINE.canonical_order]
        precision = metric(summary, QualityMetricKind.PRECISION)
        _, criterion = quality_bound_synthetic_case(quality, summary, precision)
        inadequate = assess_engine_quality_gates(
            quality,
            controlled_criteria=(replace(criterion, minimum_denominator=3),),
        )
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            inadequate.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )

        with self.assertRaisesRegex(EngineQualityGateError, "GATE_CONTROLLED_CRITERION"):
            assess_engine_quality_gates(
                quality,
                controlled_criteria=(replace(criterion, metric_cohort_commitment=commitment(9910)),),
            )

        diagnostic = quality.engines[ENGINES[4].canonical_order]
        calibration = metric(diagnostic, QualityMetricKind.CALIBRATION_ERROR)
        _, not_applicable_criterion = quality_bound_synthetic_case(
            quality,
            diagnostic,
            calibration,
            applicability=SyntheticCriterionApplicability.NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE,
        )
        not_applicable = assess_engine_quality_gates(quality, controlled_criteria=(not_applicable_criterion,))
        self.assertEqual(QualityMetricState.NOT_APPLICABLE, calibration.state)
        self.assertEqual(
            GateOutcome.NOT_APPLICABLE,
            not_applicable.engines[ENGINES[4].canonical_order].dimensions[1].checks[0].assessment.outcome,
        )
        with self.assertRaisesRegex(EngineQualityGateError, "NOT_APPLICABLE_POLICY_INVALID"):
            replace(
                criterion,
                applicability=SyntheticCriterionApplicability.NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE,
            )

        _, undefined_cohort = build_quality_case(
            [(True, False), (False, False)],
            executions=[ExecutionObservation.EXECUTED] * 2,
        )
        undefined_quality = build_cohort_quality_assessment(undefined_cohort)
        undefined_summary = undefined_quality.engines[ML_ENGINE.canonical_order]
        undefined_precision = metric(undefined_summary, QualityMetricKind.PRECISION)
        self.assertEqual(QualityMetricState.UNAVAILABLE, undefined_precision.state)
        _, undefined_criterion = quality_bound_synthetic_case(
            undefined_quality,
            undefined_summary,
            undefined_precision,
        )
        undefined_gates = assess_engine_quality_gates(
            undefined_quality,
            controlled_criteria=(undefined_criterion,),
        )
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            undefined_gates.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )

        _, no_negatives_cohort = build_quality_case(
            [(True, True), (True, False)],
            executions=[ExecutionObservation.EXECUTED] * 2,
        )
        no_negatives_quality = build_cohort_quality_assessment(no_negatives_cohort)
        no_negatives_summary = no_negatives_quality.engines[ML_ENGINE.canonical_order]
        fpr = metric(no_negatives_summary, QualityMetricKind.SAMPLE_CONDITIONAL_FALSE_POSITIVE_RATE)
        self.assertEqual(QualityMetricState.UNAVAILABLE, fpr.state)
        self.assertEqual(QualityMetricReason.NO_ACTUAL_NEGATIVES, fpr.reason)
        _, fpr_criterion = quality_bound_synthetic_case(no_negatives_quality, no_negatives_summary, fpr)
        no_negatives_gates = assess_engine_quality_gates(
            no_negatives_quality,
            controlled_criteria=(replace(fpr_criterion, minimum_negative_support=1),),
        )
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            no_negatives_gates.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )

        dataset = build_dataset([ml_row(8001, True, True)])
        non_synthetic_request = cohort_request(dataset, synthetic_fixture=False)
        non_synthetic_quality = build_cohort_quality_assessment(CohortBuilder.build(dataset, non_synthetic_request))
        with self.assertRaisesRegex(EngineQualityGateError, "REQUIRES_SYNTHETIC_FIXTURE"):
            assess_engine_quality_gates(non_synthetic_quality, controlled_criteria=(criterion,))

    def testGatePolicyAndOwnerFreshnessRequireIndependentContext(self):
        _, cohort = build_quality_case(
            [(True, True), (False, True)],
            executions=[ExecutionObservation.EXECUTED] * 2,
        )
        quality = build_cohort_quality_assessment(cohort)
        summary = quality.engines[ML_ENGINE.canonical_order]
        _, criterion = quality_bound_synthetic_case(
            quality,
            summary,
            metric(summary, QualityMetricKind.PRECISION),
        )
        assessment = assess_engine_quality_gates(quality, controlled_criteria=(criterion,))

        self.assertEqual(
            GateFreshness.UNVERIFIED,
            validate_gate_assessment_freshness(assessment, assessment.context, EVALUATION_AS_OF),
        )
        changed_policy = replace(
            assessment.context,
            controlled_criteria=(replace(criterion, threshold=0.81),),
        )
        self.assertEqual(
            GateFreshness.STALE,
            validate_gate_assessment_freshness(assessment, changed_policy, EVALUATION_AS_OF),
        )
        self.assertEqual(
            GateFreshness.UNVERIFIED,
            validate_gate_assessment_freshness(
                assessment,
                assessment.context,
                datetime(2030, 1, 1, tzinfo=UTC),
            ),
        )

    def testEquivalentControlledCriterionOrderProducesSameContextAndReport(self):
        _, cohort = build_quality_case(
            [(True, True), (False, True)],
            executions=[ExecutionObservation.EXECUTED] * 2,
        )
        quality = build_cohort_quality_assessment(cohort)
        summary = quality.engines[ML_ENGINE.canonical_order]
        _, precision_criterion = quality_bound_synthetic_case(
            quality,
            summary,
            metric(summary, QualityMetricKind.PRECISION),
        )
        _, recall_criterion = quality_bound_synthetic_case(
            quality,
            summary,
            metric(summary, QualityMetricKind.RECALL),
        )

        precision_then_recall = assess_engine_quality_gates(
            quality,
            controlled_criteria=(precision_criterion, recall_criterion),
        )
        recall_then_precision = assess_engine_quality_gates(
            quality,
            controlled_criteria=(recall_criterion, precision_criterion),
        )

        self.assertEqual(precision_then_recall.engines, recall_then_precision.engines)
        self.assertEqual(precision_then_recall.gate, recall_then_precision.gate)
        self.assertEqual(precision_then_recall.context, recall_then_precision.context)

        precision_report = build_private_assurance_assessment(quality, precision_then_recall)
        recall_report = build_private_assurance_assessment(quality, recall_then_precision)
        precision_payload = precision_report.to_payload()
        recall_payload = recall_report.to_payload()
        self.assertEqual(precision_payload, recall_payload)
        self.assertEqual(
            serialize_private_assurance_assessment(precision_report),
            serialize_private_assurance_assessment(recall_report),
        )
        self.assertEqual(
            precision_payload["assessmentCommitment"],
            recall_payload["assessmentCommitment"],
        )

        reordered_context = replace(
            precision_then_recall.context,
            controlled_criteria=(recall_criterion, precision_criterion),
        )
        self.assertEqual(precision_then_recall.context, reordered_context)
        self.assertEqual(
            GateFreshness.UNVERIFIED,
            validate_gate_assessment_freshness(
                precision_then_recall,
                reordered_context,
                EVALUATION_AS_OF,
            ),
        )

        changed_threshold_criterion = replace(
            precision_criterion,
            threshold=precision_criterion.threshold - 0.1,
        )
        changed_threshold_assessment = assess_engine_quality_gates(
            quality,
            controlled_criteria=(changed_threshold_criterion, recall_criterion),
        )
        self.assertEqual(precision_then_recall.engines, changed_threshold_assessment.engines)
        changed_threshold_report = build_private_assurance_assessment(quality, changed_threshold_assessment)
        changed_threshold_payload = changed_threshold_report.to_payload()
        self.assertNotEqual(precision_payload, changed_threshold_payload)
        self.assertNotEqual(
            precision_payload["assessmentCommitment"],
            changed_threshold_payload["assessmentCommitment"],
        )
        self.assertEqual(
            GateFreshness.STALE,
            validate_gate_assessment_freshness(
                precision_then_recall,
                changed_threshold_assessment.context,
                EVALUATION_AS_OF,
            ),
        )
        with self.assertRaisesRegex(EngineQualityGateError, "GATE_CONTROLLED_CRITERION_DUPLICATED"):
            assess_engine_quality_gates(
                quality,
                controlled_criteria=(precision_criterion, precision_criterion),
            )
        with self.assertRaisesRegex(EngineQualityGateError, "GATE_CONTROLLED_CRITERION_DUPLICATED"):
            replace(
                precision_then_recall.context,
                controlled_criteria=(precision_criterion, precision_criterion),
            )

    def testControlledCriterionOrderingUsesEngineMetricAndBudgetIdentity(self):
        _, cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True, "score": 0.9},
            {"actual_positive": False, "rules_positive": False, "ml_positive": True, "score": 0.8},
            {"actual_positive": False, "rules_positive": False, "ml_positive": False, "score": 0.1},
        ])
        quality = build_cohort_quality_assessment(cohort)
        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1, 2))
        rules_summary = quality.engines[RULES_ENGINE.canonical_order]
        ml_summary = quality.engines[ML_ENGINE.canonical_order]
        _, rules_criterion = quality_bound_synthetic_case(
            quality,
            rules_summary,
            metric(rules_summary, QualityMetricKind.PRECISION),
        )
        _, ml_criterion = quality_bound_synthetic_case(
            quality,
            ml_summary,
            metric(ml_summary, QualityMetricKind.PRECISION),
        )
        rules_criterion = replace(rules_criterion, evaluator_configuration_identity=commitment(9913))
        ml_criterion = replace(ml_criterion, evaluator_configuration_identity=commitment(9913))
        budget_by_k = {budget.requested_k: budget for budget in comparison.alert_budgets}
        criteria = (
            ranking_bound_synthetic_criterion(
                quality, ml_summary, budget_by_k[2], budget_by_k[2].recall_at_k
            ),
            ranking_bound_synthetic_criterion(
                quality, ml_summary, budget_by_k[2], budget_by_k[2].precision_at_k
            ),
            rules_criterion,
            ranking_bound_synthetic_criterion(
                quality, ml_summary, budget_by_k[1], budget_by_k[1].precision_at_k
            ),
            ml_criterion,
        )

        assessment = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=criteria,
        )

        canonical = assessment.context.controlled_criteria
        expected = tuple(sorted(
            criteria,
            key=lambda item: (
                item.engine.canonical_order,
                item.metric.value,
                1 if item.budget_k is not None else 0,
                item.budget_k if item.budget_k is not None else 0,
            ),
        ))
        self.assertEqual(expected, canonical)
        self.assertEqual(RULES_ENGINE, canonical[0].engine)
        self.assertEqual(
            [1, 2],
            [
                item.budget_k
                for item in canonical
                if item.engine == ML_ENGINE and item.metric == QualityMetricKind.PRECISION_AT_K
            ],
        )

    def testControlledPolicyBindsPairedMetricToExactBudgetAndRankedCohort(self):
        _, cohort = build_comparison_case([
            {"actual_positive": False, "rules_positive": False, "ml_positive": True, "score": 0.9},
            {"actual_positive": True, "rules_positive": True, "ml_positive": True, "score": 0.8},
        ])
        quality = build_cohort_quality_assessment(cohort)
        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1,))
        budget = comparison.alert_budgets[0]
        summary = quality.engines[ML_ENGINE.canonical_order]
        criterion = SyntheticMetricCriterion(
            engine=ML_ENGINE,
            output_semantics=summary.output_semantics,
            applicability=SyntheticCriterionApplicability.REQUIRED,
            metric=QualityMetricKind.PRECISION_AT_K,
            direction=CriterionDirection.AT_LEAST,
            threshold=budget.precision_at_k.value,
            minimum_denominator=1,
            denominator_basis=budget.precision_at_k.denominator_basis,
            dataset_snapshot_commitment=quality.dataset_snapshot_commitment,
            scope_commitment=quality.scope_commitment,
            population_definition_commitment=quality.population_definition_commitment,
            metric_cohort_commitment=budget.ranked_cohort_commitment,
            budget_k=budget.requested_k,
            as_of=quality.request.evaluation_as_of,
            policy_identity=SYNTHETIC_GATE_POLICY,
            evaluator_configuration_identity=commitment(9911),
            model_identity=summary.model_identity,
        )

        passing = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=(criterion,),
        )
        failing = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=(replace(criterion, threshold=0.1),),
        )

        self.assertEqual(0.0, budget.precision_at_k.value)
        self.assertEqual(
            GateOutcome.PASS,
            passing.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )
        self.assertEqual(
            GateOutcome.FAIL,
            failing.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )
        controlled_report = build_private_assurance_assessment(quality, passing)
        rendered_report = serialize_private_assurance_assessment(controlled_report)
        self.assertEqual(rendered_report, serialize_private_assurance_assessment(controlled_report))
        report_payload = loads_strict_json(rendered_report)
        self.assertEqual(
            GateOutcome.BLOCKED.value,
            report_payload["summary"]["measuredGateOutcome"],
        )
        self.assertEqual(
            budget.ranked_cohort_commitment,
            report_payload["assessmentContext"]["controlledGateCriteria"][0]["metricCohortCommitment"],
        )
        with self.assertRaisesRegex(EngineQualityGateError, "CRITERION_METRIC_UNAVAILABLE"):
            assess_engine_quality_gates(
                quality,
                comparison,
                controlled_criteria=(replace(criterion, budget_k=2),),
            )
        with self.assertRaisesRegex(EngineQualityGateError, "CRITERION_METRIC_UNAVAILABLE"):
            assess_engine_quality_gates(
                quality,
                comparison,
                controlled_criteria=(
                    replace(criterion, metric_cohort_commitment=quality.cohort_identity_commitment),
                ),
            )

    def testControlledRankingSupportComesFromExactRankedPopulation(self):
        _, cohort = build_comparison_case([
            {
                "actual_positive": True,
                "rules_positive": True,
                "ml_positive": True,
                "score": 0.9,
                "rules_admitted": False,
            },
            {
                "actual_positive": False,
                "rules_positive": False,
                "ml_positive": True,
                "score": 0.8,
                "rules_admitted": True,
            },
        ])
        quality = build_cohort_quality_assessment(cohort)
        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1,))
        budget = comparison.alert_budgets[0]
        summary = quality.engines[ML_ENGINE.canonical_order]
        paired = comparison.candidate_metrics.confusion_matrix
        self.assertEqual((2, 1, 1), (
            budget.ranked_count,
            budget.actual_positive_count,
            budget.positive_at_k,
        ))
        self.assertEqual(1, paired.evaluated_count)
        self.assertEqual(0, paired.true_positive + paired.false_negative)

        criterion = SyntheticMetricCriterion(
            engine=ML_ENGINE,
            output_semantics=summary.output_semantics,
            applicability=SyntheticCriterionApplicability.REQUIRED,
            metric=QualityMetricKind.RECALL_AT_K,
            direction=CriterionDirection.AT_LEAST,
            threshold=1.0,
            minimum_denominator=1,
            minimum_positive_support=1,
            minimum_negative_support=1,
            denominator_basis=budget.recall_at_k.denominator_basis,
            dataset_snapshot_commitment=quality.dataset_snapshot_commitment,
            scope_commitment=quality.scope_commitment,
            population_definition_commitment=quality.population_definition_commitment,
            metric_cohort_commitment=budget.ranked_cohort_commitment,
            budget_k=budget.requested_k,
            as_of=quality.request.evaluation_as_of,
            policy_identity=SYNTHETIC_GATE_POLICY,
            evaluator_configuration_identity=commitment(9912),
            model_identity=summary.model_identity,
        )

        assessment = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=(criterion,),
        )

        check = assessment.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment
        self.assertEqual(GateOutcome.PASS, check.outcome)
        self.assertEqual(GateOutcome.BLOCKED, assessment.gate.outcome)
        evidence = SyntheticMetricEvidence(
            engine=ML_ENGINE,
            output_semantics=summary.output_semantics,
            metric=budget.recall_at_k,
            dataset_snapshot_commitment=quality.dataset_snapshot_commitment,
            scope_commitment=quality.scope_commitment,
            population_definition_commitment=quality.population_definition_commitment,
            metric_cohort_commitment=budget.ranked_cohort_commitment,
            budget_k=budget.requested_k,
            as_of=quality.request.evaluation_as_of,
            policy_identity=criterion.policy_identity,
            evaluator_configuration_identity=criterion.evaluator_configuration_identity,
            model_identity=summary.model_identity,
            positive_support=budget.positive_support,
            negative_support=budget.negative_support,
        )
        report_check = evaluate_synthetic_algorithm_check(evidence, criterion)
        report = build_synthetic_assurance_fixture(quality, assessment, (report_check,))
        self.assertEqual(AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE, report.provenance)

    def testRankingPrecisionSupportUsesFullRankedPopulation(self):
        _, cohort = build_comparison_case([
            {
                "actual_positive": True,
                "rules_positive": True,
                "ml_positive": True,
                "score": 0.9,
                "rules_admitted": False,
            },
            {"actual_positive": False, "rules_positive": False, "ml_positive": True, "score": 0.8},
            {
                "actual_positive": False,
                "rules_positive": False,
                "ml_positive": True,
                "score": 0.7,
                "rules_admitted": False,
            },
        ])
        quality = build_cohort_quality_assessment(cohort)
        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1,))
        budget = comparison.alert_budgets[0]
        summary = quality.engines[ML_ENGINE.canonical_order]
        paired = comparison.candidate_metrics.confusion_matrix
        self.assertEqual((3, 1, 2), (
            budget.ranked_count,
            budget.positive_support,
            budget.negative_support,
        ))
        self.assertEqual((1, 0, 1), (
            paired.evaluated_count,
            paired.positive_support,
            paired.negative_support,
        ))
        self.assertEqual(budget.effective_k, budget.precision_at_k.denominator)
        criterion = ranking_bound_synthetic_criterion(
            quality,
            summary,
            budget,
            budget.precision_at_k,
            minimum_positive_support=1,
            minimum_negative_support=2,
        )

        assessment = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=(criterion,),
        )

        self.assertEqual(
            GateOutcome.PASS,
            assessment.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )
        insufficient_positive = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=(replace(criterion, minimum_positive_support=2),),
        )
        insufficient_negative = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=(replace(criterion, minimum_negative_support=3),),
        )
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            insufficient_positive.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            insufficient_negative.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )

    def testRankingSupportDoesNotRequirePairedClassifierMatrix(self):
        _, cohort = build_comparison_case([
            {
                "actual_positive": True,
                "rules_positive": True,
                "ml_positive": True,
                "score": 0.9,
                "rules_admitted": False,
            },
            {
                "actual_positive": False,
                "rules_positive": False,
                "ml_positive": True,
                "score": 0.8,
                "rules_admitted": False,
            },
        ])
        quality = build_cohort_quality_assessment(cohort)
        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1,))
        budget = comparison.alert_budgets[0]
        summary = quality.engines[ML_ENGINE.canonical_order]
        self.assertTrue(
            comparison.candidate_metrics is None or comparison.candidate_metrics.confusion_matrix is None
        )
        self.assertEqual((1, 1), (budget.positive_support, budget.negative_support))
        criterion = ranking_bound_synthetic_criterion(
            quality,
            summary,
            budget,
            budget.recall_at_k,
            minimum_positive_support=1,
            minimum_negative_support=1,
        )

        assessment = assess_engine_quality_gates(
            quality,
            comparison,
            controlled_criteria=(criterion,),
        )

        self.assertEqual(
            GateOutcome.PASS,
            assessment.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )

    def testUnavailableOrEmptyRankingCannotPassControlledCriteria(self):
        _, negatives = build_comparison_case([
            {"actual_positive": False, "rules_positive": False, "ml_positive": True, "score": 0.9},
            {"actual_positive": False, "rules_positive": False, "ml_positive": False, "score": 0.1},
        ])
        negative_quality = build_cohort_quality_assessment(negatives)
        negative_comparison = build_cohort_comparison_assessment(negatives, top_k_values=(1,))
        negative_budget = negative_comparison.alert_budgets[0]
        negative_summary = negative_quality.engines[ML_ENGINE.canonical_order]
        self.assertEqual(QualityMetricState.UNAVAILABLE, negative_budget.recall_at_k.state)
        no_positive_criterion = ranking_bound_synthetic_criterion(
            negative_quality,
            negative_summary,
            negative_budget,
            negative_budget.recall_at_k,
            minimum_positive_support=0,
        )
        no_positive_assessment = assess_engine_quality_gates(
            negative_quality,
            negative_comparison,
            controlled_criteria=(no_positive_criterion,),
        )
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            no_positive_assessment.engines[ML_ENGINE.canonical_order].dimensions[1].checks[0].assessment.outcome,
        )

        _, mixed_models = build_comparison_case([
            {
                "actual_positive": True,
                "rules_positive": True,
                "ml_positive": True,
                "score": 0.9,
                "model_version": "rank-model-v1",
            },
            {
                "actual_positive": False,
                "rules_positive": False,
                "ml_positive": False,
                "score": 0.1,
                "model_version": "rank-model-v2",
            },
        ])
        mixed_quality = build_cohort_quality_assessment(mixed_models)
        mixed_comparison = build_cohort_comparison_assessment(mixed_models, top_k_values=(1,))
        mixed_budget = mixed_comparison.alert_budgets[0]
        mixed_summary = mixed_quality.engines[ML_ENGINE.canonical_order]
        self.assertIsNone(mixed_budget.effective_k)
        unavailable_criterion = ranking_bound_synthetic_criterion(
            mixed_quality,
            mixed_summary,
            mixed_budget,
            mixed_budget.recall_at_k,
        )
        with self.assertRaisesRegex(EngineQualityGateError, "GATE_CONTROLLED_CRITERION_METRIC_UNAVAILABLE"):
            assess_engine_quality_gates(
                mixed_quality,
                mixed_comparison,
                controlled_criteria=(unavailable_criterion,),
            )

        _, ranked = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True, "score": 0.9},
        ])
        ranked_quality = build_cohort_quality_assessment(ranked)
        empty_comparison = build_cohort_comparison_assessment(ranked, top_k_values=(0,))
        empty_budget = empty_comparison.alert_budgets[0]
        empty_summary = ranked_quality.engines[ML_ENGINE.canonical_order]
        self.assertEqual(0, empty_budget.effective_k)
        empty_criterion = ranking_bound_synthetic_criterion(
            ranked_quality,
            empty_summary,
            empty_budget,
            empty_budget.recall_at_k,
        )
        with self.assertRaisesRegex(EngineQualityGateError, "GATE_CONTROLLED_CRITERION_METRIC_UNAVAILABLE"):
            assess_engine_quality_gates(
                ranked_quality,
                empty_comparison,
                controlled_criteria=(empty_criterion,),
            )

    def testPopulationLimitationsRemainVisibleUnderPolicyBlock(self):
        _, cohort = build_quality_case([(True, None)])
        quality = build_cohort_quality_assessment(cohort)

        assessment = assess_engine_quality_gates(quality)
        data_dimension = assessment.engines[0].dimensions[1]

        self.assertEqual(GateOutcome.BLOCKED, data_dimension.gate.outcome)
        self.assertEqual(2, len(data_dimension.checks))
        self.assertEqual(GateOutcome.BLOCKED, data_dimension.checks[0].assessment.outcome)
        self.assertEqual(GateOutcome.INSUFFICIENT_EVIDENCE, data_dimension.checks[1].assessment.outcome)
        self.assertEqual(
            quality.engines[0].metrics + (quality.engines[0].sample_adequacy,),
            assessment.engines[0].metrics,
        )

    def testPairedComparisonEvidenceIsBoundToTheSameSnapshotAndEngineModels(self):
        _, cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True},
            {"actual_positive": False, "rules_positive": False, "ml_positive": True},
        ])
        quality = build_cohort_quality_assessment(cohort)
        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1,))

        assessment = assess_engine_quality_gates(quality, comparison)

        self.assertEqual(comparison, assessment.context.comparison_assessment)
        self.assertEqual(comparison.baseline_metrics.metrics, assessment.engines[0].comparison_metrics)
        self.assertEqual(comparison.candidate_metrics.metrics, assessment.engines[1].comparison_metrics)
        self.assertEqual(quality.cohort_identity_commitment, comparison.cohort_identity_commitment)
        self.assertEqual(
            quality.engine_subset_commitments,
            tuple((binding.engine, binding.eligible_subset_commitment)
                  for binding in assessment.context.engine_models),
        )
        report = build_private_assurance_assessment(quality, assessment)
        report_payload = report.to_payload()
        self.assertEqual(
            quality.cohort_identity_commitment,
            report_payload["assessmentContext"]["cohortIdentityCommitment"],
        )
        self.assertEqual(
            comparison.cohort_identity_commitment,
            report_payload["pairedComparison"]["cohortIdentityCommitment"],
        )
        rendered_report = serialize_private_assurance_assessment(report)
        self.assertNotIn("eval_", rendered_report)
        self.assertNotIn("txnref_", rendered_report)
        _, unrelated_cohort = build_quality_case([(True, None)])
        with self.assertRaisesRegex(EngineQualityGateError, "GATE_COMPARISON_COHORT_MISMATCH"):
            assess_engine_quality_gates(build_cohort_quality_assessment(unrelated_cohort), comparison)

    def testSameSnapshotAndModelCannotMixComparisonAndQualityFromDifferentEvidenceSubsets(self):
        rows = [
            ml_row(1, True, True),
            ml_row(2, False, False),
        ]
        dataset = build_dataset(rows)
        request = cohort_request(dataset)
        occurrences = (commitment(9801), commitment(9802))
        full_contexts = tuple(
            owner_context(
                row,
                occurrence,
                actual_positive=(index == 0),
                binding=None,
            )
            for index, (row, occurrence) in enumerate(zip(rows, occurrences))
        )
        full_contexts = tuple(
            replace(
                context,
                engine_evidence=(
                    exact_binding(
                        rows[index], occurrences[index], engine=RULES_ENGINE,
                        execution=ExecutionObservation.EXECUTED,
                    ),
                    exact_binding(
                        rows[index], occurrences[index], engine=ML_ENGINE,
                        execution=ExecutionObservation.EXECUTED,
                    ),
                ),
            )
            for index, context in enumerate(full_contexts)
        )
        cohort_a = CohortBuilder.build(dataset, request, full_contexts)
        reduced_second_context = replace(
            full_contexts[1],
            engine_evidence=(),
        )
        cohort_b = CohortBuilder.build(dataset, request, (full_contexts[0], reduced_second_context))
        quality_b = build_cohort_quality_assessment(cohort_b)
        comparison_a = build_cohort_comparison_assessment(cohort_a, top_k_values=(1,))

        self.assertEqual(dataset.source_sha256, cohort_a.dataset_snapshot_commitment)
        self.assertEqual(cohort_a.request, cohort_b.request)
        self.assertEqual(
            quality_b.engines[ML_ENGINE.canonical_order].model_identity,
            comparison_a.candidate_model_identity,
        )
        self.assertEqual(2, comparison_a.compared_count)
        self.assertEqual(
            1,
            quality_b.engines[ML_ENGINE.canonical_order].complete_admitted_evidence_count,
        )
        with self.assertRaisesRegex(EngineQualityGateError, "GATE_COMPARISON_COHORT_MISMATCH"):
            assess_engine_quality_gates(quality_b, comparison_a)

    def testSyntheticCriterionUsesRawValuesAndDeclaredBoundaryDirection(self):
        evidence, criterion = synthetic_metric_case()

        self.assertEqual(GateOutcome.PASS, compare_synthetic_metric_criterion(evidence, criterion).outcome)
        below_threshold = replace(criterion, threshold=0.80000001)
        self.assertEqual(GateOutcome.FAIL, compare_synthetic_metric_criterion(evidence, below_threshold).outcome)
        strict_above = replace(criterion, direction=CriterionDirection.GREATER_THAN, threshold=0.79)
        strict_equal = replace(criterion, direction=CriterionDirection.GREATER_THAN, threshold=0.8)
        self.assertEqual(GateOutcome.PASS, compare_synthetic_metric_criterion(evidence, strict_above).outcome)
        self.assertEqual(GateOutcome.FAIL, compare_synthetic_metric_criterion(evidence, strict_equal).outcome)
        strict_below = replace(criterion, direction=CriterionDirection.LESS_THAN, threshold=0.81)
        strict_equal_upper = replace(criterion, direction=CriterionDirection.LESS_THAN, threshold=0.8)
        self.assertEqual(GateOutcome.PASS, compare_synthetic_metric_criterion(evidence, strict_below).outcome)
        self.assertEqual(GateOutcome.FAIL, compare_synthetic_metric_criterion(evidence, strict_equal_upper).outcome)
        at_most = replace(criterion, direction=CriterionDirection.AT_MOST, threshold=0.8)
        self.assertEqual(GateOutcome.PASS, compare_synthetic_metric_criterion(evidence, at_most).outcome)

        expected = {
            CriterionDirection.AT_LEAST: (GateOutcome.FAIL, GateOutcome.PASS, GateOutcome.PASS),
            CriterionDirection.GREATER_THAN: (GateOutcome.FAIL, GateOutcome.FAIL, GateOutcome.PASS),
            CriterionDirection.AT_MOST: (GateOutcome.PASS, GateOutcome.PASS, GateOutcome.FAIL),
            CriterionDirection.LESS_THAN: (GateOutcome.PASS, GateOutcome.FAIL, GateOutcome.FAIL),
        }
        for direction, outcomes in expected.items():
            for value, outcome in zip((0.79, 0.8, 0.81), outcomes):
                metric_value = QualityMetricResult(
                    QualityMetricKind.PRECISION,
                    QualityMetricState.APPLICABLE,
                    int(value * 100),
                    100,
                    value,
                    None,
                    MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
                )
                bound_evidence = replace(evidence, metric=metric_value)
                bound_criterion = replace(criterion, direction=direction, threshold=0.8)
                self.assertEqual(outcome, compare_synthetic_metric_criterion(bound_evidence, bound_criterion).outcome)

    def testSyntheticCriterionRejectsIdentityAndDenominatorMismatches(self):
        evidence, criterion = synthetic_metric_case()

        with self.assertRaisesRegex(EngineQualityGateError, "CONTEXT_MISMATCH"):
            compare_synthetic_metric_criterion(evidence, replace(criterion, policy_identity="9" * 64))
        with self.assertRaisesRegex(EngineQualityGateError, "CONTEXT_MISMATCH"):
            compare_synthetic_metric_criterion(evidence, replace(criterion, scope_commitment="8" * 64))
        with self.assertRaisesRegex(EngineQualityGateError, "CONTEXT_MISMATCH"):
            compare_synthetic_metric_criterion(evidence, replace(criterion, dataset_snapshot_commitment="9" * 64))
        with self.assertRaisesRegex(EngineQualityGateError, "DENOMINATOR_MISMATCH"):
            compare_synthetic_metric_criterion(
                evidence,
                replace(criterion, denominator_basis=MetricDenominatorBasis.PAIRED_LABELLED_ENGINE_INTERSECTION),
            )

    def testSyntheticCriterionBindsMetricCohortAndExactBudget(self):
        metric = QualityMetricResult(
            QualityMetricKind.PRECISION_AT_K,
            QualityMetricState.APPLICABLE,
            4,
            5,
            0.8,
            None,
            MetricDenominatorBasis.DECLARED_ALERT_BUDGET_K,
        )
        evidence, criterion = synthetic_metric_case(metric=metric, budget_k=5)
        criterion = replace(criterion, minimum_denominator=5)

        self.assertEqual(GateOutcome.PASS, compare_synthetic_metric_criterion(evidence, criterion).outcome)
        with self.assertRaisesRegex(EngineQualityGateError, "CONTEXT_MISMATCH"):
            compare_synthetic_metric_criterion(evidence, replace(criterion, budget_k=10))
        with self.assertRaisesRegex(EngineQualityGateError, "CONTEXT_MISMATCH"):
            compare_synthetic_metric_criterion(evidence, replace(criterion, metric_cohort_commitment="9" * 64))

    def testWrongEngineMetricSemanticsAreRejected(self):
        with self.assertRaisesRegex(EngineQualityGateError, "SEMANTICS_MISMATCH"):
            synthetic_metric_case(engine=ENGINES[4], semantics=EngineOutputSemantics.EXACT_ML_PREDICTION)

        evidence, criterion = synthetic_metric_case()
        with self.assertRaisesRegex(EngineQualityGateError, "CONTEXT_MISMATCH"):
            compare_synthetic_metric_criterion(
                evidence,
                replace(
                    criterion,
                    engine=ENGINES[0],
                    output_semantics=EngineOutputSemantics.DECISION_CONTRIBUTOR,
                    model_identity=None,
                ),
            )

    def testUnavailableMetricAndInadequateDenominatorAreNotPositive(self):
        unavailable = QualityMetricResult(
            QualityMetricKind.PRECISION,
            QualityMetricState.INSUFFICIENT_EVIDENCE,
            None,
            None,
            None,
            QualityMetricReason.NO_COMPARABLE_CLASSIFIER_EVIDENCE,
            None,
        )
        evidence, criterion = synthetic_metric_case(metric=unavailable)
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            compare_synthetic_metric_criterion(evidence, criterion).outcome,
        )

        small_metric = QualityMetricResult(
            QualityMetricKind.PRECISION,
            QualityMetricState.APPLICABLE,
            1,
            2,
            0.5,
            None,
            MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
        )
        small_evidence, small_criterion = synthetic_metric_case(metric=small_metric)
        self.assertEqual(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            compare_synthetic_metric_criterion(small_evidence, small_criterion).outcome,
        )

    def testCalibrationCanBeNotApplicableOnlyForNonProbabilisticDiagnostic(self):
        metric = QualityMetricResult(
            QualityMetricKind.CALIBRATION_ERROR,
            QualityMetricState.NOT_APPLICABLE,
            None,
            None,
            None,
            QualityMetricReason.METRIC_NOT_APPLICABLE,
            None,
        )
        evidence, criterion = synthetic_metric_case(
            metric=metric,
            engine=ENGINES[4],
            semantics=EngineOutputSemantics.BOUNDED_DIAGNOSTIC,
            model_identity=None,
            applicability=SyntheticCriterionApplicability.NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE,
        )
        self.assertEqual(GateOutcome.NOT_APPLICABLE, compare_synthetic_metric_criterion(evidence, criterion).outcome)

        mandatory_coverage = replace(metric, kind=QualityMetricKind.EVIDENCE_COVERAGE)
        coverage_evidence, coverage_criterion = synthetic_metric_case(
            metric=mandatory_coverage,
            engine=ENGINES[4],
            semantics=EngineOutputSemantics.BOUNDED_DIAGNOSTIC,
            model_identity=None,
        )
        with self.assertRaisesRegex(EngineQualityGateError, "MARKED_NOT_APPLICABLE"):
            compare_synthetic_metric_criterion(coverage_evidence, coverage_criterion)

    def testInvalidNumericMetricIsRejectedByExistingMetricContract(self):
        with self.assertRaisesRegex(CohortMetricError, "APPLICABLE_QUALITY_METRIC_INVALID"):
            QualityMetricResult(
                QualityMetricKind.PRECISION,
                QualityMetricState.APPLICABLE,
                1,
                2,
                math.nan,
                None,
                MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
            )

    def testAggregationPrecedenceAndEmptyInputNeverPass(self):
        passed = GateAssessment(GateOutcome.PASS)
        blocked = GateAssessment(
            GateOutcome.BLOCKED,
            (AssuranceReason(ReasonCode.QUALITY_GATE_POLICY_UNAVAILABLE),),
        )
        insufficient = GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
        )
        failed = GateAssessment(
            GateOutcome.FAIL,
            (AssuranceReason(ReasonCode.GATE_CRITERION_FAILED),),
        )

        self.assertEqual(GateOutcome.FAIL, _aggregate_gates((passed, passed, blocked, insufficient, failed)).outcome)
        empty = _aggregate_gates(())
        self.assertEqual(GateOutcome.BLOCKED, empty.outcome)
        self.assertEqual(ReasonCode.QUALITY_GATE_POLICY_UNAVAILABLE, empty.reasons[0].code)

        not_applicable = GateAssessment(
            GateOutcome.NOT_APPLICABLE,
            (AssuranceReason(ReasonCode.METRIC_NOT_APPLICABLE),),
        )
        with self.assertRaisesRegex(EngineQualityGateError, "MANDATORY_DIMENSION_CHECK_NOT_APPLICABLE"):
            GateDimensionAssessment(
                GateDimension.IMPLEMENTATION_READINESS,
                (GateCheckAssessment(GateCheckKind.IMPLEMENTATION_EVIDENCE, not_applicable),),
                not_applicable,
            )

    def testFreshnessUsesBoundContextAndOnlyAuthoritativeExpiry(self):
        _, cohort = build_quality_case([(True, None)])
        assessment = assess_engine_quality_gates(build_cohort_quality_assessment(cohort))
        later = datetime(2030, 1, 1, tzinfo=UTC)

        self.assertEqual(
            GateFreshness.UNVERIFIED,
            validate_gate_assessment_freshness(assessment, assessment.context, later),
        )
        changed = replace(assessment.context, dataset_snapshot_commitment="9" * 64)
        self.assertEqual(GateFreshness.STALE, validate_gate_assessment_freshness(assessment, changed, later))
        changed_authority = replace(assessment.context, owner_authority_identity="a" * 64)
        self.assertEqual(
            GateFreshness.STALE,
            validate_gate_assessment_freshness(assessment, changed_authority, later),
        )
        changed_model_bindings = list(assessment.context.engine_models)
        changed_model_bindings[ML_ENGINE.canonical_order] = replace(
            changed_model_bindings[ML_ENGINE.canonical_order],
            model_identity=ModelIdentity(MODEL_NAME, "model-2", FEATURE_VERSION, MODEL_ARTIFACT),
            model_identity_group_count=1,
        )
        changed_model = replace(assessment.context, engine_models=tuple(changed_model_bindings))
        self.assertEqual(GateFreshness.STALE, validate_gate_assessment_freshness(assessment, changed_model, later))

        authorized = replace(
            assessment.context,
            gate_policy_identity="a" * 64,
            evaluator_configuration_identity="b" * 64,
            owner_authority_identity="c" * 64,
        )
        authorized_assessment = replace(assessment, context=authorized)
        self.assertEqual(
            GateFreshness.UNVERIFIED,
            validate_gate_assessment_freshness(authorized_assessment, authorized, later),
        )
        expiring = replace(authorized, authoritative_expires_at=datetime(2027, 1, 1, tzinfo=UTC))
        expired_assessment = replace(assessment, context=expiring)
        self.assertEqual(
            GateFreshness.EXPIRED,
            validate_gate_assessment_freshness(expired_assessment, expiring, later),
        )


class PrivateAssuranceReportTest(unittest.TestCase):
    def testSyntheticReportCannotBeRelabelledAsUnavailable(self):
        _, cohort = build_quality_case([(True, True)])
        quality = build_cohort_quality_assessment(cohort)
        gates = assess_engine_quality_gates(quality)
        report = build_private_assurance_assessment(quality, gates)

        self.assertFalse(report.synthetic_algorithm_checks)
        payload = report.to_payload()
        text = format_private_assurance_text(report)
        self.assertEqual(
            AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE.value,
            payload["assessmentContext"]["sourceClassification"],
        )
        self.assertEqual("NON_AUTHORITATIVE", payload["summary"]["authority"])
        self.assertIn("Source classification: SYNTHETIC_ALGORITHM_FIXTURE", text)
        self.assertIn("Measured gate outcome: BLOCKED (NON_AUTHORITATIVE)", text)
        with self.assertRaisesRegex(AssuranceReportError, "SOURCE_PROVENANCE_MISMATCH"):
            replace(report, provenance=AssuranceProvenance.UNAVAILABLE)

    def testSyntheticCriterionCannotAttachToForeignCohort(self):
        _, source_cohort = build_quality_case([(True, True)])
        _, target_cohort = build_quality_case([(True, False)])
        source_quality = build_cohort_quality_assessment(source_cohort)
        target_quality = build_cohort_quality_assessment(target_cohort)
        target_gates = assess_engine_quality_gates(target_quality)
        source_summary = source_quality.engines[ML_ENGINE.canonical_order]
        evidence, criterion = quality_bound_synthetic_case(
            source_quality,
            source_summary,
            metric(source_summary, QualityMetricKind.PRECISION),
        )
        foreign_check = evaluate_synthetic_algorithm_check(evidence, criterion)

        with self.assertRaisesRegex(AssuranceReportError, "SYNTHETIC_CHECK_SOURCE_MISMATCH"):
            build_synthetic_assurance_fixture(target_quality, target_gates, (foreign_check,))

    def testComposedFixtureKeepsAlgorithmResultsSeparateFromRealGateSummary(self):
        _, cohort = build_comparison_case([
            {"actual_positive": True, "rules_positive": True, "ml_positive": True},
            {"actual_positive": False, "rules_positive": False, "ml_positive": True},
        ])
        quality = build_cohort_quality_assessment(cohort)
        comparison = build_cohort_comparison_assessment(cohort, top_k_values=(1,))
        gates = assess_engine_quality_gates(quality, comparison)
        ml_summary = quality.engines[ML_ENGINE.canonical_order]
        precision = metric(ml_summary, QualityMetricKind.PRECISION)
        self.assertEqual(QualityMetricState.APPLICABLE, precision.state)

        evidence, criterion = quality_bound_synthetic_case(quality, ml_summary, precision)
        passing_check = evaluate_synthetic_algorithm_check(evidence, criterion)
        failing_check = evaluate_synthetic_algorithm_check(
            evidence,
            replace(criterion, threshold=0.9),
        )
        diagnostic = quality.engines[ENGINES[4].canonical_order]
        calibration = metric(diagnostic, QualityMetricKind.CALIBRATION_ERROR)
        diagnostic_evidence, diagnostic_criterion = quality_bound_synthetic_case(
            quality,
            diagnostic,
            calibration,
            applicability=SyntheticCriterionApplicability.NON_PROBABILISTIC_CALIBRATION_NOT_APPLICABLE,
        )
        not_applicable_check = evaluate_synthetic_algorithm_check(diagnostic_evidence, diagnostic_criterion)
        report = build_synthetic_assurance_fixture(
            quality,
            gates,
            (passing_check, failing_check, not_applicable_check),
        )
        composed_report = build_private_assurance_assessment(quality, gates)

        self.assertEqual(
            AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE.value,
            composed_report.to_payload()["assessmentContext"]["sourceClassification"],
        )
        with self.assertRaisesRegex(AssuranceReportError, "PROVENANCE_UNVERIFIED"):
            replace(composed_report, provenance=AssuranceProvenance.AUTHORIZED_ADMITTED_EMPIRICAL)

        first = serialize_private_assurance_assessment(report)
        second = serialize_private_assurance_assessment(report)
        payload = loads_strict_json(first)
        text = format_private_assurance_text(report)

        self.assertEqual(first, second)
        self.assertEqual(AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE.value,
                         payload["assessmentContext"]["sourceClassification"])
        self.assertEqual(GateOutcome.BLOCKED.value, payload["summary"]["measuredGateOutcome"])
        self.assertEqual(6, len(payload["engines"]))
        self.assertEqual(tuple(engine.engine_id for engine in ENGINES),
                         tuple(engine["engineId"] for engine in payload["engines"]))
        self.assertTrue(all(engine["gateOutcome"] == GateOutcome.BLOCKED.value for engine in payload["engines"]))
        self.assertTrue(all(engine["runtimeRegistration"] == "NOT_ASSESSED" for engine in payload["engines"]))
        feedback_metric = next(
            item for item in payload["cohortMetrics"] if item["metric"] == QualityMetricKind.FEEDBACK_COVERAGE.value
        )
        self.assertEqual(QualityMetricState.UNAVAILABLE.value, feedback_metric["state"])
        self.assertIsNone(feedback_metric["value"])
        fixture_outcomes = {item["outcome"] for item in payload["syntheticAlgorithmFixtureChecks"]}
        self.assertEqual(
            {GateOutcome.PASS.value, GateOutcome.FAIL.value, GateOutcome.NOT_APPLICABLE.value},
            fixture_outcomes,
        )
        self.assertIn("Measured gate outcome: BLOCKED (NON_AUTHORITATIVE)", text)
        self.assertIn(f"Synthetic fixture {ML_ENGINE.engine_id} {QualityMetricKind.PRECISION.value}: PASS", text)
        for engine in payload["engines"]:
            self.assertIn(f"Engine {engine['engineId']}: {engine['gateOutcome']}", text)
        for hidden_field in ("transactionReference", "evaluationRecordId", "modelTrainingLabel"):
            self.assertNotIn(hidden_field, first)

        body = dict(payload)
        commitment = body.pop("assessmentCommitment")
        self.assertEqual(64, len(commitment))
        canonical_body = dumps_strict_json(body, sort_keys=True, separators=(",", ":")).encode()
        self.assertEqual(commitment, sha256_hex(canonical_body))

        malformed_check = copy(passing_check)
        object.__setattr__(malformed_check, "value", math.nan)
        with self.assertRaisesRegex(AssuranceReportError, "SYNTHETIC_CHECK_RESULT_MISMATCH"):
            replace(
                report,
                synthetic_algorithm_checks=(malformed_check, failing_check, not_applicable_check),
            )

    def testUnavailableSourceClassificationAndUnsafeFreeFormDataAreRejected(self):
        dataset = build_dataset(
            [ml_row(1, True, True)],
            source_origin=DatasetSourceOrigin.UNVERIFIED_EXTERNAL,
        )
        cohort = CohortBuilder.build(
            dataset,
            cohort_request(dataset, synthetic_fixture=False),
            (),
        )
        quality = build_cohort_quality_assessment(cohort)
        gates = assess_engine_quality_gates(quality)

        report = build_private_assurance_assessment(quality, gates)

        self.assertEqual(
            AssuranceProvenance.UNAVAILABLE.value,
            report.to_payload()["assessmentContext"]["sourceClassification"],
        )
        self.assertEqual(0, quality.cohort_member_count)
        self.assertTrue(all(item.evaluated_count == 0 for item in quality.engines))
        self.assertTrue(all(item.confusion_matrix is None for item in quality.engines))
        self.assertTrue(all(item.actual_executed_count == 0 for item in quality.engines))
        self.assertEqual(GateOutcome.BLOCKED, gates.gate.outcome)
        self.assertEqual(GateOutcome.BLOCKED, report.to_payload()["summary"]["measuredGateOutcome"])
        self.assertIsNone(gates.context.gate_policy_identity)
        self.assertFalse(report.to_payload()["syntheticAlgorithmFixtureChecks"])
        with self.assertRaisesRegex(AssuranceReportError, "PROVENANCE_UNVERIFIED"):
            replace(report, provenance=AssuranceProvenance.AUTHORIZED_ADMITTED_EMPIRICAL)
        with self.assertRaisesRegex(AssuranceReportError, "SOURCE_PROVENANCE_MISMATCH"):
            replace(report, provenance=AssuranceProvenance.SYNTHETIC_ALGORITHM_FIXTURE)
        with self.assertRaisesRegex(CohortMetricError, "SOURCE_LIMITATIONS_MISMATCH"):
            replace(quality, limitations=("token=private-value",))
        with self.assertRaisesRegex(CohortMetricError, "SOURCE_LIMITATIONS_MISMATCH"):
            replace(quality, limitations=("x" * 10_000,))
        invalid_engine = copy(gates.engines[0])
        object.__setattr__(invalid_engine, "candidate_count", -1)
        invalid_gates = replace(gates, engines=(invalid_engine, *gates.engines[1:]))
        with self.assertRaisesRegex(AssuranceReportError, "ENGINE_EVIDENCE_MISMATCH"):
            build_private_assurance_assessment(quality, invalid_gates)
        caller_selected_policy = replace(
            gates,
            context=replace(
                gates.context,
                gate_policy_identity="a" * 64,
                evaluator_configuration_identity="b" * 64,
                owner_authority_identity="c" * 64,
            ),
        )
        with self.assertRaisesRegex(AssuranceReportError, "GATE_RESULT_NOT_REPRODUCIBLE"):
            build_private_assurance_assessment(quality, caller_selected_policy)


def synthetic_metric_case(
    *,
    metric=None,
    engine=ML_ENGINE,
    semantics=EngineOutputSemantics.EXACT_ML_PREDICTION,
    model_identity=None,
    budget_k=None,
    applicability=SyntheticCriterionApplicability.REQUIRED,
):
    if engine == ML_ENGINE and model_identity is None:
        model_identity = ModelIdentity(MODEL_NAME, MODEL_VERSION, FEATURE_VERSION, MODEL_ARTIFACT)
    metric = metric or QualityMetricResult(
        QualityMetricKind.PRECISION,
        QualityMetricState.APPLICABLE,
        8,
        10,
        0.8,
        None,
        MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
    )
    bindings = {
        "dataset_snapshot_commitment": "7" * 64,
        "scope_commitment": SCOPE,
        "population_definition_commitment": POPULATION,
        "metric_cohort_commitment": "8" * 64,
        "budget_k": budget_k,
        "as_of": EVALUATION_AS_OF,
        "policy_identity": INCLUSION_POLICY,
        "evaluator_configuration_identity": "6" * 64,
        "model_identity": model_identity,
    }
    evidence = SyntheticMetricEvidence(engine, semantics, metric, **bindings)
    criterion = SyntheticMetricCriterion(
        engine=engine,
        output_semantics=semantics,
        applicability=applicability,
        metric=metric.kind,
        direction=CriterionDirection.AT_LEAST,
        threshold=0.8,
        minimum_denominator=10,
        denominator_basis=metric.denominator_basis or MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
        **bindings,
    )
    return evidence, criterion


def quality_bound_synthetic_case(
    quality,
    summary,
    metric_result,
    *,
    applicability=SyntheticCriterionApplicability.REQUIRED,
):
    engine = summary.engine
    bindings = {
        "engine": engine,
        "dataset_snapshot_commitment": quality.dataset_snapshot_commitment,
        "scope_commitment": quality.scope_commitment,
        "population_definition_commitment": quality.population_definition_commitment,
        "metric_cohort_commitment": summary.eligible_subset_commitment,
        "budget_k": None,
        "as_of": quality.request.evaluation_as_of,
        "policy_identity": SYNTHETIC_GATE_POLICY,
        "evaluator_configuration_identity": "a" * 64,
        "model_identity": summary.model_identity,
    }
    evidence = SyntheticMetricEvidence(
        output_semantics=summary.output_semantics,
        metric=metric_result,
        **bindings,
    )
    criterion = SyntheticMetricCriterion(
        output_semantics=summary.output_semantics,
        applicability=applicability,
        metric=metric_result.kind,
        direction=CriterionDirection.AT_LEAST,
        threshold=metric_result.value or 0.0,
        minimum_denominator=1,
        denominator_basis=metric_result.denominator_basis or MetricDenominatorBasis.SCORED_LABEL_ELIGIBLE_COHORT,
        **bindings,
    )
    return evidence, criterion


def ranking_bound_synthetic_criterion(
    quality,
    summary,
    budget,
    metric_result,
    *,
    minimum_positive_support=None,
    minimum_negative_support=None,
):
    return SyntheticMetricCriterion(
        engine=ML_ENGINE,
        output_semantics=summary.output_semantics,
        applicability=SyntheticCriterionApplicability.REQUIRED,
        metric=metric_result.kind,
        direction=CriterionDirection.AT_LEAST,
        threshold=metric_result.value or 0.0,
        minimum_denominator=1,
        minimum_positive_support=minimum_positive_support,
        minimum_negative_support=minimum_negative_support,
        denominator_basis=metric_result.denominator_basis or (
            MetricDenominatorBasis.ML_RANKABLE_LABELLED_COHORT
            if metric_result.kind == QualityMetricKind.RECALL_AT_K
            else MetricDenominatorBasis.DECLARED_ALERT_BUDGET_K
        ),
        dataset_snapshot_commitment=quality.dataset_snapshot_commitment,
        scope_commitment=quality.scope_commitment,
        population_definition_commitment=quality.population_definition_commitment,
        metric_cohort_commitment=budget.ranked_cohort_commitment,
        budget_k=budget.requested_k,
        as_of=quality.request.evaluation_as_of,
        policy_identity=SYNTHETIC_GATE_POLICY,
        evaluator_configuration_identity=commitment(9913),
        model_identity=summary.model_identity,
    )


if __name__ == "__main__":
    unittest.main()
