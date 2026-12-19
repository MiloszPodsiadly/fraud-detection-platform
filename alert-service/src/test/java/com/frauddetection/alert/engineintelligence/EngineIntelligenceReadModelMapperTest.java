package com.frauddetection.alert.engineintelligence;

import tools.jackson.databind.ObjectMapper;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModel;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModelMapper;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceProjectionReadUnavailableException;
import com.frauddetection.alert.mapper.EngineIntelligenceResponseMapper;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class EngineIntelligenceReadModelMapperTest {

    private static final List<String> FORBIDDEN_INTERNAL_FIELDS = List.of(
            "rawEvidence", "rawContribution", "featureSnapshot", "featureVector", "rawPayload", "payload",
            "endpoint", "token", "secret", "stacktrace", "exceptionMessage", "internalAggregation",
            "FraudEngineAggregationResult", "NormalizedFraudEngineResult", "ScoringContext", "rawMlResponse",
            "_id", "createdAt", "updatedAt", "EngineIntelligenceProjection"
    );
    private static final List<String> FORBIDDEN_DECISION_FIELDS = List.of(
            "finalDecision", "recommendedAction", "approve", "decline", "block", "winningEngine",
            "platformRiskScore", "paymentAuthorization"
    );

    private final EngineIntelligenceReadModelMapper mapper = new EngineIntelligenceReadModelMapper();
    private final ObjectMapper objectMapper = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();

    @Test
    void mapsProjectionToBoundedReadModel() {
        EngineIntelligenceReadModel response = mapper.map(fullProjection());

        assertThat(response.transactionId()).isEqualTo("txn-fdp96-001");
        assertThat(response.available()).isTrue();
        assertThat(response.generatedAt()).isEqualTo(EngineIntelligenceProjectionTestFixtures.GENERATED_AT);
        assertThat(response.engineCount()).isEqualTo(6);
        assertThat(response.diagnosticSignalCount()).isEqualTo(2);
        assertThat(response.warningCount()).isEqualTo(2);
    }

    @Test
    void mapsUnconfiguredCandidatesAsNotEvaluatedInTheCanonicalSixEngineContract() {
        EngineIntelligenceProjection projection = new EngineIntelligenceProjectionMapper(
                new EngineIntelligenceProjectionPolicy()
        ).map(
                "txn-unconfigured-candidates",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                EngineIntelligenceProjectionTestFixtures.candidatesNotEvaluatedSummary(),
                null
        ).projection().orElseThrow();

        var readModel = mapper.map(projection);
        var response = new EngineIntelligenceResponseMapper().toResponse(readModel);

        assertThat(response.engines()).hasSize(6);
        assertThat(response.engines()).extracting(engine -> engine.engineId())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
        assertThat(response.engines().subList(2, 6)).allSatisfy(engine -> {
            assertThat(engine.status()).isEqualTo(com.frauddetection.alert.api.EngineIntelligenceEngineStatusResponse.NOT_APPLICABLE);
            assertThat(engine.riskLevel()).isNull();
            assertThat(engine.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
            assertThat(engine.reasonCodes()).isEmpty();
            assertThat(engine.modelIdentity()).isNull();
        });
        assertThat(response.status()).isEqualTo(com.frauddetection.alert.api.EngineIntelligenceResponseStatus.AVAILABLE);
    }

    @Test
    void requiredRulesAndMlSkippedInStoredProjectionFailClosedOnPublicReadPath() {
        EngineIntelligenceProjection valid = fullProjection();
        for (String requiredEngineId : List.of("rules.primary", "ml.python.primary")) {
            EngineIntelligenceProjection corrupted = new EngineIntelligenceProjection(
                    valid.getTransactionId(),
                    valid.scoringOccurrenceOwnership(),
                    valid.getGeneratedAt(),
                    valid.getComparisonType(),
                    valid.getComparedEngineIds(),
                    valid.getComparisonStatus(),
                    valid.getRiskMismatchStatus(),
                    valid.getScoreDeltaBucket(),
                    valid.getEngines().stream().map(engine -> requiredEngineId.equals(engine.engineId())
                            ? new EngineIntelligenceEngineProjection(
                                    engine.engineId(),
                                    engine.engineType(),
                                    FraudEngineStatus.SKIPPED,
                                    null,
                                    EngineIntelligenceScoreBucket.UNAVAILABLE,
                                    List.of(),
                                    null
                            )
                            : engine).toList(),
                    valid.getDiagnosticSignals(),
                    valid.getWarnings(),
                    valid.getCreatedAt(),
                    valid.getUpdatedAt()
            );

            assertThatThrownBy(() -> new EngineIntelligenceResponseMapper()
                    .toResponse(mapper.map(corrupted)))
                    .as("required engine %s", requiredEngineId)
                    .isInstanceOf(EngineIntelligenceProjectionReadUnavailableException.class)
                    .hasMessage("Engine intelligence projection is temporarily unavailable.");
        }
    }

    @Test
    void mapsComparisonAsAgreementStatusRiskMismatchAndScoreDelta() {
        var comparison = mapper.map(fullProjection()).comparison();

        assertThat(comparison.comparisonType()).isEqualTo(EngineIntelligenceComparisonType.RULES_VS_ML);
        assertThat(comparison.comparedEngineIds()).containsExactly("rules.primary", "ml.python.primary");
        assertThat(comparison.agreementStatus()).isEqualTo(EngineIntelligenceAgreementStatus.PARTIAL);
        assertThat(comparison.riskMismatchStatus()).isEqualTo(EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE);
        assertThat(comparison.scoreDeltaBucket()).isEqualTo(EngineIntelligenceScoreDeltaBucket.UNAVAILABLE);
    }

    @Test
    void doesNotExposeMongoMetadataRawInternalFieldsOrProjectionClassNames() throws Exception {
        String serialized = objectMapper.writeValueAsString(mapper.map(fullProjection()));

        assertThat(serialized).doesNotContain(FORBIDDEN_INTERNAL_FIELDS.toArray(String[]::new));
    }

    @Test
    void doesNotExposeDecisioningFields() throws Exception {
        String serialized = objectMapper.writeValueAsString(mapper.map(fullProjection()));

        assertThat(serialized).doesNotContain(FORBIDDEN_DECISION_FIELDS.toArray(String[]::new));
    }

    @Test
    void timeoutEngineHasRiskLevelNull() {
        var timeoutEngine = mapper.map(fullProjection()).engines().get(1);

        assertThat(timeoutEngine.status()).isEqualTo(FraudEngineStatus.TIMEOUT);
        assertThat(timeoutEngine.riskLevel()).isNull();
    }

    @Test
    void readModelExposesProjectedMlModelIdentityWithoutRecomputation() {
        EngineIntelligenceProjection projection = new EngineIntelligenceProjectionMapper(
                new EngineIntelligenceProjectionPolicy()
        ).map(
                "txn-ml-identity",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                EngineIntelligenceProjectionTestFixtures.disagreementSummary(),
                null
        ).projection().orElseThrow();

        var readModel = mapper.map(projection);

        assertThat(readModel.engines())
                .filteredOn(engine -> engine.engineId().equals("ml.python.primary"))
                .singleElement()
                .satisfies(engine -> assertThat(engine.modelIdentity().featureContractVersion())
                        .isEqualTo("feature-contract-v2"));
    }

    @Test
    void availableMlProjectionWithoutModelIdentityFailsClosed() {
        EngineIntelligenceProjection source = fullProjection();
        EngineIntelligenceEngineProjection ml = source.getEngines().get(1);
        EngineIntelligenceProjection modelIdentityFree = new EngineIntelligenceProjection(
                source.getTransactionId(),
                source.scoringOccurrenceOwnership(),
                source.getGeneratedAt(),
                source.getComparisonType(),
                source.getComparedEngineIds(),
                source.getComparisonStatus(),
                source.getRiskMismatchStatus(),
                source.getScoreDeltaBucket(),
                List.of(
                        source.getEngines().getFirst(),
                        new EngineIntelligenceEngineProjection(
                                ml.engineId(),
                                ml.engineType(),
                                FraudEngineStatus.AVAILABLE,
                                com.frauddetection.common.events.enums.RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("MODEL_HIGH_RISK")
                        )
                ),
                source.getDiagnosticSignals(),
                source.getWarnings(),
                source.getCreatedAt(),
                source.getUpdatedAt()
        );

        assertThatThrownBy(() -> mapper.map(modelIdentityFree))
                .isInstanceOf(EngineIntelligenceProjectionReadUnavailableException.class)
                .hasMessage("Engine intelligence projection is temporarily unavailable.");
    }

    @Test
    void unavailableEngineHasRiskLevelNull() {
        var unavailableEngine = mapper.map(projectionWithStatus(FraudEngineStatus.UNAVAILABLE)).engines().get(1);

        assertThat(unavailableEngine.riskLevel()).isNull();
    }

    @Test
    void degradedEngineDoesNotBecomeLowRisk() {
        var degradedEngine = mapper.map(projectionWithStatus(FraudEngineStatus.DEGRADED)).engines().get(1);

        assertThat(degradedEngine.riskLevel()).isNull();
        assertThat(degradedEngine.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void operationalSignalHasRiskLevelNull() {
        var operationalSignal = mapper.map(fullProjection()).diagnosticSignals().get(1);

        assertThat(operationalSignal.signalCategory()).isEqualTo(EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL);
        assertThat(operationalSignal.riskLevel()).isNull();
    }

    @Test
    void diagnosticDisagreementDoesNotCreateDecisioningFields() throws Exception {
        EngineIntelligenceProjection projection = new EngineIntelligenceProjectionMapper(
                new EngineIntelligenceProjectionPolicy()
        ).map(
                "txn-disagreement",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                EngineIntelligenceProjectionTestFixtures.disagreementSummary(),
                null
        ).projection().orElseThrow();

        EngineIntelligenceReadModel response = mapper.map(projection);
        String serialized = objectMapper.writeValueAsString(response);

        assertThat(response.comparison().agreementStatus()).isEqualTo(EngineIntelligenceAgreementStatus.DISAGREEMENT);
        assertThat(serialized).doesNotContain(FORBIDDEN_DECISION_FIELDS.toArray(String[]::new));
    }

    @Test
    void rejectsProjectionThatExceedsBoundedResponseSize() {
        Instant now = EngineIntelligenceProjectionTestFixtures.GENERATED_AT;
        var engine = new EngineIntelligenceEngineProjection(
                "rules.primary",
                FraudEngineType.RULES,
                FraudEngineStatus.AVAILABLE,
                null,
                EngineIntelligenceScoreBucket.NONE,
                List.of()
        );
        EngineIntelligenceProjection oversized = new EngineIntelligenceProjection(
                "txn-oversized",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                now,
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                List.of(engine, engine, engine),
                List.of(),
                List.of(),
                now,
                now
        );

        assertThatThrownBy(() -> mapper.map(oversized))
                .isInstanceOf(EngineIntelligenceProjectionReadUnavailableException.class)
                .hasMessage("Engine intelligence projection is temporarily unavailable.");
    }

    @Test
    void missingProjectionReadModelSerializesAsBoundedAvailabilityResponse() throws Exception {
        String serialized = objectMapper.writeValueAsString(EngineIntelligenceReadModel.notProjected("txn-old"));

        assertThat(serialized).isEqualTo("{\"transactionId\":\"txn-old\",\"available\":false,\"reason\":\"NOT_PROJECTED\"}");
    }

    @Test
    void corruptedProjectionWithRawEvidenceReasonCodeIsNotExposed() {
        assertRejected(
                projectionWithEngine("rules.primary", FraudEngineStatus.AVAILABLE, null, List.of("rawEvidence")),
                "rawEvidence"
        );
    }

    @Test
    void corruptedProjectionWithFeatureSnapshotEngineIdIsNotExposed() {
        assertRejected(
                projectionWithEngine("featureSnapshot", FraudEngineStatus.AVAILABLE, null, List.of()),
                "featureSnapshot"
        );
    }

    @Test
    void corruptedProjectionWithEndpointTokenSecretWarningIsNotExposed() {
        EngineIntelligenceWarningProjection warning = mock(EngineIntelligenceWarningProjection.class);
        when(warning.warningCode()).thenThrow(new IllegalStateException("endpoint token secret warning"));

        assertRejected(projection(List.of(), List.of(), List.of(warning)), "endpoint", "token", "secret");
    }

    @Test
    void corruptedProjectionWithOverlongEngineIdIsRejected() {
        assertRejected(
                projectionWithEngine("x".repeat(129), FraudEngineStatus.AVAILABLE, null, List.of()),
                "x".repeat(129)
        );
    }

    @Test
    void corruptedProjectionWithOverlongReasonCodeIsRejected() {
        assertRejected(
                projectionWithEngine("rules.primary", FraudEngineStatus.AVAILABLE, null, List.of("x".repeat(129))),
                "x".repeat(129)
        );
    }

    @Test
    void corruptedProjectionWithControlCharacterStringIsRejected() {
        assertRejected(
                projectionWithEngine("rules.primary", FraudEngineStatus.AVAILABLE, null, List.of("HIGH\nVELOCITY")),
                "HIGH\nVELOCITY"
        );
    }

    @Test
    void corruptedOperationalTimeoutWithRiskLevelIsRejectedOrSanitized() {
        assertRejected(
                projectionWithEngine("ml.python.primary", FraudEngineStatus.TIMEOUT, com.frauddetection.common.events.enums.RiskLevel.LOW, List.of("ML_MODEL_TIMEOUT")),
                "LOW"
        );
    }

    @Test
    void corruptProjectionWithPartialComparisonIdentityIsNotExposed() {
        assertRejected(projectionWithComparisonIdentity(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                null
        ));
    }

    @Test
    void corruptProjectionWithWrongComparisonEngineOrderIsNotExposed() {
        assertRejected(projectionWithComparisonIdentity(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("ml.python.primary", "rules.primary")
        ));
    }

    @Test
    void corruptAvailableProjectionWithUnavailableScoreBucketIsNotExposed() {
        assertRejected(projectionWithAvailableEngineBucket(EngineIntelligenceScoreBucket.UNAVAILABLE));
    }

    @Test
    void corruptAvailableProjectionWithNoneScoreBucketIsNotExposed() {
        assertRejected(projectionWithAvailableEngineBucket(EngineIntelligenceScoreBucket.NONE));
    }

    private EngineIntelligenceProjection fullProjection() {
        return new EngineIntelligenceProjectionMapper(new EngineIntelligenceProjectionPolicy())
                .map(
                        "txn-fdp96-001",
                        EngineIntelligenceProjectionTestFixtures.occurrence(),
                        EngineIntelligenceProjectionTestFixtures.fullSummary(),
                        null
                )
                .projection()
                .orElseThrow();
    }

    private EngineIntelligenceProjection projectionWithStatus(FraudEngineStatus status) {
        return new EngineIntelligenceProjectionMapper(new EngineIntelligenceProjectionPolicy())
                .map(
                        "txn-fdp96-operational",
                        EngineIntelligenceProjectionTestFixtures.occurrence(),
                        EngineIntelligenceProjectionTestFixtures.mlOperationalSummary(status),
                        null
                )
                .projection()
                .orElseThrow();
    }

    private EngineIntelligenceProjection projectionWithEngine(
            String engineId,
            FraudEngineStatus status,
            com.frauddetection.common.events.enums.RiskLevel riskLevel,
            List<String> reasonCodes
    ) {
        return projection(
                List.of(new EngineIntelligenceEngineProjection(
                        engineId,
                        "ml.python.primary".equals(engineId) ? FraudEngineType.ML_MODEL : FraudEngineType.RULES,
                        status,
                        riskLevel,
                        status == FraudEngineStatus.AVAILABLE
                                ? EngineIntelligenceScoreBucket.NONE
                                : EngineIntelligenceScoreBucket.UNAVAILABLE,
                        reasonCodes
                )),
                List.of(),
                List.of()
        );
    }

    private EngineIntelligenceProjection projection(
            List<EngineIntelligenceEngineProjection> engines,
            List<EngineIntelligenceDiagnosticSignalProjection> diagnosticSignals,
            List<EngineIntelligenceWarningProjection> warnings
    ) {
        Instant now = EngineIntelligenceProjectionTestFixtures.GENERATED_AT;
        return new EngineIntelligenceProjection(
                "txn-corrupted",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                now,
                null,
                null,
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                engines,
                diagnosticSignals,
                warnings,
                now,
                now
        );
    }

    private EngineIntelligenceProjection projectionWithComparisonIdentity(
            EngineIntelligenceComparisonType comparisonType,
            List<String> comparedEngineIds
    ) {
        Instant now = EngineIntelligenceProjectionTestFixtures.GENERATED_AT;
        return new EngineIntelligenceProjection(
                "txn-corrupted-comparison",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                now,
                comparisonType,
                comparedEngineIds,
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                List.of(new EngineIntelligenceEngineProjection(
                        "rules.primary",
                        FraudEngineType.RULES,
                        FraudEngineStatus.AVAILABLE,
                        com.frauddetection.common.events.enums.RiskLevel.LOW,
                        EngineIntelligenceScoreBucket.LOW,
                        List.of("HIGH_VELOCITY")
                )),
                List.of(),
                List.of(),
                now,
                now
        );
    }

    private EngineIntelligenceProjection projectionWithAvailableEngineBucket(EngineIntelligenceScoreBucket scoreBucket) {
        Instant now = EngineIntelligenceProjectionTestFixtures.GENERATED_AT;
        return new EngineIntelligenceProjection(
                "txn-corrupted-available-bucket",
                EngineIntelligenceProjectionTestFixtures.occurrence(),
                now,
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                List.of(new EngineIntelligenceEngineProjection(
                        "rules.primary",
                        FraudEngineType.RULES,
                        FraudEngineStatus.AVAILABLE,
                        com.frauddetection.common.events.enums.RiskLevel.LOW,
                        scoreBucket,
                        List.of("HIGH_VELOCITY")
                )),
                List.of(),
                List.of(),
                now,
                now
        );
    }

    private void assertRejected(EngineIntelligenceProjection projection, String... rawValues) {
        var assertion = assertThatThrownBy(() -> mapper.map(projection))
                .isInstanceOf(EngineIntelligenceProjectionReadUnavailableException.class)
                .hasMessage("Engine intelligence projection is temporarily unavailable.");
        for (String rawValue : rawValues) {
            assertion.hasMessageNotContaining(rawValue);
        }
    }
}
