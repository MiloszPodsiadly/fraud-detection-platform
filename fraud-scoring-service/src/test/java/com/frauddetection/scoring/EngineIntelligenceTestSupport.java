package com.frauddetection.scoring;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Test fixture helper for explicitly unconfigured slots in manually assembled summaries. */
public final class EngineIntelligenceTestSupport {
    private EngineIntelligenceTestSupport() {
    }

    public static List<EngineIntelligenceEngineResult> completeWithNotEvaluatedSlots(
            List<EngineIntelligenceEngineResult> evaluatedEngines
    ) {
        Map<String, EngineIntelligenceEngineResult> byId = new HashMap<>();
        for (EngineIntelligenceEngineResult engine : evaluatedEngines) {
            if (byId.put(engine.engineId(), engine) != null) {
                throw new IllegalArgumentException("TEST_ENGINE_INTELLIGENCE_DUPLICATE_ENGINE_ID");
            }
        }
        return FraudEngineIdentityContract.engineOrder().stream()
                .map(engineId -> byId.computeIfAbsent(engineId, EngineIntelligenceTestSupport::notEvaluated))
                .toList();
    }

    private static EngineIntelligenceEngineResult notEvaluated(String engineId) {
        FraudEngineType type = FraudEngineIdentityContract.expectedTypeFor(engineId)
                .orElseThrow(() -> new IllegalArgumentException("TEST_ENGINE_INTELLIGENCE_UNKNOWN_ENGINE_ID"));
        return new EngineIntelligenceEngineResult(
                engineId,
                type,
                FraudEngineStatus.SKIPPED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of(),
                null
        );
    }
}
