from dataclasses import replace
from datetime import datetime, timedelta, timezone
import unittest

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    AssuranceContractError,
    AssuranceReason,
    CoverageAssessment,
    CoverageCompleteness,
    CoverageFreshness,
    EvidenceObservation,
    EvidenceOwner,
    EvidenceState,
    ExecutionObservation,
    EvidenceSubject,
    EvidenceTimeBasis,
    ReasonCode,
    RetentionPolicyState,
    canonical_engine_identities,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_builder import (
    CohortBuildError,
    CohortBuilder,
    CohortLabelObservation,
    CohortLabelState,
    CohortOwnerContext,
    CohortPurpose,
    CohortRequest,
    CohortStatus,
    EngineExecutionEvidence,
    EngineEvidenceBinding,
    ModelIdentity,
)
from offline_evaluation.feedback_dataset_evaluation.cohort_quality import build_cohort_quality_assessment
from offline_evaluation.feedback_dataset_evaluation.dataset_reader import read_feedback_dataset_jsonl
from offline_evaluation.feedback_dataset_evaluation.evidence_eligibility import (
    CoverageWindowRequirement,
    EvidenceUse,
)
from offline_evaluation.feedback_dataset_evaluation.models import (
    DatasetSourceOrigin,
    FeedbackDataset,
    feedback_dataset_content_commitment,
)
from offline_evaluation.feedback_dataset_evaluation.dataset_schema import MAX_DATASET_RECORDS

try:
    from feedback_dataset_fixtures import jsonl, jsonl_file, record
except ModuleNotFoundError:
    from offline_evaluation.feedback_dataset_evaluation.feedback_dataset_fixtures import jsonl, jsonl_file, record


UTC = timezone.utc
FEEDBACK_FROM = datetime(2026, 6, 1, tzinfo=UTC)
FEEDBACK_TO = datetime(2026, 6, 9, 23, 59, 59, tzinfo=UTC)
EVENT_FROM = datetime(2026, 6, 3, 11, 58, tzinfo=UTC)
EVENT_TO = datetime(2026, 6, 3, 11, 58, tzinfo=UTC)
DECISION_FROM = datetime(2026, 6, 3, 0, 0, tzinfo=UTC)
DECISION = datetime(2026, 6, 3, 11, 59, tzinfo=UTC)
PUBLISHED = datetime(2026, 6, 3, 12, 1, tzinfo=UTC)
EVIDENCE_CUTOFF = datetime(2026, 6, 15, 0, 0, tzinfo=UTC)
LABEL_AS_OF = datetime(2026, 6, 15, 0, 0, tzinfo=UTC)
MATURITY_CUTOFF = datetime(2026, 6, 10, 0, 0, tzinfo=UTC)
EVALUATION_AS_OF = datetime(2026, 6, 16, 0, 0, tzinfo=UTC)
SCOPE = "a" * 64
POPULATION = "b" * 64
POLICY = "c" * 64
EPOCH = "d" * 64
SOURCE_KEY = "e" * 64
SOURCE_BINDING = "f" * 64
EVIDENCE_IDENTITY = "1" * 64
RETENTION_POLICY = "2" * 64
COVERAGE_POLICY = "7" * 64
LABEL_POLICY = "3" * 64
LABEL_AUTHORITY = "4" * 64
LABEL_COMMITMENT = "5" * 64
LABEL_ELIGIBILITY_POLICY = "6" * 64
ENGINES = canonical_engine_identities()
ML_ENGINE = ENGINES[1]
GRAPH_ENGINE = ENGINES[5]


def commitment(value: int) -> str:
    return f"{value:064x}"


def build_dataset(*records: dict[str, object], truncated: bool = False):
    metadata_overrides = {"truncated": truncated}
    if truncated:
        metadata_overrides["rawRowsRead"] = len(records) + 1
    payload = jsonl(*records, metadata_overrides=metadata_overrides)
    with jsonl_file(payload) as path:
        return read_feedback_dataset_jsonl(path, source_origin=DatasetSourceOrigin.SYNTHETIC_FIXTURE)


def build_dataset_for_feedback_window(*records: dict[str, object], feedback_to: datetime):
    payload = jsonl(
        *records,
        metadata_overrides={
            "fromInclusive": FEEDBACK_FROM.isoformat().replace("+00:00", "Z"),
            "toInclusive": feedback_to.isoformat().replace("+00:00", "Z"),
        },
    )
    with jsonl_file(payload) as path:
        return read_feedback_dataset_jsonl(path, source_origin=DatasetSourceOrigin.SYNTHETIC_FIXTURE)


def request_for(dataset, **overrides) -> CohortRequest:
    values = {
        "scope_commitment": SCOPE,
        "population_definition_commitment": POPULATION,
        "snapshot_commitment": dataset.source_sha256,
        "inclusion_policy_commitment": POLICY,
        "feedback_from_inclusive": FEEDBACK_FROM,
        "feedback_to_inclusive": FEEDBACK_TO,
        "event_from_inclusive": EVENT_FROM,
        "event_to_inclusive": EVENT_TO,
        "decision_from_inclusive": DECISION_FROM,
        "decision_to_inclusive": DECISION,
        "label_as_of": LABEL_AS_OF,
        "evidence_cutoff": EVIDENCE_CUTOFF,
        "evaluation_as_of": EVALUATION_AS_OF,
        "purpose": CohortPurpose.ENGINE_EVALUATION,
        "synthetic_fixture": True,
        "label_policy_commitment": LABEL_ELIGIBILITY_POLICY,
        "label_maturity_cutoff": MATURITY_CUTOFF,
        "label_maturity_policy_commitment": LABEL_POLICY,
    }
    values.update(overrides)
    return CohortRequest(**values)


def ml_record(**overrides):
    identity = {
        "mlModelName": "fraud-model",
        "mlModelVersion": "model-12",
        "mlFeatureContractVersion": "features-4",
        "mlModelArtifactSha256": "a" * 64,
    }
    identity.update(overrides)
    return record(**identity)


def label_observation(
        occurrence: str,
        state: CohortLabelState = CohortLabelState.CONFIRMED_FRAUD,
        available_at: datetime = datetime(2026, 6, 3, 12, 5, tzinfo=UTC),
        label_value: str | None = None,
) -> CohortLabelObservation:
    label = label_value or (
        LABEL_COMMITMENT if state == CohortLabelState.CONFIRMED_FRAUD else commitment(6)
    )
    return CohortLabelObservation(
        state=state,
        owner=EvidenceOwner.ALERT_SERVICE,
        scope_commitment=SCOPE,
        occurrence_commitment=occurrence,
        label_commitment=label,
        authority_commitment=LABEL_AUTHORITY,
        policy_commitment=LABEL_ELIGIBILITY_POLICY,
        available_at=available_at,
        committed_at=available_at + timedelta(minutes=1),
    )


def engine_binding(
        record_value,
        occurrence: str,
        engine=ML_ENGINE,
        owner=None,
        execution_owner=None,
        basis=EvidenceTimeBasis.SCORING_TIME,
        use=EvidenceUse.SCORING_TIME_COMPARISON,
        model_identity=None,
        execution=None,
        observation_state=EvidenceState.PRESENT,
        observed_offset=timedelta(0),
        coverage_completeness=CoverageCompleteness.COMPLETE,
        source_binding=SOURCE_BINDING,
        evidence_identity=EVIDENCE_IDENTITY,
        coverage_population=POPULATION,
        population_mapping_commitment=None,
        coverage_cutoff=EVIDENCE_CUTOFF,
) -> EngineEvidenceBinding:
    owner_was_supplied = owner is not None
    if owner is None:
        owner = (
            EvidenceOwner.FEATURE_ENRICHER_SERVICE
            if engine in ENGINES[2:]
            else EvidenceOwner.FRAUD_SCORING_SERVICE
        )
    event_time = datetime.fromisoformat(record_value["scoredAt"].replace("Z", "+00:00"))
    if basis == EvidenceTimeBasis.RETROSPECTIVE:
        effective_at = event_time + timedelta(hours=1)
        observed_at = event_time + timedelta(hours=2)
        committed_at = event_time + timedelta(hours=3)
    else:
        effective_at = event_time
        observed_at = event_time
        committed_at = event_time + timedelta(minutes=1)
    subject = EvidenceSubject(
        engine=engine,
        owner=owner,
        occurrence_commitment=occurrence,
        scope_commitment=SCOPE,
        time_basis=basis,
        source_binding_commitment=source_binding,
        evidence_identity_commitment=evidence_identity,
        coverage_population_commitment=coverage_population,
        source_epoch_commitment=EPOCH,
        source_key_commitment=SOURCE_KEY,
        effective_at=effective_at,
        observed_at=observed_at + observed_offset,
        committed_at=committed_at,
    )
    observation = EvidenceObservation(
        subject,
        observation_state,
        AssuranceReason(ReasonCode.EVIDENCE_ABSENT) if observation_state == EvidenceState.ABSENT else None,
    )
    coverage = CoverageAssessment(
        engine=engine,
        scope_commitment=SCOPE,
        population_commitment=coverage_population,
        source_epoch_commitment=EPOCH,
        source_key_commitment=SOURCE_KEY,
        cutoff=coverage_cutoff,
        row_count=1,
        completeness=coverage_completeness,
        freshness=CoverageFreshness.FRESH,
        occurrence_commitment=occurrence,
        retention_policy_state=RetentionPolicyState.APPROVED,
        retention_policy_commitment=RETENTION_POLICY,
        owner=owner,
        evaluation_population_commitment=POPULATION if population_mapping_commitment is not None else None,
        population_mapping_commitment=population_mapping_commitment,
        window_start=event_time - timedelta(days=2),
        cutoff_inclusive=True,
        published_at=EVIDENCE_CUTOFF,
        coverage_policy_commitment=COVERAGE_POLICY,
        reason=(
            AssuranceReason(ReasonCode.COVERAGE_INCOMPLETE)
            if coverage_completeness == CoverageCompleteness.INCOMPLETE
            else None
        ),
    )
    execution_evidence = None
    if execution is not None:
        if execution_owner is None:
            execution_owner = owner if owner_was_supplied else (
                EvidenceOwner.FRAUD_SCORING_SERVICE if engine in ENGINES[:4] else None
            )
        if execution_owner is not None:
            execution_identity = commitment(9001)
            execution_effective_at = event_time
            execution_observed_at = event_time + observed_offset
            execution_subject = EvidenceSubject(
                engine=engine,
                owner=execution_owner,
                occurrence_commitment=occurrence,
                scope_commitment=SCOPE,
                time_basis=EvidenceTimeBasis.SCORING_TIME,
                source_binding_commitment=source_binding,
                evidence_identity_commitment=execution_identity,
                coverage_population_commitment=coverage_population,
                source_epoch_commitment=EPOCH,
                source_key_commitment=SOURCE_KEY,
                effective_at=execution_effective_at,
                observed_at=execution_observed_at,
                committed_at=event_time + timedelta(minutes=1),
            )
            execution_observation = EvidenceObservation(execution_subject, EvidenceState.PRESENT)
            execution_coverage = CoverageAssessment(
                engine=engine,
                scope_commitment=SCOPE,
                population_commitment=coverage_population,
                source_epoch_commitment=EPOCH,
                source_key_commitment=SOURCE_KEY,
                cutoff=coverage_cutoff,
                row_count=1,
                completeness=CoverageCompleteness.COMPLETE,
                freshness=CoverageFreshness.FRESH,
                occurrence_commitment=occurrence,
                retention_policy_state=RetentionPolicyState.APPROVED,
                retention_policy_commitment=RETENTION_POLICY,
                owner=execution_owner,
                evaluation_population_commitment=POPULATION if population_mapping_commitment is not None else None,
                population_mapping_commitment=population_mapping_commitment,
                window_start=event_time - timedelta(days=2),
                cutoff_inclusive=True,
                published_at=EVIDENCE_CUTOFF,
                coverage_policy_commitment=commitment(9002),
            )
            execution_requirement = CoverageWindowRequirement(
                engine=engine,
                owner=execution_owner,
                scope_commitment=SCOPE,
                occurrence_commitment=occurrence,
                policy_commitment=execution_coverage.coverage_policy_commitment,
                start=execution_effective_at,
                end=execution_observed_at,
                end_inclusive=True,
            )
            execution_evidence = EngineExecutionEvidence(
                execution=execution,
                owner=execution_owner,
                observation=execution_observation,
                coverage=execution_coverage,
                source_binding_commitment=source_binding,
                evidence_identity_commitment=execution_identity,
                coverage_requirement=execution_requirement,
            )
    if model_identity is None and engine == ML_ENGINE and observation_state == EvidenceState.PRESENT:
        model_identity = ModelIdentity(
            record_value["mlModelName"],
            record_value["mlModelVersion"],
            record_value["mlFeatureContractVersion"],
            record_value["mlModelArtifactSha256"],
        )
    return EngineEvidenceBinding(
        engine=engine,
        owner=owner,
        observation=observation,
        coverage=coverage,
        source_binding_commitment=source_binding,
        evidence_identity_commitment=evidence_identity,
        use=use,
        model_identity=model_identity,
        execution=execution,
        coverage_requirement=CoverageWindowRequirement(
            engine=engine,
            owner=owner,
            scope_commitment=SCOPE,
            occurrence_commitment=occurrence,
            policy_commitment=COVERAGE_POLICY,
            start=effective_at,
            end=observed_at + observed_offset,
            end_inclusive=True,
        ),
        execution_evidence=execution_evidence,
    )


def owner_context(record_payload, occurrence: str, *, state=None, bindings=(), label_available_at=None,
                  scope=SCOPE, source_binding=SOURCE_BINDING, invalidation_commitments=()):
    status = state or (
        CohortLabelState.CONFIRMED_LEGITIMATE
        if record_payload["feedbackLabel"] == "CONFIRMED_LEGITIMATE"
        else CohortLabelState.CONFIRMED_FRAUD
    )
    return CohortOwnerContext(
        evaluation_record_id=record_payload["evaluationRecordId"],
        scope_commitment=scope,
        occurrence_commitment=occurrence,
        source_binding_commitment=source_binding,
        occurrence_published_at=PUBLISHED,
        label=label_observation(
            occurrence,
            status,
            available_at=label_available_at or datetime(2026, 6, 3, 12, 5, tzinfo=UTC),
        ),
        engine_evidence=tuple(bindings),
        invalidation_commitments=tuple(invalidation_commitments),
    )


class CohortBuilderTest(unittest.TestCase):
    def testSyntheticRequestRequiresSyntheticSourceOriginAtReadBoundary(self):
        value = ml_record()
        with jsonl_file(jsonl(value)) as path:
            dataset = read_feedback_dataset_jsonl(path)
        self.assertEqual(DatasetSourceOrigin.UNVERIFIED_EXTERNAL, dataset.source_origin)
        occurrence = commitment(849)
        admission = owner_context(
            value,
            occurrence,
            bindings=(engine_binding(value, occurrence, execution=ExecutionObservation.EXECUTED),),
        )

        with self.assertRaisesRegex(CohortBuildError, "COHORT_SYNTHETIC_SOURCE_NOT_MARKED"):
            CohortBuilder.build(dataset, request_for(dataset), (admission,))

    def testSyntheticCohortCannotBeRelabelledByRequestReplacement(self):
        value = ml_record()
        dataset = build_dataset(value)
        occurrence = commitment(850)
        admission = owner_context(
            value,
            occurrence,
            bindings=(engine_binding(value, occurrence, execution=ExecutionObservation.EXECUTED),),
        )
        cohort = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        self.assertTrue(cohort.request.synthetic_fixture)
        self.assertEqual(1, len(cohort.members))
        with self.assertRaisesRegex(ValueError, "does not match parsed content"):
            replace(cohort._source_dataset, source_origin=DatasetSourceOrigin.UNVERIFIED_EXTERNAL)
        changed_request = replace(cohort.request, synthetic_fixture=False)
        with self.assertRaisesRegex(AssuranceContractError, "COHORT_OWNER_ADMISSION_UNAVAILABLE"):
            replace(cohort, request=changed_request)

    def _single_record_cohort(self):
        value = ml_record()
        dataset = build_dataset(value)
        occurrence = commitment(101)
        admission = owner_context(
            value,
            occurrence,
            bindings=(engine_binding(value, occurrence, execution=ExecutionObservation.EXECUTED),),
        )
        return value, dataset, admission, CohortBuilder.build(dataset, request_for(dataset), (admission,))

    def testCohortRejectsMemberLabelNotDerivedFromSource(self):
        _, _, _, original = self._single_record_cohort()
        self.assertEqual(1, original.members[0].evaluation_label)
        summary = build_cohort_quality_assessment(original).engines[ML_ENGINE.canonical_order]
        self.assertEqual((1, 0, 0, 0), (
            summary.confusion_matrix.true_positive,
            summary.confusion_matrix.false_positive,
            summary.confusion_matrix.true_negative,
            summary.confusion_matrix.false_negative,
        ))
        self.assertEqual(
            ModelIdentity("fraud-model", "model-12", "features-4", "a" * 64),
            summary.model_identity,
        )

        with self.assertRaisesRegex(AssuranceContractError, "COHORT_SOURCE_MEMBER_MISMATCH"):
            replace(original, members=(replace(original.members[0], evaluation_label=0),))

    def testCohortRejectsModifiedExactPredictionUnderSameDataset(self):
        _, _, _, original = self._single_record_cohort()
        modified_record = replace(
            original.members[0].record,
            ml_prediction_score=0.01,
            ml_prediction_risk_level="LOW",
        )

        with self.assertRaises(AssuranceContractError):
            replace(original, members=(replace(original.members[0], record=modified_record),))

    def testCohortRejectsAdmittedLabelRevokedInSourceContext(self):
        _, _, admission, original = self._single_record_cohort()
        invalidated_admission = replace(admission, invalidation_commitments=(LABEL_COMMITMENT,))

        with self.assertRaises(AssuranceContractError):
            replace(original, _owner_contexts=(invalidated_admission,))

    def testCohortRejectsMemberOutsideOriginalValidatedSnapshot(self):
        _, _, _, original = self._single_record_cohort()
        foreign_record = replace(
            original.members[0].record,
            transaction_reference="txnref_ffffffffffffffffffffffffffffffff",
        )

        with self.assertRaises(AssuranceContractError):
            replace(original, members=(replace(original.members[0], record=foreign_record),))

    def testCohortRejectsDatasetReplacementWithSameDeclaredByteHash(self):
        _, dataset, _, original = self._single_record_cohort()
        altered_records = (replace(dataset.records[0], ml_prediction_score=0.01),)
        with self.assertRaisesRegex(ValueError, "does not match parsed content"):
            replace(dataset, records=altered_records)
        with self.assertRaisesRegex(ValueError, "reader-validated source"):
            FeedbackDataset(
                metadata=dataset.metadata,
                records=altered_records,
                source_sha256=dataset.source_sha256,
                typed_content_commitment=feedback_dataset_content_commitment(
                    dataset.metadata,
                    altered_records,
                    dataset.source_origin,
                ),
                source_origin=dataset.source_origin,
                _reader_validation=dataset._reader_validation,
            )

    def testCohortRejectsForgedPrimaryCountsUnderOriginalSource(self):
        _, _, _, original = self._single_record_cohort()

        with self.assertRaises(AssuranceContractError):
            replace(original, candidates_read=2)

    def testConflictingOwnerContextsCannotHideOccurrenceRevocation(self):
        row_a = ml_record()
        row_b = ml_record(evaluationRecordId="eval_11111111111111111111111111111111")
        occurrence = commitment(101)
        dataset = build_dataset(row_a, row_b)
        a = owner_context(
            row_a,
            occurrence,
            bindings=(engine_binding(row_a, occurrence, execution=ExecutionObservation.EXECUTED),),
        )
        b = owner_context(
            row_b,
            occurrence,
            bindings=(engine_binding(row_b, occurrence, execution=ExecutionObservation.EXECUTED),),
        )
        b_revoked = replace(b, label=replace(b.label, state=CohortLabelState.REVOKED))
        b_revoked_under_other_policy = replace(
            b,
            label=replace(
                b.label,
                state=CohortLabelState.REVOKED,
                policy_commitment=commitment(777),
            ),
        )

        no_revocation = CohortBuilder.build(dataset, request_for(dataset), (a, b))
        result1 = CohortBuilder.build(dataset, request_for(dataset), (a, b, b_revoked))
        result2 = CohortBuilder.build(dataset, request_for(dataset), (a, b_revoked, b))
        result3 = CohortBuilder.build(dataset, request_for(dataset), (a, b, b_revoked_under_other_policy))

        self.assertEqual(1, len(no_revocation.members))
        self.assertEqual((), result1.members)
        self.assertEqual(0, result1.label_eligible_occurrence_count)
        self.assertIsNone(
            build_cohort_quality_assessment(result1).engines[ML_ENGINE.canonical_order].confusion_matrix
        )
        self.assertNotEqual(no_revocation.identity_commitment, result1.identity_commitment)
        self.assertEqual(result1.identity_commitment, result2.identity_commitment)
        self.assertEqual(result1.primary_exclusions, result2.primary_exclusions)
        self.assertEqual(result1.engine_summaries, result2.engine_summaries)
        self.assertEqual((), result3.members)
        self.assertEqual(2, sum(item.count for item in result1.primary_exclusions))
        self.assertIn(
            result1.primary_exclusions[0].reason,
            {ReasonCode.LABELS_REVOKED, ReasonCode.EVIDENCE_CONFLICTING},
        )

    def testExactDuplicateOwnerContextReplayDoesNotChangeCohortIdentity(self):
        value = ml_record()
        occurrence = commitment(103)
        dataset = build_dataset(value)
        admission = owner_context(value, occurrence)

        original = CohortBuilder.build(dataset, request_for(dataset), (admission,))
        replayed = CohortBuilder.build(dataset, request_for(dataset), (admission, admission))

        self.assertEqual(original.members, replayed.members)
        self.assertEqual(original.candidates_read, replayed.candidates_read)
        self.assertEqual(original.primary_exclusions, replayed.primary_exclusions)
        self.assertEqual(original.engine_summaries, replayed.engine_summaries)
        self.assertEqual(original.identity_commitment, replayed.identity_commitment)

    def testOwnerContextReplayRemainsBoundedBeforeCanonicalDeduplication(self):
        value = ml_record()
        dataset = build_dataset(value)
        occurrence = commitment(104)
        admission = owner_context(value, occurrence)

        with self.assertRaisesRegex(CohortBuildError, "COHORT_OWNER_CONTEXT_LIMIT_INVALID"):
            CohortBuilder.build(dataset, request_for(dataset), (admission,) * (MAX_DATASET_RECORDS + 1))

    def testDuplicateRecordIdCannotHideAdmittedOccurrenceRevocation(self):
        row_a = ml_record()
        row_b = ml_record(evaluationRecordId="eval_11111111111111111111111111111111")
        row_b_duplicate = ml_record(
            evaluationRecordId=row_b["evaluationRecordId"],
            mlPredictionScore=0.2,
            mlPredictionRiskLevel="LOW",
        )
        occurrence = commitment(102)
        dataset = build_dataset(row_a, row_b, row_b_duplicate)
        a = owner_context(row_a, occurrence)
        b = owner_context(row_b, occurrence)
        b_revoked = replace(b, label=replace(b.label, state=CohortLabelState.REVOKED))

        result = CohortBuilder.build(dataset, request_for(dataset), (a, b, b_revoked))

        self.assertEqual((), result.members)
        self.assertEqual(0, result.label_eligible_occurrence_count)
        self.assertEqual(3, sum(item.count for item in result.primary_exclusions))
        self.assertEqual(
            {ReasonCode.EVIDENCE_CONFLICTING: 2, ReasonCode.LABELS_REVOKED: 1},
            {item.reason: item.count for item in result.primary_exclusions},
        )

    def testOccurrenceInvalidationInAnotherContextBlocksConfirmedLabel(self):
        row_a = ml_record()
        row_b = ml_record(evaluationRecordId="eval_11111111111111111111111111111111")
        occurrence = commitment(105)
        dataset = build_dataset(row_a, row_b)
        a = owner_context(row_a, occurrence)

        for invalidation, expected_reason in (
            (LABEL_COMMITMENT, ReasonCode.LABELS_REVOKED),
            (LABEL_POLICY, ReasonCode.POLICY_UNAPPROVED),
        ):
            b_without_label = replace(
                owner_context(row_b, occurrence, invalidation_commitments=(invalidation,)),
                label=None,
            )
            result = CohortBuilder.build(dataset, request_for(dataset), (a, b_without_label))

            self.assertEqual((), result.members)
            self.assertEqual(0, result.label_eligible_occurrence_count)
            self.assertIn(expected_reason, {item.reason for item in result.primary_exclusions})

    def testUnrelatedOccurrencePolicyCannotVetoMatchingLabel(self):
        row_a = ml_record()
        row_b = ml_record(
            evaluationRecordId="eval_22222222222222222222222222222222",
            transactionReference="txnref_22222222222222222222222222222222",
        )
        occurrence_a = commitment(501)
        occurrence_b = commitment(502)
        unrelated_policy = commitment(503)
        dataset = build_dataset(row_a, row_b)
        request = request_for(dataset)
        context_a = owner_context(
            row_a,
            occurrence_a,
            invalidation_commitments=(unrelated_policy,),
        )
        context_b = owner_context(row_b, occurrence_b)
        wrong_policy_context_b = replace(
            context_b,
            label=replace(context_b.label, policy_commitment=unrelated_policy),
        )

        a_alone = CohortBuilder.build(dataset, request, (context_a,))
        both_valid = CohortBuilder.build(dataset, request, (context_a, context_b))
        b_wrong_policy = CohortBuilder.build(dataset, request, (context_a, wrong_policy_context_b))

        self.assertEqual((row_a["evaluationRecordId"],), tuple(
            member.record.evaluation_record_id for member in a_alone.members
        ))
        self.assertEqual(1, a_alone.label_eligible_occurrence_count)
        self.assertEqual(
            {ReasonCode.EVIDENCE_ABSENT: 1},
            {item.reason: item.count for item in a_alone.primary_exclusions},
        )
        self.assertEqual(
            {row_a["evaluationRecordId"], row_b["evaluationRecordId"]},
            {member.record.evaluation_record_id for member in both_valid.members},
        )
        self.assertEqual(2, both_valid.label_eligible_occurrence_count)
        self.assertEqual((row_a["evaluationRecordId"],), tuple(
            member.record.evaluation_record_id for member in b_wrong_policy.members
        ))
        self.assertEqual(1, b_wrong_policy.label_eligible_occurrence_count)
        self.assertEqual(
            {ReasonCode.EVIDENCE_INVALID: 1},
            {item.reason: item.count for item in b_wrong_policy.primary_exclusions},
        )

        reversed_contexts = CohortBuilder.build(
            dataset,
            request,
            (wrong_policy_context_b, context_a),
        )
        self.assertEqual(b_wrong_policy.identity_commitment, reversed_contexts.identity_commitment)
        reversed_dataset = build_dataset(row_b, row_a)
        reversed_rows = CohortBuilder.build(
            reversed_dataset,
            request_for(reversed_dataset),
            (wrong_policy_context_b, context_a),
        )
        self.assertEqual(
            {occurrence_a},
            {member.occurrence_commitment for member in reversed_rows.members},
        )
        self.assertEqual(1, reversed_rows.label_eligible_occurrence_count)
        self.assertEqual(
            {ReasonCode.EVIDENCE_INVALID: 1},
            {item.reason: item.count for item in reversed_rows.primary_exclusions},
        )

    def testSelectsMatureFraudAndLegitimateExactOccurrencesWithCounts(self):
        first = ml_record()
        second = ml_record(
            evaluationRecordId="eval_11111111111111111111111111111111",
            transactionReference="txnref_11111111111111111111111111111111",
            feedbackLabel="CONFIRMED_LEGITIMATE",
            evaluationLabel="NEGATIVE_LEGITIMATE",
            mlPredictionScore=0.2,
            mlPredictionRiskLevel="LOW",
        )
        dataset = build_dataset(first, second)
        first_occurrence = commitment(101)
        second_occurrence = commitment(102)
        admissions = (
            owner_context(first, first_occurrence, bindings=(engine_binding(
                first, first_occurrence, execution=ExecutionObservation.EXECUTED
            ),)),
            owner_context(second, second_occurrence, bindings=(engine_binding(
                second, second_occurrence, execution=ExecutionObservation.EXECUTED
            ),)),
        )

        result = CohortBuilder.build(dataset, request_for(dataset), admissions)

        self.assertEqual(CohortStatus.ELIGIBLE_SAMPLE, result.status)
        self.assertEqual([1, 0], [item.evaluation_label for item in result.members])
        self.assertEqual(2, len(result.members))
        self.assertEqual(2, result.engine_summaries[ML_ENGINE.canonical_order].candidate_count)
        self.assertEqual(2, len(result.engine_summaries[ML_ENGINE.canonical_order].eligible_record_ids))
        self.assertEqual(0, result.engine_summaries[ML_ENGINE.canonical_order].execution_unknown_count)
        self.assertIsNone(result.population_denominator)
        self.assertEqual(ReasonCode.COVERAGE_UNKNOWN, result.population_denominator_reason)
        self.assertTrue(result.feedback_selection_biased)
        self.assertGreater(admissions[0].label.available_at, DECISION)

    def testSelfDeclaredOfflineEvaluatorOwnerIsNotEligibleForMlEvidence(self):
        value = ml_record()
        occurrence = commitment(103)
        dataset = build_dataset(value)
        binding = engine_binding(value, occurrence, owner=EvidenceOwner.OFFLINE_EVALUATOR)
        admission = owner_context(value, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        self.assertEqual(CohortStatus.ELIGIBLE_SAMPLE, result.status)
        ml_summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertNotIn(value["evaluationRecordId"], ml_summary.eligible_record_ids)
        self.assertEqual(
            [(ReasonCode.EVIDENCE_INVALID, 1)],
            [(item.reason, item.count) for item in ml_summary.exclusions],
        )

    def testCallerEvidenceClaimsCannotEnterAnActualCohortWithoutVerifiedOwnerAdmission(self):
        value = ml_record()
        dataset = build_dataset(value)
        occurrence = commitment(104)
        source_binding = commitment(105)
        evidence_identity = commitment(106)
        binding = engine_binding(
            value,
            occurrence,
            owner=EvidenceOwner.FRAUD_SCORING_SERVICE,
            source_binding=source_binding,
            evidence_identity=evidence_identity,
        )
        admission = owner_context(
            value,
            occurrence,
            bindings=(binding,),
            source_binding=source_binding,
        )

        with self.assertRaisesRegex(CohortBuildError, "COHORT_OWNER_ADMISSION_UNAVAILABLE"):
            CohortBuilder.build(
                dataset,
                request_for(dataset, synthetic_fixture=False),
                (admission,),
            )

    def testUnresolvedUnverifiedRevokedMissingAndImmatureLabelsAreNeverNegative(self):
        states = (
            CohortLabelState.INCONCLUSIVE,
            CohortLabelState.NEEDS_MORE_INFO,
            CohortLabelState.UNRESOLVED,
            CohortLabelState.MISSING,
            CohortLabelState.UNVERIFIED,
            CohortLabelState.REVOKED,
        )
        rows = [
            record(
                evaluationRecordId=f"eval_{index:032x}",
                transactionReference=f"txnref_{index:032x}",
            )
            for index in range(1, len(states) + 2)
        ]
        dataset = build_dataset(*rows)
        admissions = [
            owner_context(rows[index], commitment(200 + index), state=state)
            for index, state in enumerate(states)
        ]
        admissions.append(owner_context(
            rows[-1],
            commitment(206),
            label_available_at=datetime(2026, 6, 11, tzinfo=UTC),
        ))

        result = CohortBuilder.build(dataset, request_for(dataset), tuple(admissions))

        self.assertEqual(CohortStatus.INSUFFICIENT_EVIDENCE, result.status)
        self.assertEqual((), result.members)
        counts = {item.reason: item.count for item in result.primary_exclusions}
        self.assertEqual(3, counts[ReasonCode.LABELS_UNRESOLVED])
        self.assertEqual(2, counts[ReasonCode.LABELS_UNAVAILABLE])
        self.assertEqual(1, counts[ReasonCode.LABELS_REVOKED])
        self.assertEqual(1, counts[ReasonCode.LABELS_IMMATURE])
        self.assertEqual(len(rows), sum(counts.values()))

    def testRevokedLabelForOccurrenceExcludesConfirmedDuplicateInEitherInputOrder(self):
        confirmed = record()
        revoked = record(evaluationRecordId="eval_77777777777777777777777777777777")
        occurrence = commitment(207)
        confirmed_context = owner_context(confirmed, occurrence)
        revoked_context = owner_context(revoked, occurrence, state=CohortLabelState.REVOKED)

        for rows, admissions in (
            ((confirmed, revoked), (confirmed_context, revoked_context)),
            ((revoked, confirmed), (revoked_context, confirmed_context)),
        ):
            dataset = build_dataset(*rows)
            result = CohortBuilder.build(dataset, request_for(dataset), admissions)

            self.assertEqual((), result.members)
            self.assertEqual(0, result.label_eligible_occurrence_count)
            self.assertEqual(
                {ReasonCode.LABELS_REVOKED: 2},
                {item.reason: item.count for item in result.primary_exclusions},
            )
            self.assertEqual(len(dataset.records), sum(item.count for item in result.primary_exclusions))

    def testContradictoryMatureLabelsForOneOccurrenceAreQuarantined(self):
        fraud = record()
        legitimate = record(
            evaluationRecordId="eval_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab",
            transactionReference="txnref_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab",
            feedbackLabel="CONFIRMED_LEGITIMATE",
            evaluationLabel="NEGATIVE_LEGITIMATE",
        )
        occurrence = commitment(212)
        admissions = (owner_context(fraud, occurrence), owner_context(legitimate, occurrence))

        for rows, contexts in (
            ((fraud, legitimate), admissions),
            ((legitimate, fraud), tuple(reversed(admissions))),
        ):
            dataset = build_dataset(*rows)
            result = CohortBuilder.build(dataset, request_for(dataset), contexts)

            self.assertEqual((), result.members)
            self.assertEqual(0, result.label_eligible_occurrence_count)
            self.assertEqual(
                {ReasonCode.EVIDENCE_CONFLICTING: 2},
                {item.reason: item.count for item in result.primary_exclusions},
            )

    def testLabelAndAuthorityInvalidationsExcludeOccurrence(self):
        row = record()
        occurrence = commitment(208)
        for invalidation in (LABEL_COMMITMENT, LABEL_AUTHORITY):
            dataset = build_dataset(row)
            context = owner_context(row, occurrence, invalidation_commitments=(invalidation,))

            result = CohortBuilder.build(dataset, request_for(dataset), (context,))

            self.assertEqual((), result.members)
            self.assertEqual(0, result.label_eligible_occurrence_count)
            self.assertEqual(ReasonCode.LABELS_REVOKED, result.primary_exclusions[0].reason)

    def testLabelAndMaturityPolicyInvalidationsExcludeOccurrence(self):
        row = record()
        occurrence = commitment(209)
        for invalidation in (LABEL_ELIGIBILITY_POLICY, LABEL_POLICY):
            dataset = build_dataset(row)
            context = owner_context(row, occurrence, invalidation_commitments=(invalidation,))

            result = CohortBuilder.build(dataset, request_for(dataset), (context,))

            self.assertEqual((), result.members)
            self.assertEqual(0, result.label_eligible_occurrence_count)
            self.assertEqual(ReasonCode.POLICY_UNAPPROVED, result.primary_exclusions[0].reason)

    def testOutOfScopeRevokedLabelDoesNotVetoMatchingOccurrence(self):
        confirmed = record()
        unrelated = record(evaluationRecordId="eval_88888888888888888888888888888888")
        dataset = build_dataset(confirmed, unrelated)
        occurrence = commitment(210)
        admissions = (
            owner_context(confirmed, occurrence),
            owner_context(unrelated, occurrence, state=CohortLabelState.REVOKED, scope=commitment(999)),
        )

        result = CohortBuilder.build(dataset, request_for(dataset), admissions)

        self.assertEqual([confirmed["evaluationRecordId"]], [member.record.evaluation_record_id for member in result.members])
        self.assertEqual(1, result.label_eligible_occurrence_count)
        self.assertEqual(
            {ReasonCode.EVIDENCE_INVALID: 1},
            {item.reason: item.count for item in result.primary_exclusions},
        )

    def testRevocationKnownAfterHistoricalLabelAsOfDoesNotRewriteEarlierOccurrence(self):
        confirmed = record()
        revoked = record(evaluationRecordId="eval_99999999999999999999999999999999")
        dataset = build_dataset(confirmed, revoked)
        occurrence = commitment(211)
        admissions = (
            owner_context(confirmed, occurrence),
            owner_context(
                revoked,
                occurrence,
                state=CohortLabelState.REVOKED,
                label_available_at=datetime(2026, 6, 16, tzinfo=UTC),
            ),
        )

        result = CohortBuilder.build(dataset, request_for(dataset), admissions)

        self.assertEqual([confirmed["evaluationRecordId"]], [member.record.evaluation_record_id for member in result.members])
        self.assertEqual(1, result.label_eligible_occurrence_count)
        self.assertEqual(
            {ReasonCode.LABELS_UNAVAILABLE: 1},
            {item.reason: item.count for item in result.primary_exclusions},
        )

    def testMissingMaturityPolicyAndMissingOwnerContextRemainBlockedOrInsufficient(self):
        row = record()
        dataset = build_dataset(row)
        unapproved_request = request_for(
            dataset,
            label_maturity_cutoff=None,
            label_maturity_policy_commitment=None,
        )
        context = owner_context(row, commitment(300))
        blocked = CohortBuilder.build(dataset, unapproved_request, (context,))
        absent = CohortBuilder.build(dataset, request_for(dataset), ())

        self.assertEqual(CohortStatus.BLOCKED, blocked.status)
        self.assertEqual(ReasonCode.POLICY_UNAPPROVED, blocked.primary_exclusions[0].reason)
        self.assertEqual(CohortStatus.INSUFFICIENT_EVIDENCE, absent.status)
        self.assertEqual(ReasonCode.EVIDENCE_ABSENT, absent.primary_exclusions[0].reason)
        missing_label_policy = CohortBuilder.build(
            dataset,
            request_for(dataset, label_policy_commitment=None),
            (context,),
        )
        self.assertEqual(CohortStatus.BLOCKED, missing_label_policy.status)
        self.assertEqual(ReasonCode.POLICY_UNAPPROVED, missing_label_policy.primary_exclusions[0].reason)

    def testLabelKnownAfterDecisionIsAllowedOnlyWhenCommittedByAsOfAndMaturityCutoffs(self):
        row = record()
        dataset = build_dataset(row)
        occurrence = commitment(310)
        late_but_mature = owner_context(
            row,
            occurrence,
            label_available_at=datetime(2026, 6, 4, 12, 5, tzinfo=UTC),
        )

        allowed = CohortBuilder.build(dataset, request_for(dataset), (late_but_mature,))

        self.assertEqual(1, len(allowed.members))
        self.assertGreater(late_but_mature.label.available_at, DECISION)
        unavailable = owner_context(
            row,
            occurrence,
            label_available_at=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
        )
        unavailable_result = CohortBuilder.build(dataset, request_for(dataset), (unavailable,))
        self.assertEqual(ReasonCode.LABELS_UNAVAILABLE, unavailable_result.primary_exclusions[0].reason)
        immature_commit = CohortOwnerContext(
            evaluation_record_id=row["evaluationRecordId"],
            scope_commitment=SCOPE,
            occurrence_commitment=occurrence,
            source_binding_commitment=SOURCE_BINDING,
            occurrence_published_at=PUBLISHED,
            label=CohortLabelObservation(
                state=CohortLabelState.CONFIRMED_FRAUD,
                owner=EvidenceOwner.ALERT_SERVICE,
                scope_commitment=SCOPE,
                occurrence_commitment=occurrence,
                label_commitment=LABEL_COMMITMENT,
                authority_commitment=LABEL_AUTHORITY,
                policy_commitment=LABEL_ELIGIBILITY_POLICY,
                available_at=datetime(2026, 6, 9, tzinfo=UTC),
                committed_at=datetime(2026, 6, 11, tzinfo=UTC),
            ),
        )
        immature_result = CohortBuilder.build(dataset, request_for(dataset), (immature_commit,))
        self.assertEqual(ReasonCode.LABELS_IMMATURE, immature_result.primary_exclusions[0].reason)

    def testExactOccurrenceDedupIsDeterministicAndConflictingRepeatIsRejected(self):
        first = ml_record()
        duplicate = ml_record(evaluationRecordId="eval_22222222222222222222222222222222")
        dataset = build_dataset(first, duplicate)
        occurrence = commitment(400)
        admissions = (
            owner_context(first, occurrence),
            owner_context(duplicate, occurrence),
        )

        deduplicated = CohortBuilder.build(dataset, request_for(dataset), admissions)

        self.assertEqual(1, len(deduplicated.members))
        self.assertEqual(1, deduplicated.label_eligible_occurrence_count)
        self.assertEqual(
            min(first["evaluationRecordId"], duplicate["evaluationRecordId"]),
            deduplicated.members[0].record.evaluation_record_id,
        )
        self.assertEqual(1, deduplicated.primary_exclusions[0].count)
        self.assertEqual(ReasonCode.EVIDENCE_CONFLICTING, deduplicated.primary_exclusions[0].reason)

        reversed_dataset = build_dataset(duplicate, first)
        reversed_deduplicated = CohortBuilder.build(
            reversed_dataset,
            request_for(reversed_dataset),
            tuple(reversed(admissions)),
        )
        self.assertEqual(
            deduplicated.members[0].record.evaluation_record_id,
            reversed_deduplicated.members[0].record.evaluation_record_id,
        )
        self.assertEqual(deduplicated.primary_exclusions, reversed_deduplicated.primary_exclusions)
        self.assertEqual(1, reversed_deduplicated.label_eligible_occurrence_count)

        projection_changed = ml_record(
            evaluationRecordId="eval_22222222222222222222222222222222",
            fraudScore=0.1,
            analystRecommendation="RECOMMEND_NO_ACTION",
        )
        projection_dataset = build_dataset(first, projection_changed)
        projection_only_change = CohortBuilder.build(
            projection_dataset,
            request_for(projection_dataset),
            admissions,
        )
        self.assertEqual(1, len(projection_only_change.members))
        self.assertEqual(1, projection_only_change.primary_exclusions[0].count)

        conflicting_record = ml_record(
            evaluationRecordId="eval_22222222222222222222222222222222",
            mlPredictionScore=0.2,
        )
        conflicting_dataset = build_dataset(first, conflicting_record)
        conflicting = CohortBuilder.build(conflicting_dataset, request_for(conflicting_dataset), admissions)
        self.assertEqual((), conflicting.members)
        self.assertEqual(2, conflicting.primary_exclusions[0].count)
        self.assertEqual(ReasonCode.EVIDENCE_CONFLICTING, conflicting.primary_exclusions[0].reason)

    def testCohortAndEngineSubsetCommitmentsBindExactMembersEvidenceAndOrdering(self):
        first = ml_record()
        second = ml_record(evaluationRecordId="eval_22222222222222222222222222222222")
        dataset = build_dataset(first, second)
        first_occurrence = commitment(410)
        second_occurrence = commitment(411)
        first_context = owner_context(
            first,
            first_occurrence,
            bindings=(engine_binding(first, first_occurrence, execution=ExecutionObservation.EXECUTED),),
        )
        second_context = owner_context(
            second,
            second_occurrence,
            bindings=(engine_binding(second, second_occurrence, execution=ExecutionObservation.EXECUTED),),
        )
        request = request_for(dataset)

        original = CohortBuilder.build(dataset, request, (first_context, second_context))
        reordered = CohortBuilder.build(dataset, request, (second_context, first_context))
        changed_binding = engine_binding(
            second,
            second_occurrence,
            source_binding=commitment(412),
            execution=ExecutionObservation.EXECUTED,
        )
        changed_context = owner_context(
            second,
            second_occurrence,
            bindings=(changed_binding,),
            source_binding=commitment(412),
        )
        changed_evidence = CohortBuilder.build(dataset, request, (first_context, changed_context))

        self.assertEqual(original.identity_commitment, reordered.identity_commitment)
        self.assertEqual(
            original.engine_subset_commitment(ML_ENGINE),
            reordered.engine_subset_commitment(ML_ENGINE),
        )
        self.assertNotEqual(original.identity_commitment, changed_evidence.identity_commitment)
        self.assertNotEqual(
            original.engine_subset_commitment(ML_ENGINE),
            changed_evidence.engine_subset_commitment(ML_ENGINE),
        )

    def testSameCardinalityDifferentEngineMembersHaveDifferentSubsetIdentity(self):
        rows = [
            ml_record(),
            ml_record(evaluationRecordId="eval_22222222222222222222222222222222"),
            ml_record(evaluationRecordId="eval_33333333333333333333333333333333"),
        ]
        dataset = build_dataset(*rows)
        occurrences = (commitment(420), commitment(421), commitment(422))
        contexts = tuple(
            owner_context(
                row,
                occurrence,
                bindings=(engine_binding(row, occurrence, execution=ExecutionObservation.EXECUTED),)
                if index < 2 else (),
            )
            for index, (row, occurrence) in enumerate(zip(rows, occurrences))
        )
        request = request_for(dataset)
        original = CohortBuilder.build(dataset, request, contexts)
        changed_contexts = (
            contexts[0],
            replace(contexts[1], engine_evidence=()),
            replace(
                contexts[2],
                engine_evidence=(engine_binding(
                    rows[2],
                    occurrences[2],
                    execution=ExecutionObservation.EXECUTED,
                ),),
            ),
        )
        changed = CohortBuilder.build(dataset, request, changed_contexts)

        self.assertEqual(3, len(original.members))
        self.assertEqual(3, len(changed.members))
        self.assertEqual(2, len(original.engine_summaries[ML_ENGINE.canonical_order].eligible_record_ids))
        self.assertEqual(2, len(changed.engine_summaries[ML_ENGINE.canonical_order].eligible_record_ids))
        self.assertNotEqual(original.identity_commitment, changed.identity_commitment)
        self.assertNotEqual(
            original.engine_subset_commitment(ML_ENGINE),
            changed.engine_subset_commitment(ML_ENGINE),
        )

    def testFutureFeedbackCannotEnterHistoricalAsOfCohort(self):
        row = ml_record(feedbackCreatedAt="2026-06-09T12:00:00Z")
        dataset = build_dataset(row)
        occurrence = commitment(101)
        as_of = datetime(2026, 6, 8, tzinfo=UTC)
        binding = engine_binding(row, occurrence, execution=ExecutionObservation.EXECUTED, coverage_cutoff=as_of)
        binding = replace(binding, coverage=replace(binding.coverage, published_at=as_of))
        context = owner_context(row, occurrence, bindings=(binding,))

        with self.assertRaisesRegex(AssuranceContractError, "COHORT_FEEDBACK_AFTER_EVALUATION_AS_OF"):
            request_for(
                dataset,
                evaluation_as_of=as_of,
                evidence_cutoff=as_of,
                label_as_of=as_of,
                label_maturity_cutoff=as_of,
            )
        self.assertEqual(row["evaluationRecordId"], context.evaluation_record_id)

    def testFeedbackAtAllowedAsOfBoundaryIsDeterministic(self):
        as_of = datetime(2026, 6, 8, tzinfo=UTC)
        for feedback_created_at, expected_members in (
            ("2026-06-08T00:00:00Z", 1),
            ("2026-06-08T00:00:01Z", 0),
        ):
            row = ml_record(feedbackCreatedAt=feedback_created_at)
            dataset = build_dataset_for_feedback_window(row, feedback_to=as_of)
            occurrence = commitment(106)
            binding = engine_binding(
                row,
                occurrence,
                execution=ExecutionObservation.EXECUTED,
                coverage_cutoff=as_of,
            )
            binding = replace(binding, coverage=replace(binding.coverage, published_at=as_of))
            binding = replace(
                binding,
                execution_evidence=replace(
                    binding.execution_evidence,
                    coverage=replace(binding.execution_evidence.coverage, published_at=as_of),
                ),
            )
            context = owner_context(row, occurrence, bindings=(binding,))
            request = request_for(
                dataset,
                feedback_to_inclusive=as_of,
                evaluation_as_of=as_of,
                evidence_cutoff=as_of,
                label_as_of=as_of,
                label_maturity_cutoff=as_of,
            )

            result = CohortBuilder.build(dataset, request, (context,))

            self.assertEqual(expected_members, len(result.members))
            self.assertEqual(expected_members, result.label_eligible_occurrence_count)
            if expected_members == 1:
                summary = result.engine_summaries[ML_ENGINE.canonical_order]
                self.assertIn(row["evaluationRecordId"], summary.eligible_record_ids)
                self.assertGreater(
                    datetime.fromisoformat(dataset.metadata.built_at.replace("Z", "+00:00")),
                    as_of,
                )
            else:
                self.assertEqual(ReasonCode.ASSESSMENT_INVALID, result.primary_exclusions[0].reason)

    def testLaterKnownLabelDoesNotCreateFutureHistoricalMembership(self):
        as_of = datetime(2026, 6, 8, tzinfo=UTC)
        row = ml_record(feedbackCreatedAt="2026-06-05T12:00:00Z")
        dataset = build_dataset_for_feedback_window(row, feedback_to=as_of)
        occurrence = commitment(107)
        context = owner_context(row, occurrence, label_available_at=as_of + timedelta(seconds=1))
        request = request_for(
            dataset,
            feedback_to_inclusive=as_of,
            evaluation_as_of=as_of,
            evidence_cutoff=as_of,
            label_as_of=as_of,
            label_maturity_cutoff=as_of,
        )

        result = CohortBuilder.build(dataset, request, (context,))

        self.assertEqual((), result.members)
        self.assertEqual(0, result.label_eligible_occurrence_count)
        self.assertEqual(ReasonCode.LABELS_UNAVAILABLE, result.primary_exclusions[0].reason)

    def testFutureFeedbackCannotEraseIndependentEarlierKnownRevocation(self):
        as_of = datetime(2026, 6, 8, tzinfo=UTC)
        row_a = ml_record(feedbackCreatedAt="2026-06-05T12:00:00Z")
        row_b = ml_record(
            evaluationRecordId="eval_11111111111111111111111111111111",
            feedbackCreatedAt="2026-06-09T12:00:00Z",
        )
        dataset = build_dataset_for_feedback_window(row_a, row_b, feedback_to=as_of)
        occurrence = commitment(108)
        context_a = owner_context(row_a, occurrence)
        context_b = owner_context(
            row_b,
            occurrence,
            state=CohortLabelState.REVOKED,
            label_available_at=as_of - timedelta(hours=1),
        )
        request = request_for(
            dataset,
            feedback_to_inclusive=as_of,
            evaluation_as_of=as_of,
            evidence_cutoff=as_of,
            label_as_of=as_of,
            label_maturity_cutoff=as_of,
        )

        result = CohortBuilder.build(dataset, request, (context_a, context_b))

        self.assertEqual((), result.members)
        self.assertEqual(0, result.label_eligible_occurrence_count)
        self.assertEqual(
            {ReasonCode.ASSESSMENT_INVALID, ReasonCode.LABELS_REVOKED},
            {item.reason for item in result.primary_exclusions},
        )

    def testWrongScopeMissingOccurrenceAndRescoreDoNotJoinByTransactionReference(self):
        first = record()
        rescore = record(evaluationRecordId="eval_33333333333333333333333333333333")
        dataset = build_dataset(first, rescore)
        admissions = (
            owner_context(first, commitment(500)),
            owner_context(rescore, commitment(501)),
        )

        result = CohortBuilder.build(dataset, request_for(dataset), admissions)

        self.assertEqual(2, len(result.members))
        self.assertNotEqual(
            result.members[0].occurrence_commitment,
            result.members[1].occurrence_commitment,
        )
        self.assertEqual((), result.primary_exclusions)
        self.assertEqual(
            result.members[0].record.transaction_reference,
            result.members[1].record.transaction_reference,
        )
        wrong_scope = CohortBuilder.build(
            dataset,
            request_for(dataset),
            (owner_context(first, commitment(500), scope=commitment(999)), admissions[1]),
        )
        self.assertEqual(1, len(wrong_scope.members))
        self.assertEqual(
            {ReasonCode.EVIDENCE_INVALID: 1},
            {item.reason: item.count for item in wrong_scope.primary_exclusions},
        )
        invalid = CohortOwnerContext(
            evaluation_record_id=first["evaluationRecordId"],
            scope_commitment=SCOPE,
            occurrence_commitment=None,
            source_binding_commitment=None,
            occurrence_published_at=None,
            label=label_observation(commitment(500)),
        )
        missing_occurrence = CohortBuilder.build(dataset, request_for(dataset), (invalid, admissions[1]))
        self.assertEqual(1, {item.reason: item.count for item in missing_occurrence.primary_exclusions}[ReasonCode.EVIDENCE_INVALID])

    def testPartialInputAndUnknownPopulationDenominatorStayExplicit(self):
        row = record()
        dataset = build_dataset(row, truncated=True)
        admission = owner_context(row, commitment(600))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        self.assertEqual(CohortStatus.PARTIAL, result.status)
        self.assertEqual(1, len(result.members))
        self.assertTrue(result.truncated)
        self.assertIsNone(result.population_denominator)
        self.assertEqual(ReasonCode.COVERAGE_UNKNOWN, result.population_denominator_reason)
        self.assertEqual(1, result.candidates_read)

        with self.assertRaisesRegex(ValueError, "COHORT_POPULATION_ADMISSION_UNAVAILABLE"):
            replace(result, population_denominator=100, population_denominator_reason=None)

    def testProjectionBucketsAndAnalystRecommendationCannotFillExactMlEvidence(self):
        row = record(
            fraudScore=0.99,
            riskLevel="CRITICAL",
            analystRecommendationStatus="AVAILABLE",
            analystRecommendation="RECOMMEND_REVIEW",
        )
        dataset = build_dataset(row)
        admission = owner_context(row, commitment(700))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        self.assertEqual(1, len(result.members))
        ml_summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual((), ml_summary.eligible_record_ids)
        self.assertEqual(ReasonCode.EVIDENCE_ABSENT, ml_summary.exclusions[0].reason)
        self.assertEqual(ReasonCode.EVIDENCE_ABSENT,
                         result.engine_summaries[0].exclusions[0].reason)

    def testDifferentExactModelIdentityCannotBePooledAndTruncationIsNotPopulationCoverage(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(800)
        wrong_model = ModelIdentity("fraud-model", "model-11", "features-4", "a" * 64)
        binding = engine_binding(row, occurrence, model_identity=wrong_model)
        admission = owner_context(row, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        self.assertEqual(1, len(result.members))
        self.assertEqual((), result.engine_summaries[ML_ENGINE.canonical_order].eligible_record_ids)
        self.assertEqual(
            ReasonCode.EVIDENCE_INVALID,
            result.engine_summaries[ML_ENGINE.canonical_order].exclusions[0].reason,
        )
        self.assertIsNone(result.population_denominator)

    def testPostDecisionPredictionEvidenceCannotEnterScoringTimeCohort(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(810)
        late_binding = engine_binding(row, occurrence, observed_offset=timedelta(minutes=1))
        admission = owner_context(row, occurrence, bindings=(late_binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        ml_summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual((), ml_summary.eligible_record_ids)
        self.assertEqual(ReasonCode.EVIDENCE_INVALID, ml_summary.exclusions[0].reason)

    def testIncompleteEngineCoverageIsReportedSeparatelyFromCandidateEligibility(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(820)
        binding = engine_binding(row, occurrence, coverage_completeness=CoverageCompleteness.INCOMPLETE)
        admission = owner_context(row, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        self.assertEqual(1, len(result.members))
        summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual(1, summary.candidate_count)
        self.assertEqual((), summary.eligible_record_ids)
        self.assertEqual(ReasonCode.COVERAGE_INCOMPLETE, summary.exclusions[0].reason)

    def testSelfConsistentWrongSourcePopulationCannotQualifyPrediction(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(823)
        binding = engine_binding(
            row,
            occurrence,
            coverage_population=commitment(824),
        )
        admission = owner_context(row, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual((), summary.eligible_record_ids)
        self.assertEqual(ReasonCode.COVERAGE_INVALID, summary.exclusions[0].reason)

    def testExplicitPopulationMappingAllowsDistinctOwnerPopulation(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(824)
        binding = engine_binding(
            row,
            occurrence,
            coverage_population=commitment(825),
            population_mapping_commitment=commitment(826),
            execution=ExecutionObservation.EXECUTED,
        )
        admission = owner_context(row, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual((row["evaluationRecordId"],), summary.eligible_record_ids)
        self.assertEqual((), summary.exclusions)

    def testCoverageCutoffBeforeExactOccurrenceCannotQualifyPrediction(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(827)
        binding = engine_binding(
            row,
            occurrence,
            coverage_cutoff=DECISION - timedelta(days=1),
        )
        admission = owner_context(row, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual((), summary.eligible_record_ids)
        self.assertEqual(ReasonCode.COVERAGE_STALE, summary.exclusions[0].reason)

    def testExecutionCountRequiresExplicitExecutionObservation(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(825)
        binding = engine_binding(row, occurrence, execution=ExecutionObservation.EXECUTED)
        admission = owner_context(row, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual(((ExecutionObservation.EXECUTED, 1),), tuple(
            (item.state, item.count) for item in summary.execution_counts
        ))
        self.assertEqual(0, summary.execution_unknown_count)

    def testExecutionProvenanceRequiresExactOccurrenceAndScope(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(828)
        binding = engine_binding(row, occurrence, execution=ExecutionObservation.EXECUTED)
        provenance = binding.execution_evidence
        self.assertIsNotNone(provenance)

        for field, wrong_value in (
            ("occurrence_commitment", commitment(829)),
            ("scope_commitment", commitment(830)),
        ):
            subject = replace(provenance.observation.subject, **{field: wrong_value})
            coverage = replace(provenance.coverage, **{field: wrong_value})
            requirement = replace(provenance.coverage_requirement, **{field: wrong_value})
            altered_provenance = replace(
                provenance,
                observation=replace(provenance.observation, subject=subject),
                coverage=coverage,
                coverage_requirement=requirement,
            )
            altered_binding = replace(binding, execution_evidence=altered_provenance)
            admission = owner_context(row, occurrence, bindings=(altered_binding,))

            result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

            summary = result.engine_summaries[ML_ENGINE.canonical_order]
            self.assertEqual(0, sum(
                item.count for item in summary.execution_counts
                if item.state == ExecutionObservation.EXECUTED
            ))
            self.assertEqual(((ExecutionObservation.INVALID, 1),), tuple(
                (item.state, item.count) for item in summary.execution_counts
            ))
            self.assertEqual(0, summary.execution_unknown_count)

    def testInvalidatedExecutionCoverageCannotEstablishExecution(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(831)
        binding = engine_binding(row, occurrence, execution=ExecutionObservation.EXECUTED)
        invalidated_coverage_policy = binding.execution_evidence.coverage.coverage_policy_commitment
        admission = owner_context(
            row,
            occurrence,
            bindings=(binding,),
            invalidation_commitments=(invalidated_coverage_policy,),
        )

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual(((ExecutionObservation.INVALID, 1),), tuple(
            (item.state, item.count) for item in summary.execution_counts
        ))
        self.assertEqual(0, summary.execution_unknown_count)

    def testScoringPredictionRequiresExecutedObservation(self):
        row = ml_record()
        dataset = build_dataset(row)
        occurrence = commitment(826)
        cases = (
            (None, ReasonCode.EVIDENCE_PENDING),
            (ExecutionObservation.PENDING, ReasonCode.EVIDENCE_PENDING),
            (ExecutionObservation.UNAVAILABLE, ReasonCode.EVIDENCE_UNAVAILABLE),
            (ExecutionObservation.NOT_REGISTERED, ReasonCode.EVIDENCE_CONFLICTING),
            (ExecutionObservation.CONFLICTING, ReasonCode.EVIDENCE_CONFLICTING),
            (ExecutionObservation.INVALID, ReasonCode.EVIDENCE_INVALID),
        )

        for execution, reason in cases:
            binding = engine_binding(row, occurrence, execution=execution)
            admission = owner_context(row, occurrence, bindings=(binding,))
            result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

            summary = result.engine_summaries[ML_ENGINE.canonical_order]
            self.assertEqual((), summary.eligible_record_ids)
            self.assertEqual(reason, summary.exclusions[0].reason)
            if execution is None:
                self.assertEqual(1, summary.execution_unknown_count)
            else:
                self.assertEqual(((execution, 1),), tuple(
                    (item.state, item.count) for item in summary.execution_counts
                ))

    def testExecutedObservationSurvivesUnavailableExactPrediction(self):
        row = record()
        dataset = build_dataset(row)
        occurrence = commitment(827)
        binding = engine_binding(
            row,
            occurrence,
            execution=ExecutionObservation.EXECUTED,
            observation_state=EvidenceState.ABSENT,
        )
        admission = owner_context(row, occurrence, bindings=(binding,))

        result = CohortBuilder.build(dataset, request_for(dataset), (admission,))

        summary = result.engine_summaries[ML_ENGINE.canonical_order]
        self.assertEqual((), summary.eligible_record_ids)
        self.assertEqual(ReasonCode.EVIDENCE_ABSENT, summary.exclusions[0].reason)
        self.assertEqual(((ExecutionObservation.EXECUTED, 1),), tuple(
            (item.state, item.count) for item in summary.execution_counts
        ))
        self.assertEqual(0, summary.execution_unknown_count)

    def testZeroCandidateSampleDoesNotBecomeAZeroPopulationDenominator(self):
        dataset = build_dataset()

        result = CohortBuilder.build(dataset, request_for(dataset), ())

        self.assertEqual(CohortStatus.INSUFFICIENT_EVIDENCE, result.status)
        self.assertEqual(0, result.candidates_read)
        self.assertEqual((), result.members)
        self.assertIsNone(result.population_denominator)
        self.assertEqual(ReasonCode.COVERAGE_UNKNOWN, result.population_denominator_reason)

    def testRetrospectiveGraphEvidenceUsesASeparateLabelFreeDiagnosticCohort(self):
        row = record()
        duplicate_with_different_label = record(
            evaluationRecordId="eval_ffffffffffffffffffffffffffffffff",
            feedbackLabel="CONFIRMED_LEGITIMATE",
            evaluationLabel="NEGATIVE_LEGITIMATE",
        )
        dataset = build_dataset(row, duplicate_with_different_label)
        occurrence = commitment(900)
        graph_binding = engine_binding(
            row,
            occurrence,
            engine=GRAPH_ENGINE,
            owner=EvidenceOwner.FEATURE_ENRICHER_SERVICE,
            basis=EvidenceTimeBasis.RETROSPECTIVE,
            use=EvidenceUse.RETROSPECTIVE_DIAGNOSTIC,
        )
        context = owner_context(row, occurrence, state=CohortLabelState.MISSING, bindings=(graph_binding,))
        second_context = owner_context(
            duplicate_with_different_label,
            occurrence,
            state=CohortLabelState.REVOKED,
            bindings=(graph_binding,),
        )
        request = request_for(
            dataset,
            purpose=CohortPurpose.RETROSPECTIVE_GRAPH_DIAGNOSTIC,
            label_maturity_cutoff=None,
            label_maturity_policy_commitment=None,
        )

        result = CohortBuilder.build(dataset, request, (context, second_context))

        self.assertEqual(CohortStatus.ELIGIBLE_SAMPLE, result.status)
        self.assertEqual(1, len(result.members))
        self.assertIsNone(result.members[0].evaluation_label)
        self.assertEqual((row["evaluationRecordId"],),
                         result.engine_summaries[GRAPH_ENGINE.canonical_order].eligible_record_ids)
        self.assertEqual(1, result.primary_exclusions[0].count)
        self.assertEqual(ReasonCode.EVIDENCE_CONFLICTING, result.primary_exclusions[0].reason)
        self.assertEqual(1, result.engine_summaries[0].not_applicable_count)
        self.assertEqual(1, result.engine_summaries[ML_ENGINE.canonical_order].not_applicable_count)

    def testRequestRejectsUnboundedOrOverlappingTrainingSplit(self):
        dataset = build_dataset(record())
        with self.assertRaisesRegex(ValueError, "COHORT_RECORD_LIMIT_INVALID"):
            request_for(dataset, max_records=1001)
        with self.assertRaisesRegex(ValueError, "COHORT_TRAINING_AND_EVALUATION_WINDOWS_OVERLAP"):
            request_for(
                dataset,
                training_population_commitment=commitment(1001),
                training_cutoff=DECISION,
                training_transaction_references=("txnref_11111111111111111111111111111111",),
            )
        with self.assertRaisesRegex(CohortBuildError, "COHORT_FEEDBACK_WINDOW_MISMATCH"):
            CohortBuilder.build(
                dataset,
                request_for(dataset, feedback_from_inclusive=FEEDBACK_FROM + timedelta(hours=1)),
            )
        excluded_event = CohortBuilder.build(
            dataset,
            request_for(
                dataset,
                event_from_inclusive=EVENT_FROM + timedelta(minutes=1),
                event_to_inclusive=EVENT_TO + timedelta(minutes=1),
            ),
            (owner_context(record(), commitment(1100)),),
        )
        self.assertEqual(ReasonCode.ASSESSMENT_INVALID, excluded_event.primary_exclusions[0].reason)
        self.assertEqual(1, excluded_event.label_eligible_occurrence_count)

    def testTrainingTransactionGroupsCannotOverlapEvaluationMembers(self):
        row = record()
        dataset = build_dataset(row)
        request = request_for(
            dataset,
            training_population_commitment=commitment(1200),
            training_cutoff=datetime(2026, 6, 2, tzinfo=UTC),
            training_transaction_references=(row["transactionReference"],),
        )

        result = CohortBuilder.build(
            dataset,
            request,
            (owner_context(row, commitment(1201)),),
        )

        self.assertEqual((), result.members)
        self.assertEqual(ReasonCode.SPLIT_LEAKAGE, result.primary_exclusions[0].reason)
        with self.assertRaisesRegex(ValueError, "COHORT_TRAINING_SPLIT_INCOMPLETE"):
            request_for(
                dataset,
                training_population_commitment=commitment(1200),
                training_cutoff=datetime(2026, 6, 2, tzinfo=UTC),
            )


if __name__ == "__main__":
    unittest.main()
