package com.frauddetection.common.events.contract;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TransactionScoredEventFixtureCompatibilityTest {

    private final ObjectMapper objectMapper = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();

    @Test
    void currentFixtureWithoutEngineIntelligenceDeserializes() throws Exception {
        TransactionScoredEvent event = read(TransactionScoredEventFixtureLoader.withoutEngineIntelligenceJson());

        assertThat(event.engineIntelligence()).isNull();
        assertThat(event.modelVersion()).isEqualTo("v2");
    }

    @Test
    void historicalShortEngineInventoryIsRejected() throws Exception {
        ObjectNode shortInventory = (ObjectNode) objectMapper.readTree(
                TransactionScoredEventFixtureLoader.minimalEngineIntelligenceJson());
        ArrayNode engines = (ArrayNode) shortInventory.path("engineIntelligence").path("engines");
        while (engines.size() > 2) engines.remove(engines.size() - 1);

        assertThatThrownBy(() -> read(shortInventory.toString()))
                .isInstanceOf(Exception.class);
    }

    @Test
    void fullBoundedEngineIntelligenceFixtureDeserializes() throws Exception {
        TransactionScoredEvent event = read(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson());

        assertThat(event.modelVersion()).isEqualTo("v2");
        assertThat(event.engineIntelligence().engines()).hasSize(6);
        assertThat(event.engineIntelligence().diagnosticSignals()).hasSize(2);
    }

    @Test
    void unknownNestedEngineIntelligenceFixtureIsRejected() {
        assertThatThrownBy(() -> read(TransactionScoredEventFixtureLoader.unknownNestedEngineIntelligenceFieldsJson()))
                .isInstanceOf(Exception.class);
    }

    @Test
    void unknownTopLevelFieldFixtureDeserializes() throws Exception {
        assertThat(read(TransactionScoredEventFixtureLoader.unknownTopLevelFieldJson()).transactionId())
                .isEqualTo("txn-engine-intelligence-contract-001");
    }

    @Test
    void fixturesDoNotContainForbiddenDecisioningFields() throws Exception {
        assertEngineIntelligenceDoesNotContain(
                "finalDecision", "recommendedAction", "approve", "decline", "block",
                "platformRiskScore", "platformRiskLevel", "paymentDecision", "authorizationDecision"
        );
    }

    @Test
    void fixturesDoNotContainRawEvidenceOrSecrets() throws Exception {
        assertEngineIntelligenceDoesNotContain(
                "rawPayload", "rawEvidence", "rawContribution", "endpoint", "token",
                "secret", "password", "stackTrace", "exception"
        );
    }

    @Test
    void fixtureLoaderReadsAllFixtures() {
        assertThat(reviewedFixtures()).allMatch(json -> !json.isBlank());
    }

    @Test
    void currentCanonicalFixturesHaveIdenticalBaseTransactionFieldsExceptEngineIntelligenceAndUnknownFields() throws Exception {
        JsonNode baseline = reviewedBaseTransactionFields(TransactionScoredEventFixtureLoader.minimalEngineIntelligenceJson());

        for (String fixture : currentCanonicalFixtures()) {
            assertThat(reviewedBaseTransactionFields(fixture)).isEqualTo(baseline);
        }
    }

    @Test
    void fixtureLoaderRejectsUnknownFixtureName() {
        assertThatThrownBy(() -> TransactionScoredEventFixtureLoader.readFixture("not-reviewed.json"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("TRANSACTION_SCORED_EVENT_FIXTURE_UNKNOWN");
    }

    private TransactionScoredEvent read(String json) throws Exception {
        return objectMapper.readValue(json, TransactionScoredEvent.class);
    }

    private JsonNode reviewedBaseTransactionFields(String json) throws Exception {
        ObjectNode event = (ObjectNode) objectMapper.readTree(json);
        removeReviewedUnknownNestedFields(event.path("engineIntelligence"));
        event.remove("engineIntelligence");
        event.remove("futureTopLevelField");
        return event;
    }

    private void removeReviewedUnknownNestedFields(JsonNode engineIntelligence) {
        if (!(engineIntelligence instanceof ObjectNode summary)) {
            return;
        }
        summary.remove("futureBoundedSummaryField");
        for (JsonNode engine : summary.path("engines")) {
            if (engine instanceof ObjectNode reviewedEngine) {
                reviewedEngine.remove("futureBoundedEngineField");
            }
        }
        if (summary.path("comparison") instanceof ObjectNode comparison) {
            comparison.remove("futureBoundedComparisonField");
        }
    }

    private void assertEngineIntelligenceDoesNotContain(String... forbidden) throws Exception {
        for (String fixture : List.of(
                TransactionScoredEventFixtureLoader.minimalEngineIntelligenceJson(),
                TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson(),
                TransactionScoredEventFixtureLoader.unknownNestedEngineIntelligenceFieldsJson(),
                TransactionScoredEventFixtureLoader.unknownTopLevelFieldJson()
        )) {
            JsonNode engineIntelligence = objectMapper.readTree(fixture).path("engineIntelligence");
            assertThat(engineIntelligence.toString()).doesNotContainIgnoringCase(forbidden);
        }
    }

    private List<String> reviewedFixtures() {
        return List.of(
                TransactionScoredEventFixtureLoader.withoutEngineIntelligenceJson(),
                TransactionScoredEventFixtureLoader.minimalEngineIntelligenceJson(),
                TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson(),
                TransactionScoredEventFixtureLoader.unknownNestedEngineIntelligenceFieldsJson(),
                TransactionScoredEventFixtureLoader.unknownTopLevelFieldJson()
        );
    }

    private List<String> currentCanonicalFixtures() {
        return List.of(
                TransactionScoredEventFixtureLoader.minimalEngineIntelligenceJson(),
                TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson(),
                TransactionScoredEventFixtureLoader.unknownNestedEngineIntelligenceFieldsJson(),
                TransactionScoredEventFixtureLoader.unknownTopLevelFieldJson()
        );
    }
}
