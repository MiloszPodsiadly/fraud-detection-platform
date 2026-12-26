package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.source.SourcePurpose;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.common.events.source.SourceScope;

import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.EnumSet;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

import static com.frauddetection.common.events.engine.FraudEngineIdentityContract.ContributionMethod;
import static com.frauddetection.common.events.engine.FraudEngineIdentityContract.EngineDefinition;
import static com.frauddetection.common.events.engine.FraudEngineIdentityContract.EngineRole;
import static com.frauddetection.common.events.engine.FraudEngineIdentityContract.ExecutionPhase;
import static com.frauddetection.common.events.engine.FraudEngineIdentityContract.InformationTimeBasis;
import static com.frauddetection.common.events.engine.FraudEngineIdentityContract.PermittedInfluence;

/** Private proposed policy binding. Constructing it never grants authority or changes runtime state. */
record EngineActivationPlan(
        String engineId,
        FraudEngineType engineType,
        Scope scope,
        ExecutionPhase executionPhase,
        InformationTimeBasis informationTimeBasis,
        EngineIdentity engineIdentity,
        OccurrenceBinding occurrence,
        PolicyEvidence policyEvidence,
        String approvalReference,
        Instant validFrom,
        Instant validUntil,
        EvidenceWindow evidenceWindow,
        Set<PermittedInfluence> permittedInfluence,
        ContributionMethod contributionMethod,
        ResourceRequirements resourceRequirements
) {
    private static final Pattern REFERENCE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}");

    EngineActivationPlan {
        EngineDefinition definition = FraudEngineIdentityContract.engineDefinitionFor(engineId)
                .orElseThrow(() -> new IllegalArgumentException("ACTIVATION_ENGINE_IDENTITY_INVALID"));
        if (definition.engineType() != engineType) {
            throw new IllegalArgumentException("ACTIVATION_ENGINE_IDENTITY_INVALID");
        }
        Objects.requireNonNull(scope, "ACTIVATION_SCOPE_REQUIRED");
        Objects.requireNonNull(occurrence, "ACTIVATION_OCCURRENCE_REQUIRED");
        SourceScope transactionSource = occurrence.transactionSource();
        if (!scope.institution().equals(transactionSource.institution())
                || !scope.source().equals(transactionSource.source())
                || !scope.sourceEpoch().equals(transactionSource.sourceEpoch())
                || !SourcePurpose.isTransactionAttestation(transactionSource.purpose())
                || !SourcePurpose.TRANSACTION_INGRESS_AUDIENCE.equals(transactionSource.audience())
                || (scope.environment() == Environment.LOCAL_SIMULATION)
                != SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION.equals(transactionSource.purpose())) {
            throw new IllegalArgumentException("ACTIVATION_TRANSACTION_SOURCE_BINDING_INVALID");
        }
        Objects.requireNonNull(executionPhase, "ACTIVATION_PHASE_REQUIRED");
        Objects.requireNonNull(informationTimeBasis, "ACTIVATION_INFORMATION_TIME_BASIS_REQUIRED");
        if (executionPhase != definition.executionPhase()
                || informationTimeBasis != definition.informationTimeBasis()) {
            throw new IllegalArgumentException("ACTIVATION_ENGINE_PHASE_DATA_BASIS_INVALID");
        }
        Objects.requireNonNull(engineIdentity, "ACTIVATION_ENGINE_IDENTITY_REQUIRED");
        Objects.requireNonNull(policyEvidence, "ACTIVATION_POLICY_EVIDENCE_REQUIRED");
        requireReference(approvalReference, "ACTIVATION_APPROVAL_REFERENCE_INVALID");
        Objects.requireNonNull(validFrom, "ACTIVATION_VALID_FROM_REQUIRED");
        Objects.requireNonNull(validUntil, "ACTIVATION_VALID_UNTIL_REQUIRED");
        if (!validUntil.isAfter(validFrom)) {
            throw new IllegalArgumentException("ACTIVATION_VALIDITY_INTERVAL_INVALID");
        }
        Objects.requireNonNull(evidenceWindow, "ACTIVATION_EVIDENCE_WINDOW_REQUIRED");
        Objects.requireNonNull(permittedInfluence, "ACTIVATION_INFLUENCE_REQUIRED");
        if (permittedInfluence.isEmpty()) {
            throw new IllegalArgumentException("ACTIVATION_INFLUENCE_REQUIRED");
        }
        EnumSet<PermittedInfluence> immutableInfluence = EnumSet.noneOf(PermittedInfluence.class);
        for (PermittedInfluence influence : permittedInfluence) {
            immutableInfluence.add(Objects.requireNonNull(influence, "ACTIVATION_INFLUENCE_ENTRY_REQUIRED"));
        }
        if (!definition.supportedInfluences().containsAll(immutableInfluence)) {
            throw new IllegalArgumentException("ACTIVATION_INFLUENCE_UNSUPPORTED");
        }
        if (immutableInfluence.contains(PermittedInfluence.PRIMARY_SCORE)
                && (definition.role() != EngineRole.BASELINE || executionPhase != ExecutionPhase.PRE_SCORE)) {
            throw new IllegalArgumentException("ACTIVATION_POST_PUBLICATION_PRIMARY_SCORE_FORBIDDEN");
        }
        boolean laterRiskAssessment = immutableInfluence.contains(PermittedInfluence.LATER_RISK_ASSESSMENT);
        if (laterRiskAssessment) {
            if (!SourceOccurrenceRunId.isInitial(occurrence.runId())) {
                throw new IllegalArgumentException("ACTIVATION_LATER_ASSESSMENT_INITIAL_RUN_REQUIRED");
            }
            if (contributionMethod == null
                    || !definition.supportedContributionMethods().contains(contributionMethod)) {
                throw new IllegalArgumentException("ACTIVATION_CONTRIBUTION_METHOD_UNSUPPORTED");
            }
            if (policyEvidence.contributionMethodReference() == null) {
                throw new IllegalArgumentException("ACTIVATION_CONTRIBUTION_METHOD_REFERENCE_REQUIRED");
            }
            if (contributionMethod == ContributionMethod.CALIBRATED_NUMERIC
                    && policyEvidence.qualityEvidenceReference() == null) {
                throw new IllegalArgumentException("ACTIVATION_NUMERIC_QUALITY_EVIDENCE_REQUIRED");
            }
            if (contributionMethod == ContributionMethod.CATEGORICAL_EVIDENCE
                    && policyEvidence.qualityEvidenceReference() == null) {
                throw new IllegalArgumentException("ACTIVATION_CATEGORICAL_QUALITY_EVIDENCE_REQUIRED");
            }
            if (contributionMethod == ContributionMethod.BASELINE_RESULT
                    && policyEvidence.qualityEvidenceReference() != null) {
                throw new IllegalArgumentException("ACTIVATION_QUALITY_EVIDENCE_UNEXPECTED");
            }
        } else if (contributionMethod != null
                || policyEvidence.contributionMethodReference() != null
                || policyEvidence.qualityEvidenceReference() != null) {
            throw new IllegalArgumentException("ACTIVATION_CONTRIBUTION_METADATA_UNEXPECTED");
        }
        if (informationTimeBasis == InformationTimeBasis.POST_PUBLICATION_OWNER_EVIDENCE
                && !SourceOccurrenceRunId.isInitial(occurrence.runId())) {
            throw new IllegalArgumentException("ACTIVATION_OWNER_EVIDENCE_INITIAL_RUN_REQUIRED");
        }
        permittedInfluence = Collections.unmodifiableSet(immutableInfluence);
        Objects.requireNonNull(resourceRequirements, "ACTIVATION_RESOURCE_REQUIREMENTS_REQUIRED");
    }

    static void requireReference(String value, String errorCode) {
        if (value == null || !REFERENCE.matcher(value).matches()) {
            throw new IllegalArgumentException(errorCode);
        }
    }

    enum Environment { LOCAL_SIMULATION, DEVELOPMENT, STAGING, PRODUCTION }

    record Scope(String institution, String source, String sourceEpoch, Environment environment) {
        Scope {
            requireReference(institution, "ACTIVATION_INSTITUTION_INVALID");
            requireReference(source, "ACTIVATION_SOURCE_INVALID");
            requireReference(sourceEpoch, "ACTIVATION_SOURCE_EPOCH_INVALID");
            Objects.requireNonNull(environment, "ACTIVATION_ENVIRONMENT_REQUIRED");
        }

        @Override public String toString() { return "Scope[redacted]"; }
    }

    record EngineIdentity(String implementationRevision, String artifactReference, String featureSetReference) {
        EngineIdentity {
            requireReference(implementationRevision, "ACTIVATION_IMPLEMENTATION_REVISION_INVALID");
            requireReference(artifactReference, "ACTIVATION_ARTIFACT_REFERENCE_INVALID");
            requireReference(featureSetReference, "ACTIVATION_FEATURE_SET_REFERENCE_INVALID");
        }

        @Override public String toString() { return "EngineIdentity[redacted]"; }
    }

    record OccurrenceBinding(
            SourceScope transactionSource,
            String sourceReceiptId,
            String enrichedCommitment,
            String inputSnapshotCommitment,
            String scoredEventId,
            Instant scoredCreatedAt,
            String scoredFingerprint,
            String runId
    ) {
        OccurrenceBinding {
            Objects.requireNonNull(transactionSource, "ACTIVATION_TRANSACTION_SOURCE_REQUIRED");
            if (sourceReceiptId == null || !sourceReceiptId.matches("[0-9a-f]{64}")) {
                throw new IllegalArgumentException("ACTIVATION_SOURCE_RECEIPT_INVALID");
            }
            if (enrichedCommitment == null || !enrichedCommitment.matches("[0-9a-f]{64}")) {
                throw new IllegalArgumentException("ACTIVATION_ENRICHED_COMMITMENT_INVALID");
            }
            if (inputSnapshotCommitment == null || !inputSnapshotCommitment.matches("[0-9a-f]{64}")) {
                throw new IllegalArgumentException("ACTIVATION_INPUT_SNAPSHOT_COMMITMENT_INVALID");
            }
            requireReference(scoredEventId, "ACTIVATION_EVENT_ID_INVALID");
            Objects.requireNonNull(scoredCreatedAt, "ACTIVATION_SCORED_CREATED_AT_REQUIRED");
            if (scoredFingerprint == null || !scoredFingerprint.matches("[0-9a-f]{64}")) {
                throw new IllegalArgumentException("ACTIVATION_SCORED_FINGERPRINT_INVALID");
            }
            SourceOccurrenceRunId.require(runId);
        }

        @Override public String toString() { return "OccurrenceBinding[redacted]"; }
    }

    record PolicyEvidence(
            String policyId,
            String policyRevision,
            String evaluatorId,
            String evaluatorRevision,
            String evidenceSnapshotReference,
            String populationReference,
            String cohortReference,
            String contributionMethodReference,
            String qualityEvidenceReference
    ) {
        PolicyEvidence {
            requireReference(policyId, "ACTIVATION_POLICY_ID_INVALID");
            requireReference(policyRevision, "ACTIVATION_POLICY_REVISION_INVALID");
            requireReference(evaluatorId, "ACTIVATION_EVALUATOR_ID_INVALID");
            requireReference(evaluatorRevision, "ACTIVATION_EVALUATOR_REVISION_INVALID");
            requireReference(evidenceSnapshotReference, "ACTIVATION_EVIDENCE_SNAPSHOT_INVALID");
            requireReference(populationReference, "ACTIVATION_POPULATION_REFERENCE_INVALID");
            requireReference(cohortReference, "ACTIVATION_COHORT_REFERENCE_INVALID");
            if (contributionMethodReference != null) {
                requireReference(contributionMethodReference, "ACTIVATION_CONTRIBUTION_METHOD_REFERENCE_INVALID");
            }
            if (qualityEvidenceReference != null) {
                requireReference(qualityEvidenceReference, "ACTIVATION_QUALITY_EVIDENCE_REFERENCE_INVALID");
            }
        }

        @Override public String toString() { return "PolicyEvidence[redacted]"; }
    }

    record EvidenceWindow(Instant inputAvailableAt, Instant cutoffAt, Duration maximumInputAge) {
        EvidenceWindow {
            Objects.requireNonNull(inputAvailableAt, "ACTIVATION_INPUT_AVAILABLE_AT_REQUIRED");
            Objects.requireNonNull(cutoffAt, "ACTIVATION_CUTOFF_REQUIRED");
            Objects.requireNonNull(maximumInputAge, "ACTIVATION_MAXIMUM_INPUT_AGE_REQUIRED");
            if (inputAvailableAt.isAfter(cutoffAt)) {
                throw new IllegalArgumentException("ACTIVATION_INPUT_AFTER_CUTOFF");
            }
            if (maximumInputAge.isZero() || maximumInputAge.isNegative()) {
                throw new IllegalArgumentException("ACTIVATION_MAXIMUM_INPUT_AGE_INVALID");
            }
        }

        @Override public String toString() { return "EvidenceWindow[bounded]"; }
    }

    record ResourceRequirements(
            Duration overallDeadline,
            Duration engineDeadline,
            int maxConcurrentRuns,
            int queueCapacity
    ) {
        ResourceRequirements {
            requireDeadline(overallDeadline, "ACTIVATION_OVERALL_DEADLINE_INVALID");
            requireDeadline(engineDeadline, "ACTIVATION_ENGINE_DEADLINE_INVALID");
            if (engineDeadline.compareTo(overallDeadline) > 0
                    || maxConcurrentRuns < 1
                    || maxConcurrentRuns > BoundedFraudEngineExecutor.DEFAULT_MAX_POOL_SIZE
                    || queueCapacity < 1
                    || queueCapacity > BoundedFraudEngineExecutor.DEFAULT_QUEUE_CAPACITY) {
                throw new IllegalArgumentException("ACTIVATION_RESOURCE_REQUIREMENTS_UNSUPPORTED");
            }
        }

        private static void requireDeadline(Duration deadline, String errorCode) {
            if (deadline == null || deadline.isZero() || deadline.isNegative()
                    || deadline.compareTo(FraudEngineExecutionPolicy.MAX_DEADLINE) > 0) {
                throw new IllegalArgumentException(errorCode);
            }
        }

        @Override public String toString() { return "ResourceRequirements[bounded]"; }
    }

    /** Snapshot of actual runtime facts, constructed independently from an activation plan. */
    record ObservedExecutionBinding(
            String engineId,
            FraudEngineType engineType,
            Scope scope,
            ExecutionPhase executionPhase,
            InformationTimeBasis informationTimeBasis,
            EngineIdentity engineIdentity,
            OccurrenceBinding occurrence,
            PolicyEvidence policyEvidence,
            EvidenceWindow evidenceWindow,
            Set<PermittedInfluence> permittedInfluence,
            ContributionMethod contributionMethod,
            ResourceRequirements resourceRequirements
    ) {
        ObservedExecutionBinding {
            Objects.requireNonNull(engineId, "ACTIVATION_ENGINE_ID_REQUIRED");
            Objects.requireNonNull(engineType, "ACTIVATION_ENGINE_TYPE_REQUIRED");
            Objects.requireNonNull(scope, "ACTIVATION_SCOPE_REQUIRED");
            Objects.requireNonNull(executionPhase, "ACTIVATION_PHASE_REQUIRED");
            Objects.requireNonNull(informationTimeBasis, "ACTIVATION_INFORMATION_TIME_BASIS_REQUIRED");
            Objects.requireNonNull(engineIdentity, "ACTIVATION_ENGINE_IDENTITY_REQUIRED");
            Objects.requireNonNull(occurrence, "ACTIVATION_OCCURRENCE_REQUIRED");
            Objects.requireNonNull(policyEvidence, "ACTIVATION_POLICY_EVIDENCE_REQUIRED");
            Objects.requireNonNull(evidenceWindow, "ACTIVATION_EVIDENCE_WINDOW_REQUIRED");
            Objects.requireNonNull(permittedInfluence, "ACTIVATION_INFLUENCE_REQUIRED");
            permittedInfluence = Set.copyOf(permittedInfluence);
            Objects.requireNonNull(resourceRequirements, "ACTIVATION_RESOURCE_REQUIREMENTS_REQUIRED");
        }

        @Override public String toString() { return "ObservedExecutionBinding[redacted]"; }
    }

    @Override public String toString() { return "EngineActivationPlan[redacted]"; }
}
