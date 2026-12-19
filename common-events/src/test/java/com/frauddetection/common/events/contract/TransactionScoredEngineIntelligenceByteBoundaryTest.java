package com.frauddetection.common.events.contract;

import com.frauddetection.common.events.kafka.JacksonKafkaDeserializer;
import com.frauddetection.common.events.kafka.JacksonKafkaSerializer;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.Objects;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TransactionScoredEngineIntelligenceByteBoundaryTest {
    private final JacksonKafkaDeserializer<TransactionScoredEvent> deserializer =
            new JacksonKafkaDeserializer<>(TransactionScoredEvent.class);

    @Test
    void escapedFieldNameUsesExactUtf8ByteBoundaryForValidNestedSummary() throws Exception {
        assertThat(deserializeWithNestedSummaryBytes(16_383, true).engineIntelligence().engines()).hasSize(6);
        assertThat(deserializeWithNestedSummaryBytes(16_384, true).engineIntelligence().engines()).hasSize(6);
        assertThatThrownBy(() -> deserializeWithNestedSummaryBytes(16_385, true))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_PAYLOAD_BYTES_INVALID");
    }

    @Test
    void multibyteNestedContentIsCountedByUtf8BytesBeforeSemanticValidation() throws Exception {
        String nested = extractEngineIntelligence(fullFixture());
        int closingBrace = nested.lastIndexOf('}');
        String prefix = nested.substring(0, closingBrace) + ",\"padding\":\"";
        String suffix = "\"}";
        int remainingBytes = 16_385 - utf8(prefix).length - utf8(suffix).length;
        String multibyteValue = "\u20AC".repeat(remainingBytes / 3) + " ".repeat(remainingBytes % 3);
        String oversized = prefix + multibyteValue + suffix;

        assertThat(utf8(oversized)).hasSize(16_385);
        assertThat(oversized.length()).isLessThan(16_385);
        assertThatThrownBy(() -> deserializeWithNestedSummary(oversized))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_PAYLOAD_BYTES_INVALID");
    }

    @Test
    void sharedRawDuplicateKeyCasesAreRejectedAtKafkaIngress() throws Exception {
        JsonNode corpus = JsonMapper.builder().build().readTree(Files.readString(Path.of(
                "src/test/resources/fixtures/engine-intelligence/engine_intelligence_strict_wire_cases.json")));

        for (JsonNode wireCase : corpus.get("rawWireCases")) {
            String json = "{\"engineIntelligence\":" + wireCase.get("nestedJson").textValue() + "}";
            assertThatThrownBy(() -> deserializer.deserialize("transactions.scored", utf8(json)))
                    .as(wireCase.get("caseId").textValue())
                    .hasRootCauseMessage("ENGINE_INTELLIGENCE_JSON_INVALID");
        }
    }

    @Test
    void duplicateDecodedEngineIntelligenceNamesAreRejectedWithStableWireReasonCode() {
        String json = "{\"engineIntelligence\":null,\"engine\\u0049ntelligence\":null}";

        assertThatThrownBy(() -> deserializer.deserialize("transactions.scored", utf8(json)))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_JSON_INVALID");
    }

    @Test
    void duplicateTopLevelEventContractVersionIsRejectedAtTheRawWireBoundary() throws Exception {
        String json = fullFixture().replace(
                "\"eventContractVersion\": 2,",
                "\"eventContractVersion\": 1,\n  \"eventContractVersion\": 2,"
        );

        assertThatThrownBy(() -> deserializer.deserialize("transactions.scored", utf8(json)))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_JSON_INVALID");
    }

    @Test
    void duplicateTopLevelFieldsAreRejectedBeforePojoDeserialization() throws Exception {
        assertStableInvalid(fullFixture().replace(
                "\"transactionId\": \"txn-engine-intelligence-contract-001\",",
                "\"transactionId\": \"first\",\n  \"transactionId\": \"txn-engine-intelligence-contract-001\","));
        assertStableInvalid(fullFixture().replace(
                "\"mlPredictionEvidenceOmissionReason\": \"ML_ENGINE_UNAVAILABLE\"",
                "\"mlPredictionEvidenceOmissionReason\": \"first\",\n"
                        + "  \"mlPredictionEvidenceOmissionReason\": \"ML_ENGINE_UNAVAILABLE\""));
        assertStableInvalid(fullFixture().replace(
                "\"engineIntelligence\": {",
                "\"engineIntelligence\": null,\n  \"engineIntelligence\": {"));
        assertStableInvalid(fullFixture().replace(
                "\n}",
                ",\n  \"mlPredictionEvidence\": null,\n  \"mlPredictionEvidence\": null\n}"));
    }

    @Test
    void nonUtf8TransactionScoredPayloadIsRejectedAtTheWireBoundary() {
        byte[] utf16 = "{\"engineIntelligence\":null}".getBytes(StandardCharsets.UTF_16LE);

        assertThatThrownBy(() -> deserializer.deserialize("transactions.scored", utf16))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_JSON_INVALID");
    }

    @Test
    void duplicateNestedKeysMalformedJsonAndExcessiveDepthUseStableReasons() {
        assertStableInvalid("{\"engineIntelligence\":{\"engines\":[{\"engineId\":\"rules.primary\","
                + "\"engineId\":\"rules.primary\"}]}}");
        assertStableInvalid("{\"engineIntelligence\":{");
        assertStableInvalid("{\"engineIntelligence\":" + "[".repeat(65) + "0" + "]".repeat(65) + "}");
    }

    @Test
    void additiveUnknownTopLevelFieldRemainsTolerated() throws Exception {
        String json = fullFixture().replace("\n}", ",\n  \"futureProducerField\": {\"enabled\": true}\n}");

        assertThat(deserializer.deserialize("transactions.scored", utf8(json)).eventContractVersion()).isEqualTo(2);
    }

    @Test
    void kafkaProducerSerializationKeepsTheCurrentNestedContractReadable() throws Exception {
        byte[] fixture;
        try (InputStream input = Objects.requireNonNull(getClass().getResourceAsStream(
                "/fixtures/transaction-scored-event/transaction_scored_event_v2_full_bounded_engine_intelligence.json"
        ))) {
            fixture = input.readAllBytes();
        }
        TransactionScoredEvent event = deserializer.deserialize("transactions.scored", fixture);
        byte[] published = new JacksonKafkaSerializer<TransactionScoredEvent>()
                .serialize("transactions.scored", event);

        assertThat(deserializer.deserialize("transactions.scored", published).engineIntelligence())
                .isEqualTo(event.engineIntelligence());
    }

    private TransactionScoredEvent deserializeWithNestedSummaryBytes(int nestedBytes, boolean escapedFieldName) throws Exception {
        String nested = extractEngineIntelligence(fullFixture());
        int closingBrace = nested.lastIndexOf('}');
        int paddingLength = nestedBytes - utf8(nested).length;
        if (paddingLength < 0) {
            throw new IllegalArgumentException("Nested fixture is larger than the requested boundary");
        }
        String padded = nested.substring(0, closingBrace) + " ".repeat(paddingLength) + nested.substring(closingBrace);
        String fieldName = escapedFieldName ? "\"engine\\u0049ntelligence\"" : "\"engineIntelligence\"";
        return deserializeWithNestedSummary(padded, fieldName);
    }

    private TransactionScoredEvent deserializeWithNestedSummary(String nested) throws Exception {
        return deserializeWithNestedSummary(nested, "\"engineIntelligence\"");
    }

    private TransactionScoredEvent deserializeWithNestedSummary(String nested, String fieldName) throws Exception {
        String outer = fullFixture();
        int fieldStart = outer.indexOf("\"engineIntelligence\"");
        int valueStart = outer.indexOf('{', fieldStart);
        int valueEnd = matchingObjectEnd(outer, valueStart);
        String json = outer.substring(0, fieldStart) + fieldName + ":" + nested + outer.substring(valueEnd + 1);
        return deserializer.deserialize("transactions.scored", utf8(json));
    }

    private String extractEngineIntelligence(String outer) {
        int fieldStart = outer.indexOf("\"engineIntelligence\"");
        int valueStart = outer.indexOf('{', fieldStart);
        int valueEnd = matchingObjectEnd(outer, valueStart);
        return outer.substring(valueStart, valueEnd + 1);
    }

    private int matchingObjectEnd(String json, int objectStart) {
        int depth = 0;
        boolean inString = false;
        boolean escaped = false;
        for (int index = objectStart; index < json.length(); index++) {
            char current = json.charAt(index);
            if (inString) {
                if (escaped) escaped = false;
                else if (current == '\\') escaped = true;
                else if (current == '"') inString = false;
            } else if (current == '"') {
                inString = true;
            } else if (current == '{') {
                depth++;
            } else if (current == '}' && --depth == 0) {
                return index;
            }
        }
        throw new IllegalArgumentException("Engine Intelligence JSON object is incomplete");
    }

    private void assertStableInvalid(String json) {
        assertThatThrownBy(() -> deserializer.deserialize("transactions.scored", utf8(json)))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_JSON_INVALID");
    }

    private String fullFixture() throws Exception {
        try (InputStream input = Objects.requireNonNull(getClass().getResourceAsStream(
                "/fixtures/transaction-scored-event/transaction_scored_event_v2_full_bounded_engine_intelligence.json"
        ))) {
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private byte[] utf8(String value) {
        return value.getBytes(StandardCharsets.UTF_8);
    }
}
