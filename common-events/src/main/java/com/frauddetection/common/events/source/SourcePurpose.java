package com.frauddetection.common.events.source;

/** Purpose names for admitted source events; local simulation is a separate signed trust domain. */
public final class SourcePurpose {
    public static final String TRANSACTION_INGRESS_AUDIENCE = "fraud-platform.ingest.v1";
    public static final String TRANSACTION_SOURCE_ATTESTATION = "TRANSACTION_SOURCE_ATTESTATION";
    public static final String LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION =
            "LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION";

    private SourcePurpose() { }

    public static boolean isTransactionAttestation(String purpose) {
        return TRANSACTION_SOURCE_ATTESTATION.equals(purpose)
                || LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION.equals(purpose);
    }
}
