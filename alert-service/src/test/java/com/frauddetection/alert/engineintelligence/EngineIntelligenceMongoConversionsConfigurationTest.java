package com.frauddetection.alert.engineintelligence;

import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.bson.Document;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Date;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceMongoConversionsConfigurationTest {

    @Test
    void readsCanonicalSummaryWithBsonDateAndPreservesGeneratedAt() throws Exception {
        Document persisted = Document.parse(Files.readString(Path.of(
                "../common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_canonical_six_engine_golden.json"
        )));
        Instant generatedAt = Instant.parse("2026-05-31T10:00:00Z");
        persisted.put("generatedAt", Date.from(generatedAt));

        EngineIntelligenceSummary summary = new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted);

        assertThat(summary.generatedAt()).isEqualTo(generatedAt);
        assertThat(summary.engines()).extracting(engine -> engine.engineId())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
    }

    @Test
    void rejectsLegacyVersionedEmbeddedSummaryInsteadOfSilentlyUpgradingIt() throws Exception {
        Document persisted = Document.parse(Files.readString(Path.of(
                "../common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_canonical_six_engine_golden.json"
        )));
        persisted.put("contractVersion", 3);

        assertThatThrownBy(() -> new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_MONGO_LEGACY_VERSION_FIELD_UNSUPPORTED");
    }
}
