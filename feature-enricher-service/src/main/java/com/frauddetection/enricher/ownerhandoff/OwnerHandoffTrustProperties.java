package com.frauddetection.enricher.ownerhandoff;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.nio.file.Path;

@ConfigurationProperties("fraud.post-publication-handoff.owner")
public record OwnerHandoffTrustProperties(
        String trustFile,
        long minimumTrustGeneration,
        String expectedIssuer,
        String expectedCaller,
        String audience,
        String authority
) {
    public OwnerHandoffTrustProperties {
        trustFile = trustFile == null ? "" : trustFile.trim();
        expectedIssuer = expectedIssuer == null ? "" : expectedIssuer.trim();
        expectedCaller = expectedCaller == null ? "fraud-scoring-service" : expectedCaller.trim();
        audience = audience == null ? "feature-enricher-service" : audience.trim();
        authority = authority == null ? "post-publication-handoff" : authority.trim();
        if (minimumTrustGeneration < 0 || !reference(expectedCaller) || !reference(audience) || !reference(authority)
                || !expectedIssuer.isEmpty() && !reference(expectedIssuer)) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_TRUST_CONFIGURATION_INVALID");
        }
        if (!trustFile.isEmpty() && !Path.of(trustFile).normalize().isAbsolute()) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_TRUST_FILE_MUST_BE_ABSOLUTE");
        }
    }

    Path trustFilePath() { return trustFile.isEmpty() ? null : Path.of(trustFile).normalize(); }
    private static boolean reference(String value) { return value != null && value.matches("[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}"); }
    @Override public String toString() { return "OwnerHandoffTrustProperties[redacted]"; }
}
