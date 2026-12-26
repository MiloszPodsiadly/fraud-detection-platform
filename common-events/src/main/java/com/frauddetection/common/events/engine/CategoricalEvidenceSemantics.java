package com.frauddetection.common.events.engine;

import java.util.Map;
import java.util.Objects;

/** Shared semantic checks for signed categorical policy and accepted engine outcomes. */
public final class CategoricalEvidenceSemantics {
    private static final int MAX_CATEGORIES = 16;
    private static final int MAX_RISK_FLOOR_ORDINAL = 4;

    private CategoricalEvidenceSemantics() {
    }

    public static boolean validMapping(String engineId, Map<String, Integer> mapping) {
        if (engineId == null || mapping == null || mapping.isEmpty() || mapping.size() > MAX_CATEGORIES) {
            return false;
        }
        for (Map.Entry<String, Integer> entry : mapping.entrySet()) {
            AssessmentCategory category = AssessmentCategory.fromWireName(entry.getKey()).orElse(null);
            Integer ordinal = entry.getValue();
            if (category == null || !category.engineId().equals(engineId) || ordinal == null
                    || ordinal < 0 || ordinal > MAX_RISK_FLOOR_ORDINAL
                    || !category.permitsRiskFloorOrdinal(ordinal)) {
                return false;
            }
        }
        return true;
    }

    /** Quality support must include every category authorized to raise the floor. */
    public static boolean validQualitySupport(
            String engineId,
            Map<String, Integer> mapping,
            Map<String, Integer> categoryCounts,
            int supportedObservations,
            int minimumSupport
    ) {
        if (!validMapping(engineId, mapping) || categoryCounts == null || categoryCounts.isEmpty()
                || categoryCounts.size() > MAX_CATEGORIES || minimumSupport < 1
                || supportedObservations < minimumSupport) {
            return false;
        }
        long countTotal = 0;
        for (Map.Entry<String, Integer> entry : categoryCounts.entrySet()) {
            AssessmentCategory category = AssessmentCategory.fromWireName(entry.getKey()).orElse(null);
            Integer count = entry.getValue();
            if (category == null || !category.engineId().equals(engineId)
                    || !mapping.containsKey(entry.getKey()) || count == null || count < 1) {
                return false;
            }
            countTotal += count;
        }
        if (countTotal != supportedObservations) {
            return false;
        }
        for (Map.Entry<String, Integer> entry : mapping.entrySet()) {
            if (entry.getValue() > 0 && categoryCounts.getOrDefault(entry.getKey(), 0) < minimumSupport) {
                return false;
            }
        }
        return true;
    }

    public static boolean validObservedCategory(String engineId, String categoryName, int riskFloorOrdinal) {
        AssessmentCategory category = AssessmentCategory.fromWireName(categoryName).orElse(null);
        return category != null && Objects.equals(category.engineId(), engineId)
                && category.permitsRiskFloorOrdinal(riskFloorOrdinal);
    }
}
