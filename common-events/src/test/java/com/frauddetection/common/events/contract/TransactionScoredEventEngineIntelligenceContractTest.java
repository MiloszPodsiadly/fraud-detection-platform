package com.frauddetection.common.events.contract;

import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.kafka.JacksonKafkaDeserializer;
import com.frauddetection.common.events.kafka.JacksonKafkaSerializer;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TransactionScoredEventEngineIntelligenceContractTest {
    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();
    private final JacksonKafkaDeserializer<TransactionScoredEvent> kafkaDeserializer =
            new JacksonKafkaDeserializer<>(TransactionScoredEvent.class);

    @Test
    void currentEventWithoutEngineIntelligenceIsAccepted() throws Exception {
        TransactionScoredEvent event = read(TransactionScoredEventFixtureLoader.withoutEngineIntelligenceJson());

        assertThat(event.modelVersion()).isEqualTo("v2");
        assertThat(event.engineIntelligence()).isNull();
    }

    @Test
    void currentEventWithAbsentEngineIntelligenceAndNullModelLineageIsAccepted() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.withoutEngineIntelligenceJson());
        eventJson.putNull("modelName");
        eventJson.putNull("modelVersion");
        eventJson.putNull("inferenceTimestamp");

        TransactionScoredEvent event = read(eventJson.toString());

        assertThat(event.modelName()).isNull();
        assertThat(event.modelVersion()).isNull();
        assertThat(event.inferenceTimestamp()).isNull();
        assertThat(event.engineIntelligence()).isNull();
    }

    @Test
    void currentComparisonWithExplicitIdentityIsAccepted() throws Exception {
        TransactionScoredEvent event = read(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());

        assertThat(event.engineIntelligence().comparison().comparisonType())
                .isEqualTo(EngineIntelligenceComparisonType.RULES_VS_ML);
        assertThat(event.engineIntelligence().comparison().comparedEngineIds())
                .containsExactly("rules.primary", "ml.python.primary");
        assertThat(event.engineIntelligence().engines().get(1).modelIdentity()).isNull();
    }

    @Test
    void canonicalSixEngineSummaryRoundTripsThroughCanonicalOuterEventAndKafkaBytes() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        TransactionScoredEvent event = read(eventJson.toString());
        assertThat(event.eventContractVersion()).isEqualTo(TransactionScoredEvent.CURRENT_CONTRACT_VERSION);
        assertThat(event.engineIntelligence().engines()).hasSize(6);

        byte[] published = new JacksonKafkaSerializer<TransactionScoredEvent>()
                .serialize("transactions.scored", event);
        TransactionScoredEvent replayed = kafkaDeserializer.deserialize("transactions.scored", published);
        assertThat(replayed.engineIntelligence()).isEqualTo(event.engineIntelligence());
        assertThat(replayed.engineIntelligence().engines()).hasSize(6);
    }

    @Test
    void canonicalNanosecondGeneratedAtSurvivesActualKafkaSerializationAndStrictReplay() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        ((ObjectNode) eventJson.get("engineIntelligence")).put("generatedAt", "2026-12-17T20:20:00.123456789Z");
        TransactionScoredEvent event = read(eventJson.toString());

        byte[] published = new JacksonKafkaSerializer<TransactionScoredEvent>()
                .serialize("transactions.scored", event);
        JsonNode publishedJson = objectMapper.readTree(published);
        assertThat(publishedJson.path("engineIntelligence").path("generatedAt").textValue())
                .isEqualTo("2026-12-17T20:20:00.123456789Z");
        TransactionScoredEvent replayed = kafkaDeserializer.deserialize("transactions.scored", published);
        assertThat(replayed.engineIntelligence()).isEqualTo(event.engineIntelligence());
    }

    @Test
    void nestedLegacyVersionIsRejectedAndCannotRepairInvalidOuterContract() throws Exception {
        ObjectNode invalidOuter = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        invalidOuter.put("eventContractVersion", 1);

        assertThatThrownBy(() -> kafkaDeserializer.deserialize(
                "transactions.scored", invalidOuter.toString().getBytes(StandardCharsets.UTF_8)))
                .hasRootCauseMessage("TRANSACTION_SCORED_EVENT_CONTRACT_VERSION_UNSUPPORTED");

        ObjectNode invalidNested = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        ((ObjectNode) invalidNested.get("engineIntelligence")).put("contractVersion", 4);
        assertThatThrownBy(() -> kafkaDeserializer.deserialize(
                "transactions.scored", invalidNested.toString().getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(org.apache.kafka.common.errors.SerializationException.class);

        ObjectNode invalidMlOutcome = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        ObjectNode evidence = objectMapper.createObjectNode();
        evidence.put("mlScore", 0.42);
        evidence.put("mlRiskLevel", "LOW");
        evidence.put("modelName", "python-logistic-fraud-model");
        evidence.put("modelVersion", "2026-06-18");
        evidence.put("featureContractVersion", "feature-contract-2026-06");
        evidence.put("modelArtifactSha256", "a".repeat(64));
        evidence.put("sourceExecutionTimestamp", "2026-06-18T10:00:00Z");
        invalidMlOutcome.set("mlPredictionEvidence", evidence);
        assertThatThrownBy(() -> kafkaDeserializer.deserialize(
                "transactions.scored", invalidMlOutcome.toString().getBytes(StandardCharsets.UTF_8)))
                .hasRootCauseMessage("ML_PREDICTION_EVIDENCE_REQUIRES_EXACTLY_ONE_OUTCOME");
    }

    @Test
    void historicalShortEngineInventoryIsRejected() throws Exception {
        ObjectNode shortInventory = eventJson(TransactionScoredEventFixtureLoader.minimalEngineIntelligenceJson());
        ArrayNode engines = (ArrayNode) shortInventory.path("engineIntelligence").path("engines");
        while (engines.size() > 2) engines.remove(engines.size() - 1);

        assertThatThrownBy(() -> read(shortInventory.toString()))
                .isInstanceOf(Exception.class);
    }

    @Test
    void historicalComparisonNormalizationIsRejectedEvenWhenOuterModelVersionIsV1() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        eventJson.put("modelVersion", "v1");
        comparison(eventJson).remove("comparisonType");
        comparison(eventJson).remove("comparedEngineIds");

        assertThatThrownBy(() -> read(eventJson.toString()))
                .isInstanceOf(Exception.class)
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_COMPARISON_TYPE_INVALID");
    }

    @Test
    void kafkaReplayDoesNotNormalizeHistoricalComparisonIdentity() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        eventJson.put("modelVersion", "v1");
        comparison(eventJson).remove("comparisonType");
        comparison(eventJson).remove("comparedEngineIds");

        assertThatThrownBy(() -> kafkaDeserializer.deserialize(
                "transactions.scored",
                eventJson.toString().getBytes(StandardCharsets.UTF_8)
        ))
                .isInstanceOf(org.apache.kafka.common.errors.SerializationException.class)
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_COMPARISON_TYPE_INVALID");
    }

    @Test
    void incompleteComparisonIdentityIsRejected() throws Exception {
        ObjectNode withoutIds = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        comparison(withoutIds).remove("comparedEngineIds");
        ObjectNode withoutType = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        comparison(withoutType).remove("comparisonType");

        assertThatThrownBy(() -> read(withoutIds.toString()))
                .isInstanceOf(Exception.class)
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_COMPARISON_ENGINE_IDS_INVALID");
        assertThatThrownBy(() -> read(withoutType.toString()))
                .isInstanceOf(Exception.class)
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_COMPARISON_TYPE_INVALID");
    }

    @Test
    void unsupportedComparisonEngineIdsAreRejected() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        ArrayNode comparedEngineIds = objectMapper.createArrayNode();
        comparedEngineIds.add("rules.primary");
        comparedEngineIds.add("unknown.primary");
        comparison(eventJson).set("comparedEngineIds", comparedEngineIds);

        assertThatThrownBy(() -> read(eventJson.toString()))
                .isInstanceOf(Exception.class)
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ENGINE_INTELLIGENCE_COMPARISON_ENGINE_IDS_INVALID");
    }

    @Test
    void unsupportedComparisonTypeIsRejected() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        comparison(eventJson).put("comparisonType", "RULES_VS_RULES");

        assertThatThrownBy(() -> read(eventJson.toString()))
                .isInstanceOf(Exception.class)
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_COMPARISON_TYPE_INVALID");
    }

    @Test
    void incorrectEngineOrderingIsRejected() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        ArrayNode engines = (ArrayNode) eventJson.path("engineIntelligence").path("engines");
        JsonNode rules = engines.get(0);
        JsonNode ml = engines.get(1);
        engines.set(0, ml);
        engines.set(1, rules);

        assertThatThrownBy(() -> read(eventJson.toString()))
                .isInstanceOf(Exception.class)
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ENGINE_INTELLIGENCE_ENGINE_ORDER_INVALID");
    }

    @Test
    void invalidComparisonSemanticsAreRejected() throws Exception {
        ObjectNode eventJson = eventJson(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());
        comparison(eventJson).put("agreementStatus", "AGREEMENT");

        assertThatThrownBy(() -> read(eventJson.toString()))
                .isInstanceOf(Exception.class)
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ENGINE_INTELLIGENCE_COMPARISON_OPERATIONAL_INCONSISTENT");
    }

    private TransactionScoredEvent read(String json) throws Exception {
        return objectMapper.readValue(json, TransactionScoredEvent.class);
    }

    private ObjectNode eventJson(String json) throws Exception {
        return (ObjectNode) objectMapper.readTree(json);
    }

    private ObjectNode comparison(ObjectNode eventJson) {
        return (ObjectNode) eventJson.path("engineIntelligence").path("comparison");
    }
}
