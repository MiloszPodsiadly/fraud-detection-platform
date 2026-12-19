package com.frauddetection.alert.feedback;

import com.frauddetection.alert.audit.AuditAction;
import com.frauddetection.alert.audit.AuditEventMetadataSummary;
import com.frauddetection.alert.audit.AuditOutcome;
import com.frauddetection.alert.audit.AuditResourceType;
import com.frauddetection.alert.audit.outbox.WriteActionAuditOutboxService;
import com.frauddetection.alert.domain.ScoredTransaction;
import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.domain.ScoringOccurrenceToken;
import com.frauddetection.alert.engineintelligence.MlPredictionEvidenceProjectionRepository;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceProjectionReadUnavailableException;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModel;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadService;
import com.frauddetection.alert.feedback.assembly.FraudFeedbackRecordAssembler;
import com.frauddetection.alert.feedback.snapshot.EngineIntelligenceFeedbackSnapshotter;
import com.frauddetection.alert.feedback.snapshot.MlPredictionEvidenceSnapshotter;
import com.frauddetection.alert.feedback.validation.FraudFeedbackRequestValidator;
import com.frauddetection.alert.exception.AlertServiceExceptionHandler;
import com.frauddetection.alert.mapper.EngineIntelligenceResponseMapper;
import com.frauddetection.alert.observability.AlertServiceMetrics;
import com.frauddetection.alert.persistence.ScoredTransactionProjectionWriter;
import com.frauddetection.alert.persistence.FeedbackOccurrenceFenceException;
import com.frauddetection.alert.regulated.RegulatedMutationTransactionMode;
import com.frauddetection.alert.regulated.RegulatedMutationTransactionRunner;
import com.frauddetection.alert.security.authorization.AnalystAuthority;
import com.frauddetection.alert.security.config.AlertSecurityConfig;
import com.frauddetection.alert.security.config.SecurityDeniedAccessTelemetrySliceTestConfig;
import com.frauddetection.alert.security.error.ApiAccessDeniedHandler;
import com.frauddetection.alert.security.error.ApiAuthenticationEntryPoint;
import com.frauddetection.alert.security.error.SecurityErrorResponseWriter;
import com.frauddetection.alert.security.principal.AnalystPrincipal;
import com.frauddetection.alert.security.principal.CurrentAnalystUser;
import com.frauddetection.alert.service.TransactionMonitoringUseCase;
import com.frauddetection.alert.testfixtures.EngineIntelligenceReadModelFixtures;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.recommendation.AnalystRecommendation;
import com.frauddetection.common.events.recommendation.AnalystRecommendationConfidence;
import com.frauddetection.common.events.recommendation.AnalystRecommendationNonDecisioning;
import com.frauddetection.common.events.recommendation.AnalystRecommendationResult;
import com.frauddetection.common.events.recommendation.AnalystRecommendationSource;
import com.frauddetection.common.events.recommendation.AnalystRecommendationStatus;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(FraudFeedbackController.class)
@Import({
        AlertSecurityConfig.class,
        ApiAuthenticationEntryPoint.class,
        ApiAccessDeniedHandler.class,
        SecurityErrorResponseWriter.class,
        SecurityDeniedAccessTelemetrySliceTestConfig.class,
        AlertServiceExceptionHandler.class,
        FraudFeedbackService.class,
        FraudFeedbackMapper.class,
        FraudFeedbackRequestValidator.class,
        FraudFeedbackRecordAssembler.class,
        EngineIntelligenceFeedbackSnapshotter.class,
        MlPredictionEvidenceSnapshotter.class,
        EngineIntelligenceResponseMapper.class
})
class FraudFeedbackPostFlowIntegrationTest {

    private static final ScoringOccurrenceOwnership DEFAULT_OCCURRENCE = ScoringOccurrenceOwnership.authoritative(
            "event-1",
            Instant.parse("2026-06-25T09:00:01Z"),
            "a".repeat(64)
    );
    private static final String DEFAULT_OCCURRENCE_TOKEN = ScoringOccurrenceToken.from(DEFAULT_OCCURRENCE);

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private FraudFeedbackRepository repository;

    @MockitoBean
    private TransactionMonitoringUseCase transactionMonitoringUseCase;

    @MockitoBean
    private EngineIntelligenceReadService engineIntelligenceReadService;

    @MockitoBean
    private MlPredictionEvidenceProjectionRepository mlPredictionEvidenceProjectionRepository;

    @MockitoBean
    private CurrentAnalystUser currentAnalystUser;

    @MockitoBean
    private WriteActionAuditOutboxService auditOutboxService;

    @MockitoBean
    private RegulatedMutationTransactionRunner transactionRunner;

    @MockitoBean
    private ScoredTransactionProjectionWriter projectionWriter;

    @MockitoBean
    private AlertServiceMetrics alertServiceMetrics;

    private final List<FraudFeedbackRecord> savedRecords = new ArrayList<>();

    @BeforeEach
    void setUp() {
        savedRecords.clear();
        when(transactionRunner.runLocalCommit(any())).thenAnswer(invocation -> invocation.<Supplier<?>>getArgument(0).get());
        when(transactionRunner.mode()).thenReturn(RegulatedMutationTransactionMode.REQUIRED);
        when(transactionRunner.isTransactionManagerConfigured()).thenReturn(true);
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1")).thenReturn(scoredTransaction());
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenReturn(supportedV2EngineIntelligenceReadModel());
        when(currentAnalystUser.get()).thenReturn(Optional.of(new AnalystPrincipal(
                "analyst-1",
                Set.of(),
                Set.of(AnalystAuthority.FRAUD_FEEDBACK_WRITE)
        )));
        when(repository.save(any(FraudFeedbackRecord.class))).thenAnswer(invocation -> {
            FraudFeedbackRecord record = invocation.getArgument(0);
            savedRecords.add(record);
            return record;
        });
    }

    @Test
    void postSuccessPersistsFeedbackAndOutboxIntentBeforeReturning201() throws Exception {
        String body = mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequestWithNotes()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.transactionId").value("txn-1"))
                .andExpect(jsonPath("$.feedbackLabel").value("CONFIRMED_FRAUD"))
                .andExpect(jsonPath("$.feedbackStatus").value("RECORDED"))
                .andExpect(jsonPath("$.createdBy").value("analyst-1"))
                .andExpect(jsonPath("$.notesPresent").value(true))
                .andExpect(jsonPath("$.scoringOccurrenceRelation").value("CURRENT"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(savedRecords).hasSize(1);
        FraudFeedbackRecord saved = savedRecords.getFirst();
        assertThat(saved.getFeedbackId()).startsWith("ffb-");
        assertThat(saved.getNotes()).isEqualTo("Customer confirmed fraud");
        assertThat(saved.getSourceEventId()).isEqualTo("event-1");
        assertThat(saved.getSourceEventCreatedAt()).isEqualTo(Instant.parse("2026-06-25T09:00:01Z"));
        assertThat(saved.getSourceEventFingerprint()).isEqualTo("a".repeat(64));
        assertThat(body).doesNotContain(
                "Customer confirmed fraud",
                "rawMlRequest",
                "rawFeatureVector",
                "rawEvidence",
                "sourceEventId",
                "sourceEventFingerprint"
        );

        ArgumentCaptor<AuditEventMetadataSummary> metadata = ArgumentCaptor.forClass(AuditEventMetadataSummary.class);
        verify(auditOutboxService).createPendingAudit(
                eq("RECORD_FRAUD_FEEDBACK:FRAUD_FEEDBACK:" + saved.getFeedbackId()),
                eq(AuditAction.RECORD_FRAUD_FEEDBACK),
                eq(AuditResourceType.FRAUD_FEEDBACK),
                eq(saved.getFeedbackId()),
                eq("corr-1"),
                eq("analyst-1"),
                eq(AuditOutcome.SUCCESS),
                metadata.capture()
        );
        assertThat(metadata.getValue().filtersSummary())
                .contains("transactionId=txn-1", "feedbackLabel=CONFIRMED_FRAUD", "status=RECORDED")
                .doesNotContain("Customer confirmed fraud", "rawMlRequest", "rawFeatureVector", "rawEvidence", "token", "secret");
    }

    @Test
    void postDuplicateReturns409BeforeSaveOrOutbox() throws Exception {
        when(repository.existsByTransactionId("txn-1")).thenReturn(true);

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_ALREADY_RECORDED"))
                .andExpect(jsonPath("$.details[0]").value("reason:FRAUD_FEEDBACK_ALREADY_RECORDED"));

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postForPreviouslyViewedOccurrenceReturnsSafeConflictWithoutWriteOrAudit() throws Exception {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-1")).thenReturn(scoredTransaction(
                ScoringOccurrenceOwnership.authoritative(
                        "event-2",
                        Instant.parse("2026-06-25T09:00:02Z"),
                        "b".repeat(64)
                )
        ));

        String body = mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_SCORING_OCCURRENCE_CHANGED"))
                .andExpect(jsonPath("$.details[0]").value("reason:FRAUD_FEEDBACK_SCORING_OCCURRENCE_CHANGED"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(body).doesNotContain("event-1", "event-2", "a".repeat(64), "b".repeat(64), "sourceEventFingerprint");
        assertThat(savedRecords).isEmpty();
        verify(repository, never()).existsByTransactionId("txn-1");
        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postGenericConflictReturnsStableGenericReason() throws Exception {
        org.mockito.Mockito.doThrow(new ResponseStatusException(
                        org.springframework.http.HttpStatus.CONFLICT,
                        "SCORED_TRANSACTION_CONFLICT"
                ))
                .when(transactionRunner).runLocalCommit(any());

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.details[0]").value("reason:CONFLICT"));

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postTypedStaleFenceOutcomeKeepsTheExisting409Contract() throws Exception {
        org.mockito.Mockito.doThrow(new FeedbackOccurrenceFenceException(
                        FeedbackOccurrenceFenceException.Reason.OCCURRENCE_CHANGED
                ))
                .when(projectionWriter).fenceFeedbackOccurrence("txn-1", DEFAULT_OCCURRENCE);

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("Conflict"))
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_SCORING_OCCURRENCE_CHANGED"))
                .andExpect(jsonPath("$.details.length()").value(1))
                .andExpect(jsonPath("$.details[0]").value("reason:FRAUD_FEEDBACK_SCORING_OCCURRENCE_CHANGED"));

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postTypedFenceUnavailableOutcomeKeepsTheExisting503Contract() throws Exception {
        org.mockito.Mockito.doThrow(new FeedbackOccurrenceFenceException(
                        FeedbackOccurrenceFenceException.Reason.FENCE_UNAVAILABLE
                ))
                .when(projectionWriter).fenceFeedbackOccurrence("txn-1", DEFAULT_OCCURRENCE);

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("Service Unavailable"))
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_OCCURRENCE_FENCE_UNAVAILABLE"))
                .andExpect(jsonPath("$.details.length()").value(0));

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postUnknownCommitOutcomeReturnsOnlyTheAllowlisted503Reason() throws Exception {
        org.mockito.Mockito.doThrow(new ResponseStatusException(
                        org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,
                        "FRAUD_FEEDBACK_COMMIT_OUTCOME_UNKNOWN"
                ))
                .when(transactionRunner).runLocalCommit(any());

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("Service Unavailable"))
                .andExpect(jsonPath("$.details.length()").value(1))
                .andExpect(jsonPath("$.details[0]").value("reason:FRAUD_FEEDBACK_COMMIT_OUTCOME_UNKNOWN"));

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postGeneric503DoesNotReceiveAnUncertainCommitReason() throws Exception {
        org.mockito.Mockito.doThrow(new ResponseStatusException(
                        org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,
                        "FRAUD_FEEDBACK_MONGO_TRANSACTION_UNAVAILABLE"
                ))
                .when(transactionRunner).runLocalCommit(any());

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("Service Unavailable"))
                .andExpect(jsonPath("$.details.length()").value(0));
    }

    @Test
    void postMissingActorFailsClosedBeforeDuplicateLookupSaveOrOutbox() throws Exception {
        when(currentAnalystUser.get()).thenReturn(Optional.empty());

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_ACTOR_REQUIRED"));

        verify(repository, never()).existsByTransactionId("txn-1");
        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postOutboxPersistenceFailureReturns503WithoutManualCleanup() throws Exception {
        doThrow(new IllegalStateException("outbox unavailable"))
                .when(auditOutboxService).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_AUDIT_OUTBOX_UNAVAILABLE"));

        assertThat(savedRecords).hasSize(1);
        verify(repository, never()).deleteById(savedRecords.getFirst().getFeedbackId());
    }

    @Test
    void postDuplicateKeyRaceReturns409AndDoesNotCreateOutbox() throws Exception {
        when(repository.save(any(FraudFeedbackRecord.class))).thenThrow(new DuplicateKeyException("duplicate"));

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_ALREADY_RECORDED"));

        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postDecisionLabelMismatchReturns400BeforeSaveOrOutbox() throws Exception {
        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "analystDecision": "MARKED_FRAUD",
                                  "feedbackLabel": "CONFIRMED_LEGITIMATE",
                                  "decisionReasonCodes": ["CUSTOMER_CONFIRMED_FRAUD"],
                                  "scoringOccurrenceToken": "%s"
                                }
                                """.formatted(DEFAULT_OCCURRENCE_TOKEN)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("FRAUD_FEEDBACK_DECISION_LABEL_MISMATCH"));

        verify(repository, never()).save(any());
        verify(auditOutboxService, never()).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void postEngineIntelligenceSnapshotFailureStillPersistsFeedbackAndOutbox() throws Exception {
        when(engineIntelligenceReadService.readForOccurrence(eq("txn-1"), any()))
                .thenThrow(new EngineIntelligenceProjectionReadUnavailableException());

        mockMvc.perform(post("/api/v1/transactions/scored/txn-1/feedback")
                        .with(userWith(AnalystAuthority.FRAUD_FEEDBACK_WRITE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validRequest()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.engineIntelligenceStatus").value("UNAVAILABLE"));

        assertThat(savedRecords).hasSize(1);
        verify(auditOutboxService).createPendingAudit(any(), any(), any(), any(), any(), any(), any(), any());
    }

    private RequestPostProcessor userWith(String authority) {
        return authentication(new UsernamePasswordAuthenticationToken(
                "analyst-1",
                "n/a",
                List.of(new SimpleGrantedAuthority(authority))
        ));
    }

    private String validRequest() {
        return """
                {
                  "analystDecision": "MARKED_FRAUD",
                  "feedbackLabel": "CONFIRMED_FRAUD",
                  "decisionReasonCodes": ["CUSTOMER_CONFIRMED_FRAUD"],
                  "scoringOccurrenceToken": "%s"
                }
                """.formatted(DEFAULT_OCCURRENCE_TOKEN);
    }

    private String validRequestWithNotes() {
        return """
                {
                  "analystDecision": "MARKED_FRAUD",
                  "feedbackLabel": "CONFIRMED_FRAUD",
                  "decisionReasonCodes": ["CUSTOMER_CONFIRMED_FRAUD"],
                  "notes": "Customer confirmed fraud",
                  "scoringOccurrenceToken": "%s"
                }
                """.formatted(DEFAULT_OCCURRENCE_TOKEN);
    }

    private ScoredTransaction scoredTransaction() {
        return scoredTransaction(DEFAULT_OCCURRENCE);
    }

    private ScoredTransaction scoredTransaction(ScoringOccurrenceOwnership ownership) {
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
                com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED
        );
    }

    private EngineIntelligenceReadModel supportedV2EngineIntelligenceReadModel() {
        return EngineIntelligenceReadModelFixtures.rulesCriticalMlTimeoutReadModel("txn-1");
    }
}
