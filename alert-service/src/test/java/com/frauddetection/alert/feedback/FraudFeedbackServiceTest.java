package com.frauddetection.alert.feedback;

import com.frauddetection.alert.api.EngineIntelligenceResponseStatus;
import com.frauddetection.alert.audit.AuditAction;
import com.frauddetection.alert.audit.AuditEventMetadataSummary;
import com.frauddetection.alert.audit.AuditOutcome;
import com.frauddetection.alert.audit.AuditResourceType;
import com.frauddetection.alert.audit.outbox.WriteActionAuditOutboxService;
import com.frauddetection.alert.domain.ScoredTransaction;
import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.domain.ScoringOccurrenceToken;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceProjectionReadUnavailableException;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModel;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadService;
import com.frauddetection.alert.engineintelligence.MlPredictionEvidenceProjection;
import com.frauddetection.alert.engineintelligence.MlPredictionEvidenceProjectionRepository;
import com.frauddetection.alert.feedback.assembly.FraudFeedbackRecordAssembler;
import com.frauddetection.alert.feedback.snapshot.EngineIntelligenceFeedbackSnapshotter;
import com.frauddetection.alert.feedback.snapshot.MlPredictionEvidenceSnapshotter;
import com.frauddetection.alert.feedback.validation.FraudFeedbackRequestValidator;
import com.frauddetection.alert.mapper.EngineIntelligenceResponseMapper;
import com.frauddetection.alert.persistence.ScoredTransactionProjectionWriter;
import com.frauddetection.alert.persistence.FeedbackOccurrenceFenceException;
import com.frauddetection.alert.regulated.RegulatedMutationTransactionMode;
import com.frauddetection.alert.regulated.RegulatedMutationTransactionRunner;
import com.frauddetection.alert.security.principal.CurrentAnalystUser;
import com.frauddetection.alert.service.TransactionMonitoringUseCase;
import com.frauddetection.alert.testfixtures.EngineIntelligenceReadModelFixtures;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import com.frauddetection.common.events.recommendation.AnalystRecommendation;
import com.frauddetection.common.events.recommendation.AnalystRecommendationConfidence;
import com.frauddetection.common.events.recommendation.AnalystRecommendationNonDecisioning;
import com.frauddetection.common.events.recommendation.AnalystRecommendationResult;
import com.frauddetection.common.events.recommendation.AnalystRecommendationSource;
import com.frauddetection.common.events.recommendation.AnalystRecommendationStatus;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import com.mongodb.MongoException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class FraudFeedbackServiceTest {

    private static final ScoringOccurrenceOwnership DEFAULT_OCCURRENCE = ScoringOccurrenceOwnership.authoritative(
            "event-1",
            Instant.parse("2026-06-25T09:00:01Z"),
            "a".repeat(64)
    );
    private static final String DEFAULT_OCCURRENCE_TOKEN = ScoringOccurrenceToken.from(DEFAULT_OCCURRENCE);

    private final FraudFeedbackRepository repository = mock(FraudFeedbackRepository.class);
    private final TransactionMonitoringUseCase transactionMonitoringUseCase = mock(TransactionMonitoringUseCase.class);
    private final EngineIntelligenceReadService engineIntelligenceReadService = mock(EngineIntelligenceReadService.class);
    private final MlPredictionEvidenceProjectionRepository mlPredictionEvidenceProjectionRepository =
            mock(MlPredictionEvidenceProjectionRepository.class);
    private final CurrentAnalystUser currentAnalystUser = mock(CurrentAnalystUser.class);
    private final WriteActionAuditOutboxService auditOutboxService = mock(WriteActionAuditOutboxService.class);
    private final RegulatedMutationTransactionRunner transactionRunner = mock(RegulatedMutationTransactionRunner.class);
    private final ScoredTransactionProjectionWriter projectionWriter = mock(ScoredTransactionProjectionWriter.class);
    private final List<FraudFeedbackRecord> savedRecords = new ArrayList<>();
    private FraudFeedbackService service;

    @BeforeEach
    void setUp() {
        service = createService(new EngineIntelligenceResponseMapper());
        when(transactionRunner.runLocalCommit(any())).thenAnswer(invocation -> invocation.<Supplier<?>>getArgument(0).get());
        when(transactionRunner.mode()).thenReturn(RegulatedMutationTransactionMode.REQUIRED);
        when(transactionRunner.isTransactionManagerConfigured()).thenReturn(true);
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1")).thenReturn(scoredTransaction());
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenReturn(projectedEngineIntelligence());
        when(currentAnalystUser.get()).thenReturn(Optional.of(new com.frauddetection.alert.security.principal.AnalystPrincipal(
                "analyst-1",
                java.util.Set.of(),
                java.util.Set.of("fraud-feedback:write")
        )));
        when(repository.save(any(FraudFeedbackRecord.class))).thenAnswer(invocation -> {
            FraudFeedbackRecord record = invocation.getArgument(0);
            savedRecords.add(record);
            return record;
        });
    }

    @Test
    void createsFeedbackWithBoundedSnapshotsAndAuditOutboxRecord() {
        FraudFeedbackResponse response = service.create("txn-1", request());

        assertThat(response.transactionId()).isEqualTo("txn-1");
        assertThat(response.feedbackLabel()).isEqualTo(FraudFeedbackLabel.CONFIRMED_FRAUD);
        assertThat(response.labelSource()).isEqualTo(FeedbackLabelSource.ANALYST_REVIEW);
        assertThat(response.feedbackStatus()).isEqualTo(FraudFeedbackStatus.RECORDED);
        assertThat(response.createdAt()).isEqualTo(Instant.parse("2026-06-25T10:15:30Z"));
        assertThat(response.createdBy()).isEqualTo("analyst-1");
        assertThat(response.notesPresent()).isTrue();
        assertThat(response.scoringOccurrenceRelation()).isEqualTo(FraudFeedbackOccurrenceRelation.CURRENT);
        assertThat(response.fraudScore()).isEqualTo(0.91d);
        assertThat(response.riskLevel()).isEqualTo(RiskLevel.CRITICAL);
        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.DEGRADED);
        assertThat(response.comparisonType()).isEqualTo(EngineIntelligenceComparisonType.RULES_VS_ML);
        assertThat(response.comparedEngineIds()).containsExactly("rules.primary", "ml.python.primary");
        assertThat(response.agreementStatus()).isEqualTo(EngineIntelligenceAgreementStatus.PARTIAL);
        assertThat(response.analystRecommendation()).isEqualTo(AnalystRecommendation.RECOMMEND_REVIEW);
        assertThat(savedRecords).singleElement().satisfies(record -> {
            assertThat(record.getRulesEngineStatus()).isEqualTo(FraudEngineStatus.AVAILABLE);
            assertThat(record.getRulesRiskLevel()).isEqualTo(RiskLevel.CRITICAL);
            assertThat(record.getSourceEventId()).isEqualTo("event-1");
            assertThat(record.getSourceEventCreatedAt())
                    .isEqualTo(Instant.parse("2026-06-25T09:00:01Z"));
            assertThat(record.getSourceEventFingerprint()).isEqualTo("a".repeat(64));
            assertThat(record.scoringOccurrenceOwnership())
                    .contains(scoredTransaction().scoringOccurrenceOwnership());
        });

        ArgumentCaptor<AuditEventMetadataSummary> metadata = ArgumentCaptor.forClass(AuditEventMetadataSummary.class);
        verify(auditOutboxService).createPendingAudit(
                eq("RECORD_FRAUD_FEEDBACK:FRAUD_FEEDBACK:" + response.feedbackId()),
                eq(AuditAction.RECORD_FRAUD_FEEDBACK),
                eq(AuditResourceType.FRAUD_FEEDBACK),
                eq(response.feedbackId()),
                eq("corr-1"),
                eq("analyst-1"),
                eq(AuditOutcome.SUCCESS),
                metadata.capture()
        );
        assertThat(metadata.getValue().filtersSummary())
                .contains("transactionId=txn-1")
                .contains("feedbackLabel=CONFIRMED_FRAUD")
                .contains("status=RECORDED")
                .doesNotContain(
                        "Customer confirmed fraud",
                        "rawMlRequest",
                        "rawFeatureVector",
                        "rawEvidence",
                        "token",
                        "secret"
                );
    }

    @Test
    void snapshotsExactMlIdentityFromPersistedPredictionEvidenceProjection() {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenReturn(scoredTransactionExpectingMlEvidence());
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenReturn(projectedEngineIntelligenceWithAvailableMl(
                "python-logistic-fraud-model",
                "model-X",
                "feature-contract-v2"
        ));
        when(mlPredictionEvidenceProjectionRepository.findById("event-1"))
                .thenReturn(Optional.of(new MlPredictionEvidenceProjection(
                        "event-1",
                        "txn-1",
                        "corr-1",
                        "2026-06-25T09:00:01Z",
                        0.91d,
                        RiskLevel.CRITICAL,
                        "python-logistic-fraud-model",
                        "model-X",
                        "feature-contract-v2",
                        "b".repeat(64),
                        "2026-06-25T09:00:00Z",
                        Instant.parse("2026-06-25T09:00:03Z")
                )));

        FraudFeedbackResponse response = service.create("txn-1", request());

        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.AVAILABLE);
        assertThat(savedRecords).singleElement().satisfies(record -> {
            assertThat(record.getRulesEngineStatus()).isEqualTo(FraudEngineStatus.AVAILABLE);
            assertThat(record.getRulesRiskLevel()).isEqualTo(RiskLevel.CRITICAL);
            assertThat(record.getMlModelName()).isEqualTo("python-logistic-fraud-model");
            assertThat(record.getMlModelVersion()).isEqualTo("model-X");
            assertThat(record.getMlFeatureContractVersion()).isEqualTo("feature-contract-v2");
            assertThat(record.getMlModelArtifactSha256()).isEqualTo("b".repeat(64));
        });
    }

    @Test
    void legitimatelyAbsentPredictionDoesNotReadEvidenceStore() {
        service.create("txn-1", request());

        verify(mlPredictionEvidenceProjectionRepository, never()).findById(any());
        assertThat(savedRecords).singleElement().satisfies(record -> {
            assertThat(record.getMlPredictionEvidenceOmissionReason())
                    .isEqualTo(MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE);
            assertThat(record.getMlModelArtifactSha256()).isNull();
        });
    }

    @Test
    void evidenceStoreFailureFailsClosedBeforeFeedbackOrAuditPersistence() {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenReturn(scoredTransactionExpectingMlEvidence());
        when(mlPredictionEvidenceProjectionRepository.findById("event-1"))
                .thenThrow(new IllegalStateException("store unavailable"));

        assertEvidenceSnapshotFailure();
    }

    @Test
    void unexpectedlyMissingEvidenceFailsClosedBeforeFeedbackOrAuditPersistence() {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenReturn(scoredTransactionExpectingMlEvidence());
        when(mlPredictionEvidenceProjectionRepository.findById("event-1"))
                .thenReturn(Optional.empty());

        assertEvidenceSnapshotFailure();
    }

    @Test
    void evidenceFromWrongSourceOccurrenceFailsClosed() {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenReturn(scoredTransactionExpectingMlEvidence());
        when(mlPredictionEvidenceProjectionRepository.findById("event-1"))
                .thenReturn(Optional.of(exactEvidenceProjection("different-correlation", "b".repeat(64))));

        assertEvidenceSnapshotFailure();
    }

    @Test
    void corruptEvidenceProjectionFailsClosed() {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenReturn(scoredTransactionExpectingMlEvidence());
        MlPredictionEvidenceProjection corrupt = mock(MlPredictionEvidenceProjection.class);
        when(corrupt.getSourceEventId()).thenReturn("event-1");
        when(corrupt.getTransactionId()).thenReturn("txn-1");
        when(corrupt.getCorrelationId()).thenReturn("corr-1");
        when(corrupt.getSourceEventCreatedAt()).thenReturn(Instant.parse("2026-06-25T09:00:01Z"));
        when(corrupt.getMlScore()).thenReturn(0.91d);
        when(corrupt.getMlRiskLevel()).thenReturn(RiskLevel.CRITICAL);
        when(corrupt.getModelName()).thenReturn(null);
        when(mlPredictionEvidenceProjectionRepository.findById("event-1"))
                .thenReturn(Optional.of(corrupt));

        assertEvidenceSnapshotFailure();
    }

    @Test
    void timeoutMlWithoutIdentityDoesNotBackfillLineage() {
        FraudFeedbackResponse response = service.create("txn-1", request());

        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.DEGRADED);
        assertThat(response.comparisonType()).isEqualTo(EngineIntelligenceComparisonType.RULES_VS_ML);
        assertThat(savedRecords).singleElement().satisfies(record -> {
            assertThat(record.getRulesEngineStatus()).isEqualTo(FraudEngineStatus.AVAILABLE);
            assertThat(record.getRulesRiskLevel()).isEqualTo(RiskLevel.CRITICAL);
            assertThat(record.getMlModelName()).isNull();
            assertThat(record.getMlModelVersion()).isNull();
            assertThat(record.getMlFeatureContractVersion()).isNull();
        });
    }

    @Test
    void rulesOnlyV2ReadModelIsUnavailableAndDoesNotBackfillLineage() {
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenReturn(EngineIntelligenceReadModelFixtures.negativeRulesOnlyReadModel("txn-1"));

        FraudFeedbackResponse response = service.create("txn-1", request());

        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.UNAVAILABLE);
        assertThat(savedRecords).singleElement().satisfies(record -> {
            assertThat(record.getMlModelName()).isNull();
            assertThat(record.getMlModelVersion()).isNull();
            assertThat(record.getMlFeatureContractVersion()).isNull();
            assertThat(record.getMlModelArtifactSha256()).isNull();
        });
    }

    @Test
    void absentEngineIntelligenceStillPersistsAuthoritativeOccurrenceIdentity() {
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenReturn(EngineIntelligenceReadModel.notProjected("txn-1"));

        service.create("txn-1", request());

        assertThat(savedRecords).singleElement().satisfies(record -> {
            assertThat(record.getSourceEventId()).isEqualTo("event-1");
            assertThat(record.getSourceEventFingerprint()).isEqualTo("a".repeat(64));
            assertThat(record.getMlModelVersion()).isNull();
        });
    }

    @Test
    void missingPersistedOccurrenceIdentityFailsClosedBeforeSnapshotOrPersistence() {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenThrow(new IllegalStateException("SCORING_OCCURRENCE_IDENTITY_INVALID"));

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("SCORING_OCCURRENCE_IDENTITY_INVALID");

        verify(engineIntelligenceReadService, never()).readForOccurrence(any(), any());
        verify(repository, never()).save(any());
    }

    @Test
    void partialPersistedOccurrenceIdentityFailsClosedBeforePersistence() {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenThrow(new IllegalStateException("SCORING_OCCURRENCE_IDENTITY_INVALID"));

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("SCORING_OCCURRENCE_IDENTITY_INVALID");

        verify(engineIntelligenceReadService, never()).readForOccurrence(any(), any());
        verify(repository, never()).save(any());
    }

    @Test
    void duplicateFeedbackReturns409AndDoesNotOverwriteOriginal() {
        when(repository.existsByTransactionId("txn-1")).thenReturn(true);

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(exception -> ((ResponseStatusException) exception).getStatusCode().value())
                .isEqualTo(409);

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void staleOccurrenceTokenReturnsConflictBeforeDuplicateLookupSnapshotOrWrite() {
        ScoringOccurrenceOwnership laterOccurrence = ScoringOccurrenceOwnership.authoritative(
                "event-2",
                Instant.parse("2026-06-25T09:00:02Z"),
                "b".repeat(64)
        );

        assertThatThrownBy(() -> service.create("txn-1", requestWithToken(ScoringOccurrenceToken.from(laterOccurrence))))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException response = (ResponseStatusException) exception;
                    assertThat(response.getStatusCode().value()).isEqualTo(409);
                    assertThat(response.getReason()).isEqualTo("FRAUD_FEEDBACK_SCORING_OCCURRENCE_CHANGED");
                });

        verify(repository, never()).existsByTransactionId("txn-1");
        verify(engineIntelligenceReadService, never()).readForOccurrence(any(), any());
        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void mapsTypedFenceOutcomesToExistingFeedbackHttpSemantics() {
        assertFenceOutcomeMaps(
                FeedbackOccurrenceFenceException.Reason.OCCURRENCE_CHANGED,
                409,
                "FRAUD_FEEDBACK_SCORING_OCCURRENCE_CHANGED"
        );
        assertFenceOutcomeMaps(
                FeedbackOccurrenceFenceException.Reason.TRANSACTION_REQUIRED,
                503,
                "FRAUD_FEEDBACK_MONGO_TRANSACTION_REQUIRED"
        );
        assertFenceOutcomeMaps(
                FeedbackOccurrenceFenceException.Reason.FENCE_UNAVAILABLE,
                503,
                "FRAUD_FEEDBACK_OCCURRENCE_FENCE_UNAVAILABLE"
        );
    }

    @Test
    void currentOccurrenceTokenPersistsThatOccurrenceAndDuplicateDoesNotOverwrite() {
        ScoringOccurrenceOwnership current = ScoringOccurrenceOwnership.authoritative(
                "event-2",
                Instant.parse("2026-06-25T09:00:02Z"),
                "b".repeat(64)
        );
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1"))
                .thenReturn(scoredTransaction(current, MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE));
        CreateFraudFeedbackRequest currentRequest = requestWithToken(ScoringOccurrenceToken.from(current));

        service.create("txn-1", currentRequest);
        assertThat(savedRecords).singleElement().satisfies(record -> {
            assertThat(record.getSourceEventId()).isEqualTo("event-2");
            assertThat(record.getSourceEventFingerprint()).isEqualTo("b".repeat(64));
        });

        when(repository.existsByTransactionId("txn-1")).thenReturn(true);
        assertThatThrownBy(() -> service.create("txn-1", currentRequest))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> assertThat(((ResponseStatusException) exception).getReason())
                        .isEqualTo("FRAUD_FEEDBACK_ALREADY_RECORDED"));
        assertThat(savedRecords).hasSize(1);
    }

    @Test
    void existingFeedbackRelationIsCurrentPriorOrUnknownWithoutGuessing() {
        FraudFeedbackRecord current = record();
        current.captureScoringOccurrence(DEFAULT_OCCURRENCE);
        when(repository.findByTransactionId("txn-1")).thenReturn(Optional.of(current));
        assertThat(service.get("txn-1").scoringOccurrenceRelation()).isEqualTo(FraudFeedbackOccurrenceRelation.CURRENT);

        FraudFeedbackRecord prior = record();
        prior.captureScoringOccurrence(ScoringOccurrenceOwnership.authoritative(
                "event-prior",
                Instant.parse("2026-06-25T09:00:00Z"),
                "c".repeat(64)
        ));
        when(repository.findByTransactionId("txn-1")).thenReturn(Optional.of(prior));
        assertThat(service.get("txn-1").scoringOccurrenceRelation()).isEqualTo(FraudFeedbackOccurrenceRelation.PRIOR);

        FraudFeedbackRecord historical = record();
        when(repository.findByTransactionId("txn-1")).thenReturn(Optional.of(historical));
        assertThat(service.get("txn-1").scoringOccurrenceRelation()).isEqualTo(FraudFeedbackOccurrenceRelation.UNKNOWN);
    }

    @Test
    void transactionModeOffFailsClosedBeforeReadingOrWritingFeedback() {
        when(transactionRunner.mode()).thenReturn(RegulatedMutationTransactionMode.OFF);

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(503);
                    assertThat(statusException.getReason()).isEqualTo("FRAUD_FEEDBACK_MONGO_TRANSACTION_REQUIRED");
                });

        verify(transactionMonitoringUseCase, never()).getScoredTransaction(any());
        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
        verify(projectionWriter, never()).fenceFeedbackOccurrence(any(), any());
    }

    @Test
    void missingTransactionManagerFailsClosedBeforeReadingOrWritingFeedback() {
        when(transactionRunner.isTransactionManagerConfigured()).thenReturn(false);

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(503);
                    assertThat(statusException.getReason()).isEqualTo("FRAUD_FEEDBACK_MONGO_TRANSACTION_REQUIRED");
                });

        verify(transactionMonitoringUseCase, never()).getScoredTransaction(any());
        verify(repository, never()).save(any());
    }

    @Test
    void retriesOnceAfterMongoTransientTransactionAbort() {
        org.mockito.Mockito.doThrow(new LabelledMongoException("TransientTransactionError"))
                .doAnswer(invocation -> invocation.<Supplier<?>>getArgument(0).get())
                .when(transactionRunner).runLocalCommit(any());

        service.create("txn-1", request());

        verify(transactionRunner, org.mockito.Mockito.times(2)).runLocalCommit(any());
        verify(repository).save(any());
    }

    @Test
    void doesNotRetryWhenMongoCommitOutcomeIsUnknown() {
        org.mockito.Mockito.doThrow(new LabelledMongoException("UnknownTransactionCommitResult"))
                .when(transactionRunner).runLocalCommit(any());

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(503);
                    assertThat(statusException.getReason()).isEqualTo("FRAUD_FEEDBACK_COMMIT_OUTCOME_UNKNOWN");
                });

        verify(transactionRunner).runLocalCommit(any());
        verify(repository, never()).save(any());
    }

    @Test
    void auditOutboxFailureReturns503WithoutManualFeedbackCleanup() {
        doThrow(new IllegalStateException("outbox unavailable"))
                .when(auditOutboxService).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(503);
                    assertThat(statusException.getReason()).isEqualTo("FRAUD_FEEDBACK_AUDIT_OUTBOX_UNAVAILABLE");
                    assertThat(statusException.getMessage()).doesNotContain("Customer confirmed fraud");
                });

        assertThat(savedRecords).hasSize(1);
        verify(repository, never()).deleteById(any());
    }

    @Test
    void readsExistingFeedback() {
        FraudFeedbackRecord record = record();
        when(repository.findByTransactionId("txn-1")).thenReturn(Optional.of(record));

        FraudFeedbackResponse response = service.get("txn-1");

        assertThat(response.feedbackId()).isEqualTo("feedback-1");
        assertThat(response.feedbackLabel()).isEqualTo(FraudFeedbackLabel.CONFIRMED_LEGITIMATE);
        assertThat(response.notesPresent()).isFalse();
    }

    @Test
    void existingFeedbackWithCorruptedEngineIntelligenceComparisonDoesNotExposeAvailableStatus() {
        FraudFeedbackRecord record = record();
        record.setEngineIntelligenceStatus(EngineIntelligenceResponseStatus.DEGRADED);
        record.setComparisonType(EngineIntelligenceComparisonType.RULES_VS_ML);
        record.setAgreementStatus(EngineIntelligenceAgreementStatus.PARTIAL);
        record.setRiskMismatchStatus(EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE);
        record.setScoreDeltaBucket(EngineIntelligenceScoreDeltaBucket.UNAVAILABLE);
        when(repository.findByTransactionId("txn-1")).thenReturn(Optional.of(record));

        FraudFeedbackResponse response = service.get("txn-1");

        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.UNAVAILABLE);
        assertThat(response.comparisonType()).isNull();
        assertThat(response.comparedEngineIds()).isEmpty();
        assertThat(response.agreementStatus()).isNull();
        assertThat(response.riskMismatchStatus()).isNull();
        assertThat(response.scoreDeltaBucket()).isNull();
    }

    @Test
    void noFeedbackReadReturns404() {
        when(repository.findByTransactionId("txn-1")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.get("txn-1"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(exception -> ((ResponseStatusException) exception).getStatusCode().value())
                .isEqualTo(404);
    }

    @Test
    void rejectsTooManyReasonCodes() {
        CreateFraudFeedbackRequest invalid = new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                java.util.Collections.nCopies(11, "CODE"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        );

        assertBadRequest(invalid, "FRAUD_FEEDBACK_REASON_CODES_TOO_MANY");
    }

    @Test
    void rejectsMissingMalformedAndOversizedScoringOccurrenceTokens() {
        assertBadRequest(requestWithToken(null), "FRAUD_FEEDBACK_SCORING_OCCURRENCE_TOKEN_INVALID");
        assertBadRequest(requestWithToken("not-a-token"), "FRAUD_FEEDBACK_SCORING_OCCURRENCE_TOKEN_INVALID");
        assertBadRequest(requestWithToken("a".repeat(65)), "FRAUD_FEEDBACK_SCORING_OCCURRENCE_TOKEN_INVALID");
    }

    @Test
    void rejectsMissingReasonCodes() {
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                null,
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODES_REQUIRED");
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of(),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODES_REQUIRED");
    }

    @Test
    void acceptsMaximumReasonCodesWhenAllAreBoundedAndCompatible() {
        assertAccepted(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                java.util.Collections.nCopies(10, "ANALYST_CONFIRMED_FRAUD"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ));
    }

    @Test
    void rejectsDecisionLabelMismatches() {
        assertBadRequest(request(AnalystDecision.MARKED_FRAUD, FraudFeedbackLabel.CONFIRMED_LEGITIMATE),
                "FRAUD_FEEDBACK_DECISION_LABEL_MISMATCH");
        assertBadRequest(request(AnalystDecision.MARKED_LEGITIMATE, FraudFeedbackLabel.CONFIRMED_FRAUD),
                "FRAUD_FEEDBACK_DECISION_LABEL_MISMATCH");
        assertBadRequest(request(AnalystDecision.MARKED_INCONCLUSIVE, FraudFeedbackLabel.CONFIRMED_LEGITIMATE),
                "FRAUD_FEEDBACK_DECISION_LABEL_MISMATCH");
        assertBadRequest(request(AnalystDecision.REQUESTED_MORE_INFO, FraudFeedbackLabel.CONFIRMED_FRAUD),
                "FRAUD_FEEDBACK_DECISION_LABEL_MISMATCH");
    }

    @Test
    void acceptsValidDecisionLabelPairs() {
        assertAccepted(request(AnalystDecision.MARKED_FRAUD, FraudFeedbackLabel.CONFIRMED_FRAUD));
        assertAccepted(request(AnalystDecision.MARKED_LEGITIMATE, FraudFeedbackLabel.CONFIRMED_LEGITIMATE));
        assertAccepted(request(AnalystDecision.MARKED_INCONCLUSIVE, FraudFeedbackLabel.INCONCLUSIVE));
        assertAccepted(request(AnalystDecision.REQUESTED_MORE_INFO, FraudFeedbackLabel.NEEDS_MORE_INFO));
    }

    @Test
    void acceptsAllowlistedReasonCodes() {
        assertAccepted(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("CUSTOMER_CONFIRMED_FRAUD", "ANALYST_CONFIRMED_FRAUD"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ));
    }

    @Test
    void validatesReasonCodesAgainstFeedbackLabel() {
        assertReasonCodeAccepted(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                "CUSTOMER_CONFIRMED_FRAUD"
        );
        assertReasonCodeAccepted(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                "ANALYST_CONFIRMED_FRAUD"
        );
        assertReasonCodeMismatch(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                "CUSTOMER_CONFIRMED_LEGITIMATE"
        );
        assertReasonCodeAccepted(
                AnalystDecision.MARKED_LEGITIMATE,
                FraudFeedbackLabel.CONFIRMED_LEGITIMATE,
                "CUSTOMER_CONFIRMED_LEGITIMATE"
        );
        assertReasonCodeMismatch(
                AnalystDecision.MARKED_LEGITIMATE,
                FraudFeedbackLabel.CONFIRMED_LEGITIMATE,
                "CUSTOMER_CONFIRMED_FRAUD"
        );
        assertReasonCodeAccepted(
                AnalystDecision.MARKED_INCONCLUSIVE,
                FraudFeedbackLabel.INCONCLUSIVE,
                "INSUFFICIENT_EVIDENCE"
        );
        assertReasonCodeMismatch(
                AnalystDecision.MARKED_INCONCLUSIVE,
                FraudFeedbackLabel.INCONCLUSIVE,
                "CUSTOMER_CONFIRMED_FRAUD"
        );
        assertReasonCodeAccepted(
                AnalystDecision.REQUESTED_MORE_INFO,
                FraudFeedbackLabel.NEEDS_MORE_INFO,
                "NEEDS_CUSTOMER_CONTACT"
        );
        assertReasonCodeAccepted(
                AnalystDecision.REQUESTED_MORE_INFO,
                FraudFeedbackLabel.NEEDS_MORE_INFO,
                "ANALYST_NEEDS_MORE_INFO"
        );
        assertReasonCodeMismatch(
                AnalystDecision.REQUESTED_MORE_INFO,
                FraudFeedbackLabel.NEEDS_MORE_INFO,
                "CHARGEBACK_SIGNAL"
        );
    }

    @Test
    void rejectsUnknownReasonCodes() {
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("UNKNOWN_REASON"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODE_UNKNOWN");
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("RANDOM_REASON"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODE_UNKNOWN");
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("FRAUD_123"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODE_UNKNOWN");
    }

    @Test
    void rejectsInvalidReasonCodeFormat() {
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("bad-code"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODE_INVALID");
    }

    @Test
    void rejectsUnsafeReasonCode() {
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("RAW_EVIDENCE"),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODE_UNSAFE");
    }

    @Test
    void rejectsUnsafeNotes() {
        assertBadRequest(new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("CUSTOMER_CONFIRMED_FRAUD"),
                "rawMlRequest was pasted",
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_NOTES_UNSAFE");
    }

    @Test
    void projectionReadFailureIsStoredAsUnavailable() {
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenThrow(new EngineIntelligenceProjectionReadUnavailableException());

        FraudFeedbackResponse response = service.create("txn-1", request());

        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.UNAVAILABLE);
        assertThat(savedRecords).singleElement().satisfies(saved -> {
            assertThat(saved.getRulesEngineStatus()).isNull();
            assertThat(saved.getRulesRiskLevel()).isNull();
        });
        assertThat(response.comparisonType()).isNull();
        assertThat(response.comparedEngineIds()).isEmpty();
        assertThat(response.agreementStatus()).isNull();
    }

    @Test
    void projectionReadFailureDoesNotEraseAuthoritativeOccurrenceOmission() {
        ScoringOccurrenceOwnership ownership = ScoringOccurrenceOwnership.authoritative(
                "event-1",
                Instant.parse("2026-06-25T09:00:01Z"),
                "a".repeat(64)
        );
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1")).thenReturn(scoredTransaction(
                ownership,
                MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED
        ));
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenThrow(new EngineIntelligenceProjectionReadUnavailableException());

        service.create("txn-1", request());

        assertThat(savedRecords).singleElement().satisfies(saved -> {
            assertThat(saved.getMlPredictionEvidenceOmissionReason())
                    .isEqualTo(MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED);
            assertThat(saved.getMlModelName()).isNull();
            assertThat(saved.getMlModelVersion()).isNull();
            assertThat(saved.getMlFeatureContractVersion()).isNull();
        });
    }

    @Test
    void unexpectedEngineIntelligenceReadFailureIsStoredAsUnavailableAndFeedbackStillPersists() {
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenThrow(new IllegalStateException("rawMlRequest Customer confirmed fraud"));

        FraudFeedbackResponse response = service.create("txn-1", request());

        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.UNAVAILABLE);
        assertThat(response.comparisonType()).isNull();
        assertThat(response.comparedEngineIds()).isEmpty();
        assertThat(response.agreementStatus()).isNull();
        assertThat(savedRecords).hasSize(1);
        assertThat(savedRecords.getFirst().toString()).doesNotContain("rawMlRequest", "Customer confirmed fraud");
    }

    @Test
    void unexpectedEngineIntelligenceMapperFailureIsStoredAsUnavailableAndFeedbackStillPersists() {
        EngineIntelligenceResponseMapper mapper = mock(EngineIntelligenceResponseMapper.class);
        when(mapper.toResponse(any(EngineIntelligenceReadModel.class)))
                .thenThrow(new IllegalStateException("rawEvidence Customer confirmed fraud"));
        FraudFeedbackService mapperFailureService = createService(mapper);

        FraudFeedbackResponse response = mapperFailureService.create("txn-1", request());

        assertThat(response.engineIntelligenceStatus()).isEqualTo(EngineIntelligenceResponseStatus.UNAVAILABLE);
        assertThat(response.comparisonType()).isNull();
        assertThat(response.comparedEngineIds()).isEmpty();
        assertThat(response.agreementStatus()).isNull();
        assertThat(savedRecords).hasSize(1);
        assertThat(savedRecords.getFirst().toString()).doesNotContain("rawEvidence", "Customer confirmed fraud");
    }

    @Test
    void missingCurrentAnalystUserFailsClosedBeforeSaveAndAudit() {
        when(currentAnalystUser.get()).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(403);
                    assertThat(statusException.getReason()).isEqualTo("FRAUD_FEEDBACK_ACTOR_REQUIRED");
                });

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void missingCurrentAnalystUserFailsClosedBeforeDuplicateLookup() {
        when(currentAnalystUser.get()).thenReturn(Optional.empty());
        when(repository.existsByTransactionId("txn-1")).thenReturn(true);

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(403);
                    assertThat(statusException.getReason()).isEqualTo("FRAUD_FEEDBACK_ACTOR_REQUIRED");
                });

        verify(repository, never()).existsByTransactionId("txn-1");
        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void duplicateKeyRaceReturns409AndDoesNotAuditSuccess() {
        when(repository.existsByTransactionId("txn-1")).thenReturn(false);
        when(repository.save(any(FraudFeedbackRecord.class))).thenThrow(new DuplicateKeyException("duplicate"));

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(409);
                    assertThat(statusException.getReason()).isEqualTo("FRAUD_FEEDBACK_ALREADY_RECORDED");
                });

        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void responseUsesNotesPresentWithoutRawNotes() {
        FraudFeedbackResponse response = service.create("txn-1", request());

        assertThat(response.notesPresent()).isTrue();
        assertThat(response.toString()).doesNotContain("Customer confirmed fraud");
    }

    private FraudFeedbackService createService(EngineIntelligenceResponseMapper responseMapper) {
        EngineIntelligenceFeedbackSnapshotter engineIntelligenceSnapshotter =
                new EngineIntelligenceFeedbackSnapshotter(engineIntelligenceReadService, responseMapper);
        MlPredictionEvidenceSnapshotter mlPredictionEvidenceSnapshotter =
                new MlPredictionEvidenceSnapshotter(mlPredictionEvidenceProjectionRepository);
        FraudFeedbackRecordAssembler recordAssembler = new FraudFeedbackRecordAssembler();
        return new FraudFeedbackService(
                repository,
                new FraudFeedbackMapper(),
                transactionMonitoringUseCase,
                currentAnalystUser,
                auditOutboxService,
                transactionRunner,
                projectionWriter,
                new FraudFeedbackRequestValidator(),
                recordAssembler,
                engineIntelligenceSnapshotter,
                mlPredictionEvidenceSnapshotter,
                Clock.fixed(Instant.parse("2026-06-25T10:15:30Z"), ZoneOffset.UTC)
        );
    }

    private void assertBadRequest(CreateFraudFeedbackRequest request, String reason) {
        assertThatThrownBy(() -> service.create("txn-1", request))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(400);
                    assertThat(statusException.getReason()).isEqualTo(reason);
                });
    }

    private void assertAccepted(CreateFraudFeedbackRequest request) {
        savedRecords.clear();
        service.create("txn-1", request);
        assertThat(savedRecords).hasSize(1);
    }

    private void assertReasonCodeAccepted(
            AnalystDecision analystDecision,
            FraudFeedbackLabel feedbackLabel,
            String reasonCode
    ) {
        assertAccepted(new CreateFraudFeedbackRequest(
                analystDecision,
                feedbackLabel,
                List.of(reasonCode),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ));
    }

    private void assertReasonCodeMismatch(
            AnalystDecision analystDecision,
            FraudFeedbackLabel feedbackLabel,
            String reasonCode
    ) {
        assertBadRequest(new CreateFraudFeedbackRequest(
                analystDecision,
                feedbackLabel,
                List.of(reasonCode),
                null,
                DEFAULT_OCCURRENCE_TOKEN
        ), "FRAUD_FEEDBACK_REASON_CODE_LABEL_MISMATCH");
    }

    private CreateFraudFeedbackRequest request() {
        return request(AnalystDecision.MARKED_FRAUD, FraudFeedbackLabel.CONFIRMED_FRAUD);
    }

    private CreateFraudFeedbackRequest request(AnalystDecision decision, FraudFeedbackLabel label) {
        String reasonCode = switch (decision) {
            case MARKED_FRAUD -> "ANALYST_CONFIRMED_FRAUD";
            case MARKED_LEGITIMATE -> "ANALYST_CONFIRMED_LEGITIMATE";
            case MARKED_INCONCLUSIVE -> "ANALYST_INCONCLUSIVE";
            case REQUESTED_MORE_INFO -> "ANALYST_NEEDS_MORE_INFO";
        };
        return new CreateFraudFeedbackRequest(
                decision,
                label,
                List.of(reasonCode),
                "Customer confirmed fraud",
                DEFAULT_OCCURRENCE_TOKEN
        );
    }

    private CreateFraudFeedbackRequest requestWithToken(String token) {
        return new CreateFraudFeedbackRequest(
                AnalystDecision.MARKED_FRAUD,
                FraudFeedbackLabel.CONFIRMED_FRAUD,
                List.of("ANALYST_CONFIRMED_FRAUD"),
                "Customer confirmed fraud",
                token
        );
    }

    private void assertEvidenceSnapshotFailure() {
        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException statusException = (ResponseStatusException) exception;
                    assertThat(statusException.getStatusCode().value()).isEqualTo(503);
                    assertThat(statusException.getReason())
                            .isEqualTo("FRAUD_FEEDBACK_ML_PREDICTION_EVIDENCE_UNAVAILABLE");
                });
        verify(repository, never()).save(any());
        verify(auditOutboxService, never())
                .createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    private void assertFenceOutcomeMaps(
            FeedbackOccurrenceFenceException.Reason fenceReason,
            int status,
            String publicReason
    ) {
        doThrow(new FeedbackOccurrenceFenceException(fenceReason))
                .when(projectionWriter).fenceFeedbackOccurrence("txn-1", DEFAULT_OCCURRENCE);

        assertThatThrownBy(() -> service.create("txn-1", request()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> {
                    ResponseStatusException response = (ResponseStatusException) exception;
                    assertThat(response.getStatusCode().value()).isEqualTo(status);
                    assertThat(response.getReason()).isEqualTo(publicReason);
                });
        assertThat(savedRecords).isEmpty();
        verify(repository, never()).save(any());
        verify(auditOutboxService, never())
                .createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    private MlPredictionEvidenceProjection exactEvidenceProjection(String correlationId, String artifactSha256) {
        return new MlPredictionEvidenceProjection(
                "event-1",
                "txn-1",
                correlationId,
                "2026-06-25T09:00:01Z",
                0.91d,
                RiskLevel.CRITICAL,
                "python-logistic-fraud-model",
                "model-X",
                "feature-contract-v2",
                artifactSha256,
                "2026-06-25T09:00:00Z",
                Instant.parse("2026-06-25T09:00:03Z")
        );
    }

    private ScoredTransaction scoredTransaction() {
        return scoredTransaction(ScoringOccurrenceOwnership.authoritative(
                "event-1",
                Instant.parse("2026-06-25T09:00:01Z"),
                "a".repeat(64)
        ), MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE);
    }

    private ScoredTransaction scoredTransactionExpectingMlEvidence() {
        return scoredTransaction(ScoringOccurrenceOwnership.authoritative(
                "event-1",
                Instant.parse("2026-06-25T09:00:01Z"),
                "a".repeat(64)
        ), null);
    }

    private ScoredTransaction scoredTransaction(ScoringOccurrenceOwnership ownership) {
        return scoredTransaction(ownership, null);
    }

    private ScoredTransaction scoredTransaction(
            ScoringOccurrenceOwnership ownership,
            MlPredictionEvidenceOmissionReason omissionReason
    ) {
        return new ScoredTransaction(
                "txn-1",
                "customer-1",
                "corr-1",
                Instant.parse("2026-06-25T09:00:00Z"),
                Instant.parse("2026-06-25T09:00:01Z"),
                null,
                null,
                0.91d,
                RiskLevel.CRITICAL,
                true,
                List.of("HIGH_VELOCITY"),
                new AnalystRecommendationResult(
                        AnalystRecommendationStatus.AVAILABLE,
                        AnalystRecommendation.RECOMMEND_REVIEW,
                        AnalystRecommendationResult.RECOMMENDATION_VERSION,
                        Instant.parse("2026-06-25T09:00:02Z"),
                        AnalystRecommendationConfidence.MEDIUM,
                        AnalystRecommendationSource.RULES_RISK,
                        List.of("RULES_CRITICAL_RISK"),
                        List.of(),
                        AnalystRecommendationNonDecisioning.advisoryOnly()
                ),
                ownership,
                omissionReason
        );
    }

    private EngineIntelligenceReadModel projectedEngineIntelligence() {
        return EngineIntelligenceReadModelFixtures.rulesCriticalMlTimeoutReadModel("txn-1");
    }

    private EngineIntelligenceReadModel projectedEngineIntelligenceWithAvailableMl(
            String modelName,
            String modelVersion,
            String featureContractVersion
    ) {
        return EngineIntelligenceReadModelFixtures.rulesCriticalMlAvailableReadModel(
                "txn-1", new MlModelIdentity(modelName, modelVersion, featureContractVersion));
    }

    private FraudFeedbackRecord record() {
        FraudFeedbackRecord record = new FraudFeedbackRecord();
        record.setFeedbackId("feedback-1");
        record.setTransactionId("txn-1");
        record.setFeedbackLabel(FraudFeedbackLabel.CONFIRMED_LEGITIMATE);
        record.setAnalystDecision(AnalystDecision.MARKED_LEGITIMATE);
        record.setLabelSource(FeedbackLabelSource.ANALYST_REVIEW);
        record.setFeedbackStatus(FraudFeedbackStatus.RECORDED);
        record.setCreatedAt(Instant.parse("2026-06-25T10:15:30Z"));
        record.setDecisionReasonCodes(List.of());
        return record;
    }

    private static final class LabelledMongoException extends MongoException {
        private final String label;

        private LabelledMongoException(String label) {
            super("controlled transaction outcome");
            this.label = label;
        }

        @Override
        public boolean hasErrorLabel(String requestedLabel) {
            return label.equals(requestedLabel);
        }
    }
}
