package com.frauddetection.common.events.intelligence;

import tools.jackson.databind.ObjectMapper;

import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class EngineIntelligenceTestSupport {
    static final Instant GENERATED_AT = Instant.parse("2026-06-01T06:00:00Z");

    private EngineIntelligenceTestSupport() {
    }

    static EngineIntelligenceSummary summary() {
        return summary(
                List.of(rulesEngine(), mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH)),
                List.of(signal()),
                List.of(warning())
        );
    }

    static EngineIntelligenceSummary summary(
            List<EngineIntelligenceEngineResult> engines,
            List<EngineIntelligenceDiagnosticSignal> signals,
            List<EngineIntelligenceWarningSummary> warnings
    ) {
        return new EngineIntelligenceSummary(
                GENERATED_AT,
                completeEngineInventory(engines),
                comparison(),
                signals,
                warnings
        );
    }

    static List<EngineIntelligenceEngineResult> completeEngineInventory(
            List<EngineIntelligenceEngineResult> engines
    ) {
        Map<String, EngineIntelligenceEngineResult> byId = new LinkedHashMap<>();
        for (EngineIntelligenceEngineResult engine : engines) {
            if (byId.putIfAbsent(engine.engineId(), engine) != null) return engines;
        }
        if (!byId.containsKey("rules.primary") || !byId.containsKey("ml.python.primary")) return engines;
        byId.putIfAbsent("velocity.primary", skipped("velocity.primary", FraudEngineType.VELOCITY));
        byId.putIfAbsent("device.primary", skipped("device.primary", FraudEngineType.DEVICE_RISK));
        byId.putIfAbsent("merchant.primary", skipped("merchant.primary", FraudEngineType.MERCHANT_RISK));
        byId.putIfAbsent("graph.primary", skipped("graph.primary", FraudEngineType.GRAPH_RISK));
        List<EngineIntelligenceEngineResult> canonical = new ArrayList<>();
        for (String engineId : com.frauddetection.common.events.engine.FraudEngineIdentityContract.engineOrder()) {
            EngineIntelligenceEngineResult engine = byId.get(engineId);
            if (engine == null) return engines;
            canonical.add(engine);
        }
        return List.copyOf(canonical);
    }

    static EngineIntelligenceEngineResult skipped(String engineId, FraudEngineType engineType) {
        return new EngineIntelligenceEngineResult(engineId, engineType, FraudEngineStatus.SKIPPED, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of());
    }

    static EngineIntelligenceEngineResult engine() {
        return rulesEngine();
    }

    static EngineIntelligenceEngineResult engine(List<String> reasonCodes) {
        return rulesEngine(reasonCodes);
    }

    static EngineIntelligenceEngineResult rulesEngine() {
        return rulesEngine(List.of("HIGH_VELOCITY"));
    }

    static EngineIntelligenceEngineResult rulesEngine(List<String> reasonCodes) {
        return new EngineIntelligenceEngineResult(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                reasonCodes
        );
    }

    static EngineIntelligenceEngineResult mlEngine(RiskLevel riskLevel, EngineIntelligenceScoreBucket scoreBucket) {
        return new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.AVAILABLE,
                riskLevel,
                scoreBucket,
                List.of("MODEL_HIGH_RISK"),
                mlIdentity()
        );
    }

    static EngineIntelligenceEngineResult operationalMl(FraudEngineStatus status) {
        return new EngineIntelligenceEngineResult(
                "ml.python.primary",
                FraudEngineType.ML_MODEL,
                status,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("ML_MODEL_TIMEOUT")
        );
    }

    static EngineIntelligenceComparison comparison() {
        return new EngineIntelligenceComparison(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                EngineIntelligenceAgreementStatus.AGREEMENT,
                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                EngineIntelligenceScoreDeltaBucket.NONE
        );
    }

    static EngineIntelligenceDiagnosticSignal signal() {
        return new EngineIntelligenceDiagnosticSignal(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                "HIGH_VELOCITY"
        );
    }

    static EngineIntelligenceWarningSummary warning() {
        return new EngineIntelligenceWarningSummary(EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED, 1);
    }

    static ObjectMapper objectMapper() {
        return tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();
    }

    static MlModelIdentity mlIdentity() {
        return new MlModelIdentity(
                "python-logistic-fraud-model",
                "2026-05-30.v1",
                "2026-05-30.feature-contract.v1"
        );
    }
}
