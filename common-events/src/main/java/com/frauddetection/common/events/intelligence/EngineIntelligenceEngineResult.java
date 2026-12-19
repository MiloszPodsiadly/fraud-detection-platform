package com.frauddetection.common.events.intelligence;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;

import java.util.List;
import java.util.Objects;

@JsonPropertyOrder({"engineId", "engineType", "status", "riskLevel", "scoreBucket", "reasonCodes", "modelIdentity"})
public final class EngineIntelligenceEngineResult {
    private final String engineId;
    private final FraudEngineType engineType;
    private final FraudEngineStatus status;
    private final RiskLevel riskLevel;
    private final EngineIntelligenceScoreBucket scoreBucket;
    private final List<String> reasonCodes;
    private final MlModelIdentity modelIdentity;

    @JsonCreator
    public EngineIntelligenceEngineResult(
            @JsonProperty("engineId") String engineId,
            @JsonProperty("engineType") FraudEngineType engineType,
            @JsonProperty("status") FraudEngineStatus status,
            @JsonProperty("riskLevel") RiskLevel riskLevel,
            @JsonProperty("scoreBucket") EngineIntelligenceScoreBucket scoreBucket,
            @JsonProperty("reasonCodes") List<String> reasonCodes,
            @JsonProperty("modelIdentity") MlModelIdentity modelIdentity
    ) {
        this.engineId = engineId;
        this.engineType = engineType;
        this.status = status;
        this.riskLevel = riskLevel;
        this.scoreBucket = scoreBucket;
        this.reasonCodes = EngineIntelligenceValuePolicy.copyBounded(
                reasonCodes,
                EngineIntelligenceValuePolicy.MAX_REASON_CODES_PER_ENGINE,
                "reasonCodes"
        );
        this.modelIdentity = modelIdentity;
        requireValid();
    }

    public EngineIntelligenceEngineResult(
            String engineId,
            FraudEngineType engineType,
            FraudEngineStatus status,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            List<String> reasonCodes
    ) {
        this(engineId, engineType, status, riskLevel, scoreBucket, reasonCodes, null);
    }

    void requireValid() {
        Objects.requireNonNull(engineType, "engineType is required");
        EngineIntelligenceValuePolicy.requireEngineIdentity(engineId, engineType);
        Objects.requireNonNull(status, "status is required");
        Objects.requireNonNull(scoreBucket, "scoreBucket is required");
        if (status == FraudEngineStatus.AVAILABLE && riskLevel == null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_AVAILABLE_STATUS_RISK_LEVEL_REQUIRED");
        }
        if (status == FraudEngineStatus.AVAILABLE && !scoreBucket.isUsableAvailableBucket()) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_AVAILABLE_STATUS_SCORE_BUCKET_INVALID");
        }
        if (status != FraudEngineStatus.AVAILABLE && riskLevel != null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_STATUS_RISK_LEVEL_INVALID");
        }
        if (status != FraudEngineStatus.AVAILABLE && scoreBucket != EngineIntelligenceScoreBucket.UNAVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_STATUS_SCORE_BUCKET_INVALID");
        }
        if (FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId)
                && status == FraudEngineStatus.AVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_DEVICE_SCORE_UNCALIBRATED");
        }
        reasonCodes.forEach(EngineIntelligenceValuePolicy::requireReasonCode);
        reasonCodes.forEach(reasonCode -> EngineIntelligenceReasonCodePolicy.requireOwnedByEngine(engineId, reasonCode));
        validateModelIdentity(engineType, status, modelIdentity);

        if (status == FraudEngineStatus.SKIPPED) {
            if (!reasonCodes.isEmpty() || modelIdentity != null) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_SKIPPED_ENGINE_HAS_OBSERVATIONS");
            }
            if (FraudEngineIdentityContract.isRequiredRuntimeEngineId(engineId)) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REQUIRED_ENGINE_SKIPPED");
            }
            return;
        }
        if (isUncalibratedCandidate(engineId)) {
            requireCandidateStatusAndValues();
            requireCandidateReasonStatusCoherence();
        }
    }

    private void requireCandidateStatusAndValues() {
        if (status != FraudEngineStatus.DEGRADED && status != FraudEngineStatus.UNAVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CANDIDATE_STATUS_INVALID");
        }
        if (riskLevel != null || scoreBucket != EngineIntelligenceScoreBucket.UNAVAILABLE || modelIdentity != null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CANDIDATE_SCORE_INVALID");
        }
        if (reasonCodes.isEmpty()) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CANDIDATE_REASON_REQUIRED");
        }
    }

    private void requireCandidateReasonStatusCoherence() {
        if (FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID.equals(engineId)) {
            boolean firstObserved = reasonCodes.contains("MERCHANT_FIRST_OBSERVED_IN_WINDOW");
            boolean previouslyObserved = reasonCodes.contains("MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW");
            boolean informative = firstObserved || previouslyObserved;
            boolean signalsUnavailable = reasonCodes.contains("MERCHANT_SIGNALS_UNAVAILABLE");
            boolean scoreNotCalibrated = reasonCodes.contains("MERCHANT_SCORE_NOT_CALIBRATED");
            boolean coherent = status == FraudEngineStatus.DEGRADED
                    ? firstObserved != previouslyObserved && !signalsUnavailable
                            && reasonCodes.size() == (scoreNotCalibrated ? 2 : 1)
                    : status == FraudEngineStatus.UNAVAILABLE
                            && !informative && !scoreNotCalibrated && signalsUnavailable
                            && reasonCodes.size() == 1;
            if (!coherent) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CANDIDATE_REASON_STATUS_INCONSISTENT");
            }
        }
        if (FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID.equals(engineId)) {
            boolean observed = reasonCodes.contains("GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED");
            boolean notCalibrated = reasonCodes.contains("GRAPH_SIGNAL_NOT_CALIBRATED");
            boolean coherent = status == FraudEngineStatus.DEGRADED
                    ? observed && notCalibrated && reasonCodes.size() == 2
                    : status == FraudEngineStatus.UNAVAILABLE
                            && !observed && !notCalibrated && reasonCodes.size() == 1;
            if (!coherent) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CANDIDATE_REASON_STATUS_INCONSISTENT");
            }
        }
    }

    private static boolean isUncalibratedCandidate(String engineId) {
        return FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID.equals(engineId)
                || FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID.equals(engineId);
    }

    private static void validateModelIdentity(
            FraudEngineType engineType,
            FraudEngineStatus status,
            MlModelIdentity modelIdentity
    ) {
        if (engineType == FraudEngineType.ML_MODEL
                && status == FraudEngineStatus.AVAILABLE
                && modelIdentity == null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_AVAILABLE_ML_MODEL_IDENTITY_REQUIRED");
        }
        if (modelIdentity == null) {
            return;
        }
        if (engineType != FraudEngineType.ML_MODEL) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_NON_ML_MODEL_IDENTITY_INVALID");
        }
        if (status != FraudEngineStatus.AVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_ML_MODEL_IDENTITY_INVALID");
        }
    }

    @JsonProperty("engineId") public String engineId() { return engineId; }
    @JsonProperty("engineType") public FraudEngineType engineType() { return engineType; }
    @JsonProperty("status") public FraudEngineStatus status() { return status; }
    @JsonProperty("riskLevel") @JsonInclude(JsonInclude.Include.NON_NULL) public RiskLevel riskLevel() { return riskLevel; }
    @JsonProperty("scoreBucket") public EngineIntelligenceScoreBucket scoreBucket() { return scoreBucket; }
    @JsonProperty("reasonCodes") public List<String> reasonCodes() { return reasonCodes; }
    @JsonProperty("modelIdentity") @JsonInclude(JsonInclude.Include.NON_NULL) public MlModelIdentity modelIdentity() { return modelIdentity; }

    @Override
    public boolean equals(Object other) {
        if (this == other) return true;
        if (!(other instanceof EngineIntelligenceEngineResult that)) return false;
        return Objects.equals(engineId, that.engineId)
                && engineType == that.engineType && status == that.status && riskLevel == that.riskLevel
                && scoreBucket == that.scoreBucket && reasonCodes.equals(that.reasonCodes)
                && Objects.equals(modelIdentity, that.modelIdentity);
    }

    @Override public int hashCode() {
        return Objects.hash(engineId, engineType, status, riskLevel, scoreBucket, reasonCodes, modelIdentity);
    }

    @Override public String toString() {
        return "EngineIntelligenceEngineResult[engineId=" + engineId + ", engineType=" + engineType
                + ", status=" + status + ", riskLevel=" + riskLevel + ", scoreBucket=" + scoreBucket
                + ", reasonCodes=" + reasonCodes + ", modelIdentity=" + modelIdentity + "]";
    }
}
