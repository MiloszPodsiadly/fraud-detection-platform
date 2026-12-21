package com.frauddetection.scoring.service;

import com.frauddetection.common.events.evidence.ScoringEvidenceItem;
import com.frauddetection.common.events.evidence.ScoringEvidenceSource;
import com.frauddetection.common.events.evidence.ScoringEvidenceStatus;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.scoring.domain.OccurrenceScoringResultReuse.Purpose;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.config.ScoringProperties;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.evidence.FallbackReasonCodes;
import com.frauddetection.scoring.evidence.ScoringEvidenceFactory;
import com.frauddetection.scoring.observability.ScoringMetrics;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Component
@Primary
public class CompositeFraudScoringEngine implements FraudScoringEngine {

    private static final Logger log = LoggerFactory.getLogger(CompositeFraudScoringEngine.class);

    private final RuleBasedFraudScoringEngine ruleBasedFraudScoringEngine;
    private final MlFraudScoringEngine mlFraudScoringEngine;
    private final ScoringProperties scoringProperties;
    private final ScoringMetrics scoringMetrics;
    private final ScoringEvidenceFactory scoringEvidenceFactory = new ScoringEvidenceFactory();

    public CompositeFraudScoringEngine(
            RuleBasedFraudScoringEngine ruleBasedFraudScoringEngine,
            MlFraudScoringEngine mlFraudScoringEngine,
            ScoringProperties scoringProperties,
            ScoringMetrics scoringMetrics
    ) {
        this.ruleBasedFraudScoringEngine = ruleBasedFraudScoringEngine;
        this.mlFraudScoringEngine = mlFraudScoringEngine;
        this.scoringProperties = scoringProperties;
        this.scoringMetrics = scoringMetrics;
    }

    @Override
    public FraudScoreResult score(FraudScoringRequest request) {
        return switch (scoringProperties.mode()) {
            case RULE_BASED -> scoreRules(request, Purpose.RULES_PRIMARY);
            case ML -> scoreWithMlFallback(request);
            case SHADOW -> scoreWithShadow(request);
            case COMPARE -> scoreWithComparison(request);
        };
    }

    private FraudScoreResult scoreWithMlFallback(FraudScoringRequest request) {
        FraudScoreResult mlResult = scoreMl(request, Purpose.ML_PRIMARY);
        if (isModelAvailable(mlResult)) {
            return mlResult;
        }
        scoringMetrics.recordFallback(ScoringMode.ML, fallbackReason(mlResult));

        Map<String, Object> diagnostics = new LinkedHashMap<>();
        diagnostics.put("mode", ScoringMode.ML.name());
        diagnostics.put("fallbackUsed", true);
        diagnostics.put("fallbackReasonCode", FallbackReasonCodes.from(fallbackReason(mlResult)));
        diagnostics.put("fallbackReasonLength", fallbackReason(mlResult).length());
        diagnostics.put("fallbackReasonProvided", !fallbackReason(mlResult).isBlank());
        diagnostics.put("mlModelName", mlResult.modelName());
        diagnostics.put("mlModelVersion", mlResult.modelVersion());

        return withDiagnostics(scoreRules(request, Purpose.RULES_FALLBACK), diagnostics, mlResult.scoringEvidence());
    }

    private FraudScoreResult scoreWithShadow(FraudScoringRequest request) {
        FraudScoreResult ruleResult = scoreRules(request, Purpose.RULES_SHADOW);
        FraudScoreResult mlResult = scoreMl(request, Purpose.ML_SHADOW);

        Map<String, Object> diagnostics = new LinkedHashMap<>();
        diagnostics.put("mode", ScoringMode.SHADOW.name());
        diagnostics.put("finalDecisionSource", "RULE_BASED");
        diagnostics.put("shadowModelAvailable", isModelAvailable(mlResult));
        diagnostics.put("shadowModelName", mlResult.modelName());
        diagnostics.put("shadowModelVersion", mlResult.modelVersion());
        diagnostics.put("shadowFraudScore", mlResult.fraudScore());
        diagnostics.put("shadowRiskLevel", riskLevelName(mlResult));
        diagnostics.put("modelMonitoring", ModelMonitoringMetrics.from(ScoringMode.SHADOW, ruleResult, mlResult, isModelAvailable(mlResult)));
        if (!isModelAvailable(mlResult)) {
            diagnostics.put("shadowFallbackReasonCode", FallbackReasonCodes.from(fallbackReason(mlResult)));
            diagnostics.put("shadowFallbackReasonLength", fallbackReason(mlResult).length());
            diagnostics.put("shadowFallbackReasonProvided", !fallbackReason(mlResult).isBlank());
            scoringMetrics.recordFallback(ScoringMode.SHADOW, fallbackReason(mlResult));
        } else {
            recordDisagreements(ScoringMode.SHADOW, ruleResult, mlResult);
        }

        logModelMonitoring(request, diagnostics);
        return withDiagnostics(ruleResult, diagnostics, mlRuntimeEvidence(mlResult));
    }

    private FraudScoreResult scoreWithComparison(FraudScoringRequest request) {
        FraudScoreResult ruleResult = scoreRules(request, Purpose.RULES_COMPARISON);
        FraudScoreResult mlResult = scoreMl(request, Purpose.ML_COMPARISON);

        Map<String, Object> diagnostics = new LinkedHashMap<>();
        diagnostics.put("mode", ScoringMode.COMPARE.name());
        diagnostics.put("finalDecisionSource", "RULE_BASED");
        diagnostics.put("mlModelAvailable", isModelAvailable(mlResult));
        diagnostics.put("mlModelName", mlResult.modelName());
        diagnostics.put("mlModelVersion", mlResult.modelVersion());
        diagnostics.put("mlFraudScore", mlResult.fraudScore());
        diagnostics.put("mlRiskLevel", riskLevelName(mlResult));
        diagnostics.put("scoreDelta", isModelAvailable(mlResult) ? score(ruleResult) - score(mlResult) : null);
        diagnostics.put("riskLevelMatch", isModelAvailable(mlResult) ? ruleResult.riskLevel() == mlResult.riskLevel() : null);
        diagnostics.put("modelMonitoring", ModelMonitoringMetrics.from(ScoringMode.COMPARE, ruleResult, mlResult, isModelAvailable(mlResult)));
        if (!isModelAvailable(mlResult)) {
            diagnostics.put("mlFallbackReasonCode", FallbackReasonCodes.from(fallbackReason(mlResult)));
            diagnostics.put("mlFallbackReasonLength", fallbackReason(mlResult).length());
            diagnostics.put("mlFallbackReasonProvided", !fallbackReason(mlResult).isBlank());
            scoringMetrics.recordFallback(ScoringMode.COMPARE, fallbackReason(mlResult));
        } else {
            recordDisagreements(ScoringMode.COMPARE, ruleResult, mlResult);
        }

        logModelMonitoring(request, diagnostics);
        return withDiagnostics(ruleResult, diagnostics, mlRuntimeEvidence(mlResult));
    }

    private FraudScoreResult scoreRules(FraudScoringRequest request, Purpose purpose) {
        FraudScoreResult result = ruleBasedFraudScoringEngine.score(request);
        request.occurrenceResults().record(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                scoringProperties.mode(),
                purpose,
                result
        );
        return result;
    }

    private FraudScoreResult scoreMl(FraudScoringRequest request, Purpose purpose) {
        FraudScoreResult result = mlFraudScoringEngine.score(request);
        request.occurrenceResults().record(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                scoringProperties.mode(),
                purpose,
                result
        );
        return result;
    }

    private boolean isModelAvailable(FraudScoreResult result) {
        return Boolean.TRUE.equals(result.explanationMetadata().get("modelAvailable"));
    }

    private String fallbackReason(FraudScoreResult result) {
        Object reason = result.explanationMetadata().get("fallbackReason");
        return reason == null ? "ML model result is unavailable." : reason.toString();
    }

    private double score(FraudScoreResult result) {
        return result.fraudScore() == null ? 0.0d : result.fraudScore();
    }

    private String riskLevelName(FraudScoreResult result) {
        return result.riskLevel() == null ? null : result.riskLevel().name();
    }

    private void recordDisagreements(ScoringMode mode, FraudScoreResult ruleResult, FraudScoreResult mlResult) {
        if (Boolean.TRUE.equals(ruleResult.alertRecommended()) != Boolean.TRUE.equals(mlResult.alertRecommended())) {
            scoringMetrics.recordModelDisagreement(mode, "decision");
        }
        if (ruleResult.riskLevel() != mlResult.riskLevel()) {
            scoringMetrics.recordModelDisagreement(mode, "risk_level");
        }
    }

    private FraudScoreResult withDiagnostics(
            FraudScoreResult result,
            Map<String, Object> diagnostics,
            List<ScoringEvidenceItem> additionalEvidence
    ) {
        Map<String, Object> scoreDetails = new LinkedHashMap<>(result.scoreDetails());
        scoreDetails.put("mlDiagnostics", diagnostics);

        Map<String, Object> explanationMetadata = new LinkedHashMap<>(result.explanationMetadata());
        explanationMetadata.put("mlDiagnostics", diagnostics);

        List<ScoringEvidenceItem> scoringEvidence = new ArrayList<>(result.scoringEvidence());
        appendMissingEvidence(scoringEvidence, additionalEvidence);
        if (decisionFallbackObserved(diagnostics)) {
            scoringEvidence.add(scoringEvidenceFactory.decisionFallbackDiagnostic(
                    result.inferenceTimestamp(),
                    scoringEvidence.size()
            ));
        } else if (shadowOrCompareRuntimeDiagnosticObserved(diagnostics)
                && scoringEvidence.stream().noneMatch(this::isMlRuntimeUnavailableEvidence)) {
            scoringEvidence.add(scoringEvidenceFactory.mlRuntimeDiagnostic(
                    diagnostics.containsKey("shadowFallbackReasonCode") ? "shadow_ml_unavailable" : "compare_ml_unavailable",
                    result.inferenceTimestamp(),
                    scoringEvidence.size()
            ));
        }

        return new FraudScoreResult(
                result.fraudScore(),
                result.riskLevel(),
                result.scoringStrategy(),
                result.modelName(),
                result.modelVersion(),
                result.featureContractVersion(),
                result.inferenceTimestamp(),
                result.reasonCodes(),
                scoreDetails,
                result.featureSnapshot(),
                explanationMetadata,
                result.alertRecommended(),
                scoringEvidence
        );
    }

    private void appendMissingEvidence(List<ScoringEvidenceItem> scoringEvidence, List<ScoringEvidenceItem> additionalEvidence) {
        if (additionalEvidence == null || additionalEvidence.isEmpty()) {
            return;
        }
        for (ScoringEvidenceItem item : additionalEvidence) {
            if (item != null && scoringEvidence.stream().noneMatch(existing -> existing.evidenceId().equals(item.evidenceId()))) {
                scoringEvidence.add(item);
            }
        }
    }

    private List<ScoringEvidenceItem> mlRuntimeEvidence(FraudScoreResult mlResult) {
        if (mlResult == null || mlResult.scoringEvidence() == null) {
            return List.of();
        }
        return mlResult.scoringEvidence().stream()
                .filter(this::isMlRuntimeUnavailableEvidence)
                .toList();
    }

    private boolean isMlRuntimeUnavailableEvidence(ScoringEvidenceItem item) {
        return item.source() == ScoringEvidenceSource.ML_RUNTIME
                && item.status() == ScoringEvidenceStatus.UNAVAILABLE;
    }

    private boolean decisionFallbackObserved(Map<String, Object> diagnostics) {
        return Boolean.TRUE.equals(diagnostics.get("fallbackUsed"));
    }

    private boolean shadowOrCompareRuntimeDiagnosticObserved(Map<String, Object> diagnostics) {
        return diagnostics.containsKey("shadowFallbackReasonCode")
                || diagnostics.containsKey("mlFallbackReasonCode");
    }

    @SuppressWarnings("unchecked")
    private void logModelMonitoring(FraudScoringRequest request, Map<String, Object> diagnostics) {
        Map<String, Object> monitoring = (Map<String, Object>) diagnostics.get("modelMonitoring");
        log.atInfo()
                .addKeyValue("mode", monitoring.get("mode"))
                .addKeyValue("modelName", monitoring.get("modelName"))
                .addKeyValue("modelVersion", monitoring.get("modelVersion"))
                .addKeyValue("mlScoreBucket", monitoring.get("mlScoreBucket"))
                .addKeyValue("scoreDelta", monitoring.get("scoreDelta"))
                .addKeyValue("decisionDisagreement", monitoring.get("decisionDisagreement"))
                .addKeyValue("riskLevelMismatch", monitoring.get("riskLevelMismatch"))
                .log("Recorded ML model monitoring sample.");
    }
}
