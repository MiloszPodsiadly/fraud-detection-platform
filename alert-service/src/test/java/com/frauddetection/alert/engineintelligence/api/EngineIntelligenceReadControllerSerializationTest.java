package com.frauddetection.alert.engineintelligence.api;

import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceDiagnosticSignalProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceEngineProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjectionRepository;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceWarningProjection;
import com.frauddetection.alert.exception.AlertServiceExceptionHandler;
import com.frauddetection.alert.persistence.ScoredTransactionDocument;
import com.frauddetection.alert.persistence.ScoredTransactionRepository;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.security.autoconfigure.SecurityAutoConfiguration;
import org.springframework.boot.security.autoconfigure.web.servlet.SecurityFilterAutoConfiguration;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(
        controllers = EngineIntelligenceReadController.class,
        excludeAutoConfiguration = {
                SecurityAutoConfiguration.class,
                SecurityFilterAutoConfiguration.class,
                UserDetailsServiceAutoConfiguration.class
        }
)
@AutoConfigureMockMvc(addFilters = false)
@Import({
        AlertServiceExceptionHandler.class,
        EngineIntelligenceReadService.class,
        EngineIntelligenceReadModelMapper.class
})
class EngineIntelligenceReadControllerSerializationTest {

    private static final Instant GENERATED_AT = Instant.parse("2026-06-02T13:00:00Z");
    private static final String SOURCE_EVENT_FINGERPRINT = "a".repeat(64);

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockitoBean
    private ScoredTransactionRepository scoredTransactionRepository;

    @MockitoBean
    private EngineIntelligenceProjectionRepository projectionRepository;

    @Test
    void apiReturnsFullBoundedEngineIntelligenceWithoutRawInternalOrDecisioningFields() throws Exception {
        when(scoredTransactionRepository.findById("txn-full"))
                .thenReturn(Optional.of(authoritativeOccurrence("txn-full", "event-full")));
        when(projectionRepository.findById("txn-full")).thenReturn(Optional.of(fullProjection()));

        String response = mockMvc.perform(get("/api/v1/transactions/scored/txn-full/engine-intelligence"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.transactionId").value("txn-full"))
                .andExpect(jsonPath("$.contractVersion").doesNotExist())
                .andExpect(jsonPath("$.comparison.agreementStatus").value("PARTIAL"))
                .andExpect(jsonPath("$.comparison.riskMismatchStatus").value("NOT_COMPARABLE"))
                .andExpect(jsonPath("$.comparison.scoreDeltaBucket").value("UNAVAILABLE"))
                .andExpect(jsonPath("$.engines.length()").value(6))
                .andExpect(jsonPath("$.engines[0].engineId").value("rules.primary"))
                .andExpect(jsonPath("$.engines[1].engineId").value("ml.python.primary"))
                .andExpect(jsonPath("$.engines[2].engineId").value("velocity.primary"))
                .andExpect(jsonPath("$.engines[3].engineId").value("device.primary"))
                .andExpect(jsonPath("$.engines[4].engineId").value("merchant.primary"))
                .andExpect(jsonPath("$.engines[5].engineId").value("graph.primary"))
                .andExpect(jsonPath("$.diagnosticSignals.length()").value(2))
                .andExpect(jsonPath("$.warnings.length()").value(2))
                .andExpect(jsonPath("$.engines[1].status").value("TIMEOUT"))
                .andExpect(jsonPath("$.engines[1].riskLevel").doesNotExist())
                .andExpect(jsonPath("$.engines[2].status").value("SKIPPED"))
                .andExpect(jsonPath("$.engines[2].riskLevel").doesNotExist())
                .andExpect(jsonPath("$.engines[2].reasonCodes").isEmpty())
                .andExpect(jsonPath("$.diagnosticSignals[1].signalCategory").value("OPERATIONAL_SIGNAL"))
                .andExpect(jsonPath("$.diagnosticSignals[1].riskLevel").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(response).doesNotContain(
                "rawEvidence", "rawContribution", "featureSnapshot", "featureVector", "rawPayload", "payload",
                "endpoint", "token", "secret", "stacktrace", "exceptionMessage", "internalAggregation",
                "FraudEngineAggregationResult", "NormalizedFraudEngineResult", "ScoringContext", "rawMlResponse",
                "_id", "createdAt", "updatedAt", "EngineIntelligenceProjection", "finalDecision",
                "recommendedAction", "approve", "decline", "block", "winningEngine", "platformRiskScore",
                "paymentAuthorization"
        );
        assertJsonMatchesSharedFixture("dedicated_read_model_full_response.json", response);
    }

    @Test
    void apiReturnsExactNotProjectedReadModelEnvelope() throws Exception {
        when(scoredTransactionRepository.findById("txn-old"))
                .thenReturn(Optional.of(authoritativeOccurrence("txn-old", "event-old")));
        when(projectionRepository.findById("txn-old")).thenReturn(Optional.empty());

        String response = mockMvc.perform(get("/api/v1/transactions/scored/txn-old/engine-intelligence"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transactionId").value("txn-old"))
                .andExpect(jsonPath("$.available").value(false))
                .andExpect(jsonPath("$.reason").value("NOT_PROJECTED"))
                .andExpect(jsonPath("$.generatedAt").doesNotExist())
                .andExpect(jsonPath("$.status").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertJsonMatchesSharedFixture("dedicated_read_model_not_projected_response.json", response);
    }

    @Test
    void apiSerializesFallbackUsedWithItsOperationalSignalOnTheDedicatedBoundary() throws Exception {
        when(scoredTransactionRepository.findById("txn-fallback"))
                .thenReturn(Optional.of(authoritativeOccurrence("txn-fallback", "event-fallback")));
        when(projectionRepository.findById("txn-fallback")).thenReturn(Optional.of(fallbackProjection()));

        String response = mockMvc.perform(get("/api/v1/transactions/scored/txn-fallback/engine-intelligence"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.status").doesNotExist())
                .andExpect(jsonPath("$.engines[1].status").value("FALLBACK_USED"))
                .andExpect(jsonPath("$.engines[1].riskLevel").doesNotExist())
                .andExpect(jsonPath("$.diagnosticSignals[1].engineStatus").value("FALLBACK_USED"))
                .andExpect(jsonPath("$.diagnosticSignals[1].signalCategory").value("OPERATIONAL_SIGNAL"))
                .andExpect(jsonPath("$.diagnosticSignals[1].riskLevel").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertJsonMatchesSharedFixture("dedicated_read_model_fallback_response.json", response);
    }

    @Test
    void apiSerializesCanonicalNanosecondGeneratedAtWithoutPrecisionLoss() throws Exception {
        Instant generatedAt = Instant.parse("2026-12-17T20:20:00.123456789Z");
        when(scoredTransactionRepository.findById("txn-full"))
                .thenReturn(Optional.of(authoritativeOccurrence("txn-full", "event-full", generatedAt)));
        when(projectionRepository.findById("txn-full"))
                .thenReturn(Optional.of(fullProjection(generatedAt)));

        String response = mockMvc.perform(get("/api/v1/transactions/scored/txn-full/engine-intelligence"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.generatedAt").value("2026-12-17T20:20:00.123456789Z"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(response).contains("\"generatedAt\":\"2026-12-17T20:20:00.123456789Z\"");
    }

    @Test
    void apiReturnsCandidateDiagnosticsWithoutInternalEvidence() throws Exception {
        when(scoredTransactionRepository.findById("txn-expanded"))
                .thenReturn(Optional.of(authoritativeOccurrence("txn-expanded", "event-expanded")));
        when(projectionRepository.findById("txn-expanded")).thenReturn(Optional.of(candidateProjection()));

        String response = mockMvc.perform(get("/api/v1/transactions/scored/txn-expanded/engine-intelligence"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.contractVersion").doesNotExist())
                .andExpect(jsonPath("$.engines.length()").value(6))
                .andExpect(jsonPath("$.engines[4].engineId").value("merchant.primary"))
                .andExpect(jsonPath("$.engines[4].status").value("DEGRADED"))
                .andExpect(jsonPath("$.engines[4].riskLevel").doesNotExist())
                .andExpect(jsonPath("$.engines[4].scoreBucket").value("UNAVAILABLE"))
                .andExpect(jsonPath("$.engines[4].modelIdentity").doesNotExist())
                .andExpect(jsonPath("$.engines[5].engineId").value("graph.primary"))
                .andExpect(jsonPath("$.engines[5].riskLevel").doesNotExist())
                .andExpect(jsonPath("$.diagnosticSignals[0].signalCategory").value("DIAGNOSTIC_SIGNAL"))
                .andExpect(jsonPath("$.diagnosticSignals[0].riskLevel").doesNotExist())
                .andExpect(jsonPath("$.diagnosticSignals[0].scoreBucket").value("UNAVAILABLE"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(response).doesNotContain(
                "customerId", "merchantId", "deviceId", "graphWitness", "sourceEvidence", "rawEvidence",
                "authorityResponse", "tenantId", "featureSnapshot", "featureVector", "rawPayload",
                "winningEngine", "finalDecision", "recommendedAction", "platformRiskScore"
        );
    }

    @Test
    void corruptedProjectionFailureReturnsStableUnavailableResponseWithoutRawValue() throws Exception {
        when(scoredTransactionRepository.findById("txn-corrupted"))
                .thenReturn(Optional.of(authoritativeOccurrence("txn-corrupted", "event-corrupted")));
        when(projectionRepository.findById("txn-corrupted")).thenReturn(Optional.of(corruptedProjection()));

        String response = mockMvc.perform(get("/api/v1/transactions/scored/txn-corrupted/engine-intelligence"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.message").value("Engine intelligence projection is temporarily unavailable."))
                .andExpect(jsonPath("$.details[0]")
                        .value("reason:ENGINE_INTELLIGENCE_PROJECTION_STORE_UNAVAILABLE"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(response).doesNotContain("rawEvidence", "txn-corrupted");
    }

    private EngineIntelligenceProjection fullProjection() {
        return fullProjection(GENERATED_AT);
    }

    private EngineIntelligenceProjection fullProjection(Instant generatedAt) {
        return new EngineIntelligenceProjection(
                "txn-full",
                new ScoringOccurrenceOwnership("event-full", generatedAt, SOURCE_EVENT_FINGERPRINT),
                generatedAt,
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                EngineIntelligenceAgreementStatus.PARTIAL,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                List.of(
                        new EngineIntelligenceEngineProjection(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        new EngineIntelligenceEngineProjection(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.TIMEOUT,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("ML_MODEL_TIMEOUT")
                        ),
                        skippedEngine("velocity.primary", FraudEngineType.VELOCITY),
                        skippedEngine("device.primary", FraudEngineType.DEVICE_RISK),
                        skippedEngine("merchant.primary", FraudEngineType.MERCHANT_RISK),
                        skippedEngine("graph.primary", FraudEngineType.GRAPH_RISK)
                ),
                List.of(
                        new EngineIntelligenceDiagnosticSignalProjection(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                "HIGH_VELOCITY"
                        ),
                        new EngineIntelligenceDiagnosticSignalProjection(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.TIMEOUT,
                                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                "ML_MODEL_TIMEOUT"
                        )
                ),
                List.of(
                        new EngineIntelligenceWarningProjection(EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED, 1),
                        new EngineIntelligenceWarningProjection(EngineIntelligenceWarningCode.REASON_CODE_LIMIT_APPLIED, 1)
                ),
                generatedAt,
                generatedAt
        );
    }

    private EngineIntelligenceProjection fallbackProjection() {
        return new EngineIntelligenceProjection(
                "txn-fallback",
                new ScoringOccurrenceOwnership("event-fallback", GENERATED_AT, SOURCE_EVENT_FINGERPRINT),
                GENERATED_AT,
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                EngineIntelligenceAgreementStatus.PARTIAL,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                List.of(
                        new EngineIntelligenceEngineProjection(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        new EngineIntelligenceEngineProjection(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.FALLBACK_USED,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("ML_MODEL_UNAVAILABLE")
                        ),
                        skippedEngine("velocity.primary", FraudEngineType.VELOCITY),
                        skippedEngine("device.primary", FraudEngineType.DEVICE_RISK),
                        skippedEngine("merchant.primary", FraudEngineType.MERCHANT_RISK),
                        skippedEngine("graph.primary", FraudEngineType.GRAPH_RISK)
                ),
                List.of(
                        new EngineIntelligenceDiagnosticSignalProjection(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                "HIGH_VELOCITY"
                        ),
                        new EngineIntelligenceDiagnosticSignalProjection(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.FALLBACK_USED,
                                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                "ML_MODEL_UNAVAILABLE"
                        )
                ),
                List.of(),
                GENERATED_AT,
                GENERATED_AT
        );
    }

    private EngineIntelligenceProjection corruptedProjection() {
        return new EngineIntelligenceProjection(
                "txn-corrupted",
                new ScoringOccurrenceOwnership("event-corrupted", GENERATED_AT, SOURCE_EVENT_FINGERPRINT),
                GENERATED_AT,
                null,
                null,
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                List.of(new EngineIntelligenceEngineProjection(
                        "rules.primary",
                        FraudEngineType.RULES,
                        FraudEngineStatus.AVAILABLE,
                        RiskLevel.HIGH,
                        EngineIntelligenceScoreBucket.HIGH,
                        List.of("rawEvidence")
                )),
                List.of(),
                List.of(),
                GENERATED_AT,
                GENERATED_AT
        );
    }

    private EngineIntelligenceProjection candidateProjection() {
        return new EngineIntelligenceProjection(
                "txn-expanded",
                new ScoringOccurrenceOwnership("event-expanded", GENERATED_AT, SOURCE_EVENT_FINGERPRINT),
                GENERATED_AT,
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                EngineIntelligenceAgreementStatus.DISAGREEMENT,
                EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                EngineIntelligenceScoreDeltaBucket.LARGE,
                List.of(
                        new EngineIntelligenceEngineProjection("rules.primary", FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE, RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")),
                        new EngineIntelligenceEngineProjection("ml.python.primary", FraudEngineType.ML_MODEL,
                                FraudEngineStatus.AVAILABLE, RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW,
                                List.of("LOW_MODEL_RISK"),
                                new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2")),
                        new EngineIntelligenceEngineProjection("velocity.primary", FraudEngineType.VELOCITY,
                                FraudEngineStatus.AVAILABLE, RiskLevel.MEDIUM, EngineIntelligenceScoreBucket.MEDIUM,
                                List.of("RAPID_PLN_20K_BURST")),
                        new EngineIntelligenceEngineProjection("device.primary", FraudEngineType.DEVICE_RISK,
                                FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of()),
                        new EngineIntelligenceEngineProjection("merchant.primary", FraudEngineType.MERCHANT_RISK,
                                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("MERCHANT_SCORE_NOT_CALIBRATED", "MERCHANT_FIRST_OBSERVED_IN_WINDOW")),
                        new EngineIntelligenceEngineProjection("graph.primary", FraudEngineType.GRAPH_RISK,
                                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("GRAPH_SIGNAL_NOT_CALIBRATED", "GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED"))
                ),
                List.of(
                        new EngineIntelligenceDiagnosticSignalProjection("merchant.primary", FraudEngineType.MERCHANT_RISK,
                                FraudEngineStatus.DEGRADED, EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, "MERCHANT_SCORE_NOT_CALIBRATED"),
                        new EngineIntelligenceDiagnosticSignalProjection("graph.primary", FraudEngineType.GRAPH_RISK,
                                FraudEngineStatus.DEGRADED, EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, "GRAPH_SIGNAL_NOT_CALIBRATED")
                ),
                List.of(),
                GENERATED_AT,
                GENERATED_AT
        );
    }

    private EngineIntelligenceEngineProjection skippedEngine(String engineId, FraudEngineType engineType) {
        return new EngineIntelligenceEngineProjection(
                engineId,
                engineType,
                FraudEngineStatus.SKIPPED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of()
        );
    }

    private ScoredTransactionDocument authoritativeOccurrence(String transactionId, String sourceEventId) {
        return authoritativeOccurrence(transactionId, sourceEventId, GENERATED_AT);
    }

    private ScoredTransactionDocument authoritativeOccurrence(String transactionId, String sourceEventId, Instant generatedAt) {
        ScoredTransactionDocument document = new ScoredTransactionDocument();
        document.setTransactionId(transactionId);
        document.setSourceEventId(sourceEventId);
        document.setSourceEventCreatedAt(generatedAt.toString());
        document.setSourceEventCreatedAtEpochSecond(generatedAt.getEpochSecond());
        document.setSourceEventCreatedAtNano(generatedAt.getNano());
        document.setSourceEventFingerprint(SOURCE_EVENT_FINGERPRINT);
        return document;
    }

    private void assertJsonMatchesSharedFixture(String fixtureName, String response) throws Exception {
        Path fixturePath = Path.of("../common-events/src/test/resources/fixtures/engine-intelligence", fixtureName);
        JsonNode actual = objectMapper.readTree(response);
        JsonNode expected = objectMapper.readTree(Files.readString(fixturePath));
        assertThat(actual).isEqualTo(expected);
    }
}
