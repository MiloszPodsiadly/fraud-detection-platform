package com.frauddetection.alert.engineintelligence.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record EngineIntelligenceDiagnosticSignalReadModel(
        String engineId,
        FraudEngineType engineType,
        FraudEngineStatus engineStatus,
        EngineIntelligenceSignalCategory signalCategory,
        RiskLevel riskLevel,
        EngineIntelligenceScoreBucket scoreBucket,
        String reasonCode,
        @JsonIgnore int contractVersion
) {
    public EngineIntelligenceDiagnosticSignalReadModel {
        EngineIntelligenceDiagnosticSignal signal = EngineIntelligenceDiagnosticSignal.forContractVersion(
                contractVersion,
                engineId,
                engineType,
                engineStatus,
                signalCategory,
                riskLevel,
                scoreBucket,
                reasonCode
        );
        engineId = signal.engineId();
        engineType = signal.engineType();
        engineStatus = signal.engineStatus();
        signalCategory = signal.signalCategory();
        riskLevel = signal.riskLevel();
        scoreBucket = signal.scoreBucket();
        reasonCode = signal.reasonCode();
    }

    public EngineIntelligenceDiagnosticSignalReadModel(
            String engineId,
            FraudEngineType engineType,
            FraudEngineStatus engineStatus,
            EngineIntelligenceSignalCategory signalCategory,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            String reasonCode
    ) {
        this(engineId, engineType, engineStatus, signalCategory, riskLevel, scoreBucket, reasonCode,
                FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION);
    }
}
