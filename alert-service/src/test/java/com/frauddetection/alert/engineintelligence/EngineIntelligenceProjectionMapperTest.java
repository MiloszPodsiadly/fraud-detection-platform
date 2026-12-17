package com.frauddetection.alert.engineintelligence;

import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class EngineIntelligenceProjectionMapperTest {

    private static final Instant NOW = Instant.parse("2026-06-02T08:00:00Z");

    private final EngineIntelligenceProjectionMapper mapper = new EngineIntelligenceProjectionMapper(
            new EngineIntelligenceProjectionPolicy(),
            Clock.fixed(NOW, ZoneOffset.UTC)
    );

    @Test
    void nullEngineIntelligenceReturnsEmptyProjection() {
        assertOmitted(
                mapper.map("txn-1", EngineIntelligenceProjectionTestFixtures.occurrence(), null, null),
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_ABSENT
        );
    }

    @Test
    void missingOccurrenceIdentityFailsClosed() {
        assertOmitted(
                mapper.map("txn-1", null, EngineIntelligenceProjectionTestFixtures.minimalSummary(), null),
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE
        );
    }

    @Test
    void canonicalMapperPreservesExactOccurrenceOwnership() {
        ScoringOccurrenceOwnership ownership = new ScoringOccurrenceOwnership(
                "event-exact",
                Instant.parse("2026-06-02T07:59:59.123456Z"),
                "b".repeat(64)
        );

        EngineIntelligenceProjection projection = mapper.map(
                "txn-1",
                ownership,
                EngineIntelligenceProjectionTestFixtures.minimalSummary(),
                null
        ).projection().orElseThrow();

        assertThat(projection.scoringOccurrenceOwnership()).isEqualTo(ownership);
        assertThat(projection.getSourceEventFingerprint()).isEqualTo(ownership.sourceEventFingerprint());
    }

    @Test
    void invalidShapeUsesTypedOmissionReason() {
        assertOmitted(
                mapper.map(
                        "txn invalid",
                        EngineIntelligenceProjectionTestFixtures.occurrence(),
                        EngineIntelligenceProjectionTestFixtures.minimalSummary(),
                        null
                ),
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE
        );
    }

    @Test
    void minimalEngineIntelligenceMapsToProjection() {
        EngineIntelligenceProjection projection = mapped(EngineIntelligenceProjectionTestFixtures.minimalSummary());

        assertThat(projection.getEngineCount()).isEqualTo(6);
        assertThat(projection.getDiagnosticSignalCount()).isZero();
        assertThat(projection.getWarningCount()).isZero();
    }

    @Test
    void fullBoundedEngineIntelligenceMapsToProjection() {
        EngineIntelligenceProjection projection = mapped(EngineIntelligenceProjectionTestFixtures.fullSummary());

        assertThat(projection.getEngines()).hasSize(6);
        assertThat(projection.getDiagnosticSignals()).hasSize(2);
        assertThat(projection.getWarnings()).hasSize(2);
    }

    @Test
    void availableMlModelIdentityMapsToProjection() {
        EngineIntelligenceProjection projection = mapped(EngineIntelligenceProjectionTestFixtures.disagreementSummary());

        assertThat(projection.getEngines())
                .filteredOn(engine -> engine.engineId().equals("ml.python.primary"))
                .singleElement()
                .satisfies(engine -> assertThat(engine.modelIdentity().modelVersion())
                        .isEqualTo("2026-05-30.v1"));
        assertThat(projection.getEngines())
                .filteredOn(engine -> engine.engineId().equals("rules.primary"))
                .singleElement()
                .satisfies(engine -> assertThat(engine.modelIdentity()).isNull());
    }

    @Test
    void incompleteCanonicalEngineInventoryUsesTypedOmissionReason() {
        EngineIntelligenceSummary summary = summaryMock();
        EngineIntelligenceEngineResult rules = new EngineIntelligenceEngineResult(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH,
                List.of("HIGH_VELOCITY")
        );
        when(summary.engines()).thenReturn(List.of(rules, EngineIntelligenceProjectionTestFixtures.timeoutMl()));

        assertOmitted(
                mapper.map("txn-1", EngineIntelligenceProjectionTestFixtures.occurrence(), summary, null),
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE
        );
    }

    @Test
    void oversizedPayloadUsesTypedOmissionReason() {
        EngineIntelligenceSummary summary = summaryMock();
        EngineIntelligenceEngineResult rules = mock(EngineIntelligenceEngineResult.class);
        when(rules.engineId()).thenReturn("rules.primary");
        when(rules.engineType()).thenReturn(FraudEngineType.RULES);
        when(rules.status()).thenReturn(FraudEngineStatus.AVAILABLE);
        when(rules.riskLevel()).thenReturn(RiskLevel.HIGH);
        when(rules.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.HIGH);
        when(rules.reasonCodes()).thenReturn(Collections.nCopies(6, "HIGH_VELOCITY"));
        when(summary.engines()).thenReturn(List.of(rules, EngineIntelligenceProjectionTestFixtures.timeoutMl()));

        assertOmitted(
                mapper.map("txn-1", EngineIntelligenceProjectionTestFixtures.occurrence(), summary, null),
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_OVERSIZED
        );
    }

    @Test
    void unsupportedReasonCodeUsesTypedOmissionReason() {
        EngineIntelligenceSummary summary = summaryMock();
        EngineIntelligenceEngineResult engine = mock(EngineIntelligenceEngineResult.class);
        when(engine.engineId()).thenReturn("rules.primary");
        when(engine.engineType()).thenReturn(FraudEngineType.RULES);
        when(engine.status()).thenReturn(FraudEngineStatus.AVAILABLE);
        when(engine.riskLevel()).thenReturn(RiskLevel.HIGH);
        when(engine.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.HIGH);
        when(engine.reasonCodes()).thenReturn(List.of("NOT_ALLOWLISTED"));
        when(summary.engines()).thenReturn(canonicalEnginesWithRules(engine));

        assertOmitted(
                mapper.map("txn-1", EngineIntelligenceProjectionTestFixtures.occurrence(), summary, null),
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED
        );
    }

    @Test
    void rawTokenRejectedWithoutMessageClassification() {
        EngineIntelligenceSummary summary = summaryMock();
        EngineIntelligenceEngineResult engine = mock(EngineIntelligenceEngineResult.class);
        when(engine.engineId()).thenReturn("rules.primary");
        when(engine.engineType()).thenReturn(FraudEngineType.RULES);
        when(engine.status()).thenReturn(FraudEngineStatus.AVAILABLE);
        when(engine.riskLevel()).thenReturn(RiskLevel.HIGH);
        when(engine.scoreBucket()).thenReturn(EngineIntelligenceScoreBucket.HIGH);
        when(engine.reasonCodes()).thenReturn(List.of("rawPayload"));
        when(summary.engines()).thenReturn(canonicalEnginesWithRules(engine));

        assertOmitted(
                mapper.map("txn-1", EngineIntelligenceProjectionTestFixtures.occurrence(), summary, null),
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE
        );
    }

    @Test
    void rawEvidenceIsNotMapped() {
        assertProjectionModelDoesNotDeclare("rawEvidence", "evidenceDescription", "evidenceTitle");
    }

    @Test
    void rawContributionIsNotMapped() {
        assertProjectionModelDoesNotDeclare("rawContribution", "contributionValue");
    }

    @Test
    void internalAggregationTypeIsNotMapped() {
        assertProjectionModelDoesNotDeclare("aggregation", "normalizedFraudEngineResult", "fraudEngineAggregationResult");
    }

    @Test
    void operationalEngineStatusMapsWithoutRiskLevel() {
        EngineIntelligenceProjection projection = mapped(EngineIntelligenceProjectionTestFixtures.fullSummary());

        assertThat(projection.getEngines())
                .filteredOn(engine -> engine.status() == FraudEngineStatus.TIMEOUT)
                .singleElement()
                .satisfies(engine -> assertThat(engine.riskLevel()).isNull());
    }

    @Test
    void operationalDiagnosticSignalMapsWithoutRiskLevel() {
        EngineIntelligenceProjection projection = mapped(EngineIntelligenceProjectionTestFixtures.fullSummary());

        assertThat(projection.getDiagnosticSignals())
                .filteredOn(signal -> signal.engineStatus() == FraudEngineStatus.TIMEOUT)
                .singleElement()
                .satisfies(signal -> assertThat(signal.riskLevel()).isNull());
    }

    @Test
    void diagnosticDisagreementMapsAsDiagnosticOnly() {
        EngineIntelligenceProjection projection = mapped(EngineIntelligenceProjectionTestFixtures.disagreementSummary());

        assertThat(projection.getComparisonStatus()).isEqualTo(EngineIntelligenceAgreementStatus.DISAGREEMENT);
        assertThat(projection.getRiskMismatchStatus()).isEqualTo(EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH);
        assertThat(projection.getScoreDeltaBucket()).isEqualTo(EngineIntelligenceScoreDeltaBucket.LARGE);
        assertProjectionModelDoesNotDeclare("finalDecision", "recommendedAction", "alertSeverity");
    }

    @Test
    void mapperDoesNotInspectExceptionMessageForKnownValidationFailures() throws Exception {
        assertThat(readMapperSource())
                .doesNotContain("getMessage()", "classify(");
    }

    private List<EngineIntelligenceEngineResult> canonicalEnginesWithRules(EngineIntelligenceEngineResult rules) {
        return List.of(
                rules,
                EngineIntelligenceProjectionTestFixtures.timeoutMl(),
                new EngineIntelligenceEngineResult("velocity.primary", FraudEngineType.VELOCITY,
                        FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()),
                new EngineIntelligenceEngineResult("device.primary", FraudEngineType.DEVICE_RISK,
                        FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()),
                new EngineIntelligenceEngineResult("merchant.primary", FraudEngineType.MERCHANT_RISK,
                        FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()),
                new EngineIntelligenceEngineResult("graph.primary", FraudEngineType.GRAPH_RISK,
                        FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of())
        );
    }

    private EngineIntelligenceProjection mapped(EngineIntelligenceSummary summary) {
        return mapper.map(
                "txn-1",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                summary,
                null
        ).projection().orElseThrow();
    }

    private EngineIntelligenceSummary summaryMock() {
        EngineIntelligenceSummary source = mock(EngineIntelligenceSummary.class);
        when(source.generatedAt()).thenReturn(EngineIntelligenceProjectionTestFixtures.GENERATED_AT);
        when(source.engines()).thenReturn(List.of());
        when(source.comparison()).thenReturn(EngineIntelligenceProjectionTestFixtures.comparison(
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
        ));
        when(source.diagnosticSignals()).thenReturn(List.of());
        when(source.warnings()).thenReturn(List.of());
        return source;
    }

    private void assertOmitted(
            EngineIntelligenceProjectionResult result,
            EngineIntelligenceProjectionOmissionReason reason
    ) {
        assertThat(result.projection()).isEmpty();
        assertThat(result.omissionReason()).contains(reason);
    }

    private void assertProjectionModelDoesNotDeclare(String... forbiddenFields) {
        assertThat(Arrays.stream(EngineIntelligenceProjection.class.getDeclaredFields()).map(Field::getName))
                .doesNotContain(forbiddenFields);
    }

    private String readMapperSource() throws IOException {
        Path current = Path.of(".").toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            Path source = candidate.resolve(
                    "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligenceProjectionMapper.java"
            );
            if (Files.isRegularFile(source)) {
                return Files.readString(source);
            }
        }
        throw new IllegalStateException("FDP95_MAPPER_SOURCE_MISSING");
    }
}
