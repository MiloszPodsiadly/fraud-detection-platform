package com.frauddetection.enricher.ownerhandoff;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

record OwnerHandoffTrustMaterial(long generation, List<TrustedKey> keys) {
    OwnerHandoffTrustMaterial {
        if (generation < 0 || keys == null || keys.size() > 32) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_TRUST_INVALID");
        }
        keys = List.copyOf(keys);
        if (keys.stream().map(key -> key.issuer() + '\u0000' + key.keyId()).distinct().count() != keys.size()) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_TRUST_DUPLICATE_KEY");
        }
    }

    record TrustedKey(String issuer, String keyId, String serviceName, String audience, String authority,
                      String publicKeyBase64, Instant validFrom, Instant validUntil, boolean revoked) {
        TrustedKey {
            require(issuer);
            require(keyId);
            require(serviceName);
            require(audience);
            require(authority);
            Objects.requireNonNull(validFrom);
            Objects.requireNonNull(validUntil);
            if (!validUntil.isAfter(validFrom) || publicKeyBase64 == null || publicKeyBase64.length() > 2048) {
                throw new IllegalArgumentException("POSTPUBLICATION_OWNER_TRUST_KEY_INVALID");
            }
            byte[] decoded = java.util.Base64.getDecoder().decode(publicKeyBase64);
            if (!java.util.Base64.getEncoder().encodeToString(decoded).equals(publicKeyBase64)) {
                throw new IllegalArgumentException("POSTPUBLICATION_OWNER_TRUST_KEY_INVALID");
            }
        }
        private static void require(String value) {
            if (value == null || !value.matches("[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}")) {
                throw new IllegalArgumentException("POSTPUBLICATION_OWNER_TRUST_KEY_INVALID");
            }
        }
        @Override public String toString() { return "OwnerHandoffTrustedKey[redacted]"; }
    }
}
