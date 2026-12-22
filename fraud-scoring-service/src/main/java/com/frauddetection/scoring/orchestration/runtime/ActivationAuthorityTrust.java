package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.source.SourceSignedInput;
import com.frauddetection.common.events.source.SourceVerificationProperties;

import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;

interface ActivationAuthorityTrustProvider {
    ActivationAuthorityTrust.Snapshot current();
}

final class ActivationAuthorityTrust {
    static final int VERSION = 1;
    static final int MAX_KEYS = 32;

    private ActivationAuthorityTrust() { }

    record Snapshot(int version, long generation, List<TrustedKey> keys) {
        Snapshot {
            if (version != VERSION || generation < 0) {
                throw new IllegalArgumentException("ACTIVATION_TRUST_SNAPSHOT_INVALID");
            }
            keys = List.copyOf(Objects.requireNonNull(keys, "ACTIVATION_TRUST_KEYS_REQUIRED"));
            if (!keys.isEmpty() && generation == 0) {
                throw new IllegalArgumentException("ACTIVATION_TRUST_GENERATION_REQUIRED");
            }
            if (keys.size() > MAX_KEYS) {
                throw new IllegalArgumentException("ACTIVATION_TRUST_CAPACITY_EXCEEDED");
            }
            HashSet<String> identities = new HashSet<>();
            for (TrustedKey key : keys) {
                String identity = key.issuer() + '\0' + key.keyId();
                if (!identities.add(identity)) {
                    throw new IllegalArgumentException("ACTIVATION_TRUST_KEY_DUPLICATE");
                }
            }
        }

        static Snapshot empty() { return new Snapshot(VERSION, 0, List.of()); }

        TrustedKey find(String issuer, String keyId) {
            return keys.stream().filter(key -> key.issuer().equals(issuer) && key.keyId().equals(keyId))
                    .findFirst().orElse(null);
        }

        SourceVerificationProperties sourceVerificationProperties() {
            String policyVersion = "activation-trust-g" + generation;
            return new SourceVerificationProperties(keys.stream()
                    .filter(key -> key.role() == Role.SOURCE_EVIDENCE_SIGNER)
                    .map(key -> new SourceVerificationProperties.TrustedKey(
                            key.issuer(), key.institution(), key.source(), key.sourceEpoch(), key.keyId(),
                            SourceSignedInput.ALGORITHM, key.publicKeyBase64(), key.validFrom(), key.validUntil(),
                            key.revoked(), key.purpose(), key.audience(), policyVersion))
                    .toList());
        }

        @Override public String toString() { return "ActivationAuthorityTrustSnapshot[redacted]"; }
    }

    record TrustedKey(
            String issuer,
            String keyId,
            Role role,
            EngineActivationPlan.Environment environment,
            String institution,
            String source,
            String sourceEpoch,
            String audience,
            String purpose,
            String publicKeyBase64,
            Instant validFrom,
            Instant validUntil,
            boolean revoked
    ) {
        TrustedKey {
            reference(issuer, "ACTIVATION_TRUST_ISSUER_INVALID");
            reference(keyId, "ACTIVATION_TRUST_KEY_ID_INVALID");
            Objects.requireNonNull(role, "ACTIVATION_TRUST_ROLE_REQUIRED");
            Objects.requireNonNull(environment, "ACTIVATION_TRUST_ENVIRONMENT_REQUIRED");
            reference(institution, "ACTIVATION_TRUST_INSTITUTION_INVALID");
            reference(source, "ACTIVATION_TRUST_SOURCE_INVALID");
            reference(sourceEpoch, "ACTIVATION_TRUST_SOURCE_EPOCH_INVALID");
            reference(audience, "ACTIVATION_TRUST_AUDIENCE_INVALID");
            reference(purpose, "ACTIVATION_TRUST_PURPOSE_INVALID");
            if (publicKeyBase64 == null || publicKeyBase64.length() > 256
                    || validFrom == null || validUntil == null || !validUntil.isAfter(validFrom)) {
                throw new IllegalArgumentException("ACTIVATION_TRUST_KEY_INVALID");
            }
        }

        @Override public String toString() { return "ActivationAuthorityTrustedKey[redacted]"; }
    }

    enum Role {
        INDEPENDENT_ACTIVATION_APPROVER,
        ACTIVATION_POLICY_OWNER,
        QUALITY_EVALUATOR,
        SOURCE_EVIDENCE_SIGNER
    }

    private static void reference(String value, String code) {
        EngineActivationPlan.requireReference(value, code);
    }
}
