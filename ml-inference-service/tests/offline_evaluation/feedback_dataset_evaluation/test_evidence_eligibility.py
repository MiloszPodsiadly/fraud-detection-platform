from dataclasses import replace
from datetime import datetime, timedelta, timezone
import unittest

from offline_evaluation.feedback_dataset_evaluation.assurance_model import (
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
    EvidenceSubject,
    EvidenceTimeBasis,
    ReasonCode,
    RetentionPolicyState,
    canonical_engine_identities,
)
from offline_evaluation.feedback_dataset_evaluation.evidence_eligibility import (
    CoverageWindowRequirement,
    EvidenceEligibilityPolicy,
    EvidenceEligibilityState,
    EvidenceTemporalClassification,
    EvidenceUse,
)


UTC = timezone.utc
AS_OF = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
DECISION = datetime(2026, 12, 19, 1, 0, tzinfo=UTC)
PUBLISHED = datetime(2026, 12, 19, 3, 0, tzinfo=UTC)
SCOPE = "a" * 64
OCCURRENCE = "b" * 64
POPULATION = "1" * 64
SOURCE_EPOCH = "2" * 64
SOURCE_KEY = "3" * 64
EVIDENCE_IDENTITY = "4" * 64
SOURCE_BINDING = "5" * 64
RETENTION_POLICY = "6" * 64
COVERAGE_POLICY = "7" * 64


def assessment_context(**changes) -> AssessmentContext:
    values = {
        "scope_commitment": SCOPE,
        "scope_kind": AssessmentScopeKind.EXACT_OCCURRENCE,
        "as_of": AS_OF,
        "policy_identity": "c" * 64,
        "evaluator_configuration_identity": "d" * 64,
        "expires_at": AS_OF + timedelta(days=1),
        "occurrence_commitment": OCCURRENCE,
        "decision_cutoff": DECISION,
        "occurrence_published_at": PUBLISHED,
    }
    values.update(changes)
    return AssessmentContext(**values)


def complete_coverage(engine: EngineIdentity, **changes) -> CoverageAssessment:
    values = {
        "engine": engine,
        "scope_commitment": SCOPE,
        "population_commitment": POPULATION,
        "source_epoch_commitment": SOURCE_EPOCH,
        "source_key_commitment": SOURCE_KEY,
        "cutoff": AS_OF,
        "row_count": 1,
        "completeness": CoverageCompleteness.COMPLETE,
        "freshness": CoverageFreshness.FRESH,
        "occurrence_commitment": OCCURRENCE,
        "retention_policy_state": RetentionPolicyState.APPROVED,
        "retention_policy_commitment": RETENTION_POLICY,
        "owner": EvidenceOwner.FRAUD_SCORING_SERVICE,
        "window_start": DECISION - timedelta(days=1),
        "cutoff_inclusive": True,
        "published_at": AS_OF,
        "coverage_policy_commitment": COVERAGE_POLICY,
    }
    values.update(changes)
    return CoverageAssessment(**values)


def present_observation(engine: EngineIdentity, **changes) -> EvidenceObservation:
    values = {
        "engine": engine,
        "owner": EvidenceOwner.FRAUD_SCORING_SERVICE,
        "occurrence_commitment": OCCURRENCE,
        "scope_commitment": SCOPE,
        "time_basis": EvidenceTimeBasis.SCORING_TIME,
        "source_binding_commitment": SOURCE_BINDING,
        "evidence_identity_commitment": EVIDENCE_IDENTITY,
        "coverage_population_commitment": POPULATION,
        "source_epoch_commitment": SOURCE_EPOCH,
        "source_key_commitment": SOURCE_KEY,
        "effective_at": DECISION - timedelta(minutes=1),
        "observed_at": DECISION,
        "committed_at": DECISION + timedelta(hours=1),
    }
    values.update(changes)
    return EvidenceObservation(EvidenceSubject(**values), EvidenceState.PRESENT)


def coverage_requirement(engine, **changes) -> CoverageWindowRequirement:
    values = {
        "engine": engine,
        "owner": EvidenceOwner.FRAUD_SCORING_SERVICE,
        "scope_commitment": SCOPE,
        "occurrence_commitment": OCCURRENCE,
        "policy_commitment": COVERAGE_POLICY,
        "start": DECISION - timedelta(days=1),
        "end": DECISION,
        "end_inclusive": True,
    }
    values.update(changes)
    return CoverageWindowRequirement(**values)


def assess(observation=None, coverage=None, context=None, use=EvidenceUse.SCORING_TIME_COMPARISON,
           required_window=None):
    engine = canonical_engine_identities()[1]
    return EvidenceEligibilityPolicy.assess_evidence(
        observation or present_observation(engine),
        coverage or complete_coverage(engine),
        context or assessment_context(),
        engine,
        EvidenceOwner.FRAUD_SCORING_SERVICE,
        OCCURRENCE,
        SOURCE_BINDING,
        EVIDENCE_IDENTITY,
        use,
        expected_population_commitment=POPULATION,
        coverage_requirement=required_window or coverage_requirement(engine),
    )


class EvidenceEligibilityTest(unittest.TestCase):
    def test_exactOwnerOccurrenceCoverageAndIdentityJoinIsEligible(self):
        result = assess()

        self.assertEqual(EvidenceEligibilityState.ELIGIBLE, result.state)
        self.assertEqual(EvidenceTemporalClassification.LATER_OCCURRENCE_BINDING, result.temporal_classification)
        self.assertIsNone(result.reason)

    def testWrongOwnerOccurrenceIdentityAndCoverageBindingsFailClosed(self):
        engine = canonical_engine_identities()[1]
        observation = present_observation(engine)
        altered_subjects = (
            replace(observation.subject, engine=canonical_engine_identities()[0]),
            replace(observation.subject, owner=EvidenceOwner.ALERT_SERVICE),
            replace(observation.subject, occurrence_commitment="9" * 64),
            replace(observation.subject, source_binding_commitment="9" * 64),
            replace(observation.subject, evidence_identity_commitment="9" * 64),
            replace(observation.subject, coverage_population_commitment="9" * 64),
            replace(observation.subject, source_epoch_commitment="9" * 64),
            replace(observation.subject, source_key_commitment="9" * 64),
        )
        for altered in altered_subjects:
            with self.subTest(subject=altered):
                result = assess(observation=EvidenceObservation(altered, EvidenceState.PRESENT))
                self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, result.state)
                self.assertEqual(ReasonCode.EVIDENCE_INVALID, result.reason.code)

        late = replace(
            observation.subject,
            observed_at=DECISION + timedelta(minutes=1),
            committed_at=DECISION + timedelta(hours=1),
        )
        late_result = assess(observation=EvidenceObservation(late, EvidenceState.PRESENT))
        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, late_result.state)
        self.assertEqual(EvidenceTemporalClassification.POST_DECISION, late_result.temporal_classification)

        after_as_of = replace(
            observation.subject,
            observed_at=AS_OF,
            committed_at=AS_OF + timedelta(seconds=1),
        )
        after_as_of_result = assess(observation=EvidenceObservation(after_as_of, EvidenceState.PRESENT))
        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, after_as_of_result.state)
        self.assertEqual(ReasonCode.EVIDENCE_INVALID, after_as_of_result.reason.code)

    def testMissingEvidenceKeepsItsOwnerReasonInsteadOfBecomingAJoinFailure(self):
        engine = canonical_engine_identities()[1]
        absent = EvidenceObservation(
            EvidenceSubject(
                engine,
                EvidenceOwner.FRAUD_SCORING_SERVICE,
                OCCURRENCE,
                SCOPE,
                EvidenceTimeBasis.SCORING_TIME,
            ),
            EvidenceState.ABSENT,
            AssuranceReason(ReasonCode.EVIDENCE_ABSENT),
        )
        result = assess(observation=absent)

        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, result.state)
        self.assertEqual(ReasonCode.EVIDENCE_ABSENT, result.reason.code)

    def testRetrospectiveEvidenceCannotEnterScoringComparison(self):
        engine = canonical_engine_identities()[5]
        retrospective_subject = replace(
            present_observation(engine).subject,
            time_basis=EvidenceTimeBasis.RETROSPECTIVE,
            effective_at=DECISION + timedelta(days=1),
            observed_at=DECISION + timedelta(days=1),
            committed_at=DECISION + timedelta(days=1, hours=1),
        )
        retrospective = EvidenceObservation(retrospective_subject, EvidenceState.PRESENT)
        coverage = complete_coverage(engine)

        scoring_result = EvidenceEligibilityPolicy.assess_evidence(
            retrospective,
            coverage,
            assessment_context(),
            engine,
            EvidenceOwner.FRAUD_SCORING_SERVICE,
            OCCURRENCE,
            SOURCE_BINDING,
            EVIDENCE_IDENTITY,
            EvidenceUse.SCORING_TIME_COMPARISON,
            expected_population_commitment=POPULATION,
            coverage_requirement=coverage_requirement(engine),
        )
        diagnostic_result = EvidenceEligibilityPolicy.assess_evidence(
            retrospective,
            coverage,
            assessment_context(),
            engine,
            EvidenceOwner.FRAUD_SCORING_SERVICE,
            OCCURRENCE,
            SOURCE_BINDING,
            EVIDENCE_IDENTITY,
            EvidenceUse.RETROSPECTIVE_DIAGNOSTIC,
            expected_population_commitment=POPULATION,
            coverage_requirement=coverage_requirement(
                engine,
                start=DECISION,
                end=DECISION + timedelta(days=1),
                end_inclusive=True,
            ),
        )

        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, scoring_result.state)
        self.assertEqual(EvidenceTemporalClassification.RETROSPECTIVE_DIAGNOSTIC,
                         scoring_result.temporal_classification)
        self.assertEqual(EvidenceEligibilityState.ELIGIBLE, diagnostic_result.state)
        self.assertEqual(EvidenceTemporalClassification.RETROSPECTIVE_DIAGNOSTIC,
                         diagnostic_result.temporal_classification)

    def testCompleteEmptyPopulationIsDistinctFromUnknownCoverageAndCannotContainEvidence(self):
        engine = canonical_engine_identities()[1]
        empty_coverage = complete_coverage(engine, row_count=0)
        coverage_result = EvidenceEligibilityPolicy.assess_coverage(
            empty_coverage, assessment_context(), engine
        )
        evidence_result = assess(coverage=empty_coverage)

        self.assertEqual(EvidenceEligibilityState.ELIGIBLE, coverage_result.state)
        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, evidence_result.state)
        self.assertEqual(ReasonCode.EVIDENCE_INVALID, evidence_result.reason.code)

        incomplete = complete_coverage(
            engine,
            completeness=CoverageCompleteness.INCOMPLETE,
            freshness=CoverageFreshness.FRESH,
            reason=AssuranceReason(ReasonCode.COVERAGE_INCOMPLETE),
        )
        unknown = complete_coverage(
            engine,
            completeness=CoverageCompleteness.UNKNOWN,
            freshness=CoverageFreshness.UNKNOWN,
            population_commitment=None,
            source_epoch_commitment=None,
            source_key_commitment=None,
            reason=AssuranceReason(ReasonCode.COVERAGE_UNKNOWN),
            retention_policy_state=RetentionPolicyState.NOT_CONFIGURED,
            retention_policy_commitment=None,
        )
        self.assertEqual(
            ReasonCode.COVERAGE_INCOMPLETE,
            EvidenceEligibilityPolicy.assess_coverage(incomplete, assessment_context(), engine).reason.code,
        )
        self.assertEqual(
            ReasonCode.COVERAGE_UNKNOWN,
            EvidenceEligibilityPolicy.assess_coverage(unknown, assessment_context(), engine).reason.code,
        )
        stale = complete_coverage(
            engine,
            freshness=CoverageFreshness.STALE,
            reason=AssuranceReason(ReasonCode.COVERAGE_STALE),
        )
        self.assertEqual(
            ReasonCode.COVERAGE_STALE,
            EvidenceEligibilityPolicy.assess_coverage(stale, assessment_context(), engine).reason.code,
        )

    def testUnapprovedRetentionAndInvalidatedEvidenceBlockEligibility(self):
        engine = canonical_engine_identities()[1]
        unapproved = complete_coverage(
            engine,
            retention_policy_state=RetentionPolicyState.UNAPPROVED,
        )
        retention_result = EvidenceEligibilityPolicy.assess_coverage(
            unapproved, assessment_context(), engine
        )
        invalidated_context = assessment_context(invalidation_commitments=(SOURCE_BINDING,))
        invalidated_result = assess(context=invalidated_context)
        invalidated_coverage = EvidenceEligibilityPolicy.assess_coverage(
            complete_coverage(engine),
            assessment_context(invalidation_commitments=(SOURCE_EPOCH,)),
            engine,
        )
        invalidated_retention = EvidenceEligibilityPolicy.assess_coverage(
            complete_coverage(engine),
            assessment_context(invalidation_commitments=(RETENTION_POLICY,)),
            engine,
        )
        invalidated_mapping = assess(
            observation=present_observation(engine, coverage_population_commitment="9" * 64),
            coverage=complete_coverage(
                engine,
                population_commitment="9" * 64,
                evaluation_population_commitment=POPULATION,
                population_mapping_commitment="8" * 64,
            ),
            context=assessment_context(invalidation_commitments=("8" * 64,)),
        )

        self.assertEqual(EvidenceEligibilityState.BLOCKED, retention_result.state)
        self.assertEqual(ReasonCode.POLICY_UNAPPROVED, retention_result.reason.code)
        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, invalidated_result.state)
        self.assertEqual(ReasonCode.EVIDENCE_INVALID, invalidated_result.reason.code)
        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, invalidated_coverage.state)
        self.assertEqual(ReasonCode.COVERAGE_INVALID, invalidated_coverage.reason.code)
        self.assertEqual(EvidenceEligibilityState.BLOCKED, invalidated_retention.state)
        self.assertEqual(ReasonCode.POLICY_UNAPPROVED, invalidated_retention.reason.code)
        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, invalidated_mapping.state)
        self.assertEqual(ReasonCode.COVERAGE_INVALID, invalidated_mapping.reason.code)

    def testSelfConsistentWrongPopulationDoesNotMatchRequestedPopulation(self):
        engine = canonical_engine_identities()[1]
        wrong_population = "9" * 64
        observation = present_observation(
            engine,
            coverage_population_commitment=wrong_population,
        )
        coverage = complete_coverage(engine, population_commitment=wrong_population)

        result = assess(observation=observation, coverage=coverage)

        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, result.state)
        self.assertEqual(ReasonCode.COVERAGE_INVALID, result.reason.code)

    def testExplicitOwnerPopulationMappingAllowsDistinctSourcePopulation(self):
        engine = canonical_engine_identities()[1]
        source_population = "9" * 64
        observation = present_observation(
            engine,
            coverage_population_commitment=source_population,
        )
        coverage = complete_coverage(
            engine,
            population_commitment=source_population,
            evaluation_population_commitment=POPULATION,
            population_mapping_commitment="8" * 64,
        )

        result = assess(observation=observation, coverage=coverage)

        self.assertEqual(EvidenceEligibilityState.ELIGIBLE, result.state)

    def testCoverageMustContainOwnerRequiredWindowAndRespectEndBoundary(self):
        engine = canonical_engine_identities()[1]
        stale = complete_coverage(
            engine,
            window_start=DECISION - timedelta(days=2),
            cutoff=DECISION - timedelta(days=1),
            published_at=DECISION,
        )
        stale_result = assess(coverage=stale)
        half_open_requirement = coverage_requirement(engine, end_inclusive=False)
        half_open_coverage = complete_coverage(
            engine,
            cutoff=DECISION,
            cutoff_inclusive=False,
            published_at=DECISION + timedelta(hours=1),
        )
        half_open_result = assess(coverage=half_open_coverage, required_window=half_open_requirement)
        exclusive_cannot_cover_closed_requirement = assess(coverage=half_open_coverage)
        closed_boundary_coverage = replace(half_open_coverage, cutoff_inclusive=True)
        closed_boundary_result = assess(coverage=closed_boundary_coverage)

        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, stale_result.state)
        self.assertEqual(ReasonCode.COVERAGE_STALE, stale_result.reason.code)
        self.assertEqual(EvidenceEligibilityState.ELIGIBLE, half_open_result.state)
        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE,
                         exclusive_cannot_cover_closed_requirement.state)
        self.assertEqual(ReasonCode.COVERAGE_STALE,
                         exclusive_cannot_cover_closed_requirement.reason.code)
        self.assertEqual(EvidenceEligibilityState.ELIGIBLE, closed_boundary_result.state)

    def testLaterExactSealCanBindPreviouslyKnownScoringEvidence(self):
        engine = canonical_engine_identities()[1]
        coverage = complete_coverage(
            engine,
            cutoff=DECISION + timedelta(minutes=10),
            cutoff_inclusive=True,
            published_at=DECISION + timedelta(minutes=20),
        )
        observation = present_observation(
            engine,
            committed_at=DECISION + timedelta(minutes=15),
        )

        result = assess(observation=observation, coverage=coverage)

        self.assertEqual(EvidenceEligibilityState.ELIGIBLE, result.state)
        self.assertEqual(EvidenceTemporalClassification.LATER_OCCURRENCE_BINDING, result.temporal_classification)

    def testCoverageSealPublishedAfterTrustedAsOfIsBlocked(self):
        engine = canonical_engine_identities()[1]
        future_seal = complete_coverage(engine, published_at=AS_OF + timedelta(seconds=1))

        result = EvidenceEligibilityPolicy.assess_coverage(future_seal, assessment_context(), engine)

        self.assertEqual(EvidenceEligibilityState.BLOCKED, result.state)
        self.assertEqual(ReasonCode.ASSESSMENT_INVALID, result.reason.code)

    def testCoverageOwnerMustMatchEngineEvidenceOwner(self):
        engine = canonical_engine_identities()[1]
        wrong_owner = complete_coverage(engine, owner=EvidenceOwner.FEATURE_ENRICHER_SERVICE)

        result = assess(coverage=wrong_owner)

        self.assertEqual(EvidenceEligibilityState.INSUFFICIENT_EVIDENCE, result.state)
        self.assertEqual(ReasonCode.COVERAGE_INVALID, result.reason.code)


if __name__ == "__main__":
    unittest.main()
