package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Iterator;
import java.util.Map;
import java.util.stream.StreamSupport;

import static org.assertj.core.api.Assertions.catchThrowable;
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

    @Test
    void candidateCoherenceMatrixAcceptsOnlyOwnerConsistentMerchantAndGraphStates() throws Exception {
        JsonNode matrix = mapper.readTree(fixturePath("engine_intelligence_candidate_coherence_matrix.json").toFile());
        JsonNode validCases = matrix.get("validCases");
        JsonNode invalidCases = matrix.get("invalidCases");
        assertThat(validCases).isNotNull();
        assertThat(validCases.isArray()).isTrue();
        assertThat(validCases.size()).isEqualTo(15);
        assertThat(invalidCases).isNotNull();
        assertThat(invalidCases.isArray()).isTrue();
        assertThat(invalidCases.size()).isEqualTo(25);
        assertThat(validCases.size()).isEqualTo(matrix.get("expectedValidCaseCount").intValue());
        assertThat(invalidCases.size()).isEqualTo(matrix.get("expectedInvalidCaseCount").intValue());

        int accepted = 0;
        for (JsonNode candidateCase : validCases) {
            String caseId = candidateCase.get("caseId").textValue();
            EngineIntelligenceSummary summary = mapper.treeToValue(candidateSummaryCase(candidateCase, matrix),
                    EngineIntelligenceSummary.class);
            var engine = summary.engines().stream()
                    .filter(value -> value.engineId().equals(candidateCase.get("engineId").textValue()))
                    .findFirst().orElseThrow();
            assertThat(engine.status().name()).as(caseId).isEqualTo(candidateCase.get("status").textValue());
            assertThat(engine.reasonCodes()).as(caseId).containsExactlyElementsOf(textValues(candidateCase.get("reasonCodes")));
            assertThat(summary.diagnosticSignals().stream().filter(signal -> signal.engineId().equals(engine.engineId()))
                    .map(EngineIntelligenceDiagnosticSignal::reasonCode).toList())
                    .as(caseId).containsExactlyElementsOf(textValues(candidateCase.get("diagnosticReasonCodes")));
            accepted++;
        }
        assertThat(accepted).isEqualTo(15);

        int rejected = 0;
        for (JsonNode candidateCase : invalidCases) {
            String caseId = candidateCase.get("caseId").textValue();
            Throwable failure = catchThrowable(() -> mapper.treeToValue(candidateSummaryCase(candidateCase, matrix),
                    EngineIntelligenceSummary.class));
            assertThat(failure).as(caseId).isNotNull();
            assertThat(causeMessages(failure)).as(caseId).contains(candidateCase.get("expectedError").textValue());
            rejected++;
        }
        assertThat(rejected).isEqualTo(25);
    }

    @Test
    void generatedAtMatchesTheSharedCanonicalJavaInstantMatrix() throws Exception {
        JsonNode matrix = mapper.readTree(engineIntelligenceTimestampFixturePath().toFile());
        JsonNode base = mapper.readTree(fixturePath("engine_intelligence_canonical_six_engine_golden.json").toFile());
        int accepted = 0;
        int rejected = 0;

        for (JsonNode timestampCase : matrix.get("cases")) {
            String caseId = timestampCase.get("caseId").textValue();
            String value = timestampCase.get("value").textValue();
            boolean valid = timestampCase.get("valid").booleanValue();
            ObjectNode candidate = ((ObjectNode) base).deepCopy().put("generatedAt", value);
            String encoded = mapper.writeValueAsString(candidate);

            if (valid) {
                EngineIntelligenceSummary summary = mapper.readValue(encoded, EngineIntelligenceSummary.class);
                String serialized = mapper.writeValueAsString(summary);
                assertThat(mapper.readTree(serialized).get("generatedAt").textValue()).as(caseId).isEqualTo(value);
                assertThat(mapper.readValue(serialized, EngineIntelligenceSummary.class)).as(caseId).isEqualTo(summary);
                accepted++;
            } else {
                assertThatThrownBy(() -> mapper.readValue(encoded, EngineIntelligenceSummary.class))
                        .as(caseId).isInstanceOf(RuntimeException.class);
                rejected++;
            }
        }

        assertThat(accepted).isEqualTo(matrix.get("expectedValidCaseCount").intValue());
        assertThat(rejected).isEqualTo(matrix.get("expectedInvalidCaseCount").intValue());
        EngineIntelligenceSummary canonical = read("engine_intelligence_canonical_six_engine_golden.json");
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                Instant.parse("0000-01-01T00:00:00Z"), canonical.engines(), canonical.comparison(),
                canonical.diagnosticSignals(), canonical.warnings()))
                .hasMessage("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                Instant.parse("+10000-01-01T00:00:00Z"), canonical.engines(), canonical.comparison(),
                canonical.diagnosticSignals(), canonical.warnings()))
                .hasMessage("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
    }

    private ObjectNode candidateSummary(JsonNode matrix) throws Exception {
        String fixture = matrix.get("baseFixture").textValue();
        return (ObjectNode) mapper.readTree(fixturePath(fixture).toFile());
    }

    private ObjectNode candidateSummaryCase(JsonNode candidateCase, JsonNode matrix) throws Exception {
        ObjectNode summary = candidateSummary(matrix);
        String engineId = candidateCase.get("engineId").textValue();
        ObjectNode engine = findById((ArrayNode) summary.get("engines"), engineId);
        engine.put("status", candidateCase.get("status").textValue());
        engine.set("reasonCodes", candidateCase.get("reasonCodes").deepCopy());
        JsonNode engineOverrides = candidateCase.get("engineOverrides");
        if (engineOverrides != null) {
            Iterator<Map.Entry<String, JsonNode>> fields = engineOverrides.properties().iterator();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                engine.set(field.getKey(), field.getValue().deepCopy());
            }
        }

        ArrayNode signals = (ArrayNode) summary.get("diagnosticSignals");
        for (int index = signals.size() - 1; index >= 0; index--) {
            if (engineId.equals(signals.get(index).path("engineId").asText())) {
                signals.remove(index);
            }
        }
        JsonNode signalOverrides = candidateCase.get("signalOverrides");
        for (String reasonCode : textValues(candidateCase.get("diagnosticReasonCodes"))) {
            ObjectNode signal = mapper.createObjectNode()
                    .put("engineId", engineId)
                    .put("engineType", engine.get("engineType").textValue())
                    .put("engineStatus", signalOverrides != null && signalOverrides.has("engineStatus")
                            ? signalOverrides.get("engineStatus").textValue() : candidateCase.get("status").textValue())
                    .put("signalCategory", signalOverrides != null && signalOverrides.has("signalCategory")
                            ? signalOverrides.get("signalCategory").textValue() : "DIAGNOSTIC_SIGNAL")
                    .putNull("riskLevel")
                    .put("scoreBucket", "UNAVAILABLE")
                    .put("reasonCode", reasonCode);
            if (signalOverrides != null && signalOverrides.has("riskLevel")) {
                signal.set("riskLevel", signalOverrides.get("riskLevel").deepCopy());
            }
            if (signalOverrides != null && signalOverrides.has("scoreBucket")) {
                signal.set("scoreBucket", signalOverrides.get("scoreBucket").deepCopy());
            }
            signals.add(signal);
        }
        return summary;
    }

    private static ObjectNode findById(ArrayNode values, String engineId) {
        for (JsonNode value : values) {
            if (engineId.equals(value.path("engineId").asText())) {
                return (ObjectNode) value;
            }
        }
        throw new IllegalArgumentException("fixture engine is missing: " + engineId);
    }

    private static java.util.List<String> textValues(JsonNode values) {
        return StreamSupport.stream(values.spliterator(), false).map(JsonNode::textValue).toList();
    }

    private static String causeMessages(Throwable failure) {
        StringBuilder messages = new StringBuilder();
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            messages.append(cause.getMessage()).append('\n');
        }
        return messages.toString();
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

    private Path engineIntelligenceTimestampFixturePath() {
        Path fromRepositoryRoot = Path.of("contract-fixtures", "public-api", "engine-intelligence-generated-at-cases.json");
        return Files.exists(fromRepositoryRoot) ? fromRepositoryRoot
                : Path.of("..", "contract-fixtures", "public-api", "engine-intelligence-generated-at-cases.json");
    }
}
