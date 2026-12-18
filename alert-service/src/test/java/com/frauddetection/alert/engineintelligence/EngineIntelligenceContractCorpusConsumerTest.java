package com.frauddetection.alert.engineintelligence;

import com.frauddetection.alert.api.EngineIntelligenceComparisonResponse;
import com.frauddetection.alert.api.EngineIntelligenceDiagnosticSignalResponse;
import com.frauddetection.alert.api.EngineIntelligenceEngineResponse;
import com.frauddetection.alert.api.EngineIntelligenceEngineStatusResponse;
import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModelMapper;
import com.frauddetection.alert.mapper.EngineIntelligenceResponseMapper;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Iterator;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.catchThrowable;
import static org.assertj.core.api.Assertions.assertThat;

class EngineIntelligenceContractCorpusConsumerTest {
    private static final Path SHARED_FIXTURES = Path.of(
            "../common-events/src/test/resources/fixtures/engine-intelligence");
    private static final int EXPECTED_CANONICAL_CASES = 2;
    private final ObjectMapper mapper = JsonMapper.builder().findAndAddModules().build();

    @Test
    void alertServiceProjectsEverySharedCanonicalContractExampleThroughTheApiReadModel() throws Exception {
        JsonNode corpus = mapper.readTree(Files.readString(SHARED_FIXTURES.resolve(
                "engine_intelligence_contract_corpus.json")));
        JsonNode canonicalCases = corpus.get("canonicalSummaryCases");
        assertThat(canonicalCases).isNotNull();
        assertThat(canonicalCases.isArray()).isTrue();
        assertThat(canonicalCases).hasSize(EXPECTED_CANONICAL_CASES);
        int exercisedCases = 0;

        for (JsonNode fixtureCase : canonicalCases) {
            String caseId = fixtureCase.path("caseId").asText();
            String fixture = fixtureCase.path("fixture").asText();
            EngineIntelligenceSummary summary = readSummary(fixture);
            List<String> engineIds = summary.engines().stream().map(EngineIntelligenceEngineResult::engineId).toList();

            assertThat(engineIds).as(caseId).containsExactlyElementsOf(textValues(fixtureCase.get("expectedEngineIds")));
            assertThat(engineIds).as(caseId).containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
            assertThat(summary.engines()).as(caseId).hasSize(6);
            assertThat(summary.diagnosticSignals()).as(caseId)
                    .hasSize(fixtureCase.get("expectedDiagnosticCount").intValue());

            EngineIntelligenceProjectionPolicy policy = new EngineIntelligenceProjectionPolicy();
            EngineIntelligenceSummary validated = policy.validatedCopy(summary);
            assertThat(validated).as(caseId).isEqualTo(summary);
            ScoringOccurrenceOwnership ownership = new ScoringOccurrenceOwnership(
                    "evt-contract-corpus",
                    summary.generatedAt().minusSeconds(1),
                    "a".repeat(64)
            );
            EngineIntelligenceProjection projection = new EngineIntelligenceProjectionMapper(policy).map(
                    "txn-contract-corpus",
                    ownership,
                    validated,
                    null
            ).projection().orElseThrow();
            var readModel = new EngineIntelligenceReadModelMapper().map(projection);
            var apiResponse = new EngineIntelligenceResponseMapper().toResponse(readModel);

            assertThat(projection.getTransactionId()).as(caseId).isEqualTo("txn-contract-corpus");
            assertThat(projection.scoringOccurrenceOwnership()).as(caseId).isEqualTo(ownership);
            assertThat(projection.getEngineCount()).as(caseId).isEqualTo(6);
            assertThat(projection.getEngines()).as(caseId).usingRecursiveComparison().isEqualTo(summary.engines());
            assertThat(projection.getDiagnosticSignalCount()).as(caseId)
                    .isEqualTo(summary.diagnosticSignals().size());
            assertThat(projection.getDiagnosticSignals()).as(caseId)
                    .usingRecursiveComparison().isEqualTo(summary.diagnosticSignals());
            assertThat(readModel.transactionId()).as(caseId).isEqualTo("txn-contract-corpus");
            assertThat(readModel.generatedAt()).as(caseId).isEqualTo(summary.generatedAt());
            assertThat(readModel.engineCount()).as(caseId).isEqualTo(6);
            assertThat(readModel.engines()).extracting(engine -> engine.engineId())
                    .as(caseId).containsExactlyElementsOf(engineIds);
            assertThat(readModel.engines()).as(caseId).usingRecursiveComparison().isEqualTo(summary.engines());
            assertThat(readModel.diagnosticSignalCount()).as(caseId)
                    .isEqualTo(summary.diagnosticSignals().size());
            assertThat(readModel.diagnosticSignals()).as(caseId)
                    .usingRecursiveComparison().isEqualTo(summary.diagnosticSignals());
            assertThat(apiResponse.engines()).as(caseId).hasSize(6);
            assertThat(apiResponse.engines()).extracting(engine -> engine.engineId())
                    .as(caseId).containsExactlyElementsOf(engineIds);
            assertThat(apiResponse.engines()).as(caseId).usingRecursiveComparison().isEqualTo(
                    readModel.engines().stream().map(engine -> new EngineIntelligenceEngineResponse(
                            engine.engineId(),
                            engine.engineType(),
                            publicStatus(engine.status()),
                            engine.riskLevel(),
                            engine.scoreBucket(),
                            engine.reasonCodes(),
                            engine.modelIdentity()
                    )).toList());
            long skippedEngineCount = summary.engines().stream()
                    .filter(engine -> engine.status() == FraudEngineStatus.SKIPPED)
                    .count();
            assertThat(skippedEngineCount).as(caseId).isPositive();
            assertThat(readModel.engines()).filteredOn(engine -> engine.status() == FraudEngineStatus.SKIPPED)
                    .hasSize((int) skippedEngineCount);
            assertThat(apiResponse.engines()).as(caseId)
                    .filteredOn(engine -> engine.status() == EngineIntelligenceEngineStatusResponse.NOT_APPLICABLE)
                    .hasSize((int) skippedEngineCount)
                    .allSatisfy(engine -> assertThat(engine.status())
                            .isEqualTo(EngineIntelligenceEngineStatusResponse.NOT_APPLICABLE));
            assertThat(apiResponse.diagnosticSignals()).as(caseId).usingRecursiveComparison()
                    .isEqualTo(readModel.diagnosticSignals().stream().map(signal ->
                            new EngineIntelligenceDiagnosticSignalResponse(
                                    signal.engineId(),
                                    signal.engineType(),
                                    publicStatus(signal.engineStatus()),
                                    signal.signalCategory(),
                                    signal.riskLevel(),
                                    signal.scoreBucket(),
                                    signal.reasonCode()
                            )).toList());
            assertThat(apiResponse.comparison()).as(caseId).usingRecursiveComparison().isEqualTo(
                    new EngineIntelligenceComparisonResponse(
                            summary.comparison().comparisonType(),
                            summary.comparison().comparedEngineIds(),
                            summary.comparison().agreementStatus(),
                            summary.comparison().riskMismatchStatus(),
                            summary.comparison().scoreDeltaBucket()
                    ));
            assertThat(readModel.warningCount()).as(caseId).isEqualTo(summary.warnings().size());
            assertThat(readModel.comparison().comparisonType()).as(caseId)
                    .isEqualTo(summary.comparison().comparisonType());
            assertThat(readModel.comparison().comparedEngineIds()).as(caseId)
                    .containsExactlyElementsOf(summary.comparison().comparedEngineIds());
            assertThat(readModel.comparison().agreementStatus()).as(caseId)
                    .isEqualTo(summary.comparison().agreementStatus());
            assertThat(readModel.comparison().riskMismatchStatus()).as(caseId)
                    .isEqualTo(summary.comparison().riskMismatchStatus());
            assertThat(readModel.comparison().scoreDeltaBucket()).as(caseId)
                    .isEqualTo(summary.comparison().scoreDeltaBucket());
            assertThat(readModel.engines()).filteredOn(engine -> engine.status() == FraudEngineStatus.SKIPPED)
                    .allSatisfy(engine -> assertThat(engine.status()).isEqualTo(FraudEngineStatus.SKIPPED));
            assertThat(mapper.writeValueAsString(summary)).as(caseId)
                    .doesNotContain("contractVersion", "engineIntelligenceContractVersion");
            assertThat(mapper.writeValueAsString(readModel)).as(caseId)
                    .doesNotContain("contractVersion", "engineIntelligenceContractVersion");
            assertThat(mapper.writeValueAsString(apiResponse)).as(caseId)
                    .doesNotContain("contractVersion", "engineIntelligenceContractVersion");
            exercisedCases++;
        }
        assertThat(exercisedCases).isEqualTo(EXPECTED_CANONICAL_CASES);
    }

    @Test
    void alertProjectionAndApiConsumeTheSharedCandidateCoherenceMatrix() throws Exception {
        JsonNode matrix = mapper.readTree(Files.readString(SHARED_FIXTURES.resolve(
                "engine_intelligence_candidate_coherence_matrix.json")));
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
            EngineIntelligenceSummary validated = new EngineIntelligenceProjectionPolicy().validatedCopy(summary);
            ScoringOccurrenceOwnership ownership = new ScoringOccurrenceOwnership(
                    "evt-candidate-coherence",
                    summary.generatedAt().minusSeconds(1),
                    "b".repeat(64)
            );
            EngineIntelligenceProjection projection = new EngineIntelligenceProjectionMapper(
                    new EngineIntelligenceProjectionPolicy()).map(
                    "txn-candidate-coherence", ownership, validated, null).projection().orElseThrow();
            var readModel = new EngineIntelligenceReadModelMapper().map(projection);
            var apiResponse = new EngineIntelligenceResponseMapper().toResponse(readModel);
            var expectedCandidate = summary.engines().stream()
                    .filter(engine -> engine.engineId().equals(candidateCase.get("engineId").textValue()))
                    .findFirst().orElseThrow();

            assertThat(readModel.engines()).as(caseId).usingRecursiveComparison().isEqualTo(summary.engines());
            assertThat(readModel.diagnosticSignals()).as(caseId).usingRecursiveComparison()
                    .isEqualTo(summary.diagnosticSignals());
            assertThat(apiResponse.engines()).as(caseId).hasSize(6);
            assertThat(apiResponse.engines()).as(caseId)
                    .filteredOn(engine -> engine.engineId().equals(expectedCandidate.engineId()))
                    .singleElement().satisfies(engine -> {
                        assertThat(engine.status().name()).isEqualTo(expectedCandidate.status() == FraudEngineStatus.SKIPPED
                                ? "NOT_APPLICABLE" : expectedCandidate.status().name());
                        assertThat(engine.reasonCodes()).containsExactlyElementsOf(expectedCandidate.reasonCodes());
                    });
            assertThat(mapper.writeValueAsString(apiResponse)).as(caseId)
                    .doesNotContain("contractVersion", "engineIntelligenceContractVersion");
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

    private ObjectNode candidateSummaryCase(JsonNode candidateCase, JsonNode matrix) throws Exception {
        Path baseFixture = SHARED_FIXTURES.resolve(matrix.get("baseFixture").textValue()).normalize();
        assertThat(baseFixture.startsWith(SHARED_FIXTURES.normalize())).isTrue();
        ObjectNode summary = (ObjectNode) mapper.readTree(Files.readString(baseFixture));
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
            if (engineId.equals(signals.get(index).path("engineId").asText())) signals.remove(index);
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
            if (engineId.equals(value.path("engineId").asText())) return (ObjectNode) value;
        }
        throw new IllegalArgumentException("fixture engine is missing: " + engineId);
    }

    private static String causeMessages(Throwable failure) {
        StringBuilder messages = new StringBuilder();
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            messages.append(cause.getMessage()).append('\n');
        }
        return messages.toString();
    }

    private EngineIntelligenceSummary readSummary(String relativePath) throws Exception {
        Path fixture = SHARED_FIXTURES.resolve(relativePath).normalize();
        assertThat(fixture.startsWith(SHARED_FIXTURES.normalize())).isTrue();
        assertThat(Files.isRegularFile(fixture)).as("missing shared fixture %s", relativePath).isTrue();
        return mapper.readValue(Files.readString(fixture), EngineIntelligenceSummary.class);
    }

    private static List<String> textValues(JsonNode array) {
        List<String> values = new ArrayList<>();
        array.forEach(value -> values.add(value.textValue()));
        return List.copyOf(values);
    }

    private static EngineIntelligenceEngineStatusResponse publicStatus(FraudEngineStatus status) {
        return switch (status) {
            case AVAILABLE -> EngineIntelligenceEngineStatusResponse.AVAILABLE;
            case UNAVAILABLE -> EngineIntelligenceEngineStatusResponse.UNAVAILABLE;
            case TIMEOUT -> EngineIntelligenceEngineStatusResponse.TIMEOUT;
            case DEGRADED, FALLBACK_USED -> EngineIntelligenceEngineStatusResponse.DEGRADED;
            case SKIPPED -> EngineIntelligenceEngineStatusResponse.NOT_APPLICABLE;
        };
    }
}
