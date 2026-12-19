package com.frauddetection.scoring.orchestration.aggregation;

import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineAgreementStatus;
import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineRiskMismatch;
import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineRiskMismatchStatus;
import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineScoreDelta;
import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineScoreDeltaStatus;

import tools.jackson.databind.ObjectMapper;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;
import org.junit.jupiter.api.Test;

import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PublicEngineIntelligenceMapperTest {
    private final FraudEngineAggregationService service =
            new FraudEngineAggregationService(FraudEngineAggregationPolicy.defaultInternalPolicy());
    private final PublicEngineIntelligenceMapper mapper = new PublicEngineIntelligenceMapper();

    @Test
    void mapsAgreementWithoutDecisioning() {
        var comparison = map(0.8d, RiskLevel.HIGH, 0.7d, RiskLevel.HIGH).comparison();

        assertThat(comparison.comparisonType()).isEqualTo(EngineIntelligenceComparisonType.RULES_VS_ML);
        assertThat(comparison.comparedEngineIds()).containsExactly("rules.primary", "ml.python.primary");
        assertThat(comparison.agreementStatus()).isEqualTo(EngineIntelligenceAgreementStatus.AGREEMENT);
    }

    @Test
    void mapsAdjacentVarianceWithoutDecisioning() {
        var summary = map(0.8d, RiskLevel.HIGH, 0.7d, RiskLevel.MEDIUM);

        assertThat(summary.comparison().agreementStatus()).isEqualTo(EngineIntelligenceAgreementStatus.ADJACENT_RISK_VARIANCE);
        assertThat(summary.comparison().riskMismatchStatus()).isEqualTo(EngineIntelligenceRiskMismatchStatus.ADJACENT_RISK_LEVEL);
    }

    @Test
    void mapsDisagreementWithoutDecline() throws Exception {
        String json = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build()
                .writeValueAsString(map(0.9d, RiskLevel.CRITICAL, 0.1d, RiskLevel.LOW));

        assertThat(json).contains("DISAGREEMENT").doesNotContainIgnoringCase("decline", "approve");
    }

    @Test
    void mapsTimeoutAsUnavailableScoreBucket() {
        var summary = mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.unavailable(
                        "ml.python.primary",
                        FraudEngineStatus.TIMEOUT,
                        "ORCHESTRATOR_ENGINE_TIMEOUT"
                )
        )));

        assertThat(summary.engines().get(1).scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void mapsAvailableMlModelIdentityOnlyForMlEngine() {
        var summary = mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK"),
                AggregationTestSupport.available(
                        "velocity.primary",
                        0.95d,
                        RiskLevel.CRITICAL,
                        "RAPID_PLN_20K_BURST"
                )
        )));

        assertThat(summary.engines().get(0).modelIdentity()).isNull();
        assertThat(summary.engines().get(1).modelIdentity().modelName())
                .isEqualTo("python-logistic-fraud-model");
        assertThat(summary.engines().get(1).modelIdentity().modelVersion())
                .isEqualTo("2026-05-30.v1");
        assertThat(summary.engines().get(1).modelIdentity().featureContractVersion())
                .isEqualTo("2026-05-30.feature-contract.v1");
        assertThat(summary.engines().get(2).modelIdentity()).isNull();
    }

    @Test
    void operationalMlResultDoesNotInventModelIdentity() {
        var summary = mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.unavailable(
                        "ml.python.primary",
                        FraudEngineStatus.TIMEOUT,
                        "ML_MODEL_TIMEOUT"
                )
        )));

        assertThat(summary.engines().get(1).modelIdentity()).isNull();
    }

    @Test
    void mapsActualRuntimeResultsIntoCanonicalSixEngineSummary() throws Exception {
        EngineIntelligenceSummary actual = mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.75d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.available("ml.python.primary", 0.25d, RiskLevel.LOW, "LOW_MODEL_RISK"),
                AggregationTestSupport.available(
                        "velocity.primary",
                        0.95d,
                        RiskLevel.CRITICAL,
                        "RAPID_PLN_20K_BURST",
                        "TRANSACTION_VELOCITY"
                )
        )));

        assertThat(actual.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactlyElementsOf(com.frauddetection.common.events.engine.FraudEngineIdentityContract.engineOrder());
        assertThat(actual.engines()).extracting(EngineIntelligenceEngineResult::status)
                .containsExactly(
                        FraudEngineStatus.AVAILABLE,
                        FraudEngineStatus.AVAILABLE,
                        FraudEngineStatus.AVAILABLE,
                        FraudEngineStatus.SKIPPED,
                        FraudEngineStatus.SKIPPED,
                        FraudEngineStatus.SKIPPED
                );
        assertThat(actual.comparison().scoreDeltaBucket()).isEqualTo(EngineIntelligenceScoreDeltaBucket.LARGE);
        assertThat(tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build()
                .writeValueAsString(actual)).doesNotContain("contractVersion");
    }

    @Test
    void disabledOptionalEnginesHaveOnlyNotEvaluatedSemantics() {
        FraudEngineAggregationResult aggregation = service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK")
        ));
        EngineIntelligenceSummary summary = mapper.map(aggregation);

        assertThat(aggregation.registeredEngineIds()).containsExactly("rules.primary", "ml.python.primary");
        assertThat(aggregation.normalizedEngineResults()).extracting(NormalizedFraudEngineResult::engineId)
                .containsExactly("rules.primary", "ml.python.primary");

        assertThat(summary.engines()).extracting(EngineIntelligenceEngineResult::status)
                .containsExactly(
                        FraudEngineStatus.AVAILABLE,
                        FraudEngineStatus.AVAILABLE,
                        FraudEngineStatus.SKIPPED,
                        FraudEngineStatus.SKIPPED,
                        FraudEngineStatus.SKIPPED,
                        FraudEngineStatus.SKIPPED
                );
        assertThat(summary.engines().subList(2, 6)).allSatisfy(engine -> {
            assertThat(engine.riskLevel()).isNull();
            assertThat(engine.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
            assertThat(engine.reasonCodes()).isEmpty();
            assertThat(engine.modelIdentity()).isNull();
        });
        assertThat(summary.diagnosticSignals()).extracting(signal -> signal.engineId())
                .contains("rules.primary", "ml.python.primary")
                .doesNotContain("velocity.primary", "device.primary", "merchant.primary", "graph.primary");
    }

    @Test
    void registeredRulesSkippedFailsClosedAtThePublicMapper() {
        FraudEngineAggregationResult aggregation = service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.unavailable("rules.primary", FraudEngineStatus.SKIPPED, "ENGINE_NOT_EVALUATED"),
                AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK")
        ));

        assertThatThrownBy(() -> mapper.map(aggregation))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_REGISTERED_ENGINE_SKIPPED");
    }

    @Test
    void registeredOptionalSkippedFailsClosedAtThePublicMapper() {
        FraudEngineAggregationResult aggregation = service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK"),
                AggregationTestSupport.unavailable(
                        "velocity.primary",
                        FraudEngineStatus.SKIPPED,
                        "ENGINE_NOT_EVALUATED"
                )
        ));

        assertThatThrownBy(() -> mapper.map(aggregation))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_REGISTERED_ENGINE_SKIPPED");
    }

    @Test
    void registeredEngineWithoutAnAggregatedResultFailsClosedInsteadOfBecomingSkipped() {
        FraudEngineAggregationResult complete = service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK"),
                AggregationTestSupport.available("velocity.primary", 0.95d, RiskLevel.CRITICAL, "RAPID_PLN_20K_BURST")
        ));
        FraudEngineAggregationResult truncated = new FraudEngineAggregationResult(
                complete.normalizedEngineResults().subList(0, 2),
                complete.registeredEngineIds(),
                complete.agreementStatus(),
                complete.scoreDelta(),
                complete.riskMismatch(),
                complete.strongestSignals(),
                complete.warnings(),
                complete.generatedAt()
        );

        assertThatThrownBy(() -> mapper.map(truncated))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_REGISTERED_ENGINE_RESULT_MISSING");
    }

    @Test
    void mapsScoreDeltaBucketFromExactAggregationDeltaNotPublicScoreBuckets() {
        EngineIntelligenceSummary samePublicBucketMediumDelta =
                map(0.26d, RiskLevel.HIGH, 0.50d, RiskLevel.HIGH);
        EngineIntelligenceSummary lowHighLargeDelta =
                map(0.10d, RiskLevel.HIGH, 0.60d, RiskLevel.LOW);

        assertThat(samePublicBucketMediumDelta.engines()).extracting(EngineIntelligenceEngineResult::scoreBucket)
                .containsExactly(EngineIntelligenceScoreBucket.MEDIUM, EngineIntelligenceScoreBucket.MEDIUM,
                        EngineIntelligenceScoreBucket.UNAVAILABLE, EngineIntelligenceScoreBucket.UNAVAILABLE,
                        EngineIntelligenceScoreBucket.UNAVAILABLE, EngineIntelligenceScoreBucket.UNAVAILABLE);
        assertThat(samePublicBucketMediumDelta.comparison().scoreDeltaBucket())
                .isEqualTo(EngineIntelligenceScoreDeltaBucket.MEDIUM);
        assertThat(lowHighLargeDelta.engines()).extracting(EngineIntelligenceEngineResult::scoreBucket)
                .containsExactly(EngineIntelligenceScoreBucket.LOW, EngineIntelligenceScoreBucket.HIGH,
                        EngineIntelligenceScoreBucket.UNAVAILABLE, EngineIntelligenceScoreBucket.UNAVAILABLE,
                        EngineIntelligenceScoreBucket.UNAVAILABLE, EngineIntelligenceScoreBucket.UNAVAILABLE);
        assertThat(lowHighLargeDelta.comparison().scoreDeltaBucket())
                .isEqualTo(EngineIntelligenceScoreDeltaBucket.LARGE);
    }

    @Test
    void mapsExactComparableDeltaBoundaries() {
        assertScoreDeltaBucket(0.50d, 0.50d, EngineIntelligenceScoreDeltaBucket.NONE);
        assertScoreDeltaBucket(0.15d, 0.00d, EngineIntelligenceScoreDeltaBucket.SMALL);
        assertScoreDeltaBucket(0.1501d, 0.00d, EngineIntelligenceScoreDeltaBucket.MEDIUM);
        assertScoreDeltaBucket(0.35d, 0.00d, EngineIntelligenceScoreDeltaBucket.MEDIUM);
        assertScoreDeltaBucket(0.3501d, 0.00d, EngineIntelligenceScoreDeltaBucket.LARGE);
        assertScoreDeltaBucket(1.00d, 0.00d, EngineIntelligenceScoreDeltaBucket.LARGE);
    }

    @Test
    void mapsOperationalRulesOrMlDeltaAsUnavailable() {
        var summary = mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                AggregationTestSupport.unavailable(
                        "ml.python.primary",
                        FraudEngineStatus.TIMEOUT,
                        "ML_MODEL_TIMEOUT"
                )
        )));

        assertThat(summary.comparison().scoreDeltaBucket()).isEqualTo(EngineIntelligenceScoreDeltaBucket.UNAVAILABLE);
    }

    @Test
    void rejectsAvailableRulesAndMlWhenAggregationDeltaIsUnavailable() {
        assertThatThrownBy(() -> mapper.map(new FraudEngineAggregationResult(
                requiredAvailableRulesAndMl(),
                List.of("rules.primary", "ml.python.primary"),
                FraudEngineAgreementStatus.AGREEMENT,
                new FraudEngineScoreDelta(FraudEngineScoreDeltaStatus.UNAVAILABLE_MISSING_SCORE, null),
                new FraudEngineRiskMismatch(FraudEngineRiskMismatchStatus.SAME_RISK_LEVEL),
                List.of(),
                List.of(),
                AggregationTestSupport.GENERATED_AT
        ))).hasMessage("ENGINE_INTELLIGENCE_COMPARISON_DELTA_INCONSISTENT");
    }

    @Test
    void rejectsOperationalRulesOrMlWhenAggregationDeltaIsAvailable() {
        assertThatThrownBy(() -> mapper.map(new FraudEngineAggregationResult(
                List.of(
                        availableRules(),
                        AggregationTestSupport.normalized(
                                "ml.python.primary",
                                FraudEngineStatus.TIMEOUT,
                                null,
                                null,
                                "ML_MODEL_TIMEOUT"
                        )
                ),
                List.of("rules.primary", "ml.python.primary"),
                FraudEngineAgreementStatus.PARTIAL,
                new FraudEngineScoreDelta(FraudEngineScoreDeltaStatus.AVAILABLE, 0.1d),
                new FraudEngineRiskMismatch(FraudEngineRiskMismatchStatus.NOT_COMPARABLE),
                List.of(),
                List.of(),
                AggregationTestSupport.GENERATED_AT
        ))).isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_COMPARISON_DELTA_INCONSISTENT");
    }

    @Test
    void mapsMissingScoreAsUnavailableNotZero() {
        FraudEngineAggregationResult result = resultWithNormalizedEngine(
                AggregationTestSupport.normalized("rules.primary", FraudEngineStatus.AVAILABLE, null, RiskLevel.HIGH, "HIGH_VELOCITY")
        );

        assertThat(mapper.map(result).engines().getFirst().scoreBucket())
                .isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE)
                .isNotEqualTo(EngineIntelligenceScoreBucket.LOW);
    }

    @Test
    void mapsTimeoutEngineRiskLevelToNull() {
        assertMappedEngineRiskLevelIsNull(FraudEngineStatus.TIMEOUT, RiskLevel.LOW);
    }

    @Test
    void mapsUnavailableEngineRiskLevelToNull() {
        assertMappedEngineRiskLevelIsNull(FraudEngineStatus.UNAVAILABLE, RiskLevel.HIGH);
    }

    @Test
    void mapsDegradedEngineRiskLevelToNull() {
        assertMappedEngineRiskLevelIsNull(FraudEngineStatus.DEGRADED, RiskLevel.MEDIUM);
    }

    @Test
    void rejectsRegisteredRulesResultWithSkippedStatusEvenWhenEmpty() {
        assertRegisteredSkippedEngineRejected("rules.primary");
    }

    @Test
    void rejectsRegisteredMlResultWithSkippedStatusEvenWhenEmpty() {
        assertRegisteredSkippedEngineRejected("ml.python.primary");
    }

    @Test
    void rejectsRegisteredOptionalResultWithSkippedStatusEvenWhenEmpty() {
        assertRegisteredSkippedEngineRejected("velocity.primary");
    }

    @Test
    void mapsAvailableEngineRiskLevel() {
        assertThat(mapper.map(resultWithNormalizedEngine(
                AggregationTestSupport.normalized(
                        "rules.primary",
                        FraudEngineStatus.AVAILABLE,
                        0.8d,
                        RiskLevel.HIGH,
                        "HIGH_VELOCITY"
                )
        )).engines().getFirst().riskLevel()).isEqualTo(RiskLevel.HIGH);
    }

    @Test
    void mapsOperationalDiagnosticSignalRiskLevelToNull() {
        assertThat(mapper.map(resultWithSignal(signal(
                FraudEngineStatus.TIMEOUT,
                RiskLevel.HIGH,
                0.9d,
                FraudEngineSignalCategory.OPERATIONAL_SIGNAL
        ))).diagnosticSignals().getFirst().riskLevel()).isNull();
    }

    @Test
    void serializedTimeoutEngineIntelligenceDoesNotContainRiskLevelLow() throws Exception {
        String json = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build().writeValueAsString(mapper.map(
                resultWithNormalizedEngine(AggregationTestSupport.normalized(
                        "rules.primary",
                        FraudEngineStatus.TIMEOUT,
                        0.1d,
                        RiskLevel.LOW,
                        "HIGH_VELOCITY"
                ))
        ));

        assertThat(json).doesNotContain("\"riskLevel\":\"LOW\"");
    }

    @Test
    void operationalDiagnosticSignalDoesNotExposeRiskLevel() {
        var summary = mapper.map(resultWithSignal(signal(
                FraudEngineStatus.TIMEOUT,
                RiskLevel.HIGH,
                0.9d,
                FraudEngineSignalCategory.OPERATIONAL_SIGNAL
        )));

        assertThat(summary.diagnosticSignals().getFirst().riskLevel()).isNull();
    }

    @Test
    void mapsOperationalSignalWithScoreToUnavailableBucket() {
        assertThat(mapper.map(resultWithSignal(signal(
                FraudEngineStatus.TIMEOUT,
                null,
                0.9d,
                FraudEngineSignalCategory.OPERATIONAL_SIGNAL
        ))).diagnosticSignals().getFirst().scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void operationalSignalDoesNotExposeAvailableScoreBucket() {
        var summary = mapper.map(resultWithSignal(signal(
                FraudEngineStatus.TIMEOUT,
                null,
                0.9d,
                FraudEngineSignalCategory.OPERATIONAL_SIGNAL
        )));

        assertThat(summary.diagnosticSignals().getFirst().scoreBucket())
                .isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void mapsDiagnosticSignalsWithoutRawEvidence() throws Exception {
        String json = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build()
                .writeValueAsString(map(0.8d, RiskLevel.HIGH, 0.7d, RiskLevel.HIGH));

        assertThat(json).contains("diagnosticSignals").doesNotContain("evidence", "description", "contribution");
    }

    @Test
    void mapsWarningsAsCodeCountsOnly() {
        var summary = mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "UNSUPPORTED_SAFE_REASON"),
                AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK")
        )));

        assertThat(summary.warnings()).containsExactly(new EngineIntelligenceWarningSummary(
                EngineIntelligenceWarningCode.REASON_CODE_UNSUPPORTED_DROPPED,
                1
        ));
    }

    @Test
    void limitsReasonCodesBeforeCreatingPublicContract() {
        var summary = mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available(
                        "rules.primary",
                        0.95d,
                        RiskLevel.CRITICAL,
                        "DEVICE_NOVELTY",
                        "COUNTRY_MISMATCH",
                        "PROXY_OR_VPN",
                        "HIGH_VELOCITY",
                        "HIGH_AMOUNT_ACTIVITY",
                        "RAPID_PLN_20K_BURST"
                ),
                AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK")
        )));

        assertThat(summary.engines().getFirst().reasonCodes()).hasSize(5);
        assertThat(summary.warnings()).contains(new EngineIntelligenceWarningSummary(
                EngineIntelligenceWarningCode.REASON_CODE_LIMIT_APPLIED,
                1
        ));
    }

    @Test
    void mapsEveryInternalWarningCodeToPublicWarningCode() {
        for (FraudEngineAggregationWarningCode code : FraudEngineAggregationWarningCode.values()) {
            assertThat(mapper.map(resultWithWarnings(List.of(
                    new FraudEngineAggregationWarning("rules.primary", code)
            ))).warnings())
                    .extracting(EngineIntelligenceWarningSummary::code)
                    .containsExactly(EngineIntelligenceWarningCode.valueOf(code.name()));
        }
    }

    @Test
    void warningMappingDoesNotUseValueOf() throws Exception {
        assertThat(Files.readString(mapperSource()))
                .doesNotContain("EngineIntelligenceWarningCode.valueOf");
    }

    @Test
    void mapperDoesNotUseAgreementStatusValueOf() throws Exception {
        assertThat(Files.readString(mapperSource()))
                .doesNotContain("EngineIntelligenceAgreementStatus.valueOf");
    }

    @Test
    void mapperDoesNotUseRiskMismatchStatusValueOf() throws Exception {
        assertThat(Files.readString(mapperSource()))
                .doesNotContain("EngineIntelligenceRiskMismatchStatus.valueOf");
    }

    @Test
    void mapperDoesNotUseSignalCategoryValueOf() throws Exception {
        assertThat(Files.readString(mapperSource()))
                .doesNotContain("EngineIntelligenceSignalCategory.valueOf");
    }

    @Test
    void allInternalAgreementStatusesHavePublicCounterparts() {
        assertPublicCounterparts(FraudEngineAgreementStatus.values(), EngineIntelligenceAgreementStatus.class);
    }

    @Test
    void allInternalRiskMismatchStatusesHavePublicCounterparts() {
        assertPublicCounterparts(FraudEngineRiskMismatchStatus.values(), EngineIntelligenceRiskMismatchStatus.class);
    }

    @Test
    void allInternalSignalCategoriesHavePublicCounterparts() {
        assertPublicCounterparts(FraudEngineSignalCategory.values(), EngineIntelligenceSignalCategory.class);
    }

    @Test
    void allInternalWarningCodesHavePublicCounterparts() {
        assertPublicCounterparts(FraudEngineAggregationWarningCode.values(), EngineIntelligenceWarningCode.class);
    }

    @Test
    void doesNotExposeInternalAggregationObject() {
        assertThat(Arrays.stream(com.frauddetection.common.events.intelligence.EngineIntelligenceSummary.class
                .getRecordComponents()).map(RecordComponent::getType))
                .doesNotContain(FraudEngineAggregationResult.class);
    }

    private com.frauddetection.common.events.intelligence.EngineIntelligenceSummary map(
            double rulesScore,
            RiskLevel rulesRisk,
            double mlScore,
            RiskLevel mlRisk
    ) {
        return mapper.map(service.aggregate(AggregationTestSupport.orchestration(
                AggregationTestSupport.available("rules.primary", rulesScore, rulesRisk, "HIGH_VELOCITY"),
                AggregationTestSupport.available("ml.python.primary", mlScore, mlRisk, "MODEL_HIGH_RISK")
        )));
    }

    private void assertScoreDeltaBucket(
            double rulesScore,
            double mlScore,
            EngineIntelligenceScoreDeltaBucket expected
    ) {
        assertThat(map(rulesScore, RiskLevel.HIGH, mlScore, RiskLevel.HIGH).comparison().scoreDeltaBucket())
                .isEqualTo(expected);
    }

    private FraudEngineAggregationResult resultWithNormalizedEngine(NormalizedFraudEngineResult normalized) {
        List<NormalizedFraudEngineResult> engines = requiredEnginesIncluding(normalized);
        return new FraudEngineAggregationResult(
                engines,
                engines.stream().map(NormalizedFraudEngineResult::engineId).toList(),
                FraudEngineAgreementStatus.INSUFFICIENT_DATA,
                scoreDeltaFor(engines),
                new FraudEngineRiskMismatch(FraudEngineRiskMismatchStatus.NOT_COMPARABLE),
                List.of(),
                List.of(),
                AggregationTestSupport.GENERATED_AT
        );
    }

    private void assertRegisteredSkippedEngineRejected(String engineId) {
        FraudEngineAggregationResult result = resultWithNormalizedEngine(
                AggregationTestSupport.normalized(engineId, FraudEngineStatus.SKIPPED, null, null)
        );

        assertThatThrownBy(() -> mapper.map(result))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("ENGINE_INTELLIGENCE_REGISTERED_ENGINE_SKIPPED");
    }

    private void assertMappedEngineRiskLevelIsNull(FraudEngineStatus status, RiskLevel riskLevel) {
        assertThat(mapper.map(resultWithNormalizedEngine(
                AggregationTestSupport.normalized("rules.primary", status, 0.9d, riskLevel, "HIGH_VELOCITY")
        )).engines().getFirst().riskLevel()).isNull();
    }

    private FraudEngineAggregationResult resultWithSignal(FraudEngineStrongestSignal signal) {
        return new FraudEngineAggregationResult(
                requiredEnginesFor(signal),
                requiredEnginesFor(signal).stream().map(NormalizedFraudEngineResult::engineId).toList(),
                FraudEngineAgreementStatus.INSUFFICIENT_DATA,
                new FraudEngineScoreDelta(FraudEngineScoreDeltaStatus.UNAVAILABLE_MISSING_SCORE, null),
                new FraudEngineRiskMismatch(FraudEngineRiskMismatchStatus.NOT_COMPARABLE),
                List.of(signal),
                List.of(),
                AggregationTestSupport.GENERATED_AT
        );
    }

    private FraudEngineAggregationResult resultWithWarnings(List<FraudEngineAggregationWarning> warnings) {
        return new FraudEngineAggregationResult(
                requiredAvailableRulesAndMl(),
                List.of("rules.primary", "ml.python.primary"),
                FraudEngineAgreementStatus.INSUFFICIENT_DATA,
                new FraudEngineScoreDelta(FraudEngineScoreDeltaStatus.AVAILABLE, 0.0d),
                new FraudEngineRiskMismatch(FraudEngineRiskMismatchStatus.NOT_COMPARABLE),
                List.of(),
                warnings,
                AggregationTestSupport.GENERATED_AT
        );
    }

    private FraudEngineStrongestSignal signal(
            FraudEngineStatus status,
            RiskLevel riskLevel,
            Double score,
            FraudEngineSignalCategory signalCategory
    ) {
        return new FraudEngineStrongestSignal(
                "rules.primary",
                FraudEngineType.RULES,
                status,
                riskLevel,
                score,
                "HIGH_VELOCITY",
                null,
                signalCategory
        );
    }

    private <T extends Enum<T>> void assertPublicCounterparts(Enum<?>[] internalValues, Class<T> publicType) {
        for (Enum<?> internalValue : internalValues) {
            assertThatCode(() -> Enum.valueOf(publicType, internalValue.name())).doesNotThrowAnyException();
        }
    }

    private Path mapperSource() {
        Path moduleRelative = Path.of(
                "src/main/java/com/frauddetection/scoring/orchestration/aggregation/PublicEngineIntelligenceMapper.java"
        );
        return Files.exists(moduleRelative)
                ? moduleRelative
                : Path.of("fraud-scoring-service").resolve(moduleRelative);
    }

    private List<NormalizedFraudEngineResult> requiredEnginesIncluding(NormalizedFraudEngineResult normalized) {
        if ("rules.primary".equals(normalized.engineId())) {
            return List.of(normalized, availableMl());
        }
        if ("ml.python.primary".equals(normalized.engineId())) {
            return List.of(availableRules(), normalized);
        }
        return List.of(availableRules(), availableMl(), normalized);
    }

    private List<NormalizedFraudEngineResult> requiredEnginesFor(FraudEngineStrongestSignal signal) {
        NormalizedFraudEngineResult matchingEngine = AggregationTestSupport.normalized(
                signal.engineId(),
                signal.status(),
                signal.score(),
                signal.riskLevel(),
                signal.reasonCode()
        );
        return requiredEnginesIncluding(matchingEngine);
    }

    private List<NormalizedFraudEngineResult> requiredAvailableRulesAndMl() {
        return List.of(availableRules(), availableMl());
    }

    private FraudEngineScoreDelta scoreDeltaFor(List<NormalizedFraudEngineResult> engines) {
        NormalizedFraudEngineResult rules = normalizedEngine(engines, "rules.primary");
        NormalizedFraudEngineResult ml = normalizedEngine(engines, "ml.python.primary");
        if (publiclyAvailable(rules) && publiclyAvailable(ml)) {
            return new FraudEngineScoreDelta(
                    FraudEngineScoreDeltaStatus.AVAILABLE,
                    Math.abs(rules.score() - ml.score())
            );
        }
        return new FraudEngineScoreDelta(FraudEngineScoreDeltaStatus.UNAVAILABLE_MISSING_SCORE, null);
    }

    private NormalizedFraudEngineResult normalizedEngine(List<NormalizedFraudEngineResult> engines, String engineId) {
        return engines.stream()
                .filter(engine -> engineId.equals(engine.engineId()))
                .findFirst()
                .orElse(null);
    }

    private boolean publiclyAvailable(NormalizedFraudEngineResult engine) {
        return engine != null
                && engine.status() == FraudEngineStatus.AVAILABLE
                && engine.score() != null
                && engine.riskLevel() != null;
    }

    private NormalizedFraudEngineResult availableRules() {
        return AggregationTestSupport.normalized(
                "rules.primary",
                FraudEngineStatus.AVAILABLE,
                0.8d,
                RiskLevel.HIGH,
                "HIGH_VELOCITY"
        );
    }

    private NormalizedFraudEngineResult availableMl() {
        return AggregationTestSupport.normalized(
                "ml.python.primary",
                FraudEngineStatus.AVAILABLE,
                0.8d,
                RiskLevel.HIGH,
                "MODEL_HIGH_RISK"
        );
    }

}
