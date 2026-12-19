package com.frauddetection.common.events.contract;

import tools.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class TransactionScoredEventEngineIntelligenceCompatibilityTest {

    private final ObjectMapper objectMapper = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();

    @Test
    void currentEventWithoutEngineIntelligenceStillDeserializes() throws Exception {
        assertThat(read(TransactionScoredEventFixtureLoader.withoutEngineIntelligenceJson()).engineIntelligence())
                .isNull();
    }

    @Test
    void boundedEventWithEngineIntelligenceStillDeserializes() throws Exception {
        assertThat(read(TransactionScoredEventFixtureLoader.fullBoundedEngineIntelligenceJson()).engineIntelligence())
                .isNotNull();
    }

    @Test
    void nestedUnknownEngineIntelligenceFieldsAreRejectedButTopLevelAdditionsRemainCompatible() throws Exception {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> read(
                TransactionScoredEventFixtureLoader.unknownNestedEngineIntelligenceFieldsJson()))
                .isInstanceOf(Exception.class);
        assertThat(read(TransactionScoredEventFixtureLoader.unknownTopLevelFieldJson()).transactionId())
                .isEqualTo("txn-engine-intelligence-contract-001");
    }

    private TransactionScoredEvent read(String json) throws Exception {
        return objectMapper.readValue(json, TransactionScoredEvent.class);
    }
}
