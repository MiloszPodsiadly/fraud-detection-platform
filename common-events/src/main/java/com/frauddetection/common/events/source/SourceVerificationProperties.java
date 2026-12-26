package com.frauddetection.common.events.source;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;

import java.time.Instant;
import java.util.List;

/** Independent server configuration; no trust anchors are supplied by default. */
@ConfigurationProperties("fraud.source-verification")
public record SourceVerificationProperties(List<TrustedKey> keys, String environment, boolean allowLocalSimulation) {
    public SourceVerificationProperties(List<TrustedKey> keys) {
        this(keys, "PRODUCTION", false);
    }

    @ConstructorBinding
    public SourceVerificationProperties {
        keys = keys == null ? List.of() : List.copyOf(keys);
        environment = environment == null || environment.isBlank() ? "PRODUCTION" : environment;
        if (keys.size() > 64) {
            throw new IllegalArgumentException("SOURCE_TRUST_POLICY_CAPACITY_EXCEEDED");
        }
        if (allowLocalSimulation && !"LOCAL_SIMULATION".equals(environment)) {
            throw new IllegalArgumentException("SOURCE_LOCAL_SIMULATION_ENVIRONMENT_INVALID");
        }
        boolean containsLocalSimulation = keys.stream().anyMatch(key ->
                SourcePurpose.LOCAL_SIMULATION_TRANSACTION_SOURCE_ATTESTATION.equals(key.purpose()));
        if (containsLocalSimulation && (!allowLocalSimulation || !"LOCAL_SIMULATION".equals(environment))) {
            throw new IllegalArgumentException("SOURCE_LOCAL_SIMULATION_TRUST_NOT_ALLOWED");
        }
    }

    public record TrustedKey(String issuer, String institution, String source, String sourceEpoch,
                             String signingKeyVersion, String algorithm, String publicKeyBase64,
                             Instant notBefore, Instant notAfter, boolean revoked,
                             String purpose, String audience, String policyVersion) {
        public TrustedKey {
            for (String value : new String[] {issuer, institution, source, sourceEpoch, signingKeyVersion,
                    purpose, audience, policyVersion}) {
                SourceScope.requireReference(value);
            }
            if (!SourceSignedInput.ALGORITHM.equals(algorithm)
                    || publicKeyBase64 == null || publicKeyBase64.length() > 256
                    || notBefore == null || notAfter == null || !notBefore.isBefore(notAfter)) {
                throw new IllegalArgumentException("SOURCE_TRUST_POLICY_INVALID");
            }
        }
        @Override public String toString() { return "TrustedSourceKey[redacted]"; }
    }

    @Override public String toString() { return "SourceVerificationProperties[redacted]"; }
}
