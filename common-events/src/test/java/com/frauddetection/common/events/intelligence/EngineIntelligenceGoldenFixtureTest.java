package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.StreamSupport;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceGoldenFixtureTest {
    private final JsonMapper mapper = JsonMapper.builder().findAndAddModules().build();

    @Test
    void canonicalSixEngineFixtureRoundTripsWithoutNestedVersionSelector() throws Exception {
        EngineIntelligenceSummary summary = read("engine_intelligence_canonical_six_engine_golden.json");
        String encoded = mapper.writeValueAsString(summary);
        assertThat(summary.engines()).hasSize(6)
                .extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
        assertThat(encoded).doesNotContain("contractVersion");
        assertThat(mapper.readValue(encoded, EngineIntelligenceSummary.class)).isEqualTo(summary);
    }

    @Test
    void safeCandidateDiagnosticsCoexistWithSkippedSlots() throws Exception {
        EngineIntelligenceSummary summary = read("engine_intelligence_candidate_diagnostics_golden.json");
        assertThat(summary.engines()).hasSize(6)
                .extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
        assertThat(summary.engines().get(2).status()).isEqualTo(com.frauddetection.common.events.engine.FraudEngineStatus.SKIPPED);
        assertThat(summary.engines().get(3).status()).isEqualTo(com.frauddetection.common.events.engine.FraudEngineStatus.SKIPPED);
        assertThat(summary.diagnosticSignals()).extracting(EngineIntelligenceDiagnosticSignal::engineId)
                .containsExactly("merchant.primary", "graph.primary");
    }

    @Test
    void canonicalRegistryFixtureMatchesTheSingleImmutableIdentityDefinition() throws Exception {
        JsonNode registry = mapper.readTree(fixturePath("engine_registry_contract.json").toFile());
        var definition = FraudEngineIdentityContract.definition();

        assertThat(registry.get("maxEngineCount").intValue()).isEqualTo(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES);
        assertThat(textValues(registry.get("order"))).containsExactlyElementsOf(definition.engineOrder());
        assertThat(textValues(registry.get("comparison").get("comparedEngineIds")))
                .containsExactlyElementsOf(definition.comparisonEngineIds());
        assertThat(registry.get("comparison").get("comparisonType").textValue()).isEqualTo("RULES_VS_ML");
        assertThat(StreamSupport.stream(registry.get("engines").spliterator(), false)
                .map(engine -> engine.get("engineType").textValue()).toList())
                .containsExactly(FraudEngineType.RULES.name(), FraudEngineType.ML_MODEL.name(),
                        FraudEngineType.VELOCITY.name(), FraudEngineType.DEVICE_RISK.name(),
                        FraudEngineType.MERCHANT_RISK.name(), FraudEngineType.GRAPH_RISK.name());
        assertThat(registry.has("expanded")).isFalse();
    }

    @Test
    void sharedInvalidSemanticCasesRemainRejected() throws Exception {
        JsonNode cases = mapper.readTree(fixturePath("invalid_semantic_cases.json").toFile()).get("cases");
        for (JsonNode semanticCase : cases) {
            if (!"engine-intelligence".equals(semanticCase.get("category").textValue())
                    || !semanticCase.get("commonReject").booleanValue()) continue;
            assertThatThrownBy(() -> mapper.readValue(mapper.writeValueAsString(semanticCase.get("engineIntelligence")),
                    EngineIntelligenceSummary.class))
                    .as(semanticCase.get("caseId").textValue()).isInstanceOf(RuntimeException.class);
        }
    }

    @Test
    void semanticMatrixUsesCompleteInventoryAndRejectsContradictoryComparisons() throws Exception {
        JsonNode cases = mapper.readTree(fixturePath("engine_intelligence_semantic_matrix.json").toFile()).get("cases");
        for (JsonNode semanticCase : cases) {
            String caseId = semanticCase.get("caseId").textValue();
            JsonNode wireSummary = semanticCase.get("engineIntelligence");
            EngineIntelligenceSummary summary = mapper.treeToValue(wireSummary, EngineIntelligenceSummary.class);
            assertThat(summary.engines()).as(caseId).hasSize(6)
                    .extracting(EngineIntelligenceEngineResult::engineId)
                    .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());

            ObjectNode invalidSummary = (ObjectNode) mapper.readTree(mapper.writeValueAsString(wireSummary));
            ((ObjectNode) invalidSummary.get("comparison"))
                    .put("agreementStatus", semanticCase.get("invalidAgreementStatus").textValue());
            assertThatThrownBy(() -> mapper.treeToValue(invalidSummary, EngineIntelligenceSummary.class))
                    .as("%s rejects inconsistent agreement status", caseId).isInstanceOf(RuntimeException.class);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "invalid/engine_intelligence_legacy_two_engine.json",
            "invalid/engine_intelligence_legacy_three_engine.json",
            "expanded/rules_ml_only.json",
            "expanded/original_four_engines.json",
            "expanded/merchant_candidate.json",
            "expanded/graph_candidate.json",
            "expanded/merchant_graph_candidates.json",
            "invalid/engine_intelligence_duplicate_velocity.json",
            "invalid/engine_intelligence_duplicate_rules.json",
            "invalid/engine_intelligence_duplicate_ml.json",
            "invalid/engine_intelligence_duplicate_rules_missing_ml.json",
            "invalid/engine_intelligence_too_many_engines.json",
            "invalid/engine_intelligence_velocity_type_mismatch.json",
            "invalid/engine_intelligence_invalid_order.json",
            "invalid/engine_intelligence_unknown_future_engine.json"
    })
    void oldOrMalformedFixturesAreRejected(String fixtureName) {
        assertThatThrownBy(() -> read(fixtureName)).isInstanceOf(RuntimeException.class);
    }

    private EngineIntelligenceSummary read(String name) throws Exception {
        return mapper.readValue(Files.readString(fixturePath(name)), EngineIntelligenceSummary.class);
    }

    private Path fixturePath(String fixtureName) {
        return Path.of("src/test/resources/fixtures/engine-intelligence", fixtureName);
    }

    private static java.util.List<String> textValues(JsonNode array) {
        return StreamSupport.stream(array.spliterator(), false).map(JsonNode::textValue).toList();
    }
}
