package com.frauddetection.alert.consumer;

import com.frauddetection.alert.mapper.ScoredTransactionDocumentMapper;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AlertServiceEngineIntelligenceUnknownFieldToleranceTest {

    private final ScoredTransactionDocumentMapper mapper = new ScoredTransactionDocumentMapper();

    @Test
    void consumerRejectsUnknownNestedEngineIntelligenceField() {
        assertThatThrownBy(AlertServiceTransactionScoredEventFixtureLoader::unknownNestedEngineIntelligenceFields)
                .isInstanceOf(org.apache.kafka.common.errors.SerializationException.class)
                .hasMessageContaining("Unable to deserialize Kafka payload");
    }

    @Test
    void consumerToleratesUnknownTopLevelFieldIfContractRequiresIt() {
        assertThat(AlertServiceTransactionScoredEventFixtureLoader.unknownTopLevelField().transactionId())
                .isEqualTo("txn-engine-intelligence-contract-001");
    }

    @Test
    void consumerKeepsExistingProjectionUnchangedForCanonicalEngineIntelligence() {
        TransactionScoredEvent canonical = AlertServiceTransactionScoredEventFixtureLoader.fullBoundedEngineIntelligence();

        AlertServiceBaselineProjectionAssertions.assertBaselineDecisionFieldsUnaffected(
                mapper,
                canonical,
                MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE
        );
    }
}
