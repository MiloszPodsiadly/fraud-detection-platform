package com.frauddetection.common.events.intelligence;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;

import java.util.Objects;

@JsonIgnoreProperties(ignoreUnknown = true)
@JsonPropertyOrder({"engineId", "engineType", "engineStatus", "signalCategory", "riskLevel", "scoreBucket", "reasonCode"})
public final class EngineIntelligenceDiagnosticSignal {
    private final String engineId;
    private final FraudEngineType engineType;
    private final FraudEngineStatus engineStatus;
    private final EngineIntelligenceSignalCategory signalCategory;
    private final RiskLevel riskLevel;
    private final EngineIntelligenceScoreBucket scoreBucket;
    private final String reasonCode;

    /** Legacy constructor: unversioned construction always means the current v2 contract. */
    @JsonCreator
    public EngineIntelligenceDiagnosticSignal(
            @JsonProperty("engineId") String engineId,
            @JsonProperty("engineType") FraudEngineType engineType,
            @JsonProperty("engineStatus") FraudEngineStatus engineStatus,
            @JsonProperty("signalCategory") EngineIntelligenceSignalCategory signalCategory,
            @JsonProperty("riskLevel") RiskLevel riskLevel,
            @JsonProperty("scoreBucket") EngineIntelligenceScoreBucket scoreBucket,
            @JsonProperty("reasonCode") String reasonCode
    ) {
        this(FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION, engineId, engineType,
                engineStatus, signalCategory, riskLevel, scoreBucket, reasonCode);
    }

    private EngineIntelligenceDiagnosticSignal(
            int contractVersion,
            String engineId,
            FraudEngineType engineType,
            FraudEngineStatus engineStatus,
            EngineIntelligenceSignalCategory signalCategory,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            String reasonCode
    ) {
        FraudEngineIdentityContract.definitionForVersion(contractVersion);
        this.engineId = engineId;
        this.engineType = engineType;
        this.engineStatus = engineStatus;
        this.signalCategory = signalCategory;
        this.riskLevel = riskLevel;
        this.scoreBucket = scoreBucket;
        this.reasonCode = reasonCode;
        requireValidForContractVersion(contractVersion);
    }

    /** Explicit construction path for fixtures or readers that already know the aggregate version. */
    public static EngineIntelligenceDiagnosticSignal forContractVersion(
            int contractVersion,
            String engineId,
            FraudEngineType engineType,
            FraudEngineStatus engineStatus,
            EngineIntelligenceSignalCategory signalCategory,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            String reasonCode
    ) {
        return new EngineIntelligenceDiagnosticSignal(contractVersion, engineId, engineType,
                engineStatus, signalCategory, riskLevel, scoreBucket, reasonCode);
    }

    void requireValidForContractVersion(int contractVersion) {
        FraudEngineIdentityContract.definitionForVersion(contractVersion);
        Objects.requireNonNull(engineType, "engineType is required");
        EngineIntelligenceValuePolicy.requireEngineIdentity(contractVersion, engineId, engineType);
        Objects.requireNonNull(engineStatus, "engineStatus is required");
        Objects.requireNonNull(signalCategory, "signalCategory is required");
        Objects.requireNonNull(scoreBucket, "scoreBucket is required");
        if (engineStatus == FraudEngineStatus.AVAILABLE
                && signalCategory == EngineIntelligenceSignalCategory.FRAUD_SIGNAL
                && riskLevel == null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_FRAUD_SIGNAL_RISK_LEVEL_REQUIRED");
        }
        if (engineStatus == FraudEngineStatus.AVAILABLE
                && signalCategory == EngineIntelligenceSignalCategory.FRAUD_SIGNAL
                && !scoreBucket.isUsableAvailableBucket()) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_FRAUD_SIGNAL_SCORE_BUCKET_INVALID");
        }
        if (engineStatus != FraudEngineStatus.AVAILABLE
                && signalCategory == EngineIntelligenceSignalCategory.FRAUD_SIGNAL) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_SIGNAL_CATEGORY_INVALID");
        }
        if (engineStatus != FraudEngineStatus.AVAILABLE && riskLevel != null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_SIGNAL_RISK_LEVEL_INVALID");
        }
        if (signalCategory == EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL && riskLevel != null) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_SIGNAL_RISK_LEVEL_INVALID");
        }
        if (engineStatus != FraudEngineStatus.AVAILABLE && scoreBucket != EngineIntelligenceScoreBucket.UNAVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_SIGNAL_SCORE_BUCKET_INVALID");
        }
        if (signalCategory == EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL
                && scoreBucket != EngineIntelligenceScoreBucket.UNAVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_OPERATIONAL_SIGNAL_SCORE_BUCKET_INVALID");
        }
        if (isUncalibratedCandidate(engineId, contractVersion)) {
            requireCandidateDiagnostic(contractVersion);
        } else if (signalCategory == EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL_CATEGORY_INCONSISTENT");
        }
        EngineIntelligenceValuePolicy.requireReasonCode(reasonCode, contractVersion);
        EngineIntelligenceReasonCodePolicy.requireOwnedByEngine(contractVersion, engineId, reasonCode);
    }

    private void requireCandidateDiagnostic(int contractVersion) {
        if (signalCategory != EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CANDIDATE_DIAGNOSTIC_SIGNAL_CATEGORY_INVALID");
        }
        if ((engineStatus != FraudEngineStatus.DEGRADED && engineStatus != FraudEngineStatus.UNAVAILABLE)
                || riskLevel != null || scoreBucket != EngineIntelligenceScoreBucket.UNAVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_CANDIDATE_SIGNAL_INVALID");
        }
    }

    private static boolean isUncalibratedCandidate(String engineId, int contractVersion) {
        return contractVersion == FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION
                && (FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID.equals(engineId)
                || FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID.equals(engineId));
    }

    @JsonProperty("engineId") public String engineId() { return engineId; }
    @JsonProperty("engineType") public FraudEngineType engineType() { return engineType; }
    @JsonProperty("engineStatus") public FraudEngineStatus engineStatus() { return engineStatus; }
    @JsonProperty("signalCategory") public EngineIntelligenceSignalCategory signalCategory() { return signalCategory; }
    @JsonProperty("riskLevel") @JsonInclude(JsonInclude.Include.NON_NULL) public RiskLevel riskLevel() { return riskLevel; }
    @JsonProperty("scoreBucket") public EngineIntelligenceScoreBucket scoreBucket() { return scoreBucket; }
    @JsonProperty("reasonCode") public String reasonCode() { return reasonCode; }

    @Override
    public boolean equals(Object other) {
        if (this == other) return true;
        if (!(other instanceof EngineIntelligenceDiagnosticSignal that)) return false;
        return Objects.equals(engineId, that.engineId) && engineType == that.engineType
                && engineStatus == that.engineStatus && signalCategory == that.signalCategory
                && riskLevel == that.riskLevel && scoreBucket == that.scoreBucket
                && Objects.equals(reasonCode, that.reasonCode);
    }

    @Override public int hashCode() {
        return Objects.hash(engineId, engineType, engineStatus, signalCategory, riskLevel, scoreBucket, reasonCode);
    }

    @Override public String toString() {
        return "EngineIntelligenceDiagnosticSignal[engineId=" + engineId + ", engineType=" + engineType
                + ", engineStatus=" + engineStatus + ", signalCategory=" + signalCategory
                + ", riskLevel=" + riskLevel + ", scoreBucket=" + scoreBucket + ", reasonCode=" + reasonCode + "]";
    }
}
