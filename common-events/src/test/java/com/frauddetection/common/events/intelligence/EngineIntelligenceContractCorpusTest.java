package com.frauddetection.common.events.intelligence;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceContractCorpusTest {
    private static final Path FIXTURE_ROOT = Path.of("src/test/resources/fixtures/engine-intelligence");
    private final ObjectMapper mapper = EngineIntelligenceTestSupport.objectMapper();

    @Test
    void canonicalSixEngineFixturesMatchTheSharedCorpusAndRoundTrip() throws Exception {
        JsonNode corpus = readFixture("engine_intelligence_contract_corpus.json");

        assertThat(corpus.get("purpose").textValue()).contains("Synthetic");
        for (JsonNode fixtureCase : corpus.get("canonicalSummaryCases")) {
            String caseId = fixtureCase.get("caseId").textValue();
            EngineIntelligenceSummary summary = readSummary(fixtureCase.get("fixture").textValue());

            assertThat(summary.engines().stream().map(EngineIntelligenceEngineResult::engineId).toList())
                    .as(caseId).containsExactlyElementsOf(textValues(fixtureCase.get("expectedEngineIds")));
            assertThat(summary.engines()).as(caseId).hasSize(6);
            assertThat(summary.diagnosticSignals()).as(caseId)
                    .hasSize(fixtureCase.get("expectedDiagnosticCount").intValue());

            String encoded = mapper.writeValueAsString(summary);
            EngineIntelligenceSummary decoded = mapper.readValue(encoded, EngineIntelligenceSummary.class);
            assertThat(decoded).as(caseId).isEqualTo(summary);
            assertThat(mapper.writeValueAsString(decoded)).as(caseId).isEqualTo(encoded);
        }
    }

    @Test
    void historicalShortAndVersionedShapesAreNegativeFixtures() throws Exception {
        JsonNode corpus = readFixture("engine_intelligence_contract_corpus.json");
        for (JsonNode fixture : corpus.get("legacyRejectedFixtures")) {
            String path = fixture.textValue();
            assertThatThrownBy(() -> readSummary(path)).as(path).isInstanceOf(RuntimeException.class);
        }
    }

    @Test
    void strictWireMutationCasesAreRejectedByTheCommonContract() throws Exception {
        JsonNode corpus = readFixture("engine_intelligence_strict_wire_cases.json");

        for (JsonNode testCase : corpus.get("cases")) {
            String caseId = testCase.get("caseId").textValue();
            JsonNode summary = readFixture(testCase.get("baseFixture").textValue()).deepCopy();
            for (JsonNode operation : testCase.get("operations")) {
                apply(summary, operation);
            }
            String json = mapper.writeValueAsString(summary);

            RuntimeException rejection = null;
            try {
                mapper.readValue(json, EngineIntelligenceSummary.class);
            } catch (RuntimeException exception) {
                rejection = exception;
            }
            assertThat(rejection).as("strict wire case %s", caseId).isNotNull();
        }
    }

    private EngineIntelligenceSummary readSummary(String relativePath) throws IOException {
        return mapper.readValue(Files.readString(FIXTURE_ROOT.resolve(relativePath)), EngineIntelligenceSummary.class);
    }

    private JsonNode readFixture(String relativePath) throws IOException {
        return mapper.readTree(Files.readString(FIXTURE_ROOT.resolve(relativePath)));
    }

    private static List<String> textValues(JsonNode array) {
        java.util.ArrayList<String> values = new java.util.ArrayList<>();
        array.forEach(value -> values.add(value.textValue()));
        return List.copyOf(values);
    }

    private void apply(JsonNode root, JsonNode operation) {
        String kind = operation.get("op").textValue();
        String path = operation.get("path").textValue();
        switch (kind) {
            case "set" -> set(root, path, operation.get("value").deepCopy());
            case "remove" -> remove(root, path);
            case "appendFrom" -> {
                JsonNode target = at(root, path);
                assertThat(target).isInstanceOf(ArrayNode.class);
                ((ArrayNode) target).add(at(root, operation.get("from").textValue()).deepCopy());
            }
            case "repeatFrom" -> {
                ArrayNode repeated = mapper.createArrayNode();
                JsonNode source = at(root, operation.get("from").textValue());
                for (int index = 0; index < operation.get("count").intValue(); index++) {
                    repeated.add(source.deepCopy());
                }
                set(root, path, repeated);
            }
            case "swap" -> {
                JsonNode first = at(root, path).deepCopy();
                JsonNode second = at(root, operation.get("with").textValue()).deepCopy();
                set(root, path, second);
                set(root, operation.get("with").textValue(), first);
            }
            case "copy" -> set(root, path, at(root, operation.get("from").textValue()).deepCopy());
            default -> throw new IllegalArgumentException("Unsupported contract corpus operation");
        }
    }

    private static JsonNode at(JsonNode root, String path) {
        JsonNode current = root;
        for (String segment : path.split("/")) {
            current = current.isArray()
                    ? current.get(Integer.parseInt(segment))
                    : current.get(segment);
            if (current == null) {
                throw new IllegalArgumentException("Invalid contract corpus path");
            }
        }
        return current;
    }

    private static void set(JsonNode root, String path, JsonNode value) {
        String[] segments = path.split("/");
        JsonNode parent = segments.length == 1
                ? root
                : at(root, String.join("/", java.util.Arrays.copyOf(segments, segments.length - 1)));
        String property = segments[segments.length - 1];
        if (parent instanceof ObjectNode object) {
            object.set(property, value);
        } else if (parent instanceof ArrayNode array) {
            array.set(Integer.parseInt(property), value);
        } else {
            throw new IllegalArgumentException("Contract corpus mutation target is not a container");
        }
    }

    private static void remove(JsonNode root, String path) {
        String[] segments = path.split("/");
        JsonNode parent = segments.length == 1
                ? root
                : at(root, String.join("/", java.util.Arrays.copyOf(segments, segments.length - 1)));
        String property = segments[segments.length - 1];
        if (parent instanceof ObjectNode object) {
            object.remove(property);
        } else if (parent instanceof ArrayNode array) {
            array.remove(Integer.parseInt(property));
        } else {
            throw new IllegalArgumentException("Contract corpus mutation target is not a container");
        }
    }
}
