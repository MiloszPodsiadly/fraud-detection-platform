package com.frauddetection.alert.engineintelligence.dataset;

import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceDiagnosticSignalProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceEngineProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjectionRepository;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceWarningProjection;
import com.frauddetection.alert.engineintelligence.feedback.EngineIntelligenceFeedbackAccuracyAssessment;
import com.frauddetection.alert.engineintelligence.feedback.EngineIntelligenceFeedbackDocument;
import com.frauddetection.alert.engineintelligence.feedback.EngineIntelligenceFeedbackType;
import com.frauddetection.alert.engineintelligence.feedback.EngineIntelligenceFeedbackUsefulness;
import com.frauddetection.alert.persistence.AlertDocument;
import com.frauddetection.alert.persistence.AlertRepository;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.AnalystDecision;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceReasonCodePolicy;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import org.junit.jupiter.api.Test;
import org.springframework.data.mapping.MappingException;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class EngineIntelligenceFeedbackDatasetExportServiceTest {

    private static final Instant FROM = Instant.parse("2026-06-01T00:00:00Z");
    private static final Instant TO = Instant.parse("2026-06-30T00:00:00Z");
    private static final Instant EXPORTED_AT = Instant.parse("2026-06-30T12:00:00Z");

    @Test
    void rejectsNullDateRange() {
        assertThatThrownBy(() -> new EngineIntelligenceFeedbackDatasetExportRequest(null, TO, 10))
                .isInstanceOf(NullPointerException.class);
    }

    @Test
    void rejectsReversedDateRange() {
        assertThatThrownBy(() -> new EngineIntelligenceFeedbackDatasetExportRequest(TO, FROM, 10))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void rejectsDateRangeOver31Days() {
        assertThatThrownBy(() -> new EngineIntelligenceFeedbackDatasetExportRequest(
                FROM,
                FROM.plusSeconds(32L * 24L * 60L * 60L),
                10
        )).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void rejectsMaxRecordsBelowOne() {
        assertThatThrownBy(() -> new EngineIntelligenceFeedbackDatasetExportRequest(FROM, TO, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void rejectsMaxRecordsAbove500() {
        assertThatThrownBy(() -> new EngineIntelligenceFeedbackDatasetExportRequest(FROM, TO, 501))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void nullExportRequestRejected() {
        assertThatThrownBy(() -> service(defaultFeedbacks()).export(null))
                .isInstanceOf(NullPointerException.class)
                .hasMessage("request is required");
    }

    @Test
    void failedExportCannotContainRecords() {
        assertThatThrownBy(() -> failedResult(0, 1, false, List.of(record())))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("failed export must not contain records");
    }

    @Test
    void failedExportCannotHaveRecordsReturned() {
        assertThatThrownBy(() -> failedResult(0, 1, false, List.of()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("failed export must not return records");
    }

    @Test
    void failedExportCannotBeTruncated() {
        assertThatThrownBy(() -> failedResult(0, 0, true, List.of()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("failed export must not be marked truncated");
    }

    @Test
    void failedExportCannotReportSuccessfulRawRows() {
        assertThatThrownBy(() -> failedResult(1, 0, false, List.of()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("failed export must not report successful raw rows");
    }

    @Test
    void emptyExportIsValid() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of());

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.records()).isEmpty();
        assertThat(result.failed()).isFalse();
    }

    @Test
    void exportResultIncludesRawRowsRead() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithOneRecord();

        assertThat(result.rawRowsRead()).isEqualTo(1);
    }

    @Test
    void exportResultIncludesRecordsReturned() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithOneRecord();

        assertThat(result.recordsReturned()).isEqualTo(1);
    }

    @Test
    void metadataReportsRawRowsReadAndRecordsReturned() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithOneRecord();

        assertThat(result.rawRowsRead()).isEqualTo(1);
        assertThat(result.recordsReturned()).isEqualTo(1);
    }

    @Test
    void exportResultIncludesTruncatedFlag() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 1)).thenReturn(List.of(
                feedback("feedback-1", "txn-1", FROM.plusSeconds(20)),
                feedback("feedback-2", "txn-2", FROM.plusSeconds(10))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(1));

        assertThat(result.truncated()).isTrue();
    }

    @Test
    void truncatedTrueWhenMoreRawRowsExistThanMaxRecords() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 1)).thenReturn(List.of(
                feedback("feedback-1", "txn-a", FROM.plusSeconds(20)),
                feedback("feedback-2", "txn-b", FROM.plusSeconds(10))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(1));

        assertThat(result.truncated()).isTrue();
    }

    @Test
    void truncatedFalseWhenRawRowsEqualMaxRecords() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 2)).thenReturn(List.of(
                feedback("feedback-1", "txn-a", FROM.plusSeconds(20)),
                feedback("feedback-2", "txn-b", FROM.plusSeconds(10))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(2));

        assertThat(result.truncated()).isFalse();
        assertThat(result.rawRowsRead()).isEqualTo(2);
    }

    @Test
    void exportResultIncludesTimeBasis() {
        assertThat(exportWithOneRecord().timeBasis())
                .isEqualTo(EngineIntelligenceFeedbackDatasetTimeBasis.FEEDBACK_SUBMITTED_AT);
    }

    @Test
    void exportResultIncludesDeduplicationPolicy() {
        assertThat(exportWithOneRecord().deduplicationPolicy())
                .isEqualTo(EngineIntelligenceFeedbackDatasetDeduplicationPolicy.TRANSACTION_REFERENCE_NEWEST_SUBMITTED_AT_FEEDBACK_ID_ASC);
    }

    @Test
    void truncatedExportDoesNotLookComplete() {
        EngineIntelligenceFeedbackDatasetExportResult result = new EngineIntelligenceFeedbackDatasetExportResult(
                FROM,
                TO,
                EXPORTED_AT,
                1,
                2,
                0,
                true,
                EngineIntelligenceFeedbackDatasetTimeBasis.FEEDBACK_SUBMITTED_AT,
                EngineIntelligenceFeedbackDatasetDeduplicationPolicy.TRANSACTION_REFERENCE_NEWEST_SUBMITTED_AT_FEEDBACK_ID_ASC,
                null,
                List.of()
        );

        assertThat(result.truncated()).isTrue();
    }

    @Test
    void exportOrderIsDeterministic() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-a", "txn-a", FROM.plusSeconds(20)),
                feedback("feedback-b", "txn-b", FROM.plusSeconds(10))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.records()).extracting(EngineIntelligenceFeedbackDatasetRecord::evaluationRecordId)
                .containsExactly(
                        EngineIntelligenceFeedbackDatasetSafety.evaluationRecordId("feedback-a"),
                        EngineIntelligenceFeedbackDatasetSafety.evaluationRecordId("feedback-b")
                );
    }

    @Test
    void dedupUsesNewestSubmittedAt() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-new", "txn-same", FROM.plusSeconds(20)),
                feedback("feedback-old", "txn-same", FROM.plusSeconds(10))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.records()).singleElement()
                .extracting(EngineIntelligenceFeedbackDatasetRecord::evaluationRecordId)
                .isEqualTo(EngineIntelligenceFeedbackDatasetSafety.evaluationRecordId("feedback-new"));
    }

    @Test
    void newestSubmittedAtFeedbackWinsForSameTransactionReference() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-new", "txn-same", FROM.plusSeconds(20)),
                feedback("feedback-old", "txn-same", FROM.plusSeconds(10))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.records()).singleElement()
                .extracting(EngineIntelligenceFeedbackDatasetRecord::evaluationRecordId)
                .isEqualTo(EngineIntelligenceFeedbackDatasetSafety.evaluationRecordId("feedback-new"));
    }

    @Test
    void feedbackIdTieBreakIsStable() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-a", "txn-same", FROM.plusSeconds(20)),
                feedback("feedback-b", "txn-same", FROM.plusSeconds(20))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.records()).singleElement()
                .extracting(EngineIntelligenceFeedbackDatasetRecord::evaluationRecordId)
                .isEqualTo(EngineIntelligenceFeedbackDatasetSafety.evaluationRecordId("feedback-a"));
    }

    @Test
    void feedbackIdAscIsTieBreakerForSameSubmittedAt() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-a", "txn-same", FROM.plusSeconds(20)),
                feedback("feedback-b", "txn-same", FROM.plusSeconds(20))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.records()).singleElement()
                .extracting(EngineIntelligenceFeedbackDatasetRecord::evaluationRecordId)
                .isEqualTo(EngineIntelligenceFeedbackDatasetSafety.evaluationRecordId("feedback-a"));
    }

    @Test
    void deduplicationPolicyMatchesRepositorySort() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithOneRecord();

        assertThat(result.deduplicationPolicy())
                .isEqualTo(EngineIntelligenceFeedbackDatasetDeduplicationPolicy.TRANSACTION_REFERENCE_NEWEST_SUBMITTED_AT_FEEDBACK_ID_ASC);
    }

    @Test
    void filterSortPaginationDedupUseSameTimeBasis() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithOneRecord();

        assertThat(result.timeBasis()).isEqualTo(EngineIntelligenceFeedbackDatasetTimeBasis.FEEDBACK_SUBMITTED_AT);
        assertThat(result.deduplicationPolicy().name()).contains("SUBMITTED_AT");
    }

    @Test
    void unavailableMlScoreRemainsUnavailableNotZero() {
        EngineIntelligenceFeedbackDatasetRecord record = exportWithProjection(projectionWithRulesOnly()).records().getFirst();

        assertThat(record.mlScoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void missingMlRiskIsNullNotLow() {
        EngineIntelligenceFeedbackDatasetRecord record = exportWithProjection(projectionWithRulesOnly()).records().getFirst();

        assertThat(record.mlRiskLevel()).isNull();
    }

    @Test
    void unavailableRulesScoreRemainsUnavailableNotZero() {
        EngineIntelligenceFeedbackDatasetRecord record = exportWithProjection(projectionWithMlOnly()).records().getFirst();

        assertThat(record.rulesScoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void missingRulesRiskIsNullNotLow() {
        EngineIntelligenceFeedbackDatasetRecord record = exportWithProjection(projectionWithMlOnly()).records().getFirst();

        assertThat(record.rulesRiskLevel()).isNull();
    }

    @Test
    void missingProjectionIsExplicit() {
        EngineIntelligenceFeedbackDatasetRecord record = exportWithProjection(null).records().getFirst();

        assertThat(record.projectionStatus()).isEqualTo(EngineIntelligenceFeedbackDatasetProjectionStatus.MISSING);
    }

    @Test
    void oldTransactionWithoutEngineIntelligenceDoesNotCrash() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(null);

        assertThat(result.failed()).isFalse();
        assertThat(result.records()).hasSize(1);
    }

    @Test
    void missingAlertDecisionMapsToNonTraining() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithDecision(null);

        assertThat(result.records().getFirst().evaluationLabel())
                .isEqualTo(EngineIntelligenceFeedbackDatasetLabel.NOT_EVALUATION_ELIGIBLE);
    }

    @Test
    void canonicalProjectionIsAccepted() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(projectionWithBothEngines());

        assertThat(result.failed()).isFalse();
        assertThat(result.records().getFirst().projectionStatus())
                .isEqualTo(EngineIntelligenceFeedbackDatasetProjectionStatus.AVAILABLE);
    }

    @Test
    void canonicalProjectionWithDeviceStatusIsAcceptedWithoutRiskInference() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(deviceProjection());

        assertThat(result.failed()).as("failureReason=%s", result.failureReason()).isFalse();
        assertThat(result.records().getFirst().deviceEngineStatus()).isEqualTo(FraudEngineStatus.DEGRADED);
        assertThat(result.records().getFirst().deviceScoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
        assertThat(result.records().getFirst().deviceRiskLevel()).isNull();
    }

    @Test
    void acceptsEveryCanonicalDeviceReasonCodeForDeviceEngineAndSignal() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);

        for (String reasonCode : EngineIntelligenceReasonCodePolicy.deviceReasonCodes()) {
            EngineIntelligenceFeedbackDatasetRecord record = mapper.map(
                    feedback, alert, deviceProjection(reasonCode));

            assertThat(record.reasonCodes()).as("device engine reason code %s", reasonCode).contains(reasonCode);
            assertThat(record.diagnosticSignals()).as("device signal reason code %s", reasonCode).contains(reasonCode);
        }
    }

    @Test
    void rejectsEveryDeviceOwnedReasonCodeForNonDeviceEnginesAndSignals() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);

        for (String reasonCode : EngineIntelligenceReasonCodePolicy.deviceReasonCodes()) {
            for (String engineId : FraudEngineIdentityContract.engineOrder()) {
                if (FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId)) {
                    continue;
                }
                FraudEngineType engineType = FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow();
                if (engineType == FraudEngineType.MERCHANT_RISK || engineType == FraudEngineType.GRAPH_RISK) {
                    // Candidate engines have a separate observation lifecycle and are covered by
                    // their dedicated ownership cases below; don't build an invalid AVAILABLE baseline here.
                    continue;
                }
                String ownedReasonCode = validReasonCodeFor(engineType);

                assertCorruptedProjection(
                        mapper,
                        feedback,
                        alert,
                projection("txn-1", engineProfileWithReasonCodes(engineId, List.of(reasonCode)))
                );

                EngineIntelligenceDiagnosticSignalProjection invalidSignal = new EngineIntelligenceDiagnosticSignalProjection(
                        engineId,
                        engineType,
                        FraudEngineStatus.AVAILABLE,
                        EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                        RiskLevel.HIGH,
                        EngineIntelligenceScoreBucket.HIGH,
                        reasonCode
                );
                EngineIntelligenceProjection invalidSignalProjection = projectionWithSignals(
                        engineProfileWithReasonCodes(engineId, List.of(ownedReasonCode)),
                        List.of(invalidSignal)
                );
                assertCorruptedProjection(mapper, feedback, alert, invalidSignalProjection);
            }
        }
    }

    @Test
    void retainsRulesMlVelocityAndSharedOrchestratorReasonCodes() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);
        List<EngineIntelligenceEngineProjection> engines = List.of(
                engine(FraudEngineType.RULES, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        List.of("HIGH_RISK_FLAGS_PRESENT")),
                engine(FraudEngineType.ML_MODEL, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        List.of("ML_MODEL_SIGNAL")),
                engine(FraudEngineType.VELOCITY, FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                        List.of("VELOCITY_FEATURES_UNAVAILABLE")),
                skippedEngine(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID),
                skippedEngine(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID),
                skippedEngine(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID)
        );
        List<EngineIntelligenceDiagnosticSignalProjection> signals = List.of(
                diagnosticSignal(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        FraudEngineType.RULES, "HIGH_RISK_FLAGS_PRESENT"),
                diagnosticSignal(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        FraudEngineType.ML_MODEL, "ML_MODEL_SIGNAL"),
                diagnosticSignal(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                        FraudEngineType.VELOCITY, "VELOCITY_FEATURES_UNAVAILABLE")
        );
        EngineIntelligenceFeedbackDatasetRecord record = mapper.map(
                feedback, alert, projectionWithSignals(engines, signals));

        assertThat(record.reasonCodes()).contains("HIGH_RISK_FLAGS_PRESENT", "ML_MODEL_SIGNAL",
                "VELOCITY_FEATURES_UNAVAILABLE");
        assertThat(record.diagnosticSignals()).contains("HIGH_RISK_FLAGS_PRESENT", "ML_MODEL_SIGNAL",
                "VELOCITY_FEATURES_UNAVAILABLE");

        for (String engineId : FraudEngineIdentityContract.engineOrder()) {
            if (FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID.equals(engineId)
                    || FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID.equals(engineId)) {
                continue;
            }
            FraudEngineType engineType = FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow();
            for (String sharedReasonCode : EngineIntelligenceReasonCodePolicy.sharedOrchestratorReasonCodes()) {
                List<EngineIntelligenceEngineProjection> sharedEngineProfile = engineProfileWithReasonCodes(
                        engineId, List.of(sharedReasonCode));
                EngineIntelligenceDiagnosticSignalProjection sharedSignal = diagnosticSignalForEngine(
                        engineId, engineType, sharedReasonCode);
                EngineIntelligenceFeedbackDatasetRecord sharedRecord = mapper.map(
                        feedback,
                        alert,
                        projectionWithSignals(sharedEngineProfile, List.of(sharedSignal))
                );

                assertThat(sharedRecord.reasonCodes()).contains(sharedReasonCode);
                assertThat(sharedRecord.diagnosticSignals()).contains(sharedReasonCode);
            }
        }
    }

    @Test
    void rejectsUnknownOrMismatchedEngineIdentityForCodesAndSignals() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);

        assertCorruptedProjection(mapper, feedback, alert, projection("txn-1", List.of(
                engine(FraudEngineType.ML_MODEL, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        List.of("ML_MODEL_SIGNAL")),
                engine(FraudEngineType.ML_MODEL, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        List.of("ML_MODEL_SIGNAL"))
        )));
        assertCorruptedProjection(mapper, feedback, alert, projection("txn-1", List.of(
                engine(FraudEngineType.RULES, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        List.of("HIGH_RISK_FLAGS_PRESENT")),
                engine(FraudEngineType.ML_MODEL, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        List.of("ML_MODEL_SIGNAL")),
                engine(FraudEngineType.RULES, "unknown.engine", List.of("HIGH_RISK_FLAGS_PRESENT"))
        )));

        EngineIntelligenceProjection mismatchedSignal = projectionWithSignals(
                engineProfileWithReasonCodes(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        List.of("HIGH_RISK_FLAGS_PRESENT")),
                List.of(diagnosticSignal(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        FraudEngineType.ML_MODEL, "ML_MODEL_SIGNAL"))
        );
        assertCorruptedProjection(mapper, feedback, alert, mismatchedSignal);

        EngineIntelligenceProjection unknownSignal = projectionWithSignals(
                engineProfileWithReasonCodes(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        List.of("HIGH_RISK_FLAGS_PRESENT")),
                List.of(diagnosticSignal("unknown.engine", FraudEngineType.RULES, "HIGH_RISK_FLAGS_PRESENT"))
        );
        assertCorruptedProjection(mapper, feedback, alert, unknownSignal);
    }

    @Test
    void exportsTenElevenAndTwentyReasonCodeOccurrencesWithEngineIdentityAndOrder() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);

        assertReasonCodeProfile(mapper, feedback, alert, reasonCodeProfile(2, false), 10);
        assertReasonCodeProfile(mapper, feedback, alert, reasonCodeProfile(3, true), 11);
        EngineIntelligenceProjection fourEngineProjection = projectionWithSignals(
                reasonCodeProfile(4, false), List.of());
        EngineIntelligenceFeedbackDatasetRecord twentyCodeRecord = mapper.map(
                feedback, alert, fourEngineProjection);
        assertThat(twentyCodeRecord.reasonCodes()).hasSize(20);
        assertThat(twentyCodeRecord.reasonCodesByEngine().keySet())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary");
        assertThat(twentyCodeRecord.reasonCodes())
                .containsExactlyElementsOf(flattenReasonCodes(fourEngineProjection.getEngines()));
        assertThat(twentyCodeRecord.reasonCodes()).filteredOn("HIGH_RISK_FLAGS_PRESENT"::equals).hasSize(2);

        EngineIntelligenceFeedbackDatasetExportResult exported = exportWithProjection(fourEngineProjection);
        assertThat(exported.failed()).isFalse();
        String jsonlRecord = new EngineIntelligenceFeedbackDatasetJsonlExporter()
                .exportJsonl(exported)
                .lines()
                .skip(1)
                .findFirst()
                .orElseThrow();
        assertThat(jsonlRecord)
                .contains("\"reasonCodesByEngine\":{\"rules.primary\":")
                .contains("\"device.primary\":[\"DEVICE_EVIDENCE_NOT_ADMITTED\"")
                .contains("\"reasonCodes\":[\"HIGH_RISK_FLAGS_PRESENT\",\"HIGH_RISK_FLAGS_PRESENT\"");
    }

    @Test
    void keepsDiagnosticSignalLimitAtFiveIndependentOfReasonCodeLimit() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);
        List<EngineIntelligenceEngineProjection> engines = reasonCodeProfile(4, false);
        List<EngineIntelligenceDiagnosticSignalProjection> fiveSignals = java.util.Collections.nCopies(
                5,
                diagnosticSignal(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        FraudEngineType.ML_MODEL, "ML_MODEL_SIGNAL")
        );

        EngineIntelligenceFeedbackDatasetRecord record = mapper.map(
                feedback, alert, projectionWithSignals(engines, fiveSignals));
        assertThat(record.reasonCodes()).hasSize(20);
        assertThat(record.diagnosticSignals()).hasSize(5);

        List<EngineIntelligenceDiagnosticSignalProjection> sixSignals = java.util.Collections.nCopies(
                6,
                diagnosticSignal(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        FraudEngineType.ML_MODEL, "ML_MODEL_SIGNAL")
        );
        assertCorruptedProjection(mapper, feedback, alert, projectionWithSignals(engines, sixSignals));
    }

    @Test
    void rejectsDuplicateAndOutOfOrderEngineProfiles() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);
        EngineIntelligenceEngineProjection rules = engine(
                FraudEngineType.RULES, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID);
        EngineIntelligenceEngineProjection ml = engine(
                FraudEngineType.ML_MODEL, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID);

        assertCorruptedProjection(mapper, feedback, alert,
                projection("txn-1", List.of(ml, rules)));
        assertCorruptedProjection(mapper, feedback, alert,
                projection("txn-1", List.of(rules, ml, ml)));
    }

    @Test
    void diagnosticSignalsMustMatchTheirEngineInVerifiedSummary() {
        List<EngineIntelligenceEngineProjection> engines = projectionEngines();
        assertThat(EngineIntelligenceReasonCodePolicy.isAllowedForEngine(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID, "DEVICE_NOVELTY_SIGNAL"))
                .isTrue();

        assertSemanticCorruptionsFailClosed(List.of(
                new SemanticCorruptionCase(
                        "A: diagnostic engine absent",
                        "each diagnostic engine ID must exist in summary.engines",
                        projectionWithSignals(
                                engines,
                                List.of(diagnosticSignal(
                                        FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
                                        FraudEngineType.VELOCITY,
                                        "VELOCITY_FEATURES_UNAVAILABLE"))
                        )
                ),
                new SemanticCorruptionCase(
                        "B: diagnostic status differs from engine status",
                        "diagnostic engine type and status must equal the matching engine result",
                        projectionWithSignals(
                                engines,
                                List.of(new EngineIntelligenceDiagnosticSignalProjection(
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                        FraudEngineType.RULES,
                                        FraudEngineStatus.UNAVAILABLE,
                                        EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                                        RiskLevel.HIGH,
                                        EngineIntelligenceScoreBucket.HIGH,
                                        "HIGH_RISK_FLAGS_PRESENT"))
                        )
                ),
                new SemanticCorruptionCase(
                        "C: diagnostic reason absent from matching engine",
                        "diagnostic reasonCode must occur in the matching engine reasonCodes",
                        projectionWithSignals(
                                engines,
                                List.of(diagnosticSignal(
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                        FraudEngineType.RULES,
                                        "DEVICE_NOVELTY_SIGNAL"))
                        )
                ),
                new SemanticCorruptionCase(
                        "D1: available engine has operational signal category",
                        "available engine diagnostics must use FRAUD_SIGNAL",
                        projectionWithSignals(
                                engines,
                                List.of(new EngineIntelligenceDiagnosticSignalProjection(
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                        FraudEngineType.RULES,
                                        FraudEngineStatus.AVAILABLE,
                                        EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL,
                                        RiskLevel.HIGH,
                                        EngineIntelligenceScoreBucket.HIGH,
                                        "HIGH_RISK_FLAGS_PRESENT"))
                        )
                ),
                new SemanticCorruptionCase(
                        "D2: diagnostic risk differs from engine risk",
                        "available fraud-signal riskLevel must equal the matching engine riskLevel",
                        projectionWithSignals(
                                engines,
                                List.of(new EngineIntelligenceDiagnosticSignalProjection(
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                        FraudEngineType.RULES,
                                        FraudEngineStatus.AVAILABLE,
                                        EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                                        RiskLevel.MEDIUM,
                                        EngineIntelligenceScoreBucket.HIGH,
                                        "HIGH_RISK_FLAGS_PRESENT"))
                        )
                ),
                new SemanticCorruptionCase(
                        "D3: diagnostic score bucket differs from engine bucket",
                        "available fraud-signal scoreBucket must equal the matching engine scoreBucket",
                        projectionWithSignals(
                                engines,
                                List.of(new EngineIntelligenceDiagnosticSignalProjection(
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                        FraudEngineType.RULES,
                                        FraudEngineStatus.AVAILABLE,
                                        EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                                        RiskLevel.HIGH,
                                        EngineIntelligenceScoreBucket.MEDIUM,
                                        "HIGH_RISK_FLAGS_PRESENT"))
                        )
                )
        ));
    }

    @Test
    void availableRulesAndMlResultsMustHaveRiskAndUsableScoreBucket() {
        EngineIntelligenceEngineProjection validRules = engine(
                FraudEngineType.RULES, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID);
        EngineIntelligenceEngineProjection validMl = engine(
                FraudEngineType.ML_MODEL, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID);
        MlModelIdentity modelIdentity = new MlModelIdentity(
                "python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2");

        assertSemanticCorruptionsFailClosed(List.of(
                new SemanticCorruptionCase(
                        "E1: available Rules risk missing",
                        "AVAILABLE engine result requires a riskLevel",
                        projectionWithSignals(List.of(
                                new EngineIntelligenceEngineProjection(
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                        FraudEngineType.RULES,
                                        FraudEngineStatus.AVAILABLE,
                                        null,
                                        EngineIntelligenceScoreBucket.HIGH,
                                        List.of("HIGH_RISK_FLAGS_PRESENT")),
                                validMl), List.of())),
                new SemanticCorruptionCase(
                        "E2: available ML risk missing",
                        "AVAILABLE engine result requires a riskLevel",
                        projectionWithSignals(List.of(
                                validRules,
                                new EngineIntelligenceEngineProjection(
                                        FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                                        FraudEngineType.ML_MODEL,
                                        FraudEngineStatus.AVAILABLE,
                                        null,
                                        EngineIntelligenceScoreBucket.HIGH,
                                        List.of("ML_MODEL_SIGNAL"),
                                        modelIdentity)), List.of())),
                new SemanticCorruptionCase(
                        "E3: available Rules score unavailable",
                        "AVAILABLE engine result requires a usable score bucket",
                        projectionWithSignals(List.of(
                                new EngineIntelligenceEngineProjection(
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                        FraudEngineType.RULES,
                                        FraudEngineStatus.AVAILABLE,
                                        RiskLevel.HIGH,
                                        EngineIntelligenceScoreBucket.UNAVAILABLE,
                                        List.of("HIGH_RISK_FLAGS_PRESENT")),
                                validMl), List.of())),
                new SemanticCorruptionCase(
                        "E4: available ML score unavailable",
                        "AVAILABLE engine result requires a usable score bucket",
                        projectionWithSignals(List.of(
                                validRules,
                                new EngineIntelligenceEngineProjection(
                                        FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                                        FraudEngineType.ML_MODEL,
                                        FraudEngineStatus.AVAILABLE,
                                        RiskLevel.HIGH,
                                        EngineIntelligenceScoreBucket.UNAVAILABLE,
                                        List.of("ML_MODEL_SIGNAL"),
                                        modelIdentity)), List.of()))
        ));
    }

    @Test
    void comparisonMustMatchRulesAndMlResultsAndCanonicalIdentity() {
        List<EngineIntelligenceEngineProjection> engines = projectionEngines();
        List<String> comparedEngines = FraudEngineIdentityContract.rulesVsMlComparisonEngineIds();

        assertSemanticCorruptionsFailClosed(List.of(
                new SemanticCorruptionCase(
                        "F1: agreement inconsistent with equal risk levels",
                        "agreementStatus must be derived from the Rules/ML risk mismatch",
                        projectionWithMetadata(engines, List.of(), EngineIntelligenceComparisonType.RULES_VS_ML,
                                comparedEngines, EngineIntelligenceAgreementStatus.DISAGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.NONE, List.of())),
                new SemanticCorruptionCase(
                        "F2: risk mismatch inconsistent with equal risk levels",
                        "riskMismatchStatus must be derived from the Rules/ML risk levels",
                        projectionWithMetadata(engines, List.of(), EngineIntelligenceComparisonType.RULES_VS_ML,
                                comparedEngines, EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                                EngineIntelligenceScoreDeltaBucket.NONE, List.of())),
                new SemanticCorruptionCase(
                        "F3: score delta inconsistent with equal score buckets",
                        "scoreDeltaBucket must be able to describe the Rules/ML score-bucket distance",
                        projectionWithMetadata(engines, List.of(), EngineIntelligenceComparisonType.RULES_VS_ML,
                                comparedEngines, EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.LARGE, List.of())),
                new SemanticCorruptionCase(
                        "G1: comparison type missing",
                        "comparisonType must be RULES_VS_ML",
                        projectionWithMetadata(engines, List.of(), null, comparedEngines,
                                EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.NONE, List.of())),
                new SemanticCorruptionCase(
                        "G2: compared engine IDs reversed",
                        "comparedEngineIds must exactly equal canonical Rules/ML order",
                        projectionWithMetadata(engines, List.of(), EngineIntelligenceComparisonType.RULES_VS_ML,
                                List.of(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID),
                                EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.NONE, List.of()))
        ));
    }

    @Test
    void modelIdentityMustMatchTheEngineResultContract() {
        MlModelIdentity identity = new MlModelIdentity(
                "python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2");
        EngineIntelligenceEngineProjection rules = engine(
                FraudEngineType.RULES, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID);
        EngineIntelligenceEngineProjection mlWithoutIdentity = new EngineIntelligenceEngineProjection(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                FraudEngineType.ML_MODEL,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                List.of("ML_MODEL_SIGNAL"));
        EngineIntelligenceEngineProjection rulesWithMlIdentity = new EngineIntelligenceEngineProjection(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                List.of("HIGH_RISK_FLAGS_PRESENT"),
                identity);

        assertSemanticCorruptionsFailClosed(List.of(
                new SemanticCorruptionCase(
                        "H1: available ML identity missing",
                        "AVAILABLE ML engine requires modelIdentity",
                        projectionWithSignals(List.of(rules, mlWithoutIdentity), List.of())),
                new SemanticCorruptionCase(
                        "H2: non-ML engine carries model identity",
                        "modelIdentity is valid only for an AVAILABLE ML engine",
                        projectionWithSignals(List.of(rulesWithMlIdentity, engine(
                                FraudEngineType.ML_MODEL, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID)),
                                List.of()))
        ));
    }

    @Test
    void missingAndOversizedProjectionCollectionsMustNotBecomeValidEmptyData() {
        EngineIntelligenceEngineProjection rulesWithMissingReasons = new EngineIntelligenceEngineProjection(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                null);
        List<EngineIntelligenceWarningProjection> excessiveWarnings = java.util.Collections.nCopies(
                11,
                new EngineIntelligenceWarningProjection(EngineIntelligenceWarningCode.ENGINE_RESULT_LIMIT_APPLIED, 1));
        List<EngineIntelligenceEngineProjection> engines = projectionEngines();
        EngineIntelligenceEngineProjection rulesWithMissingStatus = new EngineIntelligenceEngineProjection(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                FraudEngineType.RULES,
                null,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                List.of("HIGH_RISK_FLAGS_PRESENT"));

        assertSemanticCorruptionsFailClosed(List.of(
                new SemanticCorruptionCase(
                        "I1: null engine reasonCodes remain missing",
                        "engine reasonCodes must be a present bounded collection",
                        projectionWithSignals(List.of(rulesWithMissingReasons, engines.get(1)), List.of())),
                new SemanticCorruptionCase(
                        "I2: null diagnosticSignals remain missing",
                        "diagnosticSignals must be a present bounded collection",
                        projectionWithMetadata(engines, null, EngineIntelligenceComparisonType.RULES_VS_ML,
                                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                                EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.NONE, List.of())),
                new SemanticCorruptionCase(
                        "I3: null warnings remain missing",
                        "warnings must be a present collection bounded by MAX_WARNINGS",
                        projectionWithMetadata(engines, List.of(), EngineIntelligenceComparisonType.RULES_VS_ML,
                                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                                EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.NONE, null)),
                new SemanticCorruptionCase(
                        "I4: warnings exceed MAX_WARNINGS=10",
                        "warnings must not exceed EngineIntelligenceValuePolicy.MAX_WARNINGS",
                        projectionWithMetadata(engines, List.of(), EngineIntelligenceComparisonType.RULES_VS_ML,
                                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                                EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.NONE, excessiveWarnings)),
                new SemanticCorruptionCase(
                        "I5: required engine status remains missing",
                        "nested engine fields must reach and fail canonical validation",
                        projectionWithSignals(List.of(rulesWithMissingStatus, engines.get(1)), List.of())),
                new SemanticCorruptionCase(
                        "I6: required diagnostic category remains missing",
                        "nested diagnostic fields must reach and fail canonical validation",
                        projectionWithSignals(engines, List.of(new EngineIntelligenceDiagnosticSignalProjection(
                                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                null,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                "HIGH_RISK_FLAGS_PRESENT")))),
                new SemanticCorruptionCase(
                        "I7: invalid warning remains persisted for validation",
                        "warning code and count must pass canonical validation",
                        projectionWithMetadata(engines, List.of(), EngineIntelligenceComparisonType.RULES_VS_ML,
                                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                                EngineIntelligenceAgreementStatus.AGREEMENT,
                                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                                EngineIntelligenceScoreDeltaBucket.NONE,
                                List.of(new EngineIntelligenceWarningProjection(null, -1))))
        ));
    }

    @Test
    void rejectsUnicodeRawAndOverlongReasonCodesWithBoundedFailure() {
        EngineIntelligenceFeedbackDatasetRecordMapper mapper = new EngineIntelligenceFeedbackDatasetRecordMapper();
        EngineIntelligenceFeedbackDocument feedback = feedback(
                "feedback-1", "txn-1", FROM.plusSeconds(1), List.of());
        AlertDocument alert = alert("txn-1", AnalystDecision.CONFIRMED_FRAUD);

        for (String reasonCode : List.of("DEVICE_ÉVIDENCE", "CUSTOMER_123_FLAGGED", "A".repeat(65))) {
            EngineIntelligenceProjection corrupted = projection(
                    "txn-1",
                    engineProfileWithReasonCodes(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                            List.of(reasonCode))
            );
            assertCorruptedProjection(mapper, feedback, alert, corrupted);
        }
    }

    @Test
    void canonicalProjectionRejectsUnknownDeviceReasonCode() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(
                deviceProjection("DEVICE_CUSTOMER_123"));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
        assertThat(result.records()).isEmpty();
    }

    @Test
    void incompleteCanonicalEngineInventoryFailsClosedWithoutCreatingDatasetRecord() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(
                projection("txn-1", projectionEngines().subList(0, 4)));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
        assertThat(result.records()).isEmpty();
    }

    @Test
    void alertTransactionMismatchFailsClosed() {
        assertThat(exportWithAlert(alert("txn-other", AnalystDecision.CONFIRMED_FRAUD)).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_ALERT_DATA);
    }

    @Test
    void projectionTransactionMismatchFailsClosed() {
        assertThat(exportWithProjection(projection("txn-other", projectionEngines())).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
    }

    @Test
    void alertMismatchDoesNotExportPositiveOrNegativeLabel() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithAlert(
                alert("txn-other", AnalystDecision.CONFIRMED_FRAUD)
        );

        assertThat(result.records()).isEmpty();
    }

    @Test
    void projectionMismatchDoesNotExportEngineSignals() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(
                projection("txn-other", projectionEngines())
        );

        assertThat(result.records()).isEmpty();
    }

    @Test
    void feedbackAlertProjectionTransactionIdsMustMatch() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithOneRecord();

        assertThat(result.failed()).isFalse();
        assertThat(result.records()).hasSize(1);
    }

    @Test
    void missingDecisionAlertUsesFeedbackTransactionId() {
        AlertRepository alerts = mock(AlertRepository.class);
        when(alerts.findByTransactionId("txn-1")).thenReturn(Optional.empty());

        EngineIntelligenceFeedbackDatasetExportResult result =
                service(defaultFeedbacks(), alerts, defaultProjections()).export(request(10));

        assertThat(result.failed()).isFalse();
        assertThat(result.records().getFirst().evaluationLabel())
                .isEqualTo(EngineIntelligenceFeedbackDatasetLabel.NOT_EVALUATION_ELIGIBLE);
    }

    @Test
    void unsafeProjectionReasonCodeFailsAsCorruptedProjection() {
        EngineIntelligenceProjection projection = projection(
                "txn-1",
                engineProfileWithReasonCodes(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        List.of("deviceId:abc"))
        );

        assertThat(exportWithProjection(projection).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
    }

    @Test
    void tooManyProjectionReasonCodesFailsAsCorruptedProjection() {
        EngineIntelligenceProjection projection = projection(
                "txn-1",
                engineProfileWithReasonCodes(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, List.of(
                        "CODE_A", "CODE_B", "CODE_C", "CODE_D", "CODE_E", "CODE_F"
                ))
        );

        assertThat(exportWithProjection(projection).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
    }

    @Test
    void unsafeProjectionDiagnosticSignalFailsAsCorruptedProjection() {
        EngineIntelligenceProjection projection = projection(
                "txn-1",
                projectionEngines(),
                "customer_123_flagged"
        );

        assertThat(exportWithProjection(projection).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
    }

    @Test
    void unsafeFeedbackSelectedReasonCodeFailsAsCorruptedFeedback() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-1", "txn-1", FROM.plusSeconds(1), List.of("deviceId:abc"))
        ));

        assertThat(service(feedbacks).export(request(10)).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_FEEDBACK);
    }

    @Test
    void corruptedProjectionFailsClosed() {
        EngineIntelligenceProjection corrupted = new EngineIntelligenceProjection(
                null,
                occurrence(),
                FROM,
                null,
                null,
                null,
                null,
                null,
                List.of(),
                List.of(),
                List.of(),
                FROM,
                FROM
        );

        assertThat(exportWithProjection(corrupted).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
    }

    @Test
    void contradictoryCandidateReasonStateFailsClosedDuringFeedbackExport() {
        List<EngineIntelligenceEngineProjection> engines = new ArrayList<>(projectionEngines());
        engines.set(4, new EngineIntelligenceEngineProjection(
                FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID,
                FraudEngineType.MERCHANT_RISK,
                FraudEngineStatus.DEGRADED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW", "MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW")
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(
                projection("txn-1", engines, "ML_MODEL_SIGNAL")
        );

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
        assertThat(result.records()).isEmpty();
    }

    @Test
    void corruptedFeedbackFailsClosed() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                new EngineIntelligenceFeedbackDocument(
                        null,
                        "txn-1",
                        true,
                        EngineIntelligenceFeedbackType.ENGINE_INTELLIGENCE_USEFULNESS,
                        EngineIntelligenceFeedbackUsefulness.HELPFUL,
                        EngineIntelligenceFeedbackAccuracyAssessment.SIGNALS_LOOK_CORRECT,
                        List.of(),
                        "analyst-1",
                        FROM,
                        "corr",
                        "hash",
                        "payload",
                        FROM
                )
        ));

        assertThat(service(feedbacks).export(request(10)).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_FEEDBACK);
    }

    @Test
    void invalidFeedbackIdentifiersAndTimestampFailAsCorruptedFeedback() {
        List<EngineIntelligenceFeedbackDocument> invalidRows = List.of(
                feedback("f".repeat(129), "txn-1", FROM),
                feedback("feedback-1", "t".repeat(129), FROM),
                feedback("feedback id", "txn-1", FROM),
                feedback("feedback-1", "txn with space", FROM),
                feedback("feedback-1", "txn-\u0001", FROM),
                feedback("feedback-\u0001", "txn-1", FROM),
                feedback("feedback-1", null, FROM),
                feedback("feedback-1", "txn-1", null)
        );

        for (EngineIntelligenceFeedbackDocument invalidRow : invalidRows) {
            EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(
                    EngineIntelligenceFeedbackDatasetQueryRepository.class);
            when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(invalidRow));

            EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

            assertThat(result.failureReason())
                    .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_FEEDBACK);
            assertThat(result.records()).isEmpty();
        }
    }

    @Test
    void nullSelectedReasonCodeIsPreservedUntilBoundedFeedbackValidation() {
        EngineIntelligenceFeedbackDocument invalid = feedback(
                "feedback-1",
                "txn-1",
                FROM,
                java.util.Arrays.asList("ML_MODEL_SIGNAL", null)
        );
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(
                EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(invalid));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_FEEDBACK);
        assertThat(result.records()).isEmpty();
    }

    @Test
    void laterInvalidRowDiscardsEarlierMappedRecords() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(
                EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-first", "txn-a", FROM.plusSeconds(2)),
                feedback("f".repeat(129), "txn-b", FROM.plusSeconds(1))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_FEEDBACK);
        assertThat(result.records()).isEmpty();
        assertThat(result.recordsReturned()).isZero();
        assertThat(result.rawRowsRead()).isZero();
        assertThat(result.truncated()).isFalse();
    }

    @Test
    void laterDeviceDiagnosticWithoutDeviceEngineDiscardsEarlierRecordsFromJsonl() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(
                EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-valid", "txn-a", FROM.plusSeconds(2)),
                feedback("feedback-corrupt", "txn-b", FROM.plusSeconds(1))
        ));
        AlertRepository alerts = mock(AlertRepository.class);
        when(alerts.findByTransactionId("txn-a"))
                .thenReturn(Optional.of(alert("txn-a", AnalystDecision.CONFIRMED_FRAUD)));
        when(alerts.findByTransactionId("txn-b"))
                .thenReturn(Optional.of(alert("txn-b", AnalystDecision.MARKED_LEGITIMATE)));
        EngineIntelligenceProjectionRepository projections = mock(EngineIntelligenceProjectionRepository.class);
        when(projections.findById("txn-a")).thenReturn(Optional.of(
                projectionWithSignals("txn-a", projectionEngines(), List.of())
        ));
        when(projections.findById("txn-b")).thenReturn(Optional.of(projectionWithSignals(
                "txn-b",
                projectionEngines(),
                List.of(diagnosticSignalForEngine(
                        FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
                        FraudEngineType.DEVICE_RISK,
                        "DEVICE_SWITCH_OBSERVED"
                ))
        )));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks, alerts, projections)
                .export(request(10));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
        assertThat(result.records()).isEmpty();
        assertThat(result.recordsReturned()).isZero();
        assertThat(result.rawRowsRead()).isZero();
        assertThat(result.truncated()).isFalse();

        String jsonl = new EngineIntelligenceFeedbackDatasetJsonlExporter().exportJsonl(result);
        assertThat(jsonl.lines()).hasSize(1);
        assertThat(jsonl.lines().findFirst().orElseThrow())
                .contains("\"type\":\"EXPORT_METADATA\"")
                .contains("\"failureReason\":\"CORRUPTED_PROJECTION\"");
        assertThat(jsonl).doesNotContain("\"type\":\"DATASET_RECORD\"");
    }

    @Test
    void corruptedAlertDataFailsClosed() {
        AlertDocument corrupted = new AlertDocument();
        assertThat(exportWithAlert(corrupted).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_ALERT_DATA);
    }

    @Test
    void feedbackStoreFailureReturnsBoundedFailureReason() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenThrow(new RuntimeException("db down raw"));

        assertThat(service(feedbacks).export(request(10)).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.FEEDBACK_STORE_UNAVAILABLE);
    }

    @Test
    void malformedPersistedFeedbackMappingIsCorruptedFeedback() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(
                EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10))
                .thenThrow(new MappingException("invalid persisted feedback"));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_FEEDBACK);
        assertThat(result.toString()).doesNotContain("invalid persisted feedback");
    }

    @Test
    void projectionStoreFailureReturnsBoundedFailureReason() {
        EngineIntelligenceProjectionRepository projections = mock(EngineIntelligenceProjectionRepository.class);
        when(projections.findById("txn-1")).thenThrow(new RuntimeException("projection raw"));

        assertThat(service(defaultFeedbacks(), defaultAlerts(), projections).export(request(10)).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.PROJECTION_STORE_UNAVAILABLE);
    }

    @Test
    void malformedPersistedProjectionMappingIsCorruptedProjection() {
        EngineIntelligenceProjectionRepository projections = mock(EngineIntelligenceProjectionRepository.class);
        when(projections.findById("txn-1")).thenThrow(new MappingException("invalid persisted projection"));

        EngineIntelligenceFeedbackDatasetExportResult result =
                service(defaultFeedbacks(), defaultAlerts(), projections).export(request(10));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION);
        assertThat(result.toString()).doesNotContain("invalid persisted projection");
    }

    @Test
    void alertStoreFailureReturnsBoundedFailureReason() {
        AlertRepository alerts = mock(AlertRepository.class);
        when(alerts.findByTransactionId("txn-1")).thenThrow(new RuntimeException("alert raw"));

        assertThat(service(defaultFeedbacks(), alerts, defaultProjections()).export(request(10)).failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.ALERT_STORE_UNAVAILABLE);
    }

    @Test
    void malformedPersistedAlertMappingIsCorruptedAlertData() {
        AlertRepository alerts = mock(AlertRepository.class);
        when(alerts.findByTransactionId("txn-1")).thenThrow(new MappingException("invalid persisted alert"));

        EngineIntelligenceFeedbackDatasetExportResult result =
                service(defaultFeedbacks(), alerts, defaultProjections()).export(request(10));

        assertThat(result.failureReason())
                .isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_ALERT_DATA);
        assertThat(result.toString()).doesNotContain("invalid persisted alert");
    }

    @Test
    void rawExceptionMessageDoesNotLeaveExport() {
        EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjectionStoreFailure();

        assertThat(result.failureReason()).isEqualTo(EngineIntelligenceFeedbackDatasetExportFailureReason.PROJECTION_STORE_UNAVAILABLE);
        assertThat(result.toString()).doesNotContain("projection raw");
    }

    @Test
    void truncatedTrueEvenWhenDeduplicationReturnsFewerThanMaxRecords() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 2)).thenReturn(List.of(
                feedback("feedback-a", "txn-same", FROM.plusSeconds(30)),
                feedback("feedback-b", "txn-same", FROM.plusSeconds(20)),
                feedback("feedback-c", "txn-same", FROM.plusSeconds(10))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(2));

        assertThat(result.truncated()).isTrue();
        assertThat(result.recordsReturned()).isEqualTo(1);
    }

    @Test
    void recordsReturnedCanBeLessThanMaxRecordsWhenDedupDropsRows() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-a", "txn-same", FROM.plusSeconds(30)),
                feedback("feedback-b", "txn-same", FROM.plusSeconds(20))
        ));

        EngineIntelligenceFeedbackDatasetExportResult result = service(feedbacks).export(request(10));

        assertThat(result.recordsReturned()).isLessThan(result.maxRecords());
        assertThat(result.rawRowsRead()).isEqualTo(2);
    }

    @Test
    void serviceDoesNotLookupMoreThanRawRowsReadAlerts() {
        LookupFixture fixture = lookupFixture();

        EngineIntelligenceFeedbackDatasetExportResult result =
                service(fixture.feedbacks(), fixture.alerts(), fixture.projections()).export(request(10));

        assertThat(result.rawRowsRead()).isEqualTo(3);
        verify(fixture.alerts(), times(1)).findByTransactionId("txn-a");
        verify(fixture.alerts(), times(1)).findByTransactionId("txn-b");
        verify(fixture.alerts(), times(1)).findByTransactionId("txn-c");
    }

    @Test
    void serviceDoesNotLookupMoreThanRawRowsReadProjections() {
        LookupFixture fixture = lookupFixture();

        EngineIntelligenceFeedbackDatasetExportResult result =
                service(fixture.feedbacks(), fixture.alerts(), fixture.projections()).export(request(10));

        assertThat(result.rawRowsRead()).isEqualTo(3);
        verify(fixture.projections(), times(1)).findById("txn-a");
        verify(fixture.projections(), times(1)).findById("txn-b");
        verify(fixture.projections(), times(1)).findById("txn-c");
    }

    private EngineIntelligenceFeedbackDatasetExportResult exportWithOneRecord() {
        return service(defaultFeedbacks()).export(request(10));
    }

    private LookupFixture lookupFixture() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(
                feedback("feedback-a", "txn-a", FROM.plusSeconds(30)),
                feedback("feedback-b", "txn-b", FROM.plusSeconds(20)),
                feedback("feedback-c", "txn-c", FROM.plusSeconds(10))
        ));
        AlertRepository alerts = mock(AlertRepository.class);
        when(alerts.findByTransactionId("txn-a")).thenReturn(Optional.of(alert("txn-a", AnalystDecision.CONFIRMED_FRAUD)));
        when(alerts.findByTransactionId("txn-b")).thenReturn(Optional.of(alert("txn-b", AnalystDecision.MARKED_LEGITIMATE)));
        when(alerts.findByTransactionId("txn-c")).thenReturn(Optional.of(alert("txn-c", AnalystDecision.CONFIRMED_FRAUD)));
        EngineIntelligenceProjectionRepository projections = mock(EngineIntelligenceProjectionRepository.class);
        when(projections.findById("txn-a")).thenReturn(Optional.empty());
        when(projections.findById("txn-b")).thenReturn(Optional.empty());
        when(projections.findById("txn-c")).thenReturn(Optional.empty());
        return new LookupFixture(feedbacks, alerts, projections);
    }

    private EngineIntelligenceFeedbackDatasetExportResult exportWithDecision(AnalystDecision decision) {
        AlertDocument alert = alert("txn-1", decision);
        return exportWithAlert(alert);
    }

    private EngineIntelligenceFeedbackDatasetExportResult exportWithAlert(AlertDocument alert) {
        AlertRepository alerts = mock(AlertRepository.class);
        when(alerts.findByTransactionId("txn-1")).thenReturn(Optional.of(alert));
        return service(defaultFeedbacks(), alerts, defaultProjections()).export(request(10));
    }

    private EngineIntelligenceFeedbackDatasetExportResult exportWithProjection(EngineIntelligenceProjection projection) {
        EngineIntelligenceProjectionRepository projections = mock(EngineIntelligenceProjectionRepository.class);
        when(projections.findById("txn-1")).thenReturn(Optional.ofNullable(projection));
        return service(defaultFeedbacks(), defaultAlerts(), projections).export(request(10));
    }

    private EngineIntelligenceFeedbackDatasetExportResult exportWithProjectionStoreFailure() {
        EngineIntelligenceProjectionRepository projections = mock(EngineIntelligenceProjectionRepository.class);
        when(projections.findById("txn-1")).thenThrow(new RuntimeException("projection raw"));
        return service(defaultFeedbacks(), defaultAlerts(), projections).export(request(10));
    }

    private EngineIntelligenceFeedbackDatasetExportResult failedResult(
            int rawRowsRead,
            int recordsReturned,
            boolean truncated,
            List<EngineIntelligenceFeedbackDatasetRecord> records
    ) {
        return new EngineIntelligenceFeedbackDatasetExportResult(
                FROM,
                TO,
                EXPORTED_AT,
                10,
                rawRowsRead,
                recordsReturned,
                truncated,
                EngineIntelligenceFeedbackDatasetTimeBasis.FEEDBACK_SUBMITTED_AT,
                EngineIntelligenceFeedbackDatasetDeduplicationPolicy.TRANSACTION_REFERENCE_NEWEST_SUBMITTED_AT_FEEDBACK_ID_ASC,
                EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_FEEDBACK,
                records
        );
    }

    private EngineIntelligenceFeedbackDatasetRecord record() {
        return new EngineIntelligenceFeedbackDatasetRecord(
                "eval-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                "txnref-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                FROM,
                EngineIntelligenceFeedbackDatasetLabel.ANALYST_CONFIRMED_FRAUD,
                EngineIntelligenceFeedbackDatasetLabelSource.ALERT_ANALYST_DECISION,
                EngineIntelligenceFeedbackType.ENGINE_INTELLIGENCE_USEFULNESS,
                EngineIntelligenceFeedbackUsefulness.HELPFUL,
                EngineIntelligenceFeedbackAccuracyAssessment.SIGNALS_LOOK_CORRECT,
                EngineIntelligenceFeedbackDatasetProjectionStatus.MISSING,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                List.of(),
                Map.of(),
                List.of(),
                null,
                null,
                null
        );
    }

    private EngineIntelligenceFeedbackDatasetExportService service(EngineIntelligenceFeedbackDatasetQueryRepository feedbacks) {
        return service(feedbacks, defaultAlerts(), defaultProjections());
    }

    private EngineIntelligenceFeedbackDatasetExportService service(
            EngineIntelligenceFeedbackDatasetQueryRepository feedbacks,
            AlertRepository alerts,
            EngineIntelligenceProjectionRepository projections
    ) {
        return new EngineIntelligenceFeedbackDatasetExportService(
                feedbacks,
                alerts,
                projections,
                new EngineIntelligenceFeedbackDatasetRecordMapper(),
                Clock.fixed(EXPORTED_AT, ZoneOffset.UTC)
        );
    }

    private EngineIntelligenceFeedbackDatasetQueryRepository defaultFeedbacks() {
        EngineIntelligenceFeedbackDatasetQueryRepository feedbacks = mock(EngineIntelligenceFeedbackDatasetQueryRepository.class);
        when(feedbacks.findBoundedBySubmittedAt(FROM, TO, 10)).thenReturn(List.of(feedback("feedback-1", "txn-1", FROM.plusSeconds(1))));
        return feedbacks;
    }

    private AlertRepository defaultAlerts() {
        AlertRepository alerts = mock(AlertRepository.class);
        when(alerts.findByTransactionId("txn-1")).thenReturn(Optional.of(alert("txn-1", AnalystDecision.CONFIRMED_FRAUD)));
        when(alerts.findByTransactionId("txn-a")).thenReturn(Optional.of(alert("txn-a", AnalystDecision.CONFIRMED_FRAUD)));
        when(alerts.findByTransactionId("txn-b")).thenReturn(Optional.of(alert("txn-b", AnalystDecision.MARKED_LEGITIMATE)));
        when(alerts.findByTransactionId("txn-same")).thenReturn(Optional.of(alert("txn-same", AnalystDecision.CONFIRMED_FRAUD)));
        return alerts;
    }

    private EngineIntelligenceProjectionRepository defaultProjections() {
        EngineIntelligenceProjectionRepository projections = mock(EngineIntelligenceProjectionRepository.class);
        when(projections.findById("txn-1")).thenReturn(Optional.of(projectionWithBothEngines()));
        when(projections.findById("txn-a")).thenReturn(Optional.empty());
        when(projections.findById("txn-b")).thenReturn(Optional.empty());
        when(projections.findById("txn-same")).thenReturn(Optional.empty());
        return projections;
    }

    private EngineIntelligenceFeedbackDatasetExportRequest request(int maxRecords) {
        return new EngineIntelligenceFeedbackDatasetExportRequest(FROM, TO, maxRecords);
    }

    private EngineIntelligenceFeedbackDocument feedback(String feedbackId, String transactionId, Instant submittedAt) {
        return feedback(feedbackId, transactionId, submittedAt, List.of("ML_MODEL_SIGNAL"));
    }

    private EngineIntelligenceFeedbackDocument feedback(
            String feedbackId,
            String transactionId,
            Instant submittedAt,
            List<String> selectedReasonCodes
    ) {
        return new EngineIntelligenceFeedbackDocument(
                feedbackId,
                transactionId,
                true,
                EngineIntelligenceFeedbackType.ENGINE_INTELLIGENCE_USEFULNESS,
                EngineIntelligenceFeedbackUsefulness.HELPFUL,
                EngineIntelligenceFeedbackAccuracyAssessment.SIGNALS_LOOK_CORRECT,
                selectedReasonCodes,
                "analyst-1",
                submittedAt,
                "corr",
                "key-hash",
                "payload-hash",
                submittedAt
        );
    }

    private AlertDocument alert(String transactionId, AnalystDecision decision) {
        AlertDocument alert = new AlertDocument();
        alert.setTransactionId(transactionId);
        alert.setAnalystDecision(decision);
        return alert;
    }

    private EngineIntelligenceProjection projectionWithBothEngines() {
        return projection("txn-1", projectionEngines());
    }

    private EngineIntelligenceProjection deviceProjection() {
        return deviceProjection("DEVICE_SCORE_NOT_CALIBRATED");
    }

    private EngineIntelligenceProjection deviceProjection(String deviceReasonCode) {
        return new EngineIntelligenceProjection(
                "txn-1",
                occurrence(),
                FROM,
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
                                List.of("LOW_MODEL_RISK"), new MlModelIdentity(
                                        "python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2")),
                        skippedEngine(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID),
                        new EngineIntelligenceEngineProjection("device.primary", FraudEngineType.DEVICE_RISK,
                                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of(deviceReasonCode)),
                        skippedEngine(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID),
                        skippedEngine(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID)
                ),
                List.of(new EngineIntelligenceDiagnosticSignalProjection("device.primary", FraudEngineType.DEVICE_RISK,
                        FraudEngineStatus.DEGRADED, EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL, null,
                        EngineIntelligenceScoreBucket.UNAVAILABLE, deviceReasonCode)),
                List.of(),
                FROM,
                FROM
        );
    }

    private EngineIntelligenceProjection projectionWithMlOnly() {
        return projection(
                "txn-1",
                List.of(
                        unavailableEngine(FraudEngineType.RULES, "rules.primary", "ORCHESTRATOR_ENGINE_TIMEOUT"),
                        engine(FraudEngineType.ML_MODEL, "ml.python.primary"),
                        skippedEngine(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID),
                        skippedEngine(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID),
                        skippedEngine(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID),
                        skippedEngine(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID)
                ),
                "ML_MODEL_SIGNAL",
                EngineIntelligenceAgreementStatus.REQUIRED_ENGINE_NOT_COMPARABLE,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
        );
    }

    private EngineIntelligenceProjection projectionWithRulesOnly() {
        return projection(
                "txn-1",
                List.of(
                        engine(FraudEngineType.RULES, "rules.primary"),
                        unavailableEngine(FraudEngineType.ML_MODEL, "ml.python.primary", "ML_MODEL_UNAVAILABLE"),
                        skippedEngine(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID),
                        skippedEngine(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID),
                        skippedEngine(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID),
                        skippedEngine(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID)
                ),
                null,
                EngineIntelligenceAgreementStatus.PARTIAL,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
        );
    }

    private List<EngineIntelligenceEngineProjection> projectionEngines() {
        return List.of(
                engine(FraudEngineType.RULES, "rules.primary"),
                engine(FraudEngineType.ML_MODEL, "ml.python.primary"),
                skippedEngine(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID),
                skippedEngine(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID),
                skippedEngine(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID),
                skippedEngine(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID)
        );
    }

    private EngineIntelligenceProjection projection(
            String transactionId,
            List<EngineIntelligenceEngineProjection> engines
    ) {
        return projection(transactionId, engines, "ML_MODEL_SIGNAL");
    }

    private EngineIntelligenceProjection projection(
            String transactionId,
            List<EngineIntelligenceEngineProjection> engines,
            String diagnosticReasonCode
    ) {
        return projection(
                transactionId,
                engines,
                diagnosticReasonCode,
                EngineIntelligenceAgreementStatus.AGREEMENT,
                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                EngineIntelligenceScoreDeltaBucket.NONE
        );
    }

    private EngineIntelligenceProjection projection(
            String transactionId,
            List<EngineIntelligenceEngineProjection> engines,
            String diagnosticReasonCode,
            EngineIntelligenceAgreementStatus agreementStatus,
            EngineIntelligenceRiskMismatchStatus riskMismatchStatus,
            EngineIntelligenceScoreDeltaBucket scoreDeltaBucket
    ) {
        return new EngineIntelligenceProjection(
                transactionId,
                occurrence(),
                FROM,
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                agreementStatus,
                riskMismatchStatus,
                scoreDeltaBucket,
                engines,
                diagnosticReasonCode == null ? List.of() : List.of(new EngineIntelligenceDiagnosticSignalProjection(
                        "ml.python.primary",
                        FraudEngineType.ML_MODEL,
                        FraudEngineStatus.AVAILABLE,
                        EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                        RiskLevel.HIGH,
                        EngineIntelligenceScoreBucket.HIGH,
                        diagnosticReasonCode
                )),
                List.of(),
                FROM,
                FROM
        );
    }

    private EngineIntelligenceProjection projectionWithSignals(
            List<EngineIntelligenceEngineProjection> engines,
            List<EngineIntelligenceDiagnosticSignalProjection> diagnosticSignals
    ) {
        return projectionWithSignals("txn-1", engines, diagnosticSignals);
    }

    private EngineIntelligenceProjection projectionWithSignals(
            String transactionId,
            List<EngineIntelligenceEngineProjection> engines,
            List<EngineIntelligenceDiagnosticSignalProjection> diagnosticSignals
    ) {
        return projectionWithMetadata(
                transactionId,
                engines,
                diagnosticSignals,
                EngineIntelligenceComparisonType.RULES_VS_ML,
                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                EngineIntelligenceAgreementStatus.AGREEMENT,
                EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                EngineIntelligenceScoreDeltaBucket.NONE,
                List.of()
        );
    }

    private EngineIntelligenceProjection projectionWithMetadata(
            List<EngineIntelligenceEngineProjection> engines,
            List<EngineIntelligenceDiagnosticSignalProjection> diagnosticSignals,
            EngineIntelligenceComparisonType comparisonType,
            List<String> comparedEngineIds,
            EngineIntelligenceAgreementStatus agreementStatus,
            EngineIntelligenceRiskMismatchStatus riskMismatchStatus,
            EngineIntelligenceScoreDeltaBucket scoreDeltaBucket,
            List<EngineIntelligenceWarningProjection> warnings
    ) {
        return projectionWithMetadata(
                "txn-1",
                engines,
                diagnosticSignals,
                comparisonType,
                comparedEngineIds,
                agreementStatus,
                riskMismatchStatus,
                scoreDeltaBucket,
                warnings
        );
    }

    private EngineIntelligenceProjection projectionWithMetadata(
            String transactionId,
            List<EngineIntelligenceEngineProjection> engines,
            List<EngineIntelligenceDiagnosticSignalProjection> diagnosticSignals,
            EngineIntelligenceComparisonType comparisonType,
            List<String> comparedEngineIds,
            EngineIntelligenceAgreementStatus agreementStatus,
            EngineIntelligenceRiskMismatchStatus riskMismatchStatus,
            EngineIntelligenceScoreDeltaBucket scoreDeltaBucket,
            List<EngineIntelligenceWarningProjection> warnings
    ) {
        return new EngineIntelligenceProjection(
                transactionId,
                occurrence(),
                FROM,
                comparisonType,
                comparedEngineIds,
                agreementStatus,
                riskMismatchStatus,
                scoreDeltaBucket,
                engines,
                diagnosticSignals,
                warnings,
                FROM,
                FROM
        );
    }

    private List<EngineIntelligenceEngineProjection> reasonCodeProfile(int engineCount, boolean elevenCodeProfile) {
        List<EngineIntelligenceEngineProjection> engines = new java.util.ArrayList<>();
        List<String> engineOrder = FraudEngineIdentityContract.engineOrder();
        for (int index = 0; index < engineOrder.size(); index++) {
            String engineId = engineOrder.get(index);
            if (index >= engineCount) {
                engines.add(skippedEngine(engineId));
            } else {
                List<String> reasonCodes = reasonCodesForEngine(engineId);
                if (elevenCodeProfile && FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId)) {
                    reasonCodes = List.of(reasonCodes.getFirst());
                }
                engines.add(engineProjectionForProfile(engineId, reasonCodes));
            }
        }
        return List.copyOf(engines);
    }

    private List<EngineIntelligenceEngineProjection> engineProfileWithReasonCodes(
            String selectedEngineId,
            List<String> selectedReasonCodes
    ) {
        List<EngineIntelligenceEngineProjection> engines = new java.util.ArrayList<>();
        for (String engineId : FraudEngineIdentityContract.engineOrder()) {
            boolean required = FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID.equals(engineId)
                    || FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID.equals(engineId);
            if (required || selectedEngineId.equals(engineId)) {
                List<String> codes = selectedEngineId.equals(engineId)
                        ? selectedReasonCodes
                        : List.of(validReasonCodeFor(FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow()));
                engines.add(engineProjectionForProfile(engineId, codes));
            } else {
                engines.add(skippedEngine(engineId));
            }
        }
        return List.copyOf(engines);
    }

    private EngineIntelligenceEngineProjection engineProjectionForProfile(String engineId, List<String> reasonCodes) {
        FraudEngineType engineType = FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow();
        if (FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId)) {
            return new EngineIntelligenceEngineProjection(
                    engineId,
                    engineType,
                    FraudEngineStatus.DEGRADED,
                    null,
                    EngineIntelligenceScoreBucket.UNAVAILABLE,
                    reasonCodes
            );
        }
        return engine(engineType, engineId, reasonCodes);
    }

    private List<String> reasonCodesForEngine(String engineId) {
        if (FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID.equals(engineId)) {
            return List.of(
                    "HIGH_RISK_FLAGS_PRESENT",
                    "HIGH_RISK_FLAGS_PRESENT",
                    "VELOCITY_THRESHOLD_EXCEEDED",
                    "AMOUNT_ACTIVITY_THRESHOLD_EXCEEDED",
                    "RAPID_TRANSFER_PATTERN_MATCHED"
            );
        }
        if (FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID.equals(engineId)) {
            return List.of(
                    "ML_MODEL_SIGNAL",
                    "ML_MODEL_TIMEOUT",
                    "ML_MODEL_INVALID_RESPONSE",
                    "ML_SCORE_MISSING",
                    "ML_SCORE_OUT_OF_RANGE"
            );
        }
        if (FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId)) {
            return List.of(
                    "VELOCITY_FEATURES_UNAVAILABLE",
                    "VELOCITY_FEATURE_TYPE_INVALID",
                    "VELOCITY_FEATURE_VALUE_INVALID",
                    "VELOCITY_FEATURES_INCONSISTENT",
                    "TRANSACTION_VELOCITY"
            );
        }
        if (FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId)) {
            return List.of(
                    "DEVICE_EVIDENCE_NOT_ADMITTED",
                    "DEVICE_EVIDENCE_UNAVAILABLE",
                    "DEVICE_SIGNALS_UNSUPPORTED",
                    "DEVICE_EVIDENCE_UNTRUSTED",
                    "DEVICE_SCORE_NOT_CALIBRATED"
            );
        }
        throw new IllegalArgumentException("unknown engine fixture id");
    }

    private List<String> flattenReasonCodes(List<EngineIntelligenceEngineProjection> engines) {
        return engines.stream().flatMap(engine -> engine.reasonCodes().stream()).toList();
    }

    private void assertReasonCodeProfile(
            EngineIntelligenceFeedbackDatasetRecordMapper mapper,
            EngineIntelligenceFeedbackDocument feedback,
            AlertDocument alert,
            List<EngineIntelligenceEngineProjection> engines,
            int expectedOccurrenceCount
    ) {
        EngineIntelligenceFeedbackDatasetRecord record = mapper.map(
                feedback, alert, projectionWithSignals(engines, List.of()));
        assertThat(record.reasonCodes()).hasSize(expectedOccurrenceCount)
                .containsExactlyElementsOf(flattenReasonCodes(engines));
        assertThat(record.reasonCodesByEngine().keySet())
                .containsExactlyElementsOf(engines.stream()
                        .filter(engine -> engine.status() != FraudEngineStatus.SKIPPED)
                        .map(EngineIntelligenceEngineProjection::engineId)
                        .toList());
        for (EngineIntelligenceEngineProjection engine : engines) {
            if (engine.status() == FraudEngineStatus.SKIPPED) {
                assertThat(record.reasonCodesByEngine()).doesNotContainKey(engine.engineId());
            } else {
                assertThat(record.reasonCodesByEngine().get(engine.engineId())).containsExactlyElementsOf(engine.reasonCodes());
            }
        }
    }

    private EngineIntelligenceDiagnosticSignalProjection diagnosticSignal(
            String engineId,
            FraudEngineType engineType,
            String reasonCode
    ) {
        return new EngineIntelligenceDiagnosticSignalProjection(
                engineId,
                engineType,
                FraudEngineStatus.AVAILABLE,
                EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                reasonCode
        );
    }

    private EngineIntelligenceDiagnosticSignalProjection diagnosticSignalForEngine(
            String engineId,
            FraudEngineType engineType,
            String reasonCode
    ) {
        boolean device = FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId);
        return new EngineIntelligenceDiagnosticSignalProjection(
                engineId,
                engineType,
                device ? FraudEngineStatus.DEGRADED : FraudEngineStatus.AVAILABLE,
                device ? EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL : EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                device ? null : RiskLevel.HIGH,
                device ? EngineIntelligenceScoreBucket.UNAVAILABLE : EngineIntelligenceScoreBucket.HIGH,
                reasonCode
        );
    }

    private String validReasonCodeFor(FraudEngineType engineType) {
        return switch (engineType) {
            case RULES -> "HIGH_RISK_FLAGS_PRESENT";
            case ML_MODEL -> "ML_MODEL_SIGNAL";
            case VELOCITY -> "VELOCITY_FEATURES_UNAVAILABLE";
            case DEVICE_RISK -> "DEVICE_SCORE_NOT_CALIBRATED";
            default -> throw new IllegalArgumentException("engine type has no reason-code fixture");
        };
    }

    private void assertCorruptedProjection(
            EngineIntelligenceFeedbackDatasetRecordMapper mapper,
            EngineIntelligenceFeedbackDocument feedback,
            AlertDocument alert,
            EngineIntelligenceProjection projection
    ) {
        assertThatThrownBy(() -> mapper.map(feedback, alert, projection))
                .isInstanceOf(EngineIntelligenceFeedbackDatasetRecordMapper.CorruptedDatasetSourceException.class)
                .hasMessage(EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION.name());
    }

    private void assertSemanticCorruptionsFailClosed(List<SemanticCorruptionCase> cases) {
        List<String> exportedCases = new ArrayList<>();
        for (SemanticCorruptionCase corruptionCase : cases) {
            EngineIntelligenceFeedbackDatasetExportResult result = exportWithProjection(corruptionCase.projection());
            if (result.failureReason() != EngineIntelligenceFeedbackDatasetExportFailureReason.CORRUPTED_PROJECTION
                    || !result.records().isEmpty()) {
                exportedCases.add("%s [%s]: failureReason=%s, recordsReturned=%d".formatted(
                        corruptionCase.name(),
                        corruptionCase.invariant(),
                        result.failureReason(),
                        result.recordsReturned()
                ));
            }
        }
        assertThat(exportedCases).as("uncanonical persisted projections must fail closed").isEmpty();
    }

    private ScoringOccurrenceOwnership occurrence() {
        return new ScoringOccurrenceOwnership("event-dataset", FROM, "a".repeat(64));
    }

    private EngineIntelligenceEngineProjection engine(FraudEngineType engineType, String engineId) {
        return engine(engineType, engineId, List.of(validReasonCodeFor(engineType)));
    }

    private EngineIntelligenceEngineProjection skippedEngine(String engineId) {
        return new EngineIntelligenceEngineProjection(
                engineId,
                FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow(),
                FraudEngineStatus.SKIPPED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of()
        );
    }

    private EngineIntelligenceEngineProjection engine(
            FraudEngineType engineType,
            String engineId,
            List<String> reasonCodes
    ) {
        MlModelIdentity modelIdentity = engineType == FraudEngineType.ML_MODEL
                ? new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2")
                : null;
        return new EngineIntelligenceEngineProjection(
                engineId,
                engineType,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                reasonCodes,
                modelIdentity
        );
    }

    private EngineIntelligenceEngineProjection unavailableEngine(
            FraudEngineType engineType,
            String engineId,
            String reasonCode
    ) {
        return new EngineIntelligenceEngineProjection(
                engineId,
                engineType,
                FraudEngineStatus.UNAVAILABLE,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of(reasonCode)
        );
    }

    private record LookupFixture(
            EngineIntelligenceFeedbackDatasetQueryRepository feedbacks,
            AlertRepository alerts,
            EngineIntelligenceProjectionRepository projections
    ) {
    }

    private record SemanticCorruptionCase(
            String name,
            String invariant,
            EngineIntelligenceProjection projection
    ) {
    }
}
