package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;

import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/** Authoritative, version-scoped ownership of bounded public Engine Intelligence reason codes. */
public final class EngineIntelligenceReasonCodePolicy {
    // Same canonical input signal is independently derived by all three non-device producers.
    private static final Set<String> NON_DEVICE_SHARED_REASON_CODES = Set.of("RAPID_PLN_20K_BURST");
    // Both Rules and the Python model explain these common feature values; Velocity does not emit them.
    private static final Set<String> RULES_ML_SHARED_REASON_CODES = Set.of(
            "DEVICE_NOVELTY", "COUNTRY_MISMATCH", "PROXY_OR_VPN", "MERCHANT_CONCENTRATION");
    // The Python model and Velocity signal derive these from the same transaction-window features.
    private static final Set<String> ML_VELOCITY_SHARED_REASON_CODES = Set.of(
            "TRANSACTION_VELOCITY", "RECENT_AMOUNT_ACCUMULATION");
    private static final Set<String> RULES_REASON_CODES = Set.of(
            "DEVICE_NOVELTY_SIGNAL", "COUNTRY_MISMATCH_SIGNAL", "PROXY_OR_VPN_SIGNAL",
            "RAPID_TRANSFER_BURST_SIGNAL", "HIGH_RISK_FLAGS_PRESENT", "VELOCITY_THRESHOLD_EXCEEDED",
            "AMOUNT_ACTIVITY_THRESHOLD_EXCEEDED", "RAPID_TRANSFER_PATTERN_MATCHED", "FEATURE_STATUS_INVALID",
            "FEATURE_STATUS_WRONG_ACCESSOR", "FEATURE_STATUS_NOT_ALLOWED", "HIGH_VELOCITY",
            "HIGH_AMOUNT_ACTIVITY", "HIGH_TRANSACTION_AMOUNT");
    private static final Set<String> ML_REASON_CODES = Set.of(
            "ML_MODEL_SIGNAL", "ML_MODEL_UNAVAILABLE", "ML_MODEL_TIMEOUT", "ML_MODEL_INVALID_RESPONSE",
            "ML_SCORE_MISSING", "ML_SCORE_OUT_OF_RANGE", "ML_INFERENCE_TIMESTAMP_MISSING",
            "ML_MODEL_METADATA_MISSING", "ML_AVAILABILITY_METADATA_MISSING",
            "ML_AVAILABILITY_METADATA_INVALID", "ML_CLIENT_ERROR", "MODEL_HIGH_RISK", "LOW_MODEL_RISK",
            "RECENT_TRANSACTION_SPIKE");
    private static final Set<String> VELOCITY_REASON_CODES = Set.of(
            "VELOCITY_FEATURES_UNAVAILABLE", "VELOCITY_FEATURE_TYPE_INVALID",
            "VELOCITY_FEATURE_VALUE_INVALID", "VELOCITY_FEATURES_INCONSISTENT");
    private static final Set<String> DEVICE_REASON_CODES = Set.of(
            "DEVICE_EVIDENCE_NOT_ADMITTED", "DEVICE_EVIDENCE_UNAVAILABLE",
            "DEVICE_EVIDENCE_UNTRUSTED", "DEVICE_SCORE_NOT_CALIBRATED", "DEVICE_SIGNALS_UNSUPPORTED",
            "DEVICE_NOVELTY_NOT_SEEN_IN_WINDOW", "DEVICE_NOVELTY_SEEN_IN_WINDOW",
            "DEVICE_NOVELTY_HISTORY_INCOMPLETE", "DEVICE_NOVELTY_HISTORY_UNAVAILABLE",
            "DEVICE_NOVELTY_HISTORY_INVALID", "DEVICE_NOVELTY_UNTRUSTED_SOURCE", "DEVICE_SWITCH_OBSERVED",
            "DEVICE_SWITCH_NOT_OBSERVED", "DEVICE_SWITCH_HISTORY_INCOMPLETE",
            "DEVICE_SWITCH_HISTORY_UNAVAILABLE", "DEVICE_SWITCH_HISTORY_INVALID",
            "DEVICE_SWITCH_UNTRUSTED_SOURCE", "DEVICE_SHARED_DEVICE_UNSUPPORTED_SOURCE",
            "DEVICE_SHARED_DEVICE_UNTRUSTED_SOURCE", "DEVICE_COUNTRY_MISMATCH_UNSUPPORTED_SOURCE",
            "DEVICE_COUNTRY_MISMATCH_UNTRUSTED_SOURCE", "DEVICE_PROXY_OR_VPN_UNSUPPORTED_SOURCE",
            "DEVICE_PROXY_OR_VPN_UNTRUSTED_SOURCE");
    private static final Set<String> MERCHANT_CANDIDATE_REASON_CODES = Set.of(
            "MERCHANT_SCORE_NOT_CALIBRATED", "MERCHANT_SIGNALS_UNAVAILABLE",
            "MERCHANT_FIRST_OBSERVED_IN_WINDOW", "MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW");
    private static final Set<String> GRAPH_CANDIDATE_REASON_CODES = Set.of(
            "GRAPH_SIGNAL_NOT_CALIBRATED", "GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED",
            "GRAPH_OWNER_EVIDENCE_PENDING", "GRAPH_PROVIDER_NOT_CONFIGURED",
            "GRAPH_AUTHORITY_UNAVAILABLE", "GRAPH_READ_DEADLINE_EXCEEDED", "GRAPH_ACCESS_REJECTED",
            "GRAPH_AUTHORITY_DENIED", "GRAPH_OWNER_CONFLICT", "GRAPH_CANDIDATE_SET_INCOMPLETE");
    private static final Set<String> SHARED_ORCHESTRATOR_REASON_CODES = Set.of(
            "ORCHESTRATOR_ENGINE_EXCEPTION", "ORCHESTRATOR_ENGINE_NULL_RESULT",
            "ORCHESTRATOR_ENGINE_PUBLICATION_FAILURE", "ORCHESTRATOR_ENGINE_REJECTED",
            "ORCHESTRATOR_ENGINE_TIMEOUT");

    private static final Map<String, Set<String>> V2_REASON_CODES_BY_ENGINE = Map.of(
            FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
            merge(NON_DEVICE_SHARED_REASON_CODES, RULES_ML_SHARED_REASON_CODES,
                    RULES_REASON_CODES, SHARED_ORCHESTRATOR_REASON_CODES),
            FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
            merge(NON_DEVICE_SHARED_REASON_CODES, RULES_ML_SHARED_REASON_CODES,
                    ML_VELOCITY_SHARED_REASON_CODES, ML_REASON_CODES, SHARED_ORCHESTRATOR_REASON_CODES),
            FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID,
            merge(NON_DEVICE_SHARED_REASON_CODES, ML_VELOCITY_SHARED_REASON_CODES,
                    VELOCITY_REASON_CODES, SHARED_ORCHESTRATOR_REASON_CODES),
            FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID,
            merge(DEVICE_REASON_CODES, SHARED_ORCHESTRATOR_REASON_CODES)
    );
    private static final Map<String, Set<String>> V3_REASON_CODES_BY_ENGINE = Map.of(
            FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID, V2_REASON_CODES_BY_ENGINE.get(
                    FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID),
            FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, V2_REASON_CODES_BY_ENGINE.get(
                    FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID),
            FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID, V2_REASON_CODES_BY_ENGINE.get(
                    FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID),
            FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID, V2_REASON_CODES_BY_ENGINE.get(
                    FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID),
            FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID, MERCHANT_CANDIDATE_REASON_CODES,
            FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID, GRAPH_CANDIDATE_REASON_CODES
    );
    private static final Map<Integer, Map<String, Set<String>>> REASON_CODES_BY_VERSION = Map.of(
            FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION, V2_REASON_CODES_BY_ENGINE,
            FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION, V3_REASON_CODES_BY_ENGINE
    );
    private static final Set<String> V2_KNOWN_REASON_CODES = knownCodes(V2_REASON_CODES_BY_ENGINE);
    private static final Set<String> V3_KNOWN_REASON_CODES = knownCodes(V3_REASON_CODES_BY_ENGINE);

    private EngineIntelligenceReasonCodePolicy() {
    }

    /** Legacy API remains bound to the current shipping v2 contract. */
    public static boolean isKnownReasonCode(String reasonCode) {
        return V2_KNOWN_REASON_CODES.contains(reasonCode);
    }

    public static boolean isKnownReasonCode(int contractVersion, String reasonCode) {
        return knownCodesForVersion(contractVersion).contains(reasonCode);
    }

    /** Legacy API remains bound to the current shipping v2 contract. */
    public static boolean isAllowedForEngine(String engineId, String reasonCode) {
        return isAllowedForEngine(FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION,
                engineId, reasonCode);
    }

    public static boolean isAllowedForEngine(int contractVersion, String engineId, String reasonCode) {
        return reasonCodesForEngine(contractVersion, engineId).contains(reasonCode);
    }

    /** Legacy API remains bound to the current shipping v2 contract. */
    public static void requireOwnedByEngine(String engineId, String reasonCode) {
        requireOwnedByEngine(FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION, engineId, reasonCode);
    }

    public static void requireOwnedByEngine(int contractVersion, String engineId, String reasonCode) {
        if (!isAllowedForEngine(contractVersion, engineId, reasonCode)) {
            throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        }
    }

    public static Set<String> deviceReasonCodes() {
        return DEVICE_REASON_CODES;
    }

    public static Set<String> merchantCandidateReasonCodes() {
        return MERCHANT_CANDIDATE_REASON_CODES;
    }

    public static Set<String> graphCandidateReasonCodes() {
        return GRAPH_CANDIDATE_REASON_CODES;
    }

    public static Set<String> sharedOrchestratorReasonCodes() {
        return SHARED_ORCHESTRATOR_REASON_CODES;
    }

    static Set<String> reasonCodesForEngine(String engineId) {
        return reasonCodesForEngine(FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION, engineId);
    }

    public static Set<String> reasonCodesForEngine(int contractVersion, String engineId) {
        FraudEngineIdentityContract.definitionForVersion(contractVersion);
        return REASON_CODES_BY_VERSION.get(contractVersion).getOrDefault(engineId, Set.of());
    }

    private static Set<String> knownCodesForVersion(int contractVersion) {
        FraudEngineIdentityContract.definitionForVersion(contractVersion);
        return contractVersion == FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION
                ? V2_KNOWN_REASON_CODES : V3_KNOWN_REASON_CODES;
    }

    private static Set<String> knownCodes(Map<String, Set<String>> byEngine) {
        return byEngine.values().stream().flatMap(Set::stream).collect(Collectors.toUnmodifiableSet());
    }

    @SafeVarargs
    private static Set<String> merge(Set<String>... groups) {
        LinkedHashSet<String> merged = new LinkedHashSet<>();
        for (Set<String> group : groups) {
            merged.addAll(group);
        }
        return Set.copyOf(merged);
    }
}
