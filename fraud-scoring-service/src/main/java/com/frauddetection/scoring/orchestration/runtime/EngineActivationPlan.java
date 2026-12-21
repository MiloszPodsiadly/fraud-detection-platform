package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;

import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.EnumSet;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Private proposed activation binding. This value describes requested scope and
 * constraints; constructing one never grants authority or changes runtime state.
 */
record EngineActivationPlan(
        String engineId,
        FraudEngineType engineType,
        Scope scope,
        ExecutionPurpose purpose,
        InformationTimeBasis informationTimeBasis,
        EngineIdentity engineIdentity,
        PolicyEvidence policyEvidence,
        String approvalReference,
        Instant validFrom,
        Instant validUntil,
        Set<PermittedInfluence> permittedInfluence,
        ResourceRequirements resourceRequirements
) {
    private static final Pattern REFERENCE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}");

    EngineActivationPlan {
        if (!FraudEngineIdentityContract.hasExpectedType(engineId, engineType)) {
            throw new IllegalArgumentException("ACTIVATION_ENGINE_IDENTITY_INVALID");
        }
        Objects.requireNonNull(scope, "ACTIVATION_SCOPE_REQUIRED");
        Objects.requireNonNull(purpose, "ACTIVATION_PURPOSE_REQUIRED");
        Objects.requireNonNull(informationTimeBasis, "ACTIVATION_INFORMATION_TIME_BASIS_REQUIRED");
        Objects.requireNonNull(engineIdentity, "ACTIVATION_ENGINE_IDENTITY_REQUIRED");
        Objects.requireNonNull(policyEvidence, "ACTIVATION_POLICY_EVIDENCE_REQUIRED");
        requireReference(approvalReference, "ACTIVATION_APPROVAL_REFERENCE_INVALID");
        Objects.requireNonNull(validFrom, "ACTIVATION_VALID_FROM_REQUIRED");
        Objects.requireNonNull(validUntil, "ACTIVATION_VALID_UNTIL_REQUIRED");
        if (!validUntil.isAfter(validFrom)) {
            throw new IllegalArgumentException("ACTIVATION_VALIDITY_INTERVAL_INVALID");
        }
        Objects.requireNonNull(permittedInfluence, "ACTIVATION_INFLUENCE_REQUIRED");
        if (permittedInfluence.isEmpty()) {
            throw new IllegalArgumentException("ACTIVATION_INFLUENCE_REQUIRED");
        }
        EnumSet<PermittedInfluence> immutableInfluence = EnumSet.noneOf(PermittedInfluence.class);
        for (PermittedInfluence influence : permittedInfluence) {
            immutableInfluence.add(Objects.requireNonNull(influence, "ACTIVATION_INFLUENCE_ENTRY_REQUIRED"));
        }
        if (purpose == ExecutionPurpose.DIAGNOSTIC
                && immutableInfluence.contains(PermittedInfluence.PRIMARY_SCORE)) {
            throw new IllegalArgumentException("ACTIVATION_DIAGNOSTIC_SCORE_INFLUENCE_FORBIDDEN");
        }
        if (purpose == ExecutionPurpose.PRIMARY_SCORING
                && !immutableInfluence.contains(PermittedInfluence.PRIMARY_SCORE)) {
            throw new IllegalArgumentException("ACTIVATION_PRIMARY_SCORE_INFLUENCE_REQUIRED");
        }
        permittedInfluence = Collections.unmodifiableSet(immutableInfluence);
        Objects.requireNonNull(resourceRequirements, "ACTIVATION_RESOURCE_REQUIREMENTS_REQUIRED");
    }

    ExecutionBinding executionBinding() {
        return new ExecutionBinding(engineId, engineType, scope, purpose, informationTimeBasis,
                engineIdentity, policyEvidence, resourceRequirements);
    }

    static void requireReference(String value, String errorCode) {
        if (value == null || !REFERENCE.matcher(value).matches()) {
            throw new IllegalArgumentException(errorCode);
        }
    }

    enum Environment { LOCAL_SIMULATION, DEVELOPMENT, STAGING, PRODUCTION }

    enum ExecutionPurpose { PRIMARY_SCORING, DIAGNOSTIC }

    enum InformationTimeBasis { PRE_SCORE_SNAPSHOT, POST_PUBLICATION_OCCURRENCE }

    enum PermittedInfluence { DIAGNOSTIC_OUTPUT, PRIMARY_SCORE }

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

    record PolicyEvidence(
            String policyId,
            String policyRevision,
            String evaluatorId,
            String evaluatorRevision,
            String evidenceSnapshotReference
    ) {
        PolicyEvidence {
            requireReference(policyId, "ACTIVATION_POLICY_ID_INVALID");
            requireReference(policyRevision, "ACTIVATION_POLICY_REVISION_INVALID");
            requireReference(evaluatorId, "ACTIVATION_EVALUATOR_ID_INVALID");
            requireReference(evaluatorRevision, "ACTIVATION_EVALUATOR_REVISION_INVALID");
            requireReference(evidenceSnapshotReference, "ACTIVATION_EVIDENCE_SNAPSHOT_INVALID");
        }

        @Override public String toString() { return "PolicyEvidence[redacted]"; }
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

    record ExecutionBinding(
            String engineId,
            FraudEngineType engineType,
            Scope scope,
            ExecutionPurpose purpose,
            InformationTimeBasis informationTimeBasis,
            EngineIdentity engineIdentity,
            PolicyEvidence policyEvidence,
            ResourceRequirements resourceRequirements
    ) {
        ExecutionBinding {
            Objects.requireNonNull(engineId, "ACTIVATION_ENGINE_ID_REQUIRED");
            Objects.requireNonNull(engineType, "ACTIVATION_ENGINE_TYPE_REQUIRED");
            Objects.requireNonNull(scope, "ACTIVATION_SCOPE_REQUIRED");
            Objects.requireNonNull(purpose, "ACTIVATION_PURPOSE_REQUIRED");
            Objects.requireNonNull(informationTimeBasis, "ACTIVATION_INFORMATION_TIME_BASIS_REQUIRED");
            Objects.requireNonNull(engineIdentity, "ACTIVATION_ENGINE_IDENTITY_REQUIRED");
            Objects.requireNonNull(policyEvidence, "ACTIVATION_POLICY_EVIDENCE_REQUIRED");
            Objects.requireNonNull(resourceRequirements, "ACTIVATION_RESOURCE_REQUIREMENTS_REQUIRED");
        }

        @Override public String toString() { return "ExecutionBinding[redacted]"; }
    }

    @Override public String toString() { return "EngineActivationPlan[redacted]"; }
}
