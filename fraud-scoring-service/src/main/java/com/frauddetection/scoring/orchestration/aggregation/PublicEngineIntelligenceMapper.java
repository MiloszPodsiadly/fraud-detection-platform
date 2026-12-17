package com.frauddetection.scoring.orchestration.aggregation;

import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineScoreDelta;
import com.frauddetection.scoring.orchestration.aggregation.comparison.FraudEngineScoreDeltaStatus;

import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

public final class PublicEngineIntelligenceMapper {

    public EngineIntelligenceSummary map(FraudEngineAggregationResult result) {
        Objects.requireNonNull(result, "result is required");
        Map<String, NormalizedFraudEngineResult> normalizedById = result.normalizedEngineResults().stream()
                .collect(java.util.stream.Collectors.toUnmodifiableMap(
                        NormalizedFraudEngineResult::engineId,
                        engine -> engine
                ));
        Set<String> registeredEngineIds = Set.copyOf(result.registeredEngineIds());
        if (!registeredEngineIds.contains(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID)
                || !registeredEngineIds.contains(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REQUIRED_RUNTIME_ENGINE_NOT_REGISTERED");
        }
        List<EngineIntelligenceEngineResult> engines = FraudEngineIdentityContract.engineOrder().stream()
                .map(engineId -> {
                    NormalizedFraudEngineResult normalized = normalizedById.get(engineId);
                    if (normalized != null) {
                        return mapEngineResult(normalized);
                    }
                    if (registeredEngineIds.contains(engineId)) {
                        throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REGISTERED_ENGINE_RESULT_MISSING");
                    }
                    FraudEngineType engineType = FraudEngineIdentityContract.expectedTypeFor(engineId)
                            .orElseThrow(() -> new IllegalArgumentException("ENGINE_INTELLIGENCE_UNKNOWN_ENGINE_ID"));
                    return skippedEngine(engineId, engineType);
                })
                .toList();
        return new EngineIntelligenceSummary(
                result.generatedAt(),
                engines,
                mapComparison(result, engines),
                result.strongestSignals().stream().map(this::mapDiagnosticSignal).toList(),
                FraudEngineAggregationWarningSummarizer.summarize(result.warnings()).stream()
                        .map(summary -> new EngineIntelligenceWarningSummary(
                                mapWarningCode(summary.code()),
                                summary.count()
                        ))
                        .toList()
        );
    }

    private EngineIntelligenceEngineResult skippedEngine(String engineId, FraudEngineType engineType) {
        return new EngineIntelligenceEngineResult(
                engineId,
                engineType,
                FraudEngineStatus.SKIPPED,
                null,
                EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of(),
                null
        );
    }

    private EngineIntelligenceEngineResult mapEngineResult(NormalizedFraudEngineResult result) {
        if (result.status() == FraudEngineStatus.SKIPPED
                && (result.score() != null || result.riskLevel() != null || !result.reasonCodes().isEmpty()
                || result.modelIdentity() != null)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_SKIPPED_ENGINE_HAS_OBSERVATIONS");
        }
        FraudEngineStatus status = publicStatus(result);
        return new EngineIntelligenceEngineResult(
                result.engineId(),
                result.engineType(),
                status,
                publicRiskLevel(status, result.riskLevel()),
                EngineIntelligenceScoreBucket.from(status, result.score()),
                result.reasonCodes(),
                status == FraudEngineStatus.AVAILABLE ? result.modelIdentity() : null
        );
    }

    private EngineIntelligenceComparison mapComparison(
            FraudEngineAggregationResult result,
            List<EngineIntelligenceEngineResult> engines
    ) {
        EngineIntelligenceEngineResult rules = engine(engines, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID);
        EngineIntelligenceEngineResult ml = engine(engines, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID);
        if (rules == null || ml == null || rules.status() != FraudEngineStatus.AVAILABLE) {
            requireUnavailableDelta(result.scoreDelta());
            return operationalComparison(EngineIntelligenceAgreementStatus.REQUIRED_ENGINE_NOT_COMPARABLE);
        }
        if (ml.status() != FraudEngineStatus.AVAILABLE) {
            requireUnavailableDelta(result.scoreDelta());
            return operationalComparison(EngineIntelligenceAgreementStatus.PARTIAL);
        }
        if (result.scoreDelta().status() != FraudEngineScoreDeltaStatus.AVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_COMPARISON_DELTA_INCONSISTENT");
        }
        EngineIntelligenceRiskMismatchStatus riskMismatch = riskMismatch(rules.riskLevel(), ml.riskLevel());
        return new EngineIntelligenceComparison(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                agreement(riskMismatch),
                riskMismatch,
                EngineIntelligenceScoreDeltaBucket.fromComparableDelta(result.scoreDelta().absoluteDelta())
        );
    }

    private void requireUnavailableDelta(FraudEngineScoreDelta scoreDelta) {
        if (scoreDelta.status() == FraudEngineScoreDeltaStatus.AVAILABLE) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_COMPARISON_DELTA_INCONSISTENT");
        }
    }

    private EngineIntelligenceComparison operationalComparison(EngineIntelligenceAgreementStatus agreementStatus) {
        return new EngineIntelligenceComparison(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                agreementStatus,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
        );
    }

    private EngineIntelligenceDiagnosticSignal mapDiagnosticSignal(FraudEngineStrongestSignal signal) {
        return new EngineIntelligenceDiagnosticSignal(
                signal.engineId(),
                signal.engineType(),
                signal.status(),
                mapSignalCategory(signal.signalCategory()),
                publicSignalRiskLevel(signal),
                publicSignalScoreBucket(signal),
                signal.reasonCode()
        );
    }

    private RiskLevel publicRiskLevel(FraudEngineStatus status, RiskLevel riskLevel) {
        return status == FraudEngineStatus.AVAILABLE ? riskLevel : null;
    }

    private FraudEngineStatus publicStatus(NormalizedFraudEngineResult result) {
        if (result.status() == FraudEngineStatus.AVAILABLE
                && (result.score() == null || result.riskLevel() == null)) {
            return FraudEngineStatus.DEGRADED;
        }
        return result.status();
    }

    private RiskLevel publicSignalRiskLevel(FraudEngineStrongestSignal signal) {
        return signal.signalCategory() == FraudEngineSignalCategory.OPERATIONAL_SIGNAL
                ? null
                : publicRiskLevel(signal.status(), signal.riskLevel());
    }

    private EngineIntelligenceScoreBucket publicSignalScoreBucket(FraudEngineStrongestSignal signal) {
        if (signal.signalCategory() == FraudEngineSignalCategory.OPERATIONAL_SIGNAL) {
            return EngineIntelligenceScoreBucket.UNAVAILABLE;
        }
        return EngineIntelligenceScoreBucket.from(signal.status(), signal.score());
    }

    private EngineIntelligenceSignalCategory mapSignalCategory(FraudEngineSignalCategory category) {
        return switch (category) {
            case FRAUD_SIGNAL -> EngineIntelligenceSignalCategory.FRAUD_SIGNAL;
            case OPERATIONAL_SIGNAL -> EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL;
        };
    }

    private EngineIntelligenceEngineResult engine(List<EngineIntelligenceEngineResult> engines, String engineId) {
        return engines.stream()
                .filter(engine -> engineId.equals(engine.engineId()))
                .findFirst()
                .orElse(null);
    }

    private EngineIntelligenceRiskMismatchStatus riskMismatch(RiskLevel rules, RiskLevel ml) {
        int distance = Math.abs(riskSeverity(rules) - riskSeverity(ml));
        if (distance == 0) {
            return EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL;
        }
        if (distance == 1) {
            return EngineIntelligenceRiskMismatchStatus.ADJACENT_RISK_LEVEL;
        }
        return EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH;
    }

    private EngineIntelligenceAgreementStatus agreement(EngineIntelligenceRiskMismatchStatus riskMismatch) {
        return switch (riskMismatch) {
            case SAME_RISK_LEVEL -> EngineIntelligenceAgreementStatus.AGREEMENT;
            case ADJACENT_RISK_LEVEL -> EngineIntelligenceAgreementStatus.ADJACENT_RISK_VARIANCE;
            case MATERIAL_RISK_MISMATCH -> EngineIntelligenceAgreementStatus.DISAGREEMENT;
            case NOT_COMPARABLE -> EngineIntelligenceAgreementStatus.REQUIRED_ENGINE_NOT_COMPARABLE;
        };
    }

    private int riskSeverity(RiskLevel riskLevel) {
        return switch (riskLevel) {
            case LOW -> 1;
            case MEDIUM -> 2;
            case HIGH -> 3;
            case CRITICAL -> 4;
        };
    }

    private EngineIntelligenceWarningCode mapWarningCode(FraudEngineAggregationWarningCode code) {
        return switch (code) {
            case ENGINE_RESULT_LIMIT_APPLIED -> EngineIntelligenceWarningCode.ENGINE_RESULT_LIMIT_APPLIED;
            case REASON_CODE_NULL_DROPPED -> EngineIntelligenceWarningCode.REASON_CODE_NULL_DROPPED;
            case REASON_CODE_BLANK_DROPPED -> EngineIntelligenceWarningCode.REASON_CODE_BLANK_DROPPED;
            case REASON_CODE_UNSUPPORTED_DROPPED -> EngineIntelligenceWarningCode.REASON_CODE_UNSUPPORTED_DROPPED;
            case REASON_CODE_LIMIT_APPLIED -> EngineIntelligenceWarningCode.REASON_CODE_LIMIT_APPLIED;
            case EVIDENCE_LIMIT_APPLIED -> EngineIntelligenceWarningCode.EVIDENCE_LIMIT_APPLIED;
            case EVIDENCE_TEXT_TRUNCATED -> EngineIntelligenceWarningCode.EVIDENCE_TEXT_TRUNCATED;
            case EVIDENCE_UNSAFE_DROPPED -> EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED;
            case EVIDENCE_UNSUPPORTED_REASON_CODE_DROPPED ->
                    EngineIntelligenceWarningCode.EVIDENCE_UNSUPPORTED_REASON_CODE_DROPPED;
            case CONTRIBUTION_LIMIT_APPLIED -> EngineIntelligenceWarningCode.CONTRIBUTION_LIMIT_APPLIED;
            case CONTRIBUTION_TEXT_TRUNCATED -> EngineIntelligenceWarningCode.CONTRIBUTION_TEXT_TRUNCATED;
            case CONTRIBUTION_UNSAFE_DROPPED -> EngineIntelligenceWarningCode.CONTRIBUTION_UNSAFE_DROPPED;
            case CONTRIBUTION_VALUE_DROPPED -> EngineIntelligenceWarningCode.CONTRIBUTION_VALUE_DROPPED;
        };
    }
}
