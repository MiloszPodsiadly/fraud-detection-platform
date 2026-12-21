from datetime import datetime, timezone
import unittest

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
    MAX_ASSESSMENT_REASONS,
    AssuranceAssessment,
    AssuranceContractError,
    AssuranceReason,
    AssessmentContext,
    AssessmentScopeKind,
    CoverageAssessment,
    CoverageCompleteness,
    CoverageFreshness,
    EngineAssessment,
    EngineIdentity,
    EvidenceCollectionState,
    EvidenceObservation,
    EvidenceOwner,
    EvidenceState,
    EvidenceSubject,
    EvidenceTimeBasis,
    ExecutionObservation,
    GateAssessment,
    GateOutcome,
    MetricApplicability,
    MetricCollectionState,
    MetricEvidence,
    MetricKind,
    ReasonCode,
    ReasonOwner,
    RetentionPolicyState,
    canonical_engine_identities,
)


UTC = timezone.utc
AS_OF = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
SCOPE = "a" * 64
OCCURRENCE = "b" * 64


def moment(day: int, hour: int = 0) -> datetime:
    return datetime(2026, 12, day, hour, tzinfo=UTC)


def context(
        scope_kind: AssessmentScopeKind = AssessmentScopeKind.COHORT,
        occurrence_commitment: str | None = None,
) -> AssessmentContext:
    return AssessmentContext(
        scope_commitment=SCOPE,
        scope_kind=scope_kind,
        as_of=AS_OF,
        policy_identity="c" * 64,
        evaluator_configuration_identity="d" * 64,
        expires_at=datetime(2026, 12, 21, 12, 0, tzinfo=UTC),
        occurrence_commitment=occurrence_commitment,
        decision_cutoff=moment(19, 1) if scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE else None,
        occurrence_published_at=moment(19, 3) if scope_kind == AssessmentScopeKind.EXACT_OCCURRENCE else None,
    )


def unknown_coverage(engine: EngineIdentity) -> CoverageAssessment:
    return CoverageAssessment(
        engine=engine,
        scope_commitment=SCOPE,
        population_commitment=None,
        source_epoch_commitment=None,
        source_key_commitment=None,
        cutoff=moment(19),
        row_count=0,
        completeness=CoverageCompleteness.UNKNOWN,
        freshness=CoverageFreshness.UNKNOWN,
        reason=AssuranceReason(ReasonCode.COVERAGE_UNKNOWN),
    )


def engine_assessment(engine: EngineIdentity, evidence: tuple[EvidenceObservation, ...] = ()) -> EngineAssessment:
    return EngineAssessment(
        engine=engine,
        execution=ExecutionObservation.NOT_REGISTERED,
        evidence_state=EvidenceCollectionState.PRESENT if evidence else EvidenceCollectionState.NOT_ASSESSED,
        evidence=evidence,
        evidence_reason=None,
        coverage=unknown_coverage(engine),
        metrics_state=MetricCollectionState.NOT_ASSESSED,
        metrics=(),
        gate=GateAssessment(
            GateOutcome.INSUFFICIENT_EVIDENCE,
            (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
        ),
    )


def present_subject(
        engine: EngineIdentity,
        occurrence_commitment: str = OCCURRENCE,
        scope_commitment: str = SCOPE,
) -> EvidenceSubject:
    return EvidenceSubject(
        engine=engine,
        owner=EvidenceOwner.FRAUD_SCORING_SERVICE,
        occurrence_commitment=occurrence_commitment,
        source_binding_commitment="e" * 64,
        evidence_identity_commitment="4" * 64,
        coverage_population_commitment="1" * 64,
        source_epoch_commitment="2" * 64,
        source_key_commitment="3" * 64,
        scope_commitment=scope_commitment,
        time_basis=EvidenceTimeBasis.SCORING_TIME,
        effective_at=moment(19),
        observed_at=moment(19, 1),
        committed_at=moment(19, 2),
    )


class AssuranceModelTest(unittest.TestCase):
    def testCanonicalEngineIdentitiesComeFromSharedRegistryFixture(self):
        identities = canonical_engine_identities()

        self.assertEqual(6, len(identities))
        self.assertEqual(tuple(item.engine_id for item in identities), (
            "rules.primary", "ml.python.primary", "velocity.primary",
            "device.primary", "merchant.primary", "graph.primary",
        ))
        self.assertEqual(list(range(6)), [item.canonical_order for item in identities])
        with self.assertRaisesRegex(AssuranceContractError, "ENGINE_ID_UNKNOWN"):
            EngineIdentity("custom.primary", "RULES")
        with self.assertRaisesRegex(AssuranceContractError, "ENGINE_TYPE_MISMATCH"):
            EngineIdentity("rules.primary", "ML_MODEL")

    def testAssessmentRequiresExactlySixUniqueEnginesInCanonicalOrder(self):
        identities = canonical_engine_identities()
        assessments = tuple(engine_assessment(item) for item in identities)

        valid = AssuranceAssessment(context(), assessments)
        self.assertEqual(6, len(valid.engines))
        with self.assertRaisesRegex(AssuranceContractError, "ASSESSMENT_INVENTORY_INVALID"):
            AssuranceAssessment(context(), assessments[:-1])
        with self.assertRaisesRegex(AssuranceContractError, "ASSESSMENT_ENGINE_ORDER_INVALID"):
            AssuranceAssessment(context(), tuple(reversed(assessments)))
        with self.assertRaisesRegex(AssuranceContractError, "ASSESSMENT_ENGINE_ORDER_INVALID"):
            AssuranceAssessment(context(), assessments[:-1] + (assessments[0],))

    def testEvidenceStatesKeepAbsenceAndFailureReasonsTyped(self):
        engine = canonical_engine_identities()[0]
        subject = EvidenceSubject(
            engine, EvidenceOwner.FEATURE_ENRICHER_SERVICE, OCCURRENCE, SCOPE, EvidenceTimeBasis.RETROSPECTIVE
        )
        for state, reason in (
            (EvidenceState.ABSENT, ReasonCode.EVIDENCE_ABSENT),
            (EvidenceState.PENDING, ReasonCode.EVIDENCE_PENDING),
            (EvidenceState.DENIED, ReasonCode.EVIDENCE_DENIED),
            (EvidenceState.CONFLICTING, ReasonCode.EVIDENCE_CONFLICTING),
            (EvidenceState.INVALID, ReasonCode.EVIDENCE_INVALID),
            (EvidenceState.UNAVAILABLE, ReasonCode.EVIDENCE_UNAVAILABLE),
        ):
            result = EvidenceObservation(subject, state, AssuranceReason(reason))
            self.assertEqual(state, result.state)

        with self.assertRaisesRegex(AssuranceContractError, "EVIDENCE_REASON_REQUIRED_OR_MISMATCHED"):
            EvidenceObservation(subject, EvidenceState.DENIED, AssuranceReason(ReasonCode.EVIDENCE_ABSENT))
        with self.assertRaisesRegex(AssuranceContractError, "PRESENT_EVIDENCE_BINDING_REQUIRED"):
            EvidenceObservation(subject, EvidenceState.PRESENT)
        engine_assessment_value = EngineAssessment(
            engine=engine,
            execution=ExecutionObservation.NOT_REGISTERED,
            evidence_state=EvidenceCollectionState.ABSENT,
            evidence=(),
            evidence_reason=AssuranceReason(ReasonCode.EVIDENCE_ABSENT),
            coverage=unknown_coverage(engine),
            metrics_state=MetricCollectionState.NOT_ASSESSED,
            metrics=(),
            gate=GateAssessment(
                GateOutcome.INSUFFICIENT_EVIDENCE,
                (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
            ),
        )
        self.assertEqual(EvidenceCollectionState.ABSENT, engine_assessment_value.evidence_state)
        for collection_state, reason_code in (
            (EvidenceCollectionState.PENDING, ReasonCode.EVIDENCE_PENDING),
            (EvidenceCollectionState.DENIED, ReasonCode.EVIDENCE_DENIED),
            (EvidenceCollectionState.CONFLICTING, ReasonCode.EVIDENCE_CONFLICTING),
            (EvidenceCollectionState.INVALID, ReasonCode.EVIDENCE_INVALID),
            (EvidenceCollectionState.UNAVAILABLE, ReasonCode.EVIDENCE_UNAVAILABLE),
        ):
            result = EngineAssessment(
                engine=engine,
                execution=ExecutionObservation.NOT_REGISTERED,
                evidence_state=collection_state,
                evidence=(),
                evidence_reason=AssuranceReason(reason_code),
                coverage=unknown_coverage(engine),
                metrics_state=MetricCollectionState.NOT_ASSESSED,
                metrics=(),
                gate=GateAssessment(
                    GateOutcome.INSUFFICIENT_EVIDENCE,
                    (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
                ),
            )
            self.assertEqual(collection_state, result.evidence_state)
        with self.assertRaisesRegex(AssuranceContractError, "ENGINE_ASSESSMENT_EVIDENCE_COLLECTION_INVALID"):
            EngineAssessment(
                engine=engine,
                execution=ExecutionObservation.NOT_REGISTERED,
                evidence_state=EvidenceCollectionState.PRESENT,
                evidence=(),
                evidence_reason=None,
                coverage=unknown_coverage(engine),
                metrics_state=MetricCollectionState.NOT_ASSESSED,
                metrics=(),
                gate=GateAssessment(
                    GateOutcome.INSUFFICIENT_EVIDENCE,
                    (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
                ),
            )
        with self.assertRaisesRegex(AssuranceContractError, "ASSURANCE_REASON_CODE_INVALID"):
            AssuranceReason(None)
        with self.assertRaises(ValueError):
            ReasonCode("FREE_FORM_FAILURE_TEXT")

    def testEvidenceTimeBasisAndExactOccurrenceAreNotInterchangeable(self):
        engine = canonical_engine_identities()[1]
        scoring = EvidenceObservation(present_subject(engine), EvidenceState.PRESENT)
        retrospective_subject = EvidenceSubject(
            engine=engine,
            owner=EvidenceOwner.FEATURE_ENRICHER_SERVICE,
            occurrence_commitment=OCCURRENCE,
            source_binding_commitment="f" * 64,
            evidence_identity_commitment="4" * 64,
            coverage_population_commitment="1" * 64,
            source_epoch_commitment="2" * 64,
            source_key_commitment="3" * 64,
            scope_commitment=SCOPE,
            time_basis=EvidenceTimeBasis.RETROSPECTIVE,
            effective_at=moment(18),
            observed_at=moment(19),
            committed_at=moment(19, 1),
        )
        retrospective = EvidenceObservation(retrospective_subject, EvidenceState.PRESENT)
        self.assertNotEqual(scoring.subject.time_basis, retrospective.subject.time_basis)

        engines = [engine_assessment(item) for item in canonical_engine_identities()]
        engines[1] = engine_assessment(engine, (EvidenceObservation(present_subject(engine, "9" * 64), EvidenceState.PRESENT),))
        with self.assertRaisesRegex(AssuranceContractError, "ASSESSMENT_EVIDENCE_OCCURRENCE_MISMATCH"):
            AssuranceAssessment(context(AssessmentScopeKind.EXACT_OCCURRENCE, OCCURRENCE), tuple(engines))
        # A source observation may predate the event it later binds to; commit time stays distinct.
        pre_event_observation = EvidenceSubject(
            engine=engine,
            owner=EvidenceOwner.FRAUD_SCORING_SERVICE,
            occurrence_commitment=OCCURRENCE,
            source_binding_commitment="e" * 64,
            evidence_identity_commitment="4" * 64,
            coverage_population_commitment="1" * 64,
            source_epoch_commitment="2" * 64,
            source_key_commitment="3" * 64,
            scope_commitment=SCOPE,
            time_basis=EvidenceTimeBasis.SCORING_TIME,
            effective_at=moment(19, 2),
            observed_at=moment(19, 1),
            committed_at=moment(19, 3),
        )
        self.assertGreater(pre_event_observation.effective_at, pre_event_observation.observed_at)
        with self.assertRaisesRegex(AssuranceContractError, "EVIDENCE_TIME_ORDER_INVALID"):
            EvidenceSubject(
                engine=engine,
                owner=EvidenceOwner.FRAUD_SCORING_SERVICE,
                occurrence_commitment=OCCURRENCE,
                source_binding_commitment="e" * 64,
                evidence_identity_commitment="4" * 64,
                coverage_population_commitment="1" * 64,
                source_epoch_commitment="2" * 64,
                source_key_commitment="3" * 64,
                scope_commitment=SCOPE,
                time_basis=EvidenceTimeBasis.SCORING_TIME,
                effective_at=moment(19),
                observed_at=moment(19, 3),
                committed_at=moment(19, 2),
            )

    def testCallerConstructedSubjectIsNotAnAdmissionCapability(self):
        engine = canonical_engine_identities()[0]
        with self.assertRaises(TypeError):
            EvidenceSubject(
                engine=engine,
                owner=EvidenceOwner.FEATURE_ENRICHER_SERVICE,
                occurrence_commitment=OCCURRENCE,
                source_binding_commitment="e" * 64,
                scope_commitment=SCOPE,
                time_basis=EvidenceTimeBasis.SCORING_TIME,
                effective_at=moment(19),
                observed_at=moment(19, 1),
                committed_at=moment(19, 2),
                verified=True,
            )
        self.assertFalse(hasattr(EvidenceSubject, "authorize_read"))
        self.assertFalse(hasattr(EvidenceSubject, "verified"))

    def testCoverageRequiresBoundedIdentityForCompleteFreshPopulation(self):
        engine = canonical_engine_identities()[0]
        complete = CoverageAssessment(
            engine=engine,
            scope_commitment=SCOPE,
            population_commitment="1" * 64,
            source_epoch_commitment="2" * 64,
            source_key_commitment="3" * 64,
            cutoff=moment(19),
            row_count=10,
            completeness=CoverageCompleteness.COMPLETE,
            freshness=CoverageFreshness.FRESH,
            occurrence_commitment=OCCURRENCE,
            retention_policy_state=RetentionPolicyState.APPROVED,
            retention_policy_commitment="4" * 64,
            owner=EvidenceOwner.FRAUD_SCORING_SERVICE,
            window_start=moment(18),
            cutoff_inclusive=True,
            published_at=moment(19),
            coverage_policy_commitment="5" * 64,
        )
        self.assertEqual(CoverageCompleteness.COMPLETE, complete.completeness)
        with self.assertRaisesRegex(AssuranceContractError, "COMPLETE_COVERAGE_IDENTITY_REQUIRED"):
            CoverageAssessment(
                engine, SCOPE, None, None, None, moment(19), 0,
                CoverageCompleteness.COMPLETE, CoverageFreshness.FRESH,
            )
        with self.assertRaisesRegex(AssuranceContractError, "COVERAGE_ROW_COUNT_INVALID"):
            CoverageAssessment(
                engine, SCOPE, "1" * 64, "2" * 64, "3" * 64, moment(19), 1001,
                CoverageCompleteness.COMPLETE, CoverageFreshness.FRESH,
                owner=EvidenceOwner.FRAUD_SCORING_SERVICE,
                window_start=moment(18),
                cutoff_inclusive=True,
                published_at=moment(19),
                coverage_policy_commitment="5" * 64,
            )
        with self.assertRaisesRegex(AssuranceContractError, "COVERAGE_REASON_OWNER_OR_CODE_INVALID"):
            CoverageAssessment(
                engine, SCOPE, None, None, None, moment(19), 0,
                CoverageCompleteness.INVALID, CoverageFreshness.UNKNOWN,
                AssuranceReason(ReasonCode.COVERAGE_UNKNOWN),
            )

    def testMetricEvidenceSeparatesApplicabilityFromValueAndRejectsUnsafeNumbers(self):
        rules = canonical_engine_identities()[0]
        ml = canonical_engine_identities()[1]
        accepted = MetricEvidence(rules, MetricKind.PRECISION, MetricApplicability.APPLICABLE, 3, 0.5)
        unavailable = MetricEvidence(
            rules,
            MetricKind.CALIBRATION_ERROR,
            MetricApplicability.NOT_APPLICABLE,
            0,
            reason=AssuranceReason(ReasonCode.METRIC_NOT_APPLICABLE),
        )
        self.assertEqual(0.5, accepted.value)
        self.assertIsNone(unavailable.value)
        self.assertEqual(ReasonOwner.METRIC, unavailable.reason.owner)
        self.assertEqual(MetricKind.CALIBRATION_ERROR, MetricEvidence(
            ml, MetricKind.CALIBRATION_ERROR, MetricApplicability.APPLICABLE, 1, 0.1
        ).metric)

        for value in (float("nan"), float("inf"), -0.1, 1.01, True):
            with self.subTest(value=value), self.assertRaises(AssuranceContractError):
                MetricEvidence(rules, MetricKind.PRECISION, MetricApplicability.APPLICABLE, 1, value)
        with self.assertRaisesRegex(AssuranceContractError, "CALIBRATION_METRIC_ENGINE_NOT_APPLICABLE"):
            MetricEvidence(rules, MetricKind.CALIBRATION_ERROR, MetricApplicability.APPLICABLE, 1, 0.1)
        with self.assertRaisesRegex(AssuranceContractError, "METRIC_COUNT_OUT_OF_RANGE"):
            MetricEvidence(rules, MetricKind.OBSERVATION_COUNT, MetricApplicability.APPLICABLE, 1, 1001)
        with self.assertRaisesRegex(AssuranceContractError, "INAPPLICABLE_METRIC_REASON_INVALID"):
            MetricEvidence(
                rules,
                MetricKind.RECALL,
                MetricApplicability.BLOCKED,
                0,
                reason=AssuranceReason(ReasonCode.COVERAGE_UNKNOWN),
            )

    def testGateReasonsAreBoundedAndMustMatchOutcome(self):
        passing = GateAssessment(GateOutcome.PASS)
        blocked = GateAssessment(GateOutcome.BLOCKED, (AssuranceReason(ReasonCode.POLICY_UNAPPROVED),))
        failed = GateAssessment(GateOutcome.FAIL, (AssuranceReason(ReasonCode.GATE_CRITERION_FAILED),))
        not_applicable = GateAssessment(
            GateOutcome.NOT_APPLICABLE, (AssuranceReason(ReasonCode.METRIC_NOT_APPLICABLE),)
        )
        self.assertEqual(GateOutcome.PASS, passing.outcome)
        self.assertEqual(ReasonCode.POLICY_UNAPPROVED, blocked.reasons[0].code)
        self.assertEqual(GateOutcome.FAIL, failed.outcome)
        self.assertEqual(GateOutcome.NOT_APPLICABLE, not_applicable.outcome)
        with self.assertRaisesRegex(AssuranceContractError, "GATE_REASON_OUTCOME_MISMATCH"):
            GateAssessment(GateOutcome.PASS, (AssuranceReason(ReasonCode.GATE_CRITERION_FAILED),))
        with self.assertRaisesRegex(AssuranceContractError, "GATE_REASONS_INVALID"):
            GateAssessment(GateOutcome.BLOCKED, (reason for reason in ()))
        with self.assertRaisesRegex(AssuranceContractError, "GATE_REASONS_INVALID"):
            GateAssessment(
                GateOutcome.BLOCKED,
                tuple(AssuranceReason(ReasonCode.POLICY_UNAPPROVED) for _ in range(MAX_ASSESSMENT_REASONS + 1)),
            )

    def testAssessmentRejectsContextTimeAndScopeMismatches(self):
        engine = canonical_engine_identities()[0]
        future_coverage = CoverageAssessment(
            engine, SCOPE, None, None, None, datetime(2026, 12, 21, tzinfo=UTC), 0,
            CoverageCompleteness.UNKNOWN, CoverageFreshness.UNKNOWN,
            AssuranceReason(ReasonCode.COVERAGE_UNKNOWN),
        )
        engines = [engine_assessment(item) for item in canonical_engine_identities()]
        engines[0] = EngineAssessment(
            engine,
            ExecutionObservation.NOT_REGISTERED,
            EvidenceCollectionState.NOT_ASSESSED,
            (),
            None,
            future_coverage,
            MetricCollectionState.NOT_ASSESSED,
            (),
            GateAssessment(
                GateOutcome.INSUFFICIENT_EVIDENCE,
                (AssuranceReason(ReasonCode.INSUFFICIENT_SAMPLE),),
            ),
        )
        with self.assertRaisesRegex(AssuranceContractError, "ASSESSMENT_COVERAGE_AFTER_AS_OF"):
            AssuranceAssessment(context(), tuple(engines))

        with self.assertRaisesRegex(AssuranceContractError, "ASSESSMENT_EXPIRY_INVALID"):
            AssessmentContext(SCOPE, AssessmentScopeKind.COHORT, AS_OF, "c" * 64, "d" * 64, AS_OF)
        with self.assertRaisesRegex(AssuranceContractError, "ASSESSMENT_EVIDENCE_SCOPE_MISMATCH"):
            AssuranceAssessment(
                context(),
                tuple(
                    engine_assessment(
                        item,
                        (EvidenceObservation(present_subject(item, scope_commitment="8" * 64), EvidenceState.PRESENT),),
                    ) if item == canonical_engine_identities()[0] else engine_assessment(item)
                    for item in canonical_engine_identities()
                ),
            )


if __name__ == "__main__":
    unittest.main()
