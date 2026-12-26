package com.frauddetection.common.events.engine;

import java.util.Arrays;
import java.util.Optional;

/** Canonical categorical outcomes accepted by the later-risk assessment contract. */
public enum AssessmentCategory {
    VELOCITY_RAPID_BURST(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, 4),
    VELOCITY_HIGH_RATE(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, 2),
    DEVICE_SWITCH_OBSERVED(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, 4),
    DEVICE_NOVELTY_SEEN_IN_WINDOW(FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, 0),
    MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID, 0),
    MERCHANT_FIRST_OBSERVED_IN_WINDOW(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID, 0),
    MERCHANT_RECENT_ACTIVITY_ABOVE_BASELINE(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID, 2),
    MERCHANT_RECENT_ACTIVITY_NOT_ABOVE_BASELINE(FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID, 0),
    GRAPH_SHARED_DEVICE_ASSOCIATION_OBSERVED(FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID, 0),
    GRAPH_SHARED_DEVICE_WITH_INDEPENDENT_PRIOR_FRAUD_CORROBORATION(
            FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID, 2);

    private final String engineId;
    private final int maximumRiskFloorOrdinal;

    AssessmentCategory(String engineId, int maximumRiskFloorOrdinal) {
        this.engineId = engineId;
        this.maximumRiskFloorOrdinal = maximumRiskFloorOrdinal;
    }

    public String engineId() {
        return engineId;
    }

    /** Zero is neutral; positive floors are bounded by the validated category semantics. */
    public int maximumRiskFloorOrdinal() {
        return maximumRiskFloorOrdinal;
    }

    public boolean permitsRiskFloorOrdinal(int ordinal) {
        return ordinal >= 0 && ordinal <= maximumRiskFloorOrdinal;
    }

    public static Optional<AssessmentCategory> fromWireName(String value) {
        if (value == null) {
            return Optional.empty();
        }
        return Arrays.stream(values()).filter(category -> category.name().equals(value)).findFirst();
    }
}
