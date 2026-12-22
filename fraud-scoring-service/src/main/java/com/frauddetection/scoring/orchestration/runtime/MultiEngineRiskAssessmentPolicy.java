package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecord;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** Deterministic ordinal interpreter; its private input is issued only after current authority verification. */
final class MultiEngineRiskAssessmentPolicy {
    private static final List<String> ENGINE_ORDER = FraudEngineIdentityContract.engineOrder();
    private static final List<String> SUPPLEMENTAL_ENGINE_ORDER = ENGINE_ORDER.subList(2, ENGINE_ORDER.size());
    private static final String AGGREGATION_SEMANTICS = "SYNTHETIC_ORDINAL_RISK_MAX_V1";

    Result assess(Input input) {
        Objects.requireNonNull(input, "ASSESSMENT_VERIFIED_INPUT_REQUIRED");
        List<EngineAttribution> attributions = new ArrayList<>(ENGINE_ORDER.size());
        List<String> eligibleEvidenceReferences = new ArrayList<>();
        Map<String, SignalIdentity> evidenceByReference = new HashMap<>();
        Map<String, Integer> ordinalByCorrelationGroup = new HashMap<>();
        RiskLevel aggregate = null;
        boolean hasDenied = false;
        boolean hasConflict = false;
        boolean complete = true;
        boolean permittedDegradedCoverage = true;

        for (EngineInput engine : input.engines) {
            if (isDenied(engine.status())) {
                hasDenied = true;
                complete = false;
                attributions.add(EngineAttribution.notUsed(engine, UseReason.NOT_AUTHORIZED));
                continue;
            }
            if (engine.status() == OutcomeStatus.CONFLICT) {
                hasConflict = true;
                complete = false;
                attributions.add(EngineAttribution.notUsed(engine, UseReason.CONFLICT));
                continue;
            }
            if (engine.status() != OutcomeStatus.EVALUATED) {
                complete = false;
                permittedDegradedCoverage &= engine.status() == OutcomeStatus.NOT_REGISTERED
                        || engine.status() == OutcomeStatus.NOT_IN_PHASE;
                attributions.add(EngineAttribution.notUsed(engine, UseReason.NO_SUPPORTED_CONTRIBUTION));
                continue;
            }

            if (engine.evidenceReference() != null) {
                SignalIdentity identity = new SignalIdentity(engine.correlationGroupDigest(), engine.riskFloorOrdinal());
                SignalIdentity prior = evidenceByReference.putIfAbsent(engine.evidenceReference(), identity);
                if (prior != null) {
                    if (!prior.equals(identity)) {
                        hasConflict = true;
                        complete = false;
                        attributions.add(EngineAttribution.notUsed(engine, UseReason.CONFLICT));
                    } else {
                        attributions.add(EngineAttribution.notUsed(engine, UseReason.DUPLICATE_EVIDENCE));
                    }
                    continue;
                }
                Integer previousGroupOrdinal = ordinalByCorrelationGroup.putIfAbsent(
                        engine.correlationGroupDigest(), engine.riskFloorOrdinal());
                if (previousGroupOrdinal != null && previousGroupOrdinal != engine.riskFloorOrdinal()) {
                    hasConflict = true;
                    complete = false;
                    attributions.add(EngineAttribution.notUsed(engine, UseReason.CONFLICT));
                    continue;
                }
                eligibleEvidenceReferences.add(engine.evidenceReference());
                if (previousGroupOrdinal != null) {
                    attributions.add(EngineAttribution.unchanged(
                            engine, UseReason.CORRELATED_NO_ADDITIONAL_EFFECT, aggregate));
                    continue;
                }
            }

            RiskLevel before = aggregate;
            RiskLevel floor = riskLevel(engine.riskFloorOrdinal());
            if (floor != null && (aggregate == null || riskRank(floor) > riskRank(aggregate))) {
                aggregate = floor;
            }
            UseReason reason = floor == null ? UseReason.AUTHORIZED_NO_ELEVATION : UseReason.POLICY_CONTRIBUTION;
            attributions.add(new EngineAttribution(
                    engine.engineId(), engine.status(), reason, engine.observedClassification(),
                    engine.riskFloorOrdinal(), engine.evidenceAvailableAt(), engine.evidenceObservedAt(),
                    engine.evaluatedAt(), engine.engineIdentityDigest(), before, aggregate,
                    !Objects.equals(before, aggregate),
                    engine.evidenceReference(), engine.correlationGroupDigest()));
        }

        eligibleEvidenceReferences.sort(Comparator.naturalOrder());
        AssessmentStatus status = hasConflict
                ? AssessmentStatus.CONFLICTED
                : hasDenied
                    ? AssessmentStatus.DENIED
                    : complete && aggregate != null
                        ? AssessmentStatus.SUFFICIENT
                        : permittedDegradedCoverage && aggregate != null
                            ? AssessmentStatus.DEGRADED
                        : AssessmentStatus.INSUFFICIENT_EVIDENCE;
        return new Result(
                status,
                status == AssessmentStatus.SUFFICIENT || status == AssessmentStatus.DEGRADED ? aggregate : null,
                input.policyId,
                input.policyRevision,
                input.policyBinding,
                input.inputBinding,
                input.originalEventId,
                input.originalEventFingerprint,
                input.cutoffAt,
                input.assessedAt,
                attributions,
                eligibleEvidenceReferences);
    }

    static Input verifiedInput(
            PrivateBaselineEvaluationRecord baseline,
            TransactionScoredEvent originalEvent,
            String policyId,
            String policyRevision,
            Instant cutoffAt,
            Instant assessedAt,
            List<SupplementalOutcome> supplementalOutcomes
    ) {
        Objects.requireNonNull(baseline, "ASSESSMENT_BASELINE_REQUIRED");
        Objects.requireNonNull(originalEvent, "ASSESSMENT_ORIGINAL_EVENT_REQUIRED");
        requireReference(policyId, "ASSESSMENT_POLICY_ID_INVALID");
        requireReference(policyRevision, "ASSESSMENT_POLICY_REVISION_INVALID");
        Objects.requireNonNull(cutoffAt, "ASSESSMENT_CUTOFF_REQUIRED");
        Objects.requireNonNull(assessedAt, "ASSESSMENT_TIME_REQUIRED");
        Objects.requireNonNull(supplementalOutcomes, "ASSESSMENT_SUPPLEMENTAL_OUTCOMES_REQUIRED");
        if (!SourceOccurrenceRunId.isInitial(baseline.runId())
                || !baseline.scoredEventId().equals(originalEvent.eventId())
                || !baseline.scoredCreatedAt().equals(originalEvent.createdAt())
                || !baseline.scoredFingerprint().equals(SourceScoredOccurrence.fingerprint(originalEvent))
                || !baselineMatches(baseline.selectedBaseline(), originalEvent)
                || cutoffAt.isBefore(originalEvent.createdAt())
                || assessedAt.isBefore(cutoffAt)
                || baseline.capturedAt().isAfter(cutoffAt)) {
            throw new IllegalArgumentException("ASSESSMENT_ORIGINAL_OCCURRENCE_BINDING_INVALID");
        }
        if (supplementalOutcomes.size() != SUPPLEMENTAL_ENGINE_ORDER.size()
                || !supplementalOutcomes.stream().map(SupplementalOutcome::engineId).toList()
                .equals(SUPPLEMENTAL_ENGINE_ORDER)) {
            throw new IllegalArgumentException("ASSESSMENT_ENGINE_INVENTORY_INVALID");
        }

        Map<String, PrivateBaselineEvaluationRecord.EngineEvaluation> baselineById = new HashMap<>();
        for (PrivateBaselineEvaluationRecord.EngineEvaluation evaluation : baseline.engineEvaluations()) {
            baselineById.put(evaluation.engineId(), evaluation);
        }
        List<EngineInput> engineInputs = new ArrayList<>(ENGINE_ORDER.size());
        for (String engineId : ENGINE_ORDER.subList(0, 2)) {
            PrivateBaselineEvaluationRecord.EngineEvaluation evaluation = baselineById.get(engineId);
            if (evaluation == null) {
                throw new IllegalArgumentException("ASSESSMENT_BASELINE_ENGINE_MISSING");
            }
            boolean executed = evaluation.status() == PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED;
            if (executed && evaluation.evaluatedAt().isAfter(originalEvent.createdAt())) {
                throw new IllegalArgumentException("ASSESSMENT_BASELINE_EVALUATION_TIME_INVALID");
            }
            RiskLevel floor = executed ? evaluation.output().riskLevel() : null;
            OutcomeStatus status = executed
                    ? floor == null ? OutcomeStatus.UNAVAILABLE : OutcomeStatus.EVALUATED
                    : evaluation.status() == PrivateBaselineEvaluationRecord.EvaluationStatus.FAILED
                        ? OutcomeStatus.FAILED : OutcomeStatus.NOT_IN_PHASE;
            engineInputs.add(new EngineInput(
                    engineId, status, executed && floor != null ? floor.name() : null,
                    floor == null ? 0 : riskRank(floor),
                    executed && floor != null ? baseline.capturedAt() : null,
                    executed && floor != null ? evaluation.evaluatedAt() : null,
                    executed && floor != null ? evaluation.evaluatedAt() : null,
                    digest(evaluation.scoringMode() + "|" + evaluation.purpose() + "|"
                            + evaluation.implementationId() + "|" + evaluation.inputSnapshotCommitment()),
                    null, digest("baseline|" + engineId)));
        }

        List<String> policyBindings = new ArrayList<>(ENGINE_ORDER.size());
        policyBindings.add(AGGREGATION_SEMANTICS);
        for (EngineInput baselineEngine : engineInputs) {
            policyBindings.add(baselineEngine.engineId() + "|" + baselineEngine.status());
        }
        for (SupplementalOutcome outcome : supplementalOutcomes) {
            if (outcome.status() != OutcomeStatus.EVALUATED) {
                if (outcome.capability() != null || outcome.evidence() != null) {
                    throw new IllegalArgumentException("ASSESSMENT_UNAVAILABLE_ENGINE_HAS_EVIDENCE");
                }
                policyBindings.add(outcome.engineId() + "|" + outcome.status() + "|NO_CONTRIBUTION_POLICY");
                engineInputs.add(new EngineInput(
                        outcome.engineId(), outcome.status(), null, 0, null, null, null,
                        digest("unavailable-identity|" + outcome.engineId()), null,
                        digest("unavailable|" + outcome.engineId())));
                continue;
            }

            VerifiedActivationCapability capability = Objects.requireNonNull(
                    outcome.capability(), "ASSESSMENT_VERIFIED_CAPABILITY_REQUIRED");
            EvidenceSignal signal = Objects.requireNonNull(outcome.evidence(), "ASSESSMENT_TYPED_EVIDENCE_REQUIRED");
            EngineActivationPlan plan = capability.approvedPlan();
            ActivationAuthorityProof.ContributionPolicy contributionPolicy = capability.contributionPolicy();
            validateSupplemental(
                    baseline, policyId, policyRevision, cutoffAt, assessedAt,
                    outcome.engineId(), plan, contributionPolicy, capability, signal);
            if (!supportedCategoricalMapping(outcome.engineId(), contributionPolicy.categoricalMapping())) {
                String reason = FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID.equals(outcome.engineId())
                        ? "ASSESSMENT_GRAPH_COMPLETE_NEGATIVE_CATEGORY_UNSUPPORTED"
                        : "ASSESSMENT_CATEGORY_NOT_AUTHORIZED_BY_POLICY";
                throw new IllegalArgumentException(reason);
            }
            Integer mappedOrdinal = contributionPolicy.categoricalMapping().get(signal.category().name());
            if (mappedOrdinal == null) {
                throw new IllegalArgumentException("ASSESSMENT_CATEGORY_NOT_AUTHORIZED_BY_POLICY");
            }
            policyBindings.add(outcome.engineId() + "|EVALUATED|" + contributionPolicy.digest()
                    + "|" + capability.assessmentBinding() + "|" + capability.approvalReference()
                    + "|" + capability.issuerReference() + "|" + capability.trustGeneration());
            String correlationGroupDigest = digest(
                    contributionPolicy.evidenceGroupingReference() + "|" + signal.correlationGroupReference());
            String engineIdentityDigest = digest(plan.engineIdentity().implementationRevision() + "|"
                    + plan.engineIdentity().artifactReference() + "|" + plan.engineIdentity().featureSetReference()
                    + "|" + plan.contributionMethod() + "|" + contributionPolicy.methodReference()
                    + "|" + contributionPolicy.digest() + "|" + capability.assessmentBinding());
            engineInputs.add(new EngineInput(
                    outcome.engineId(), OutcomeStatus.EVALUATED, signal.category().name(), mappedOrdinal,
                    signal.availableAt(), signal.observedAt(), signal.evaluatedAt(),
                    engineIdentityDigest, signal.evidenceReference(), correlationGroupDigest));
        }

        String policyBinding = digest(policyId + "|" + policyRevision + "|" + String.join("|", policyBindings));
        String inputBinding = digest(policyBinding + "|" + engineInputs.stream()
                .map(MultiEngineRiskAssessmentPolicy::engineInputBinding)
                .collect(java.util.stream.Collectors.joining("|")));
        return new Input(
                policyId,
                policyRevision,
                policyBinding,
                inputBinding,
                originalEvent.eventId(),
                SourceScoredOccurrence.fingerprint(originalEvent),
                cutoffAt,
                assessedAt,
                engineInputs);
    }

    private static void validateSupplemental(
            PrivateBaselineEvaluationRecord baseline,
            String policyId,
            String policyRevision,
            Instant cutoffAt,
            Instant assessedAt,
            String engineId,
            EngineActivationPlan plan,
            ActivationAuthorityProof.ContributionPolicy policy,
            VerifiedActivationCapability capability,
            EvidenceSignal signal
    ) {
        var definition = FraudEngineIdentityContract.engineDefinitionFor(engineId).orElse(null);
        Instant evidenceCutoff = definition != null
                && definition.informationTimeBasis() == FraudEngineIdentityContract.InformationTimeBasis.PRE_SCORE_SNAPSHOT
                    ? baseline.scoredCreatedAt() : cutoffAt;
        if (definition == null
                || !plan.engineId().equals(engineId)
                || plan.engineType() != definition.engineType()
                || plan.executionPhase() != definition.executionPhase()
                || plan.informationTimeBasis() != definition.informationTimeBasis()
                || !plan.permittedInfluence().contains(FraudEngineIdentityContract.PermittedInfluence.LATER_RISK_ASSESSMENT)
                || plan.contributionMethod() != FraudEngineIdentityContract.ContributionMethod.CATEGORICAL_EVIDENCE
                || plan.scope().environment() != EngineActivationPlan.Environment.LOCAL_SIMULATION
                || capability.evidenceOrigin() != ActivationAuthorityProof.EvidenceOrigin.LOCAL_SIMULATION_FIXTURE
                || capability.verifiedAt().isAfter(assessedAt) || !assessedAt.isBefore(capability.validUntil())
                || !capability.currentlyValidAt(assessedAt)
                || capability.trustGeneration() < 1
                || !isHash(capability.assessmentBinding())
                || !policy.policyId().equals(policyId) || !policy.policyRevision().equals(policyRevision)
                || policy.contributionMethod() != FraudEngineIdentityContract.ContributionMethod.CATEGORICAL_EVIDENCE
                || !AGGREGATION_SEMANTICS.equals(policy.outcomeSemantics())
                || !policy.permittedInfluences().contains(FraudEngineIdentityContract.PermittedInfluence.LATER_RISK_ASSESSMENT)
                || !plan.evidenceWindow().cutoffAt().equals(cutoffAt)
                || !plan.evidenceWindow().inputAvailableAt().equals(signal.availableAt())
                || assessedAt.isBefore(policy.validFrom()) || !assessedAt.isBefore(policy.validUntil())
                || !categoryBelongsToEngine(signal.category(), engineId)
                || signal.availableAt().isAfter(signal.observedAt())
                || signal.observedAt().isAfter(signal.evaluatedAt())
                || signal.evaluatedAt().isAfter(evidenceCutoff)
                || signal.availableAt().isAfter(evidenceCutoff)
                || signal.observedAt().isAfter(evidenceCutoff)
                || !isHash(signal.evidenceReference())
                || !isReference(signal.correlationGroupReference())) {
            throw new IllegalArgumentException("ASSESSMENT_SUPPLEMENTAL_BINDING_INVALID");
        }
        SourceScope source = capability.sourceScope();
        if (source == null
                || !source.equals(baseline.source())
                || !plan.occurrence().eventId().equals(source.sourceEventId())
                || !plan.occurrence().runId().equals(baseline.runId())
                || !plan.occurrence().sourceReceiptId().equals(baseline.receiptId())
                || !plan.occurrence().eventCommitment().equals(source.payloadCommitment())
                || !signal.sourceIssuer().equals(source.issuer())
                || !signal.sourceEventId().equals(source.sourceEventId())
                || !signal.sourceCommitment().equals(source.payloadCommitment())) {
            throw new IllegalArgumentException("ASSESSMENT_SUPPLEMENTAL_SOURCE_BINDING_INVALID");
        }
    }

    private static boolean supportedCategoricalMapping(String engineId, Map<String, Integer> mapping) {
        if (mapping.size() < 2 || mapping.size() > 16) {
            return false;
        }
        Set<Integer> ordinals = new HashSet<>();
        Set<String> supportedCategories = new HashSet<>();
        for (AssessmentCategory category : AssessmentCategory.values()) {
            if (category.engineId().equals(engineId)) {
                supportedCategories.add(category.name());
            }
        }
        for (Map.Entry<String, Integer> entry : mapping.entrySet()) {
            if (!supportedCategories.contains(entry.getKey()) || entry.getValue() == null
                    || entry.getValue() < 0 || entry.getValue() > 4) {
                return false;
            }
            ordinals.add(entry.getValue());
        }
        return ordinals.size() > 1;
    }

    private static boolean baselineMatches(
            PrivateBaselineEvaluationRecord.BaselineOutput baseline,
            TransactionScoredEvent event
    ) {
        return Objects.equals(baseline.score(), event.fraudScore())
                && baseline.riskLevel() == event.riskLevel()
                && Objects.equals(baseline.scoringStrategy(), event.scoringStrategy())
                && Objects.equals(baseline.modelName(), event.modelName())
                && Objects.equals(baseline.modelVersion(), event.modelVersion())
                && Objects.equals(baseline.inferenceTimestamp(), event.inferenceTimestamp())
                && Objects.equals(baseline.reasonCodes(), event.reasonCodes())
                && Objects.equals(baseline.alertRecommended(), event.alertRecommended())
                && Objects.equals(baseline.scoringEvidence(), event.scoringEvidence());
    }

    private static boolean categoryBelongsToEngine(AssessmentCategory category, String engineId) {
        return category.engineId().equals(engineId);
    }

    private static String engineInputBinding(EngineInput engine) {
        return engine.engineId() + "|" + engine.status() + "|" + engine.observedClassification() + "|"
                + engine.riskFloorOrdinal() + "|" + engine.evidenceAvailableAt() + "|"
                + engine.evidenceObservedAt() + "|" + engine.evaluatedAt() + "|"
                + engine.engineIdentityDigest() + "|" + engine.evidenceReference() + "|"
                + engine.correlationGroupDigest();
    }

    private static boolean isDenied(OutcomeStatus status) {
        return status == OutcomeStatus.DENIED || status == OutcomeStatus.REVOKED || status == OutcomeStatus.EXPIRED;
    }

    private static RiskLevel riskLevel(int ordinal) {
        return switch (ordinal) {
            case 0 -> null;
            case 1 -> RiskLevel.LOW;
            case 2 -> RiskLevel.MEDIUM;
            case 3 -> RiskLevel.HIGH;
            case 4 -> RiskLevel.CRITICAL;
            default -> throw new IllegalArgumentException("ASSESSMENT_ORDINAL_INVALID");
        };
    }

    private static int riskRank(RiskLevel riskLevel) {
        return switch (Objects.requireNonNull(riskLevel, "ASSESSMENT_RISK_LEVEL_REQUIRED")) {
            case LOW -> 1;
            case MEDIUM -> 2;
            case HIGH -> 3;
            case CRITICAL -> 4;
        };
    }

    private static String digest(String value) {
        try {
            return java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception unavailable) {
            throw new IllegalStateException("ASSESSMENT_BINDING_UNAVAILABLE");
        }
    }

    private static boolean isHash(String value) {
        return value != null && value.matches("[0-9a-f]{64}");
    }

    private static boolean isReference(String value) {
        return value != null && value.matches("[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}");
    }

    private static void requireReference(String value, String code) {
        if (!isReference(value)) {
            throw new IllegalArgumentException(code);
        }
    }

    enum AssessmentStatus { SUFFICIENT, DEGRADED, INSUFFICIENT_EVIDENCE, DENIED, CONFLICTED }
    enum OutcomeStatus { EVALUATED, NOT_IN_PHASE, NOT_REGISTERED, DENIED, UNAVAILABLE, FAILED, EXPIRED, REVOKED, CONFLICT }
    enum UseReason {
        POLICY_CONTRIBUTION,
        AUTHORIZED_NO_ELEVATION,
        NO_SUPPORTED_CONTRIBUTION,
        NOT_AUTHORIZED,
        CONFLICT,
        DUPLICATE_EVIDENCE,
        CORRELATED_NO_ADDITIONAL_EFFECT
    }

    enum AssessmentCategory {
        VELOCITY_RAPID_BURST(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID),
        VELOCITY_HIGH_RATE(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID),
        DEVICE_SWITCH_OBSERVED(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID),
        DEVICE_NOVELTY_SEEN_IN_WINDOW(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID),
        MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID),
        MERCHANT_FIRST_OBSERVED_IN_WINDOW(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID),
        GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID);

        private final String engineId;

        AssessmentCategory(String engineId) { this.engineId = engineId; }
        String engineId() { return engineId; }
    }

    record EvidenceSignal(
            AssessmentCategory category,
            String evidenceReference,
            String correlationGroupReference,
            String sourceIssuer,
            String sourceEventId,
            String sourceCommitment,
            Instant availableAt,
            Instant observedAt,
            Instant evaluatedAt
    ) {
        EvidenceSignal {
            Objects.requireNonNull(category, "ASSESSMENT_CATEGORY_REQUIRED");
            Objects.requireNonNull(evidenceReference, "ASSESSMENT_EVIDENCE_REFERENCE_REQUIRED");
            Objects.requireNonNull(correlationGroupReference, "ASSESSMENT_CORRELATION_GROUP_REQUIRED");
            Objects.requireNonNull(sourceIssuer, "ASSESSMENT_SOURCE_ISSUER_REQUIRED");
            Objects.requireNonNull(sourceEventId, "ASSESSMENT_SOURCE_EVENT_REQUIRED");
            Objects.requireNonNull(sourceCommitment, "ASSESSMENT_SOURCE_COMMITMENT_REQUIRED");
            Objects.requireNonNull(availableAt, "ASSESSMENT_EVIDENCE_AVAILABLE_AT_REQUIRED");
            Objects.requireNonNull(observedAt, "ASSESSMENT_EVIDENCE_OBSERVED_AT_REQUIRED");
            Objects.requireNonNull(evaluatedAt, "ASSESSMENT_EVIDENCE_EVALUATED_AT_REQUIRED");
        }

        @Override public String toString() { return "AssessmentEvidenceSignal[" + category + ",redacted]"; }
    }

    record SupplementalOutcome(
            String engineId,
            OutcomeStatus status,
            VerifiedActivationCapability capability,
            EvidenceSignal evidence
    ) {
        SupplementalOutcome {
            Objects.requireNonNull(engineId, "ASSESSMENT_ENGINE_ID_REQUIRED");
            Objects.requireNonNull(status, "ASSESSMENT_OUTCOME_STATUS_REQUIRED");
        }
    }

    static final class Input {
        private final String policyId;
        private final String policyRevision;
        private final String policyBinding;
        private final String inputBinding;
        private final String originalEventId;
        private final String originalEventFingerprint;
        private final Instant cutoffAt;
        private final Instant assessedAt;
        private final List<EngineInput> engines;

        private Input(
                String policyId,
                String policyRevision,
                String policyBinding,
                String inputBinding,
                String originalEventId,
                String originalEventFingerprint,
                Instant cutoffAt,
                Instant assessedAt,
                List<EngineInput> engines
        ) {
            requireReference(policyId, "ASSESSMENT_POLICY_ID_INVALID");
            requireReference(policyRevision, "ASSESSMENT_POLICY_REVISION_INVALID");
            requireReference(originalEventId, "ASSESSMENT_ORIGINAL_EVENT_ID_INVALID");
            if (!isHash(policyBinding) || !isHash(inputBinding) || !isHash(originalEventFingerprint)
                    || cutoffAt == null || assessedAt == null || assessedAt.isBefore(cutoffAt)) {
                throw new IllegalArgumentException("ASSESSMENT_VERIFIED_INPUT_INVALID");
            }
            this.engines = List.copyOf(Objects.requireNonNull(engines, "ASSESSMENT_ENGINE_INPUTS_REQUIRED"));
            if (!this.engines.stream().map(EngineInput::engineId).toList().equals(ENGINE_ORDER)
                    || this.engines.size() != FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES) {
                throw new IllegalArgumentException("ASSESSMENT_ENGINE_INPUTS_INVALID");
            }
            this.policyId = policyId;
            this.policyRevision = policyRevision;
            this.policyBinding = policyBinding;
            this.inputBinding = inputBinding;
            this.originalEventId = originalEventId;
            this.originalEventFingerprint = originalEventFingerprint;
            this.cutoffAt = cutoffAt;
            this.assessedAt = assessedAt;
        }

        @Override public String toString() { return "VerifiedMultiEngineRiskAssessmentInput[" + engines.size() + ",redacted]"; }
    }

    record EngineInput(
            String engineId,
            OutcomeStatus status,
            String observedClassification,
            int riskFloorOrdinal,
            Instant evidenceAvailableAt,
            Instant evidenceObservedAt,
            Instant evaluatedAt,
            String engineIdentityDigest,
            String evidenceReference,
            String correlationGroupDigest
    ) {
        EngineInput {
            requireReference(engineId, "ASSESSMENT_ENGINE_ID_REQUIRED");
            Objects.requireNonNull(status, "ASSESSMENT_OUTCOME_STATUS_REQUIRED");
            if (riskFloorOrdinal < 0 || riskFloorOrdinal > 4
                    || (status == OutcomeStatus.EVALUATED) != (observedClassification != null)
                    || (status == OutcomeStatus.EVALUATED)
                        != (evidenceAvailableAt != null && evidenceObservedAt != null && evaluatedAt != null)
                    || !isHash(engineIdentityDigest)
                    || evidenceReference != null && !isHash(evidenceReference)
                    || !isHash(correlationGroupDigest)) {
                throw new IllegalArgumentException("ASSESSMENT_ENGINE_INPUT_INVALID");
            }
        }
    }

    record EngineAttribution(
            String engineId,
            OutcomeStatus outcome,
            UseReason useReason,
            String observedClassification,
            int permittedRiskFloorOrdinal,
            Instant evidenceAvailableAt,
            Instant evidenceObservedAt,
            Instant evaluatedAt,
            String engineIdentityDigest,
            RiskLevel riskBefore,
            RiskLevel riskAfter,
            boolean changedAssessment,
            String evidenceReference,
            String correlationGroupDigest
    ) {
        EngineAttribution {
            Objects.requireNonNull(engineId, "ASSESSMENT_ATTRIBUTION_ENGINE_REQUIRED");
            Objects.requireNonNull(outcome, "ASSESSMENT_ATTRIBUTION_OUTCOME_REQUIRED");
            Objects.requireNonNull(useReason, "ASSESSMENT_ATTRIBUTION_REASON_REQUIRED");
            if (permittedRiskFloorOrdinal < 0 || permittedRiskFloorOrdinal > 4
                    || !isHash(engineIdentityDigest)
                    || evidenceReference != null && !isHash(evidenceReference)
                    || correlationGroupDigest != null && !isHash(correlationGroupDigest)) {
                throw new IllegalArgumentException("ASSESSMENT_ATTRIBUTION_REFERENCE_INVALID");
            }
        }

        static EngineAttribution notUsed(EngineInput engine, UseReason reason) {
            return new EngineAttribution(engine.engineId(), engine.status(), reason, engine.observedClassification(),
                    engine.riskFloorOrdinal(), engine.evidenceAvailableAt(), engine.evidenceObservedAt(),
                    engine.evaluatedAt(), engine.engineIdentityDigest(), null, null, false,
                    engine.evidenceReference(), engine.evidenceReference() == null ? null : engine.correlationGroupDigest());
        }

        static EngineAttribution unchanged(EngineInput engine, UseReason reason, RiskLevel aggregate) {
            return new EngineAttribution(engine.engineId(), engine.status(), reason, engine.observedClassification(),
                    engine.riskFloorOrdinal(), engine.evidenceAvailableAt(), engine.evidenceObservedAt(),
                    engine.evaluatedAt(), engine.engineIdentityDigest(), aggregate, aggregate, false, engine.evidenceReference(),
                    engine.correlationGroupDigest());
        }

        @Override public String toString() {
            return "EngineAssessmentAttribution[" + engineId + "," + outcome + "," + useReason + ",redacted]";
        }
    }

    record Result(
            AssessmentStatus status,
            RiskLevel riskLevel,
            String policyId,
            String policyRevision,
            String policyBinding,
            String inputBinding,
            String originalEventId,
            String originalEventFingerprint,
            Instant cutoffAt,
            Instant assessedAt,
            List<EngineAttribution> engineAttributions,
            List<String> eligibleEvidenceReferences
    ) {
        Result {
            Objects.requireNonNull(status, "ASSESSMENT_STATUS_REQUIRED");
            requireReference(policyId, "ASSESSMENT_POLICY_ID_INVALID");
            requireReference(policyRevision, "ASSESSMENT_POLICY_REVISION_INVALID");
            requireReference(originalEventId, "ASSESSMENT_ORIGINAL_EVENT_ID_INVALID");
            if ((status == AssessmentStatus.SUFFICIENT || status == AssessmentStatus.DEGRADED) != (riskLevel != null)
                    || !isHash(policyBinding) || !isHash(inputBinding) || !isHash(originalEventFingerprint)
                    || cutoffAt == null || assessedAt == null || assessedAt.isBefore(cutoffAt)
                    || engineAttributions == null || engineAttributions.size() != ENGINE_ORDER.size()
                    || !engineAttributions.stream().map(EngineAttribution::engineId).toList().equals(ENGINE_ORDER)
                    || eligibleEvidenceReferences == null || eligibleEvidenceReferences.size() > ENGINE_ORDER.size()
                    || eligibleEvidenceReferences.stream().anyMatch(reference -> !isHash(reference))) {
                throw new IllegalArgumentException("ASSESSMENT_RESULT_INVALID");
            }
            engineAttributions = List.copyOf(engineAttributions);
            eligibleEvidenceReferences = List.copyOf(eligibleEvidenceReferences);
        }

        @Override public String toString() { return "MultiEngineRiskAssessment[" + status + ",redacted]"; }
    }

    private record SignalIdentity(String correlationGroupDigest, int riskFloorOrdinal) { }
}
