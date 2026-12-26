package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract.ContributionMethod;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.PermittedInfluence;
import com.frauddetection.common.events.source.SourceScope;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

/** Signed owner approval and independently signed assessment; this is evidence, never authority by itself. */
record ActivationAuthorityProof(Approval approval, ContributionPolicy policy, Assessment assessment) {
    static final String VERSION = "fdp-engine-activation-proof-v1";
    static final String AUDIENCE = "fraud-scoring-service";
    static final String PURPOSE = "engine-activation";
    static final String SYNTHETIC_SOURCE_PURPOSE = "engine-activation-synthetic-source";

    ActivationAuthorityProof {
        Objects.requireNonNull(approval, "ACTIVATION_APPROVAL_EVIDENCE_REQUIRED");
        Objects.requireNonNull(policy, "ACTIVATION_CONTRIBUTION_POLICY_REQUIRED");
    }

    record ContributionPolicy(
            String issuer,
            String keyId,
            String audience,
            String purpose,
            String planBinding,
            String policyId,
            String policyRevision,
            String evaluatorId,
            String evaluatorRevision,
            String evidenceSnapshotReference,
            String populationReference,
            String cohortReference,
            String evidenceGroupingReference,
            java.util.Set<PermittedInfluence> permittedInfluences,
            ContributionMethod contributionMethod,
            String methodReference,
            String qualityEvidenceReference,
            String outcomeSemantics,
            Map<String, Integer> categoricalMapping,
            int minimumSupport,
            BigDecimal maximumMissingRate,
            BigDecimal maximumOperationalFailureRate,
            BigDecimal maximumCalibrationError,
            String missingnessTreatment,
            String fallbackTreatment,
            Instant validFrom,
            Instant validUntil,
            String signature
    ) {
        ContributionPolicy {
            require(issuer, "ACTIVATION_POLICY_OWNER_INVALID");
            require(keyId, "ACTIVATION_POLICY_KEY_INVALID");
            require(audience, "ACTIVATION_POLICY_AUDIENCE_INVALID");
            require(purpose, "ACTIVATION_POLICY_PURPOSE_INVALID");
            requireDigest(planBinding, "ACTIVATION_PLAN_BINDING_INVALID");
            require(policyId, "ACTIVATION_POLICY_ID_INVALID");
            require(policyRevision, "ACTIVATION_POLICY_REVISION_INVALID");
            require(evaluatorId, "ACTIVATION_EVALUATOR_ID_INVALID");
            require(evaluatorRevision, "ACTIVATION_EVALUATOR_REVISION_INVALID");
            require(evidenceSnapshotReference, "ACTIVATION_EVIDENCE_SNAPSHOT_INVALID");
            require(populationReference, "ACTIVATION_POPULATION_REFERENCE_INVALID");
            require(cohortReference, "ACTIVATION_COHORT_REFERENCE_INVALID");
            permittedInfluences = java.util.Set.copyOf(Objects.requireNonNull(permittedInfluences));
            if (permittedInfluences.isEmpty()) {
                throw new IllegalArgumentException("ACTIVATION_POLICY_INFLUENCE_REQUIRED");
            }
            if (contributionMethod != null) {
                require(methodReference, "ACTIVATION_METHOD_REFERENCE_INVALID");
                require(qualityEvidenceReference, "ACTIVATION_QUALITY_EVIDENCE_REFERENCE_INVALID");
                require(evidenceGroupingReference, "ACTIVATION_EVIDENCE_GROUPING_REFERENCE_REQUIRED");
                require(outcomeSemantics, "ACTIVATION_OUTCOME_SEMANTICS_REQUIRED");
                if (minimumSupport < 1) {
                    throw new IllegalArgumentException("ACTIVATION_POLICY_MINIMUM_SUPPORT_INVALID");
                }
                rate(maximumMissingRate, "ACTIVATION_MAXIMUM_MISSING_RATE_INVALID");
                rate(maximumOperationalFailureRate, "ACTIVATION_MAXIMUM_FAILURE_RATE_INVALID");
                categoricalMapping = Map.copyOf(Objects.requireNonNull(categoricalMapping));
                if (contributionMethod == ContributionMethod.CALIBRATED_NUMERIC) {
                    if (maximumCalibrationError == null || maximumCalibrationError.signum() < 0
                            || !categoricalMapping.isEmpty()) {
                        throw new IllegalArgumentException("ACTIVATION_POLICY_CALIBRATION_INVALID");
                    }
                } else if (maximumCalibrationError != null) {
                    throw new IllegalArgumentException("ACTIVATION_POLICY_CALIBRATION_UNEXPECTED");
                }
                require(missingnessTreatment, "ACTIVATION_MISSINGNESS_TREATMENT_REQUIRED");
                require(fallbackTreatment, "ACTIVATION_FALLBACK_TREATMENT_REQUIRED");
            } else if (methodReference != null || qualityEvidenceReference != null || evidenceGroupingReference != null
                    || outcomeSemantics != null
                    || minimumSupport != 0 || maximumMissingRate != null || maximumOperationalFailureRate != null
                    || maximumCalibrationError != null || !Objects.requireNonNull(categoricalMapping).isEmpty()
                    || missingnessTreatment != null || fallbackTreatment != null) {
                throw new IllegalArgumentException("ACTIVATION_DIAGNOSTIC_POLICY_HAS_CONTRIBUTION_FIELDS");
            }
            Objects.requireNonNull(validFrom, "ACTIVATION_POLICY_VALID_FROM_REQUIRED");
            Objects.requireNonNull(validUntil, "ACTIVATION_POLICY_VALID_UNTIL_REQUIRED");
            if (!validUntil.isAfter(validFrom)) {
                throw new IllegalArgumentException("ACTIVATION_POLICY_VALIDITY_INVALID");
            }
            requireSignature(signature, "ACTIVATION_POLICY_SIGNATURE_INVALID");
        }

        String digest() { return sha256(policySigningBytes(this)); }
        @Override public String toString() { return "ActivationContributionPolicy[redacted]"; }
    }

    record Assessment(
            String issuer,
            String keyId,
            String audience,
            String purpose,
            EvidenceOrigin origin,
            String planBinding,
            String policyId,
            String policyRevision,
            String evaluatorId,
            String evaluatorRevision,
            String evidenceSnapshotReference,
            String methodReference,
            String qualityEvidenceReference,
            String evidenceGroupingReference,
            SourceScope qualityEvidenceSource,
            String populationReference,
            String cohortReference,
            ContributionMethod contributionMethod,
            String outcomeSemantics,
            Map<String, Integer> categoricalMapping,
            Map<String, Integer> categoryCounts,
            int totalObservations,
            int supportedObservations,
            BigDecimal maximumMissingRate,
            BigDecimal observedMissingRate,
            BigDecimal maximumOperationalFailureRate,
            BigDecimal observedOperationalFailureRate,
            int calibrationSampleCount,
            BigDecimal maximumCalibrationError,
            BigDecimal observedCalibrationError,
            String missingnessTreatment,
            String fallbackTreatment,
            Instant assessedAt,
            Instant validUntil,
            String signature
    ) {
        Assessment {
            require(issuer, "ACTIVATION_ASSESSMENT_ISSUER_INVALID");
            require(keyId, "ACTIVATION_ASSESSMENT_KEY_INVALID");
            require(audience, "ACTIVATION_ASSESSMENT_AUDIENCE_INVALID");
            require(purpose, "ACTIVATION_ASSESSMENT_PURPOSE_INVALID");
            Objects.requireNonNull(origin, "ACTIVATION_EVIDENCE_ORIGIN_REQUIRED");
            requireDigest(planBinding, "ACTIVATION_PLAN_BINDING_INVALID");
            require(policyId, "ACTIVATION_POLICY_ID_INVALID");
            require(policyRevision, "ACTIVATION_POLICY_REVISION_INVALID");
            require(evaluatorId, "ACTIVATION_EVALUATOR_ID_INVALID");
            require(evaluatorRevision, "ACTIVATION_EVALUATOR_REVISION_INVALID");
            require(evidenceSnapshotReference, "ACTIVATION_EVIDENCE_SNAPSHOT_INVALID");
            require(methodReference, "ACTIVATION_METHOD_REFERENCE_INVALID");
            require(qualityEvidenceReference, "ACTIVATION_QUALITY_EVIDENCE_REFERENCE_INVALID");
            require(evidenceGroupingReference, "ACTIVATION_EVIDENCE_GROUPING_REFERENCE_REQUIRED");
            Objects.requireNonNull(qualityEvidenceSource, "ACTIVATION_QUALITY_SOURCE_SCOPE_REQUIRED");
            require(populationReference, "ACTIVATION_POPULATION_REFERENCE_INVALID");
            require(cohortReference, "ACTIVATION_COHORT_REFERENCE_INVALID");
            Objects.requireNonNull(contributionMethod, "ACTIVATION_CONTRIBUTION_METHOD_REQUIRED");
            require(outcomeSemantics, "ACTIVATION_OUTCOME_SEMANTICS_REQUIRED");
            categoricalMapping = Map.copyOf(Objects.requireNonNull(categoricalMapping));
            categoryCounts = Map.copyOf(Objects.requireNonNull(categoryCounts));
            if (totalObservations < 1 || supportedObservations < 1 || supportedObservations > totalObservations) {
                throw new IllegalArgumentException("ACTIVATION_SUPPORT_COUNTS_INVALID");
            }
            rate(maximumMissingRate, "ACTIVATION_MAXIMUM_MISSING_RATE_INVALID");
            rate(observedMissingRate, "ACTIVATION_OBSERVED_MISSING_RATE_INVALID");
            rate(maximumOperationalFailureRate, "ACTIVATION_MAXIMUM_FAILURE_RATE_INVALID");
            rate(observedOperationalFailureRate, "ACTIVATION_OBSERVED_FAILURE_RATE_INVALID");
            if (calibrationSampleCount < 0) {
                throw new IllegalArgumentException("ACTIVATION_CALIBRATION_SAMPLE_COUNT_INVALID");
            }
            if (maximumCalibrationError != null && maximumCalibrationError.signum() < 0
                    || observedCalibrationError != null && observedCalibrationError.signum() < 0) {
                throw new IllegalArgumentException("ACTIVATION_CALIBRATION_ERROR_INVALID");
            }
            require(missingnessTreatment, "ACTIVATION_MISSINGNESS_TREATMENT_REQUIRED");
            require(fallbackTreatment, "ACTIVATION_FALLBACK_TREATMENT_REQUIRED");
            Objects.requireNonNull(assessedAt, "ACTIVATION_ASSESSED_AT_REQUIRED");
            Objects.requireNonNull(validUntil, "ACTIVATION_ASSESSMENT_VALID_UNTIL_REQUIRED");
            if (!validUntil.isAfter(assessedAt)) {
                throw new IllegalArgumentException("ACTIVATION_ASSESSMENT_VALIDITY_INVALID");
            }
            requireSignature(signature, "ACTIVATION_ASSESSMENT_SIGNATURE_INVALID");
        }

        String digest() { return sha256(assessmentSigningBytes(this)); }

        @Override public String toString() { return "ActivationAssessment[redacted]"; }
    }

    record Approval(
            String issuer,
            String keyId,
            String audience,
            String purpose,
            String approvalReference,
            String planBinding,
            String policyBinding,
            String assessmentBinding,
            String policyId,
            String policyRevision,
            EngineActivationPlan.Environment environment,
            String institution,
            String source,
            String sourceEpoch,
            Instant validFrom,
            Instant validUntil,
            String signature
    ) {
        Approval {
            require(issuer, "ACTIVATION_APPROVAL_ISSUER_INVALID");
            require(keyId, "ACTIVATION_APPROVAL_KEY_INVALID");
            require(audience, "ACTIVATION_APPROVAL_AUDIENCE_INVALID");
            require(purpose, "ACTIVATION_APPROVAL_PURPOSE_INVALID");
            require(approvalReference, "ACTIVATION_APPROVAL_REFERENCE_INVALID");
            requireDigest(planBinding, "ACTIVATION_PLAN_BINDING_INVALID");
            requireDigest(policyBinding, "ACTIVATION_POLICY_BINDING_INVALID");
            if (assessmentBinding != null) {
                requireDigest(assessmentBinding, "ACTIVATION_ASSESSMENT_BINDING_INVALID");
            }
            require(policyId, "ACTIVATION_POLICY_ID_INVALID");
            require(policyRevision, "ACTIVATION_POLICY_REVISION_INVALID");
            Objects.requireNonNull(environment, "ACTIVATION_ENVIRONMENT_REQUIRED");
            require(institution, "ACTIVATION_INSTITUTION_INVALID");
            require(source, "ACTIVATION_SOURCE_INVALID");
            require(sourceEpoch, "ACTIVATION_SOURCE_EPOCH_INVALID");
            Objects.requireNonNull(validFrom, "ACTIVATION_VALID_FROM_REQUIRED");
            Objects.requireNonNull(validUntil, "ACTIVATION_VALID_UNTIL_REQUIRED");
            if (!validUntil.isAfter(validFrom)) {
                throw new IllegalArgumentException("ACTIVATION_APPROVAL_VALIDITY_INVALID");
            }
            requireSignature(signature, "ACTIVATION_APPROVAL_SIGNATURE_INVALID");
        }

        @Override public String toString() { return "ActivationApproval[redacted]"; }
    }

    enum EvidenceOrigin { REAL_OWNER_EVIDENCE, LOCAL_SIMULATION_FIXTURE }

    static String planBinding(EngineActivationPlan plan) {
        Objects.requireNonNull(plan, "ACTIVATION_PLAN_REQUIRED");
        return sha256(encode(
                VERSION,
                plan.engineId(), plan.engineType().name(),
                plan.scope().institution(), plan.scope().source(), plan.scope().sourceEpoch(), plan.scope().environment().name(),
                plan.executionPhase().name(), plan.informationTimeBasis().name(),
                plan.engineIdentity().implementationRevision(), plan.engineIdentity().artifactReference(),
                plan.engineIdentity().featureSetReference(),
                plan.occurrence().transactionSource().issuer(),
                plan.occurrence().transactionSource().institution(),
                plan.occurrence().transactionSource().source(),
                plan.occurrence().transactionSource().sourceEpoch(),
                plan.occurrence().transactionSource().signingKeyVersion(),
                plan.occurrence().transactionSource().sourceEventId(),
                plan.occurrence().transactionSource().eventTime().toString(),
                plan.occurrence().transactionSource().purpose(),
                plan.occurrence().transactionSource().audience(),
                plan.occurrence().transactionSource().payloadCommitment(),
                plan.occurrence().sourceReceiptId(), plan.occurrence().enrichedCommitment(),
                plan.occurrence().inputSnapshotCommitment(), plan.occurrence().scoredEventId(),
                plan.occurrence().scoredCreatedAt().toString(), plan.occurrence().scoredFingerprint(),
                plan.occurrence().runId(),
                plan.policyEvidence().policyId(), plan.policyEvidence().policyRevision(),
                plan.policyEvidence().evaluatorId(), plan.policyEvidence().evaluatorRevision(),
                plan.policyEvidence().evidenceSnapshotReference(), plan.policyEvidence().populationReference(),
                plan.policyEvidence().cohortReference(), plan.policyEvidence().contributionMethodReference(),
                plan.policyEvidence().qualityEvidenceReference(), plan.approvalReference(),
                plan.validFrom().toString(), plan.validUntil().toString(),
                plan.evidenceWindow().inputAvailableAt().toString(), plan.evidenceWindow().cutoffAt().toString(),
                plan.evidenceWindow().maximumInputAge().toString(),
                plan.permittedInfluence().stream().map(Enum::name).sorted().toList().toString(),
                plan.contributionMethod() == null ? null : plan.contributionMethod().name(),
                plan.resourceRequirements().overallDeadline().toString(), plan.resourceRequirements().engineDeadline().toString(),
                Integer.toString(plan.resourceRequirements().maxConcurrentRuns()),
                Integer.toString(plan.resourceRequirements().queueCapacity())
        ));
    }

    static byte[] assessmentSigningBytes(Assessment value) {
        return encode(
                VERSION, value.issuer(), value.keyId(), value.audience(), value.purpose(), value.origin().name(),
                value.planBinding(), value.policyId(), value.policyRevision(), value.evaluatorId(), value.evaluatorRevision(),
                value.evidenceSnapshotReference(), value.methodReference(), value.qualityEvidenceReference(),
                value.evidenceGroupingReference(),
                value.qualityEvidenceSource().issuer(), value.qualityEvidenceSource().institution(),
                value.qualityEvidenceSource().source(), value.qualityEvidenceSource().sourceEpoch(),
                value.qualityEvidenceSource().signingKeyVersion(), value.qualityEvidenceSource().sourceEventId(),
                value.qualityEvidenceSource().eventTime().toString(), value.qualityEvidenceSource().purpose(),
                value.qualityEvidenceSource().audience(), value.qualityEvidenceSource().payloadCommitment(),
                value.populationReference(), value.cohortReference(),
                value.contributionMethod().name(), value.outcomeSemantics(), canonicalMap(value.categoricalMapping()),
                canonicalMap(value.categoryCounts()), Integer.toString(value.totalObservations()),
                Integer.toString(value.supportedObservations()), decimal(value.maximumMissingRate()),
                decimal(value.observedMissingRate()), decimal(value.maximumOperationalFailureRate()),
                decimal(value.observedOperationalFailureRate()), Integer.toString(value.calibrationSampleCount()),
                decimal(value.maximumCalibrationError()), decimal(value.observedCalibrationError()),
                value.missingnessTreatment(), value.fallbackTreatment(), value.assessedAt().toString(),
                value.validUntil().toString()
        );
    }

    static byte[] policySigningBytes(ContributionPolicy value) {
        return encode(
                VERSION, value.issuer(), value.keyId(), value.audience(), value.purpose(), value.planBinding(),
                value.policyId(), value.policyRevision(), value.evaluatorId(), value.evaluatorRevision(),
                value.evidenceSnapshotReference(), value.populationReference(), value.cohortReference(),
                value.evidenceGroupingReference(),
                value.permittedInfluences().stream().map(Enum::name).sorted().toList().toString(),
                value.contributionMethod() == null ? null : value.contributionMethod().name(),
                value.methodReference(), value.qualityEvidenceReference(), value.outcomeSemantics(),
                canonicalMap(value.categoricalMapping()), Integer.toString(value.minimumSupport()),
                decimal(value.maximumMissingRate()), decimal(value.maximumOperationalFailureRate()),
                decimal(value.maximumCalibrationError()), value.missingnessTreatment(), value.fallbackTreatment(),
                value.validFrom().toString(), value.validUntil().toString()
        );
    }

    static byte[] approvalSigningBytes(Approval value) {
        return encode(
                VERSION, value.issuer(), value.keyId(), value.audience(), value.purpose(), value.approvalReference(),
                value.planBinding(), value.policyBinding(), value.assessmentBinding(), value.policyId(), value.policyRevision(),
                value.environment().name(), value.institution(), value.source(), value.sourceEpoch(),
                value.validFrom().toString(), value.validUntil().toString()
        );
    }

    private static String canonicalMap(Map<String, Integer> values) {
        TreeMap<String, Integer> sorted = new TreeMap<>(values);
        java.util.ArrayList<String> fields = new java.util.ArrayList<>(1 + sorted.size() * 2);
        fields.add(Integer.toString(sorted.size()));
        sorted.forEach((key, value) -> {
            fields.add(key);
            fields.add(Integer.toString(value));
        });
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(encode(fields.toArray(String[]::new)));
    }

    private static String decimal(BigDecimal value) { return value == null ? null : value.stripTrailingZeros().toPlainString(); }

    private static byte[] encode(String... values) {
        try {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            DataOutputStream output = new DataOutputStream(buffer);
            for (String value : values) {
                byte[] field = value == null ? new byte[0] : value.getBytes(StandardCharsets.UTF_8);
                output.writeInt(field.length);
                output.write(field);
            }
            output.flush();
            return buffer.toByteArray();
        } catch (IOException impossibleForMemoryOutput) {
            throw new IllegalStateException("ACTIVATION_SIGNING_INPUT_UNAVAILABLE");
        }
    }

    private static String sha256(byte[] input) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(input));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("ACTIVATION_DIGEST_UNAVAILABLE");
        }
    }

    private static void rate(BigDecimal value, String code) {
        if (value == null || value.signum() < 0 || value.compareTo(BigDecimal.ONE) > 0) {
            throw new IllegalArgumentException(code);
        }
    }

    private static void requireDigest(String value, String code) {
        if (value == null || !value.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException(code);
        }
    }

    private static void requireSignature(String value, String code) {
        if (value == null || value.length() > 256 || !value.matches("[A-Za-z0-9+/]+={0,2}")) {
            throw new IllegalArgumentException(code);
        }
    }

    private static void require(String value, String code) {
        EngineActivationPlan.requireReference(value, code);
    }
}
