package com.frauddetection.common.events.source;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.CategoricalEvidenceSemantics;
import com.frauddetection.common.events.enums.RiskLevel;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

/** Bounded, immutable later-risk fact bound to one published initial occurrence. */
public record LaterRiskAssessment(
        String receiptId,
        String enrichedCommitment,
        String sourceScopeCommitment,
        String runId,
        String scoredEventId,
        Instant businessEventAt,
        Instant scoredCreatedAt,
        String scoredFingerprint,
        String postPublicationHandoffDigest,
        boolean baselineAvailable,
        String baselineCommitment,
        Instant baselineInputAvailableAt,
        Instant inputCutoffAt,
        String purpose,
        String policyId,
        String policyRevision,
        String policyBinding,
        String inputBinding,
        Instant cutoffAt,
        Instant assessedAt,
        Instant committedAt,
        Status status,
        RiskLevel riskLevel,
        List<EngineOutcome> engineOutcomes,
        List<String> eligibleEvidenceReferences
) {
    public static final String PURPOSE = "INITIAL_POSTPUBLICATION_RISK_ASSESSMENT";
    private static final List<String> ENGINE_ORDER = FraudEngineIdentityContract.engineOrder();

    public LaterRiskAssessment {
        requireHash(receiptId);
        requireHash(enrichedCommitment);
        requireHash(sourceScopeCommitment);
        if (!SourceOccurrenceRunId.isInitial(runId)) { throw invalid(); }
        requireReference(scoredEventId);
        if (businessEventAt == null || scoredCreatedAt == null || businessEventAt.isAfter(scoredCreatedAt)) { throw invalid(); }
        requireHash(scoredFingerprint);
        requireHash(postPublicationHandoffDigest);
        if (baselineAvailable != (baselineCommitment != null)
                || baselineCommitment != null && !isHash(baselineCommitment)
                || baselineInputAvailableAt == null || inputCutoffAt == null
                || !inputCutoffAt.equals(scoredCreatedAt) || baselineInputAvailableAt.isAfter(inputCutoffAt)
                || !PURPOSE.equals(purpose)) { throw invalid(); }
        requireReference(policyId);
        requireReference(policyRevision);
        requireHash(policyBinding);
        requireHash(inputBinding);
        if (cutoffAt == null || assessedAt == null || committedAt == null
                || cutoffAt.isBefore(scoredCreatedAt) || assessedAt.isBefore(cutoffAt)
                || committedAt.isBefore(assessedAt) || status == null
                || (status == Status.SUFFICIENT || status == Status.DEGRADED) != (riskLevel != null)
                || (status == Status.SUFFICIENT || status == Status.DEGRADED) && !baselineAvailable) { throw invalid(); }
        engineOutcomes = List.copyOf(Objects.requireNonNull(engineOutcomes));
        if (engineOutcomes.size() != ENGINE_ORDER.size()
                || !engineOutcomes.stream().map(EngineOutcome::engineId).toList().equals(ENGINE_ORDER)) { throw invalid(); }
        for (EngineOutcome value : engineOutcomes) {
            if (value.evidenceAvailableAt() != null
                    && (value.evidenceAvailableAt().isAfter(cutoffAt) || value.evidenceObservedAt().isAfter(cutoffAt)
                    || value.evaluatedAt().isAfter(assessedAt) || value.authorityVerifiedAt() != null
                    && value.authorityVerifiedAt().isAfter(value.evaluationStartedAt())
                    || value.outcome() == Outcome.EVALUATED && !validEvaluatedOutcome(value, scoredCreatedAt,
                    inputCutoffAt, cutoffAt))) {
                throw invalid();
            }
        }
        if (status == Status.SUFFICIENT && engineOutcomes.stream().anyMatch(value -> value.outcome() != Outcome.EVALUATED)) {
            throw invalid();
        }
        if ((status == Status.SUFFICIENT || status == Status.DEGRADED)
                && engineOutcomes.stream().noneMatch(value -> value.outcome() == Outcome.EVALUATED
                && value.evidenceReference() != null)) { throw invalid(); }
        eligibleEvidenceReferences = List.copyOf(Objects.requireNonNull(eligibleEvidenceReferences));
        if (eligibleEvidenceReferences.size() > ENGINE_ORDER.size()
                || eligibleEvidenceReferences.stream().anyMatch(value -> !isHash(value))
                || eligibleEvidenceReferences.stream().distinct().count() != eligibleEvidenceReferences.size()
                || !eligibleEvidenceReferences.equals(eligibleEvidenceReferences.stream().sorted().toList())) { throw invalid(); }
        List<String> attributedReferences = engineOutcomes.stream()
                .filter(value -> value.evidenceReference() != null
                        && value.useReason() != UseReason.CONFLICT && value.useReason() != UseReason.DUPLICATE_EVIDENCE)
                .map(EngineOutcome::evidenceReference).distinct().sorted().toList();
        if (!eligibleEvidenceReferences.equals(attributedReferences)) { throw invalid(); }
    }

    private static boolean isHash(String value) { return value != null && value.matches("[0-9a-f]{64}"); }
    private static boolean validEvaluatedOutcome(
            EngineOutcome outcome,
            Instant scoredCreatedAt,
            Instant inputCutoffAt,
            Instant assessmentCutoffAt
    ) {
        var definition = FraudEngineIdentityContract.engineDefinitionFor(outcome.engineId()).orElse(null);
        if (definition == null || outcome.evidenceReference() == null || outcome.correlationGroupDigest() == null) {
            return false;
        }
        Instant evidenceCutoff = definition.informationTimeBasis()
                == FraudEngineIdentityContract.InformationTimeBasis.PRE_SCORE_SNAPSHOT
                ? inputCutoffAt : assessmentCutoffAt;
        if (outcome.evidenceAvailableAt().isAfter(evidenceCutoff)
                || outcome.evidenceObservedAt().isAfter(evidenceCutoff)) { return false; }
        if (definition.executionPhase() == FraudEngineIdentityContract.ExecutionPhase.PRE_SCORE) {
            return outcome.authorityVerifiedAt() == null
                    && !outcome.evaluationStartedAt().isAfter(scoredCreatedAt)
                    && !outcome.evaluatedAt().isAfter(scoredCreatedAt);
        }
        if (outcome.authorityVerifiedAt() == null || !outcome.evaluationStartedAt().isAfter(scoredCreatedAt)
                || !CategoricalEvidenceSemantics.validObservedCategory(
                        outcome.engineId(), outcome.observedClassification(), outcome.permittedRiskFloorOrdinal())) {
            return false;
        }
        if (outcome.useReason() == UseReason.AUTHORIZED_NO_ELEVATION
                && (outcome.permittedRiskFloorOrdinal() != 0 || !Objects.equals(outcome.riskBefore(), outcome.riskAfter()))) {
            return false;
        }
        return outcome.useReason() != UseReason.POLICY_CONTRIBUTION || outcome.permittedRiskFloorOrdinal() > 0;
    }

    private static void requireHash(String value) { if (!isHash(value)) { throw invalid(); } }
    private static void requireReference(String value) {
        if (value == null || !value.matches("[A-Za-z0-9._:-]{1,128}")) { throw invalid(); }
    }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("LATER_RISK_ASSESSMENT_INVALID"); }

    @Override public String toString() { return "LaterRiskAssessment[" + status + ",redacted]"; }

    public enum Status { SUFFICIENT, DEGRADED, INSUFFICIENT_EVIDENCE, NOT_APPLICABLE, DENIED, CONFLICTED, EXHAUSTED, EXPIRED, FAILED }
    public enum Outcome { EVALUATED, NOT_IN_PHASE, NOT_REGISTERED, NOT_APPLICABLE, DENIED, UNAVAILABLE, FAILED, EXHAUSTED, PENDING, EXPIRED, REVOKED, CONFLICT }
    public enum UseReason {
        POLICY_CONTRIBUTION, AUTHORIZED_NO_ELEVATION, NO_SUPPORTED_CONTRIBUTION, NOT_AUTHORIZED,
        CONFLICT, DUPLICATE_EVIDENCE, CORRELATED_NO_ADDITIONAL_EFFECT
    }

    /** Categorical attribution only; raw evidence, features, owner identities and capabilities are excluded. */
    public record EngineOutcome(
            String engineId,
            Outcome outcome,
            UseReason useReason,
            String observedClassification,
            int permittedRiskFloorOrdinal,
            Instant evidenceAvailableAt,
            Instant evidenceObservedAt,
            Instant authorityVerifiedAt,
            Instant evaluationStartedAt,
            Instant evaluatedAt,
            String engineIdentityDigest,
            RiskLevel riskBefore,
            RiskLevel riskAfter,
            boolean changedAssessment,
            String evidenceReference,
            String correlationGroupDigest
    ) {
        public EngineOutcome {
            requireReference(engineId);
            Objects.requireNonNull(outcome);
            Objects.requireNonNull(useReason);
            if (observedClassification != null && !observedClassification.matches("[A-Z0-9_]{1,64}")) { throw invalid(); }
            if (permittedRiskFloorOrdinal < 0 || permittedRiskFloorOrdinal > 4) { throw invalid(); }
            boolean evidencePresent = evidenceAvailableAt != null && evidenceObservedAt != null
                    && evaluationStartedAt != null && evaluatedAt != null;
            if ((evidenceAvailableAt != null || evidenceObservedAt != null || evaluationStartedAt != null || evaluatedAt != null)
                    != evidencePresent || outcome == Outcome.EVALUATED && (observedClassification == null || !evidencePresent)
                    || outcome != Outcome.EVALUATED && observedClassification != null) { throw invalid(); }
            if (evidencePresent && (evaluationStartedAt.isAfter(evaluatedAt)
                    || evidenceAvailableAt.isAfter(evaluatedAt) || evidenceObservedAt.isAfter(evaluatedAt)
                    || authorityVerifiedAt != null && authorityVerifiedAt.isAfter(evaluationStartedAt))) { throw invalid(); }
            if (!evidencePresent && authorityVerifiedAt != null) { throw invalid(); }
            requireHash(engineIdentityDigest);
            if (evidenceReference != null) { requireHash(evidenceReference); }
            if (correlationGroupDigest != null) { requireHash(correlationGroupDigest); }
            if (changedAssessment != !Objects.equals(riskBefore, riskAfter)) { throw invalid(); }
            if ((evidenceReference == null) != (correlationGroupDigest == null)) { throw invalid(); }
            if (outcome != Outcome.EVALUATED && (permittedRiskFloorOrdinal != 0 || riskBefore != null || riskAfter != null
                    || evidenceReference != null || correlationGroupDigest != null || changedAssessment)) { throw invalid(); }
        }
    }
}
