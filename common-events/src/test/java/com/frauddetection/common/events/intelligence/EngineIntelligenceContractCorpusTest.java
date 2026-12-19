package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceContractCorpusTest {
    private static final Path FIXTURE_ROOT = Path.of("src/test/resources/fixtures/engine-intelligence");
    private static final int EXPECTED_CANONICAL_CASES = 2;
    private static final int EXPECTED_LEGACY_REJECTIONS = 7;
    private static final Set<String> EXPECTED_CORPUS_FIELDS = Set.of(
            "purpose",
            "authoritativeLocation",
            "canonicalSummaryCases",
            "legacyRejectedFixtures",
            "engineRegistryFixture",
            "reasonCodeOwnershipFixture",
            "semanticMatrixFixture",
            "invalidCaseCorpus",
            "strictWireCaseCorpus",
            "publicBoundaryCaseCorpus"
    );
    private final ObjectMapper mapper = EngineIntelligenceTestSupport.objectMapper();

    @Test
    void canonicalSixEngineFixturesMatchTheSharedCorpusAndRoundTrip() throws Exception {
        JsonNode corpus = readValidatedCorpus();

        assertThat(corpus.get("purpose").textValue()).contains("Synthetic");
        int exercisedCases = 0;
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
            exercisedCases++;
        }
        assertThat(exercisedCases).isEqualTo(EXPECTED_CANONICAL_CASES);
    }

    @Test
    void historicalShortAndVersionedShapesAreNegativeFixtures() throws Exception {
        JsonNode corpus = readValidatedCorpus();
        int exercisedFixtures = 0;
        for (JsonNode fixture : corpus.get("legacyRejectedFixtures")) {
            String path = fixture.textValue();
            assertThatThrownBy(() -> readSummary(path)).as(path).isInstanceOf(RuntimeException.class);
            exercisedFixtures++;
        }
        assertThat(exercisedFixtures).isEqualTo(EXPECTED_LEGACY_REJECTIONS);
    }

    @Test
    void strictWireMutationCasesAreRejectedByTheCommonContract() throws Exception {
        JsonNode corpus = readFixture("engine_intelligence_strict_wire_cases.json");
        Set<String> requiredSkippedCaseIds = Set.of(
                "required-rules-skipped-clean-slot",
                "required-ml-skipped-clean-slot"
        );
        Set<String> skippedOptionalMutationCaseIds = Set.of(
                "optional-velocity-skipped-with-owned-reason",
                "optional-merchant-skipped-with-owned-reason",
                "optional-velocity-skipped-with-risk",
                "optional-velocity-skipped-with-usable-score-bucket",
                "optional-merchant-skipped-with-model-identity",
                "optional-skipped-with-operational-signal",
                "contradictory-optional-diagnostic-signal-status",
                "missing-canonical-engine-slot"
        );
        Set<String> exercisedCaseIds = new HashSet<>();
        int rejectedCases = 0;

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
            rejectedCases++;
            if (requiredSkippedCaseIds.contains(caseId) || skippedOptionalMutationCaseIds.contains(caseId)) {
                exercisedCaseIds.add(caseId);
            }
        }
        assertThat(rejectedCases).isEqualTo(corpus.get("cases").size()).isPositive();
        Set<String> expectedCases = new HashSet<>(requiredSkippedCaseIds);
        expectedCases.addAll(skippedOptionalMutationCaseIds);
        assertThat(exercisedCaseIds).containsExactlyInAnyOrderElementsOf(expectedCases);
    }

    @Test
    void publicBoundaryMutationCorpusHasExplicitNonzeroCasesForAllConsumers() throws Exception {
        JsonNode corpus = readValidatedCorpus();
        JsonNode publicCases = readFixture(corpus.get("publicBoundaryCaseCorpus").textValue());
        JsonNode cases = publicCases.get("cases");
        assertThat(cases).isNotNull();
        assertThat(cases.isArray()).isTrue();
        assertThat(cases.size()).isEqualTo(publicCases.get("expectedCaseCount").intValue());
        assertThat(publicCases.path("baseFixture").asText())
                .isEqualTo("embedded_transaction_engine_intelligence_available.json");

        Set<String> caseIds = new HashSet<>();
        int exercisedCases = 0;
        for (JsonNode testCase : cases) {
            String caseId = testCase.path("caseId").asText();
            assertThat(caseId).matches("[a-z0-9]+(?:-[a-z0-9]+)*");
            assertThat(caseIds.add(caseId)).as("duplicate public boundary case %s", caseId).isTrue();
            assertThat(testCase.path("operations").isArray()).isTrue();
            assertThat(testCase.path("operations").size()).isPositive();
            exercisedCases++;
        }
        assertThat(exercisedCases).isEqualTo(publicCases.get("expectedCaseCount").intValue());
        assertThat(exercisedCases).isPositive();
    }

    private EngineIntelligenceSummary readSummary(String relativePath) throws IOException {
        return mapper.readValue(Files.readString(FIXTURE_ROOT.resolve(relativePath)), EngineIntelligenceSummary.class);
    }

    private JsonNode readValidatedCorpus() throws IOException {
        JsonNode corpus = readFixture("engine_intelligence_contract_corpus.json");
        assertThat(corpus.isObject()).isTrue();
        List<String> corpusFields = new ArrayList<>();
        corpus.propertyNames().forEach(corpusFields::add);
        assertThat(corpusFields).containsExactlyInAnyOrderElementsOf(EXPECTED_CORPUS_FIELDS);
        assertThat(corpus.get("purpose").isTextual()).isTrue();
        assertThat(corpus.get("purpose").textValue()).isNotBlank();
        assertThat(corpus.get("authoritativeLocation").textValue())
                .isEqualTo("common-events/src/test/resources/fixtures/engine-intelligence");

        JsonNode canonicalCases = corpus.get("canonicalSummaryCases");
        assertThat(canonicalCases).isNotNull();
        assertThat(canonicalCases.isArray()).isTrue();
        assertThat(canonicalCases).hasSize(EXPECTED_CANONICAL_CASES);
        Set<String> caseIds = new HashSet<>();
        Set<String> fixturePaths = new HashSet<>();
        for (JsonNode fixtureCase : canonicalCases) {
            List<String> fields = new ArrayList<>();
            fixtureCase.propertyNames().forEach(fields::add);
            assertThat(fields).containsExactlyInAnyOrder("caseId", "fixture", "expectedEngineIds", "expectedDiagnosticCount");
            String caseId = fixtureCase.path("caseId").asText();
            assertThat(caseId).matches("[a-z0-9]+(?:-[a-z0-9]+)*");
            assertThat(caseIds.add(caseId)).as("duplicate canonical case ID %s", caseId).isTrue();
            String fixture = fixtureCase.path("fixture").asText();
            assertFixtureExists(fixture);
            assertThat(fixturePaths.add(fixture)).as("duplicate canonical fixture %s", fixture).isTrue();
            assertThat(textValues(fixtureCase.get("expectedEngineIds")))
                    .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
            assertThat(fixtureCase.path("expectedDiagnosticCount").isIntegralNumber()).isTrue();
            assertThat(fixtureCase.path("expectedDiagnosticCount").intValue()).isBetween(0, 5);
        }

        JsonNode legacyFixtures = corpus.get("legacyRejectedFixtures");
        assertThat(legacyFixtures).isNotNull();
        assertThat(legacyFixtures.isArray()).isTrue();
        assertThat(legacyFixtures).hasSize(EXPECTED_LEGACY_REJECTIONS);
        for (JsonNode fixtureNode : legacyFixtures) {
            assertThat(fixtureNode.isTextual()).isTrue();
            String fixture = fixtureNode.textValue();
            assertFixtureExists(fixture);
            assertThat(fixturePaths.add(fixture)).as("duplicate corpus fixture %s", fixture).isTrue();
        }
        String publicBoundaryCases = corpus.path("publicBoundaryCaseCorpus").asText();
        assertFixtureExists(publicBoundaryCases);
        assertThat(fixturePaths.add(publicBoundaryCases)).isTrue();
        return corpus;
    }

    private void assertFixtureExists(String relativePath) {
        Path fixture = FIXTURE_ROOT.resolve(relativePath).normalize();
        assertThat(fixture.startsWith(FIXTURE_ROOT.normalize())).isTrue();
        assertThat(relativePath).isNotBlank();
        assertThat(Files.isRegularFile(fixture)).as("missing corpus fixture %s", relativePath).isTrue();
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
