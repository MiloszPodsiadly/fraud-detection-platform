package com.frauddetection.alert.engineintelligence;

import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.bson.Document;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Date;

import static org.assertj.core.api.Assertions.assertThat;

class EngineIntelligenceMongoConversionsConfigurationTest {

    @Test
    void readsPreviouslyPersistedV2SummaryWithBsonDateAndPreservesContractVersion() throws Exception {
        Document persisted = Document.parse(Files.readString(Path.of(
                "../common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_two_engine_golden.json"
        )));
        Instant generatedAt = Instant.parse("2026-05-31T10:00:00Z");
        persisted.put("generatedAt", Date.from(generatedAt));

        EngineIntelligenceSummary summary = new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted);

        assertThat(summary.contractVersion()).isEqualTo(2);
        assertThat(summary.generatedAt()).isEqualTo(generatedAt);
        assertThat(summary.engines()).extracting(engine -> engine.engineId())
                .containsExactly("rules.primary", "ml.python.primary");
    }
}
