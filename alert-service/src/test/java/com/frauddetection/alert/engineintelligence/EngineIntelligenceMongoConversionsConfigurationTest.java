package com.frauddetection.alert.engineintelligence;

import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.bson.Document;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceMongoConversionsConfigurationTest {

    @Test
    void readsCanonicalSummaryWithBsonDateAndPreservesGeneratedAt() throws Exception {
        Document persisted = Document.parse(Files.readString(Path.of(
                "../common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_canonical_six_engine_golden.json"
        )));
        Instant generatedAt = Instant.parse("2026-05-31T10:00:00.123Z");
        persisted.put("generatedAt", Date.from(generatedAt));

        EngineIntelligenceSummary summary = new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted);

        assertThat(summary.generatedAt()).isEqualTo(generatedAt);
        assertThat(summary.engines()).extracting(engine -> engine.engineId())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
    }

    @Test
    void readsCanonicalNanosecondTimestampStringsWithoutLoss() throws Exception {
        Document persisted = canonicalPersistedSummary();
        persisted.put("generatedAt", "2026-05-31T10:00:00.123456789Z");

        EngineIntelligenceSummary summary = new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted);

        assertThat(summary.generatedAt()).isEqualTo(Instant.parse("2026-05-31T10:00:00.123456789Z"));
    }

    @Test
    void canonicalSummaryRoundTripsWithTheExactVersionlessRootFieldSet() throws Exception {
        EngineIntelligenceSummary expected = tools.jackson.databind.json.JsonMapper.builder()
                .findAndAddModules().build()
                .readValue(Files.readString(canonicalFixture()), EngineIntelligenceSummary.class);

        Document written = new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryWriteConverter().convert(expected);

        assertThat(written.keySet()).containsExactlyInAnyOrder(
                "generatedAt", "engines", "comparison", "diagnosticSignals", "warnings"
        );
        assertThat(new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(written)).isEqualTo(expected);
    }

    @Test
    void rejectsNoncanonicalTimestampStringsAtMongoBoundary() throws Exception {
        Document persisted = canonicalPersistedSummary();
        persisted.put("generatedAt", "2026-05-31T10:00:00.100000Z");

        assertThatThrownBy(() -> new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
    }

    @Test
    void rejectsLegacyVersionedEmbeddedSummaryInsteadOfSilentlyUpgradingIt() throws Exception {
        Document persisted = canonicalPersistedSummary();
        persisted.put("contractVersion", 3);

        assertRejected(persisted, "ENGINE_INTELLIGENCE_MONGO_LEGACY_VERSION_FIELD_UNSUPPORTED");
    }

    @Test
    void rejectsLegacyVersionSelectorEvenWhenItsValueIsNull() throws Exception {
        Document persisted = canonicalPersistedSummary();
        persisted.put("contractVersion", null);

        assertRejected(persisted, "ENGINE_INTELLIGENCE_MONGO_LEGACY_VERSION_FIELD_UNSUPPORTED");
    }

    @Test
    void rejectsUnknownRootFieldsIncludingMultiplePrivateAndVersionSelectors() throws Exception {
        for (List<String> extraFields : List.of(
                List.of("privateEvidence"),
                List.of("engineIntelligenceContractVersion"),
                List.of("schemaVersion"),
                List.of("contract_version"),
                List.of("privateEvidence", "anotherUnknownField")
        )) {
            Document persisted = canonicalPersistedSummary();
            extraFields.forEach(field -> persisted.put(field, "unexpected"));

            assertRejected(persisted, "ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
        }
    }

    @Test
    void rejectsUnknownNestedSummaryFields() throws Exception {
        Document persisted = canonicalPersistedSummary();
        Document firstEngine = (Document) ((List<?>) persisted.get("engines")).getFirst();
        firstEngine.put("privateEvidence", "unexpected");

        assertRejected(persisted, "ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
    }

    @Test
    void rejectsEachMissingRequiredSummaryField() throws Exception {
        for (String field : List.of("generatedAt", "engines", "comparison", "diagnosticSignals", "warnings")) {
            Document persisted = canonicalPersistedSummary();
            persisted.remove(field);

            assertRejected(persisted, "ENGINE_INTELLIGENCE_REQUIRED_FIELD_MISSING");
        }
    }

    @Test
    void rejectsNullAndWrongTypesForRequiredSummaryFields() throws Exception {
        for (String field : List.of("generatedAt", "engines", "comparison", "diagnosticSignals", "warnings")) {
            Document nullField = canonicalPersistedSummary();
            nullField.put(field, null);
            assertReadFails(nullField);

            Document wrongType = canonicalPersistedSummary();
            wrongType.put(field, Map.of("wrong", "type"));
            assertReadFails(wrongType);
        }
    }

    private Document canonicalPersistedSummary() throws Exception {
        return Document.parse(Files.readString(canonicalFixture()));
    }

    private Path canonicalFixture() {
        return Path.of("../common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_canonical_six_engine_golden.json");
    }

    private void assertRejected(Document persisted, String message) {
        assertThatThrownBy(() -> new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage(message);
    }

    private void assertReadFails(Document persisted) {
        assertThatThrownBy(() -> new EngineIntelligenceMongoConversionsConfiguration
                .EngineIntelligenceSummaryReadConverter().convert(persisted))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
