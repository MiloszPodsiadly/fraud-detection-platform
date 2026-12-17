package com.frauddetection.common.events.contract;

import tools.jackson.databind.ObjectMapper;

import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import org.junit.jupiter.api.Test;

import java.lang.reflect.RecordComponent;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TransactionScoredEventCompatibilityTest {

    @Test
    void currentTransactionScoredEventJsonWithoutEngineIntelligenceDeserializes() throws Exception {
        TransactionScoredEvent event = objectMapper().readValue(currentJson(), TransactionScoredEvent.class);

        assertThat(event.engineIntelligence()).isNull();
        assertThat(event.mlPredictionEvidence()).isNull();
        assertThat(event.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED);
        assertThat(event.analystRecommendation()).isNull();
    }

    @Test
    void newTransactionScoredEventJsonWithEngineIntelligenceDeserializes() throws Exception {
        TransactionScoredEvent event = objectMapper().readValue(newJson(""), TransactionScoredEvent.class);

        assertThat(event.engineIntelligence()).isNotNull();
        assertThat(event.engineIntelligence().engines()).hasSize(6);
    }

    @Test
    void engineIntelligenceMlModelIdentityRoundTripsAsAdditiveOptionalField() throws Exception {
        TransactionScoredEvent event = objectMapper().readValue(newJsonWithMlIdentity(), TransactionScoredEvent.class);

        assertThat(event.modelVersion()).isEqualTo("final-score-v2");
        assertThat(event.engineIntelligence().engines().get(1).modelIdentity().modelVersion())
                .isEqualTo("ml-shadow-2026-06-01");
        assertThat(objectMapper().writeValueAsString(event))
                .contains("\"modelIdentity\"")
                .contains("\"featureContractVersion\":\"2026-05-30.feature-contract.v1\"");
    }

    @Test
    void missingEngineIntelligenceIsAccepted() throws Exception {
        assertThat(objectMapper().readValue(currentJson(), TransactionScoredEvent.class).riskLevel()).isEqualTo(RiskLevel.HIGH);
    }

    @Test
    void nullEngineIntelligenceIsAccepted() throws Exception {
        assertThat(objectMapper().readValue(currentJson().replace(
                "\"alertRecommended\": true",
                "\"alertRecommended\": true, \"engineIntelligence\": null"
        ), TransactionScoredEvent.class).engineIntelligence()).isNull();
    }

    @Test
    void unknownFutureEngineIntelligenceFieldsAreRejected() {
        assertThatThrownBy(() -> objectMapper().readValue(
                newJson(", \"futureBoundedField\": \"not-accepted\""), TransactionScoredEvent.class))
                .isInstanceOf(Exception.class);
    }

    @Test
    void unknownTopLevelFutureFieldIsIgnored() throws Exception {
        TransactionScoredEvent event = objectMapper().readValue(
                newJson("").replace(
                        "\"eventId\": \"evt-1\",",
                        "\"eventId\": \"evt-1\", \"futureTopLevelField\": \"ignored\","
                ),
                TransactionScoredEvent.class
        );

        assertThat(event.eventId()).isEqualTo("evt-1");
        assertThat(event.riskLevel()).isEqualTo(RiskLevel.HIGH);
        assertThat(event.engineIntelligence()).isNotNull();
    }

    @Test
    void newTransactionScoredEventJsonWithAnalystRecommendationDeserializes() throws Exception {
        TransactionScoredEvent event = objectMapper().readValue(newJsonWithAnalystRecommendation(), TransactionScoredEvent.class);

        assertThat(event.analystRecommendation()).isNotNull();
        assertThat(event.analystRecommendation().status().name()).isEqualTo("AVAILABLE");
        assertThat(event.analystRecommendation().recommendation().name()).isEqualTo("RECOMMEND_REVIEW");
        assertThat(event.analystRecommendation().recommendationVersion()).isEqualTo("analyst-recommendation-v1");
        assertThat(event.analystRecommendation().generatedAt()).isEqualTo(Instant.parse("2026-06-19T10:00:00Z"));
        assertThat(event.analystRecommendation().nonDecisioning().notPaymentAuthorization()).isTrue();
        assertThat(event.analystRecommendation().nonDecisioning().notAutomaticDecisioning()).isTrue();
        assertThat(event.analystRecommendation().nonDecisioning().notCaseAction()).isTrue();
    }

    @Test
    void existingTransactionScoredEventFieldsRemainUnchanged() {
        assertThat(Arrays.stream(TransactionScoredEvent.class.getRecordComponents()).map(RecordComponent::getName))
                .containsSubsequence(
                        "eventId", "transactionId", "correlationId", "customerId", "accountId", "createdAt",
                        "transactionTimestamp", "transactionAmount", "merchantInfo", "deviceInfo", "locationInfo",
                        "customerContext", "fraudScore", "riskLevel", "scoringStrategy", "modelName", "modelVersion",
                        "inferenceTimestamp", "reasonCodes", "scoreDetails", "featureSnapshot", "alertRecommended",
                        "scoringEvidence", "engineIntelligence", "mlPredictionEvidence", "analystRecommendation"
                );
    }

    @Test
    void currentScoredEventSerializationWithoutEngineIntelligenceIncludesEvidenceOutcome() throws Exception {
        assertThat(objectMapper().writeValueAsString(currentEvent()))
                .contains("\"mlPredictionEvidenceOmissionReason\":\"DIAGNOSTIC_EMISSION_DISABLED\"")
                .doesNotContain("engineIntelligence", "\"mlPredictionEvidence\":", "analystRecommendation");
    }

    @Test
    void newEngineIntelligenceFieldIsOptional() {
        assertThat(currentEvent().engineIntelligence()).isNull();
    }

    @Test
    void newMlPredictionEvidenceFieldIsOptional() {
        assertThat(currentEvent().mlPredictionEvidence()).isNull();
    }

    @Test
    void newAnalystRecommendationFieldIsOptional() {
        assertThat(currentEvent().analystRecommendation()).isNull();
    }

    private TransactionScoredEvent currentEvent() {
        return new TransactionScoredEvent(
                "evt-1", "txn-1", "corr-1", "cust-1", "acct-1",
                Instant.parse("2026-06-01T06:00:00Z"), Instant.parse("2026-06-01T06:00:00Z"),
                null, null, null, null, null, 0.82d, RiskLevel.HIGH, "RULE_BASED", "rule-based-engine", "v2",
                Instant.parse("2026-06-01T06:00:01Z"), List.of("HIGH_VELOCITY"), Map.of(), Map.of(), true,
                List.of(), null, null, MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED, null
        );
    }

    private ObjectMapper objectMapper() {
        return tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();
    }

    private String currentJson() {
        return """
                {
                  "eventContractVersion": 2,
                  "eventId": "evt-1",
                  "transactionId": "txn-1",
                  "correlationId": "corr-1",
                  "customerId": "cust-1",
                  "accountId": "acct-1",
                  "createdAt": "2026-06-01T06:00:00Z",
                  "transactionTimestamp": "2026-06-01T06:00:00Z",
                  "fraudScore": 0.82,
                  "riskLevel": "HIGH",
                  "scoringStrategy": "RULE_BASED",
                  "modelName": "rule-based-engine",
                  "modelVersion": "v2",
                  "inferenceTimestamp": "2026-06-01T06:00:01Z",
                  "reasonCodes": ["HIGH_VELOCITY"],
                  "scoreDetails": {},
                  "featureSnapshot": {},
                  "alertRecommended": true,
                  "mlPredictionEvidenceOmissionReason": "DIAGNOSTIC_EMISSION_DISABLED"
                }
                """;
    }

    private String newJson(String futureField) {
        return currentJson().replace(
                "\"alertRecommended\": true,\n  \"mlPredictionEvidenceOmissionReason\": \"DIAGNOSTIC_EMISSION_DISABLED\"",
                """
                "alertRecommended": true,
                "engineIntelligence": {
                  "generatedAt": "2026-06-01T06:00:00Z",
                  "engines": [
                    {
                      "engineId": "rules.primary",
                      "engineType": "RULES",
                      "status": "AVAILABLE",
                      "riskLevel": "HIGH",
                      "scoreBucket": "HIGH",
                      "reasonCodes": ["HIGH_VELOCITY"]
                    },
                    {
                      "engineId": "ml.python.primary",
                      "engineType": "ML_MODEL",
                      "status": "TIMEOUT",
                      "scoreBucket": "UNAVAILABLE",
                      "reasonCodes": ["ML_MODEL_TIMEOUT"]
                    },
                    {"engineId":"velocity.primary","engineType":"VELOCITY","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]},
                    {"engineId":"device.primary","engineType":"DEVICE_RISK","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]},
                    {"engineId":"merchant.primary","engineType":"MERCHANT_RISK","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]},
                    {"engineId":"graph.primary","engineType":"GRAPH_RISK","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]}
                  ],
                  "comparison": {
                    "comparisonType": "RULES_VS_ML",
                    "comparedEngineIds": ["rules.primary", "ml.python.primary"],
                    "agreementStatus": "PARTIAL",
                    "riskMismatchStatus": "NOT_COMPARABLE",
                    "scoreDeltaBucket": "UNAVAILABLE"
                  },
                  "diagnosticSignals": [],
                  "warnings": []
                  %s
                },
                "mlPredictionEvidenceOmissionReason": "ML_ENGINE_UNAVAILABLE"
                """.formatted(futureField)
        );
    }

    private String newJsonWithAnalystRecommendation() {
        return currentJson().replace(
                "\"alertRecommended\": true,\n  \"mlPredictionEvidenceOmissionReason\": \"DIAGNOSTIC_EMISSION_DISABLED\"",
                """
                "alertRecommended": true,
                "analystRecommendation": {
                  "status": "AVAILABLE",
                  "recommendation": "RECOMMEND_REVIEW",
                  "recommendationVersion": "analyst-recommendation-v1",
                  "generatedAt": "2026-06-19T10:00:00Z",
                  "confidence": "MEDIUM",
                  "source": "RULES_RISK",
                  "reasonCodes": ["RULES_HIGH_RISK"],
                  "warnings": [],
                  "nonDecisioning": {
                    "notPaymentAuthorization": true,
                    "notAutomaticDecisioning": true,
                    "notCaseAction": true,
                    "notWorkflowAction": true,
                    "notModelPromotion": true,
                    "notThresholdRecommendation": true
                  }
                },
                "mlPredictionEvidenceOmissionReason": "DIAGNOSTIC_EMISSION_DISABLED"
                """
        );
    }

    private String newJsonWithMlIdentity() {
        return currentJson()
                .replace("\"modelVersion\": \"v2\"", "\"modelVersion\": \"final-score-v2\"")
                .replace(
                "\"alertRecommended\": true,\n  \"mlPredictionEvidenceOmissionReason\": \"DIAGNOSTIC_EMISSION_DISABLED\"",
                """
                "alertRecommended": true,
                "engineIntelligence": {
                  "generatedAt": "2026-06-01T06:00:00Z",
                  "engines": [
                    {
                      "engineId": "rules.primary",
                      "engineType": "RULES",
                      "status": "AVAILABLE",
                      "riskLevel": "HIGH",
                      "scoreBucket": "HIGH",
                      "reasonCodes": ["HIGH_VELOCITY"]
                    },
                    {
                      "engineId": "ml.python.primary",
                      "engineType": "ML_MODEL",
                      "status": "AVAILABLE",
                      "riskLevel": "HIGH",
                      "scoreBucket": "HIGH",
                      "reasonCodes": ["MODEL_HIGH_RISK"],
                      "modelIdentity": {
                        "modelName": "python-logistic-fraud-model",
                        "modelVersion": "ml-shadow-2026-06-01",
                        "featureContractVersion": "2026-05-30.feature-contract.v1"
                      }
                    },
                    {"engineId":"velocity.primary","engineType":"VELOCITY","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]},
                    {"engineId":"device.primary","engineType":"DEVICE_RISK","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]},
                    {"engineId":"merchant.primary","engineType":"MERCHANT_RISK","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]},
                    {"engineId":"graph.primary","engineType":"GRAPH_RISK","status":"SKIPPED","riskLevel":null,"scoreBucket":"UNAVAILABLE","reasonCodes":[]}
                  ],
                  "comparison": {
                    "comparisonType": "RULES_VS_ML",
                    "comparedEngineIds": ["rules.primary", "ml.python.primary"],
                    "agreementStatus": "AGREEMENT",
                    "riskMismatchStatus": "SAME_RISK_LEVEL",
                    "scoreDeltaBucket": "NONE"
                  },
                  "diagnosticSignals": [],
                  "warnings": []
                },
                "mlPredictionEvidenceOmissionReason": "PREDICTION_NOT_ACCEPTED"
                """
        );
    }
}
