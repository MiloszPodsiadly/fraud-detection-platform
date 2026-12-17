package com.frauddetection.alert.engineintelligence;

import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.common.events.intelligence.MlPredictionEvidence;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class EngineIntelligenceProjectionPolicyTest {

    private final EngineIntelligenceProjectionPolicy policy = new EngineIntelligenceProjectionPolicy();

    @Test
    void acceptsBoundedPublicContractValues() {
        assertThat(policy.validatedCopy(EngineIntelligenceProjectionTestFixtures.fullSummary()))
                .isEqualTo(EngineIntelligenceProjectionTestFixtures.fullSummary());
    }

    @Test
    void acceptsCanonicalSixEngineSummaryWithoutChangingRulesMlComparison() {
        var summary = EngineIntelligenceProjectionTestFixtures.fullSummary();

        assertThat(policy.validatedCopy(summary)).isEqualTo(summary);
        assertThat(summary.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
        assertThat(summary.comparison().comparedEngineIds()).containsExactly("rules.primary", "ml.python.primary");
    }

    @Test
    void evidenceProjectionUsesCanonicalModelIdentityPolicyWithoutFreeTextBlacklist() {
        MlPredictionEvidence source = new MlPredictionEvidence(
                0.8123d,
                RiskLevel.HIGH,
                new MlModelIdentity(
                        "python-payload-risk",
                        "2026-05-30.v1",
                        "2026-05-30.feature-contract.v1"
                ),
                "a".repeat(64),
                MlPredictionEvidenceProjectionTestSupport.EXECUTED_AT
        );

        assertThat(policy.validatedEvidenceCopy(source)).isEqualTo(source);
    }

    @Test
    void evidenceProjectionRejectsIdentityForbiddenByCanonicalPolicy() {
        MlPredictionEvidence source = mock(MlPredictionEvidence.class);
        when(source.mlScore()).thenReturn(0.8123d);
        when(source.mlRiskLevel()).thenReturn(RiskLevel.HIGH);
        when(source.modelName()).thenReturn("raw-payload-model");
        when(source.modelVersion()).thenReturn("2026-05-30.v1");
        when(source.featureContractVersion()).thenReturn("2026-05-30.feature-contract.v1");
        when(source.modelArtifactSha256()).thenReturn("a".repeat(64));
        when(source.sourceExecutionTimestamp()).thenReturn(MlPredictionEvidenceProjectionTestSupport.EXECUTED_AT);

        assertThatThrownBy(() -> policy.validatedEvidenceCopy(source))
                .isInstanceOf(EngineIntelligenceProjectionValidationException.class)
                .hasMessage(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE.name());
    }

    @Test
    void rejectsMoreThanFourEngineResultsAtThePublicContractBoundary() {
        EngineIntelligenceSummary source = summaryMock();
        when(source.engines()).thenReturn(Collections.nCopies(5, EngineIntelligenceProjectionTestFixtures.timeoutMl()));

        assertOversized(source);
    }

    @Test
    void rejectsTooManyDiagnosticSignals() {
        EngineIntelligenceSummary source = summaryMock();
        when(source.diagnosticSignals()).thenReturn(Collections.nCopies(
                6,
                EngineIntelligenceProjectionTestFixtures.operationalMlSignal()
        ));

        assertOversized(source);
    }

    @Test
    void rejectsTooManyWarnings() {
        EngineIntelligenceSummary source = summaryMock();
        when(source.warnings()).thenReturn(Collections.nCopies(11, mock(EngineIntelligenceWarningSummary.class)));

        assertOversized(source);
    }

    @Test
    void rejectsTooManyReasonCodes() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of("A", "B", "C", "D", "E", "F"));
        when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

        assertOversized(source);
    }

    @Test
    void rejectsOverlongEngineId() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("x".repeat(129), List.of("HIGH_VELOCITY"));
        when(source.engines()).thenReturn(List.of(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED);
    }

    @Test
    void rejectsOverlongReasonCode() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of("x".repeat(129)));
        when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED);
    }

    @Test
    void rejectsOverlongWarningCode() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceWarningSummary warning = warningMock("x".repeat(129));
        when(source.warnings()).thenReturn(List.of(warning));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED);
    }

    @Test
    void supportedPublicReasonCodeProjects() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of("HIGH_VELOCITY"));
        when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

        assertThat(policy.validatedCopy(source).engines().getFirst().reasonCodes())
                .containsExactly("HIGH_VELOCITY");
    }

    @Test
    void unsupportedReasonCodeRejectedByPublicContract() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of("NOT_ALLOWLISTED"));
        when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED);
    }

    @Test
    void reasonCodeOwnedByAnotherEngineIsRejectedAtProjectionBoundary() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of("ML_MODEL_TIMEOUT"));
        when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED);
    }

    @Test
    void rejectsForbiddenRawEngineId() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rawEvidence.primary", List.of("HIGH_VELOCITY"));
        when(source.engines()).thenReturn(List.of(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void rawTokenRejectedByAlertServiceStoragePolicy() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of("raw_payload"));
        when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void rejectsForbiddenRawWarningCode() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceWarningSummary warning = warningMock("rawContribution");
        when(source.warnings()).thenReturn(List.of(warning));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void rejectsForbiddenEndpointTokenSecretStacktraceText() {
        for (String value : List.of("endpoint", "token", "secret", "stack trace", "exception", "debug")) {
            EngineIntelligenceSummary source = summaryMock();
            EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of(value));
            when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

            assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
        }
    }

    @Test
    void unknownEngineIdRejectedWithEngineIdInvalid() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.secondary", List.of("HIGH_VELOCITY"));
        when(source.engines()).thenReturn(List.of(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void duplicateCanonicalEngineIdRejectedBySharedPublicContract() {
        EngineIntelligenceSummary source = summaryMock();
        List<EngineIntelligenceEngineResult> engines = List.of(
                engineMock("rules.primary", List.of("HIGH_VELOCITY")),
                engineMock("rules.primary", List.of("HIGH_VELOCITY"))
        );
        when(source.engines()).thenReturn(engines);

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void outOfOrderCanonicalEngineIdRejectedBySharedPublicContract() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult ml = engineMock("ml.python.primary", List.of("ML_MODEL_SIGNAL"));
        when(ml.engineType()).thenReturn(FraudEngineType.ML_MODEL);
        EngineIntelligenceEngineResult rules = engineMock("rules.primary", List.of("HIGH_VELOCITY"));
        when(source.engines()).thenReturn(List.of(ml, rules));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void warningCodeAcceptedWhenPublic() {
        EngineIntelligenceSummary source = summaryMock();
        when(source.warnings()).thenReturn(List.of(new EngineIntelligenceWarningSummary(
                EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED,
                1
        )));

        assertThat(policy.validatedCopy(source).warnings())
                .containsExactly(new EngineIntelligenceWarningSummary(EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED, 1));
    }

    @Test
    void unknownWarningCodeRejected() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceWarningSummary warning = warningMock("UNKNOWN_WARNING");
        when(source.warnings()).thenReturn(List.of(warning));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void unknownEngineStatusRejected() {
        FraudEngineStatus status = mock(FraudEngineStatus.class);
        when(status.toString()).thenReturn("UNKNOWN_STATUS");
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = engineMock("rules.primary", List.of("HIGH_VELOCITY"));
        when(engine.status()).thenReturn(status);
        when(source.engines()).thenReturn(enginesWithRequiredMl(engine));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void diagnosticSignalUnsupportedReasonCodeRejected() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceDiagnosticSignal signal = diagnosticSignalMock("NOT_ALLOWLISTED");
        when(source.diagnosticSignals()).thenReturn(List.of(signal));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED);
    }

    @Test
    void acceptsOperationalStatusWithoutRiskLevel() {
        EngineIntelligenceSummary source = summaryMock();
        when(source.engines()).thenReturn(List.of(
                EngineIntelligenceProjectionTestFixtures.availableRules(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                EngineIntelligenceProjectionTestFixtures.timeoutMl()
        ));

        assertThat(policy.validatedCopy(source).engines().get(1).riskLevel()).isNull();
    }

    @Test
    void rejectsAvailableMlEngineWithoutModelIdentity() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult ml = mock(EngineIntelligenceEngineResult.class);
        when(ml.engineId()).thenReturn("ml.python.primary");
        when(ml.engineType()).thenReturn(FraudEngineType.ML_MODEL);
        when(ml.status()).thenReturn(FraudEngineStatus.AVAILABLE);
        when(ml.riskLevel()).thenReturn(RiskLevel.HIGH);
        when(ml.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.HIGH);
        when(ml.reasonCodes()).thenReturn(List.of("MODEL_HIGH_RISK"));
        when(source.engines()).thenReturn(List.of(
                EngineIntelligenceProjectionTestFixtures.availableRules(
                        RiskLevel.HIGH,
                        EngineIntelligenceScoreBucket.HIGH
                ),
                ml
        ));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void acceptsOperationalSignalWithoutRiskLevel() {
        EngineIntelligenceSummary source = summaryMock();
        when(source.diagnosticSignals()).thenReturn(List.of(EngineIntelligenceProjectionTestFixtures.operationalMlSignal()));

        assertThat(policy.validatedCopy(source).diagnosticSignals().getFirst().riskLevel()).isNull();
    }

    @Test
    void operationalStatusWithRiskLevelRejectedByPublicContract() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = operationalEngineMock(FraudEngineStatus.TIMEOUT);
        when(source.engines()).thenReturn(List.of(
                EngineIntelligenceProjectionTestFixtures.availableRules(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                engine
        ));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void unavailableEngineDoesNotStoreRiskLevel() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceEngineResult engine = operationalEngineMock(FraudEngineStatus.UNAVAILABLE);
        when(source.engines()).thenReturn(List.of(
                EngineIntelligenceProjectionTestFixtures.availableRules(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                engine
        ));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void operationalSignalDoesNotStoreRiskLevel() {
        EngineIntelligenceSummary source = summaryMock();
        EngineIntelligenceDiagnosticSignal signal = diagnosticSignalMock("ML_MODEL_TIMEOUT");
        when(signal.engineId()).thenReturn("ml.python.primary");
        when(signal.engineType()).thenReturn(FraudEngineType.ML_MODEL);
        when(signal.engineStatus()).thenReturn(FraudEngineStatus.TIMEOUT);
        when(signal.signalCategory()).thenReturn(EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL);
        when(signal.riskLevel()).thenReturn(RiskLevel.LOW);
        when(signal.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.UNAVAILABLE);
        when(source.diagnosticSignals()).thenReturn(List.of(signal));

        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE);
    }

    @Test
    void sourceIdentifiersUseIdentifierSyntaxInsteadOfFreeTextScanning() {
        assertThat(policy.validatedSourceEventId("event-secret-rawPayload")).isEqualTo("event-secret-rawPayload");
        assertThat(policy.validatedTransactionId("txn-secret-rawPayload")).isEqualTo("txn-secret-rawPayload");
        assertThat(policy.validatedCorrelationId("corr-secret-rawPayload")).isEqualTo("corr-secret-rawPayload");
    }

    @Test
    void invalidSourceIdentifierProducesOnlyBoundedReason() {
        assertThatThrownBy(() -> policy.validatedCorrelationId("correlation with spaces"))
                .isInstanceOf(EngineIntelligenceProjectionValidationException.class)
                .hasMessage(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE.name())
                .hasMessageNotContaining("correlation with spaces");
    }

    private EngineIntelligenceSummary summaryMock() {
        EngineIntelligenceSummary source = mock(EngineIntelligenceSummary.class);
        EngineIntelligenceSummary valid = EngineIntelligenceProjectionTestFixtures.fullSummary();
        when(source.generatedAt()).thenReturn(EngineIntelligenceProjectionTestFixtures.GENERATED_AT);
        when(source.engines()).thenReturn(valid.engines());
        when(source.comparison()).thenReturn(valid.comparison());
        when(source.diagnosticSignals()).thenReturn(valid.diagnosticSignals());
        when(source.warnings()).thenReturn(valid.warnings());
        return source;
    }

    private List<EngineIntelligenceEngineResult> enginesWithRequiredMl(EngineIntelligenceEngineResult rules) {
        return List.of(
                rules,
                EngineIntelligenceProjectionTestFixtures.timeoutMl(),
                skippedEngine("velocity.primary", FraudEngineType.VELOCITY),
                skippedEngine("device.primary", FraudEngineType.DEVICE_RISK),
                skippedEngine("merchant.primary", FraudEngineType.MERCHANT_RISK),
                skippedEngine("graph.primary", FraudEngineType.GRAPH_RISK)
        );
    }

    private EngineIntelligenceEngineResult skippedEngine(String id, FraudEngineType type) {
        return new EngineIntelligenceEngineResult(
                id, type, FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()
        );
    }

    private EngineIntelligenceEngineResult engineMock(String engineId, List<String> reasonCodes) {
        EngineIntelligenceEngineResult engine = mock(EngineIntelligenceEngineResult.class);
        when(engine.engineId()).thenReturn(engineId);
        when(engine.engineType()).thenReturn(FraudEngineType.RULES);
        when(engine.status()).thenReturn(FraudEngineStatus.AVAILABLE);
        when(engine.riskLevel()).thenReturn(RiskLevel.HIGH);
        when(engine.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.HIGH);
        when(engine.reasonCodes()).thenReturn(reasonCodes);
        return engine;
    }

    private EngineIntelligenceDiagnosticSignal diagnosticSignalMock(String reasonCode) {
        EngineIntelligenceDiagnosticSignal signal = mock(EngineIntelligenceDiagnosticSignal.class);
        when(signal.engineId()).thenReturn("rules.primary");
        when(signal.engineType()).thenReturn(FraudEngineType.RULES);
        when(signal.engineStatus()).thenReturn(FraudEngineStatus.AVAILABLE);
        when(signal.signalCategory()).thenReturn(EngineIntelligenceSignalCategory.FRAUD_SIGNAL);
        when(signal.riskLevel()).thenReturn(RiskLevel.HIGH);
        when(signal.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.HIGH);
        when(signal.reasonCode()).thenReturn(reasonCode);
        return signal;
    }

    private EngineIntelligenceEngineResult operationalEngineMock(FraudEngineStatus status) {
        EngineIntelligenceEngineResult engine = mock(EngineIntelligenceEngineResult.class);
        when(engine.engineId()).thenReturn("ml.python.primary");
        when(engine.engineType()).thenReturn(FraudEngineType.ML_MODEL);
        when(engine.status()).thenReturn(status);
        when(engine.riskLevel()).thenReturn(RiskLevel.LOW);
        when(engine.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.UNAVAILABLE);
        when(engine.reasonCodes()).thenReturn(List.of("ML_MODEL_TIMEOUT"));
        return engine;
    }

    private EngineIntelligenceWarningSummary warningMock(String codeName) {
        EngineIntelligenceWarningCode code = mock(EngineIntelligenceWarningCode.class);
        when(code.toString()).thenReturn(codeName);
        EngineIntelligenceWarningSummary warning = mock(EngineIntelligenceWarningSummary.class);
        when(warning.code()).thenReturn(code);
        when(warning.count()).thenReturn(1);
        return warning;
    }

    private void assertOversized(EngineIntelligenceSummary source) {
        assertValidation(source, EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED);
    }

    private void assertValidation(
            EngineIntelligenceSummary source,
            EngineIntelligenceProjectionOmissionReason reason
    ) {
        assertThatThrownBy(() -> policy.validatedCopy(source))
                .isInstanceOf(EngineIntelligenceProjectionValidationException.class)
                .hasMessage(reason.name());
    }
}
