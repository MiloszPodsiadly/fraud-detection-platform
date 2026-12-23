package com.frauddetection.common.events.intelligence;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class TransactionScoredEventConsumerInventorySourceScanGuardTest {

    private static final String MESSAGE = "TRANSACTION_SCORED_EVENT_CONSUMER_INVENTORY_REVIEW_REQUIRED";

    // This is a reference inventory, not a listener inventory. Shared wire adapters and test-support
    // sources also contain typed TransactionScoredEvent references and must be reviewed by role.
    private static final List<String> REVIEWED_PRODUCTION_REFERENCES = List.of(
            "alert-service/src/main/java/com/frauddetection/alert/config/KafkaRecoveryConfiguration.java",
            "alert-service/src/main/java/com/frauddetection/alert/config/TransactionScoredKafkaConfiguration.java",
            "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligencePendingProjectionService.java",
            "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligenceProjectionService.java",
            "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/MlPredictionEvidenceProjectionService.java",
            "alert-service/src/main/java/com/frauddetection/alert/evidence/AlertEvidenceSnapshotProjectionService.java",
            "alert-service/src/main/java/com/frauddetection/alert/evidence/EvidenceProjectionService.java",
            "alert-service/src/main/java/com/frauddetection/alert/fraudcase/FraudCaseIngestionService.java",
            "alert-service/src/main/java/com/frauddetection/alert/fraudcase/FraudCaseManagementService.java",
            "alert-service/src/main/java/com/frauddetection/alert/fraudcase/FraudCaseTransactionAssembler.java",
            "alert-service/src/main/java/com/frauddetection/alert/mapper/ScoredTransactionDocumentMapper.java",
            "alert-service/src/main/java/com/frauddetection/alert/messaging/EngineIntelligenceProjectionEventListener.java",
            "alert-service/src/main/java/com/frauddetection/alert/messaging/EngineIntelligenceRedriveListener.java",
            "alert-service/src/main/java/com/frauddetection/alert/messaging/MlPredictionEvidenceEventListener.java",
            "alert-service/src/main/java/com/frauddetection/alert/messaging/MlPredictionEvidenceRedriveListener.java",
            "alert-service/src/main/java/com/frauddetection/alert/messaging/TransactionScoredEventListener.java",
            "alert-service/src/main/java/com/frauddetection/alert/messaging/TransactionScoredRedriveListener.java",
            "alert-service/src/main/java/com/frauddetection/alert/persistence/ScoringOccurrenceFingerprint.java",
            "alert-service/src/main/java/com/frauddetection/alert/service/AlertCaseFactory.java",
            "alert-service/src/main/java/com/frauddetection/alert/service/AlertManagementService.java",
            "alert-service/src/main/java/com/frauddetection/alert/service/AlertManagementUseCase.java",
            "alert-service/src/main/java/com/frauddetection/alert/service/TransactionMonitoringService.java",
            "alert-service/src/main/java/com/frauddetection/alert/service/TransactionMonitoringUseCase.java",
            "alert-service/src/main/java/com/frauddetection/alert/suspicious/SuspiciousTransactionProjectionService.java",
            "common-events/src/main/java/com/frauddetection/common/events/contract/TransactionScoredEvent.java",
            "common-events/src/main/java/com/frauddetection/common/events/kafka/JacksonKafkaDeserializer.java",
            "common-events/src/main/java/com/frauddetection/common/events/kafka/JacksonKafkaSerializer.java",
            "common-events/src/main/java/com/frauddetection/common/events/source/PostPublicationOwnerHandoffRequest.java",
            "common-events/src/main/java/com/frauddetection/common/events/source/SourceScoredOccurrence.java",
            "common-test-support/src/main/java/com/frauddetection/common/testsupport/fixture/TransactionFixtures.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/config/FraudScoringKafkaConfig.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/domain/OccurrenceScoringResultReuse.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/domain/PrivateBaselineEvaluationRecord.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/domain/PrivateBaselineEvaluationRecordCodec.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/mapper/TransactionScoredEventMapper.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/messaging/KafkaTransactionScoredEventPublisher.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/messaging/TransactionScoredEventPublisher.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/orchestration/runtime/MultiEngineRiskAssessmentPolicy.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/service/TransactionFraudScoringService.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/source/SourceOccurrenceConfiguration.java",
            "fraud-scoring-service/src/main/java/com/frauddetection/scoring/source/SourceOccurrencePublisher.java",
            "source-persistence/src/main/java/com/frauddetection/common/events/source/MongoSourceOccurrenceStore.java"
    );

    @Test
    void reviewedProductionConsumerInventoryMatchesCurrentSourceScan() throws Exception {
        assertThat(EngineIntelligenceSourceScanSupport.productionJavaFilesContaining("TransactionScoredEvent"))
                .withFailMessage(MESSAGE)
                .containsExactlyElementsOf(REVIEWED_PRODUCTION_REFERENCES);
    }

    @Test
    void inventoryFailureMessageIsBounded() {
        assertThat(MESSAGE)
                .isEqualTo("TRANSACTION_SCORED_EVENT_CONSUMER_INVENTORY_REVIEW_REQUIRED")
                .hasSizeLessThan(128);
    }

    @Test
    void sourceScanIgnoresTestFixturesAndGeneratedOutputs() throws Exception {
        assertThat(EngineIntelligenceSourceScanSupport.productionJavaFilesContaining("TransactionScoredEvent"))
                .noneMatch(path -> path.contains("/src/test/"))
                .noneMatch(path -> path.contains("/target/"))
                .noneMatch(path -> path.contains("/generated/"))
                .noneMatch(path -> path.contains("/fixtures/"));
    }

    @Test
    void contractModuleDoesNotDependOnMongoPersistence() throws Exception {
        assertThat(EngineIntelligenceSourceScanSupport.read("common-events/pom.xml"))
                .doesNotContain("mongodb-driver-sync");
        assertThat(EngineIntelligenceSourceScanSupport.productionJavaFilesContaining("com.mongodb"))
                .noneMatch(path -> path.startsWith("common-events/src/main/java/"));
    }

    @Test
    void docsDescribeCurrentWireBoundariesConsumersAndFixtureSupport() throws Exception {
        assertThat(EngineIntelligenceSourceScanSupport.read(
                "docs/architecture/engine_intelligence_consumer_readiness.md"
        )).contains(
                "Current producer and consumer matrix",
                "JacksonKafkaSerializer<TransactionScoredEvent>",
                "JacksonKafkaDeserializer<TransactionScoredEvent>",
                "not additional consumer registrations",
                "common-test-support",
                "test scope only",
                "TransactionScoredEventListener",
                "TransactionScoredRedriveListener",
                "EngineIntelligenceProjectionEventListener",
                "EngineIntelligencePendingProjectionService",
                "EngineIntelligenceRedriveListener",
                "MlPredictionEvidenceEventListener",
                "MlPredictionEvidenceRedriveListener",
                "MlPredictionEvidenceProjectionService",
                "ScoringOccurrenceFingerprint",
                "TransactionFraudScoringService",
                "KafkaTransactionScoredEventPublisher",
                "TransactionFixtures",
                "no direct `TransactionScoredEvent` deserializer in API or analyst console UI",
                "Compatibility is unknown until every external consumer is identified and verified"
        );
    }
}
