package com.frauddetection.alert.engineintelligence;

import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModelMapper;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class EngineIntelligenceContractCorpusConsumerTest {
    private static final Path SHARED_FIXTURES = Path.of(
            "../common-events/src/test/resources/fixtures/engine-intelligence");
    private final ObjectMapper mapper = JsonMapper.builder().findAndAddModules().build();

    @Test
    void alertServiceReadsTheSharedExpandedContractExamples() throws Exception {
        JsonNode corpus = mapper.readTree(Files.readString(SHARED_FIXTURES.resolve(
                "engine_intelligence_contract_corpus.json")));

        for (JsonNode fixtureCase : corpus.get("expandedSummaryCases")) {
            EngineIntelligenceSummary summary = mapper.readValue(Files.readString(SHARED_FIXTURES.resolve(
                    fixtureCase.get("fixture").textValue())), EngineIntelligenceSummary.class);
            List<String> engineIds = new ArrayList<>();
            summary.engines().forEach(engine -> engineIds.add(engine.engineId()));

            assertThat(summary.contractVersion()).isEqualTo(3);
            assertThat(engineIds).containsExactlyElementsOf(textValues(fixtureCase.get("expectedEngineIds")));
            assertThat(summary.diagnosticSignals()).hasSize(fixtureCase.get("expectedDiagnosticCount").intValue());

            EngineIntelligenceProjectionPolicy policy = new EngineIntelligenceProjectionPolicy();
            EngineIntelligenceSummary validated = policy.validatedCopy(summary);
            EngineIntelligenceProjection projection = new EngineIntelligenceProjectionMapper(policy).map(
                    "txn-contract-corpus",
                    new ScoringOccurrenceOwnership(
                            "evt-contract-corpus",
                            summary.generatedAt().minusSeconds(1),
                            "a".repeat(64)
                    ),
                    validated,
                    null
            ).projection().orElseThrow();
            var readModel = new EngineIntelligenceReadModelMapper().map(projection);

            assertThat(projection.getContractVersion()).isEqualTo(3);
            assertThat(readModel.contractVersion()).isEqualTo(3);
            assertThat(readModel.engines()).extracting(engine -> engine.engineId())
                    .containsExactlyElementsOf(engineIds);
        }
    }

    private static List<String> textValues(JsonNode array) {
        List<String> values = new ArrayList<>();
        array.forEach(value -> values.add(value.textValue()));
        return List.copyOf(values);
    }
}
