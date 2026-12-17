package com.frauddetection.alert.engineintelligence.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.MlModelIdentity;

import java.util.List;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record EngineIntelligenceEngineReadModel(
        String engineId,
        FraudEngineType engineType,
        FraudEngineStatus status,
        RiskLevel riskLevel,
        EngineIntelligenceScoreBucket scoreBucket,
        List<String> reasonCodes,
        MlModelIdentity modelIdentity,
        @JsonIgnore int contractVersion
) {
    public EngineIntelligenceEngineReadModel {
        EngineIntelligenceEngineResult result = EngineIntelligenceEngineResult.forContractVersion(
                contractVersion,
                engineId,
                engineType,
                status,
                riskLevel,
                scoreBucket,
                reasonCodes == null ? List.of() : reasonCodes,
                modelIdentity
        );
        engineId = result.engineId();
        engineType = result.engineType();
        status = result.status();
        riskLevel = result.riskLevel();
        scoreBucket = result.scoreBucket();
        reasonCodes = result.reasonCodes();
        modelIdentity = result.modelIdentity();
    }

    public EngineIntelligenceEngineReadModel(
            String engineId,
            FraudEngineType engineType,
            FraudEngineStatus status,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            List<String> reasonCodes
    ) {
        this(engineId, engineType, status, riskLevel, scoreBucket, reasonCodes, null,
                EngineIntelligenceSummary.CONTRACT_VERSION);
    }

    public EngineIntelligenceEngineReadModel(
            String engineId,
            FraudEngineType engineType,
            FraudEngineStatus status,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            List<String> reasonCodes,
            MlModelIdentity modelIdentity
    ) {
        this(engineId, engineType, status, riskLevel, scoreBucket, reasonCodes, modelIdentity,
                EngineIntelligenceSummary.CONTRACT_VERSION);
    }
}
