package com.frauddetection.scoring.orchestration.runtime;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.nio.file.Path;

@ConfigurationProperties("fraud.scoring.activation")
record ActivationAuthorityProperties(String trustFile, long minimumTrustGeneration, String artifactsDirectory) {
    Path trustFilePath() {
        if (minimumTrustGeneration < 0) {
            throw new IllegalArgumentException("ACTIVATION_TRUST_GENERATION_INVALID");
        }
        if (trustFile == null || trustFile.isBlank()) {
            return null;
        }
        Path path = Path.of(trustFile).normalize();
        if (!path.isAbsolute()) {
            throw new IllegalArgumentException("ACTIVATION_TRUST_FILE_MUST_BE_ABSOLUTE");
        }
        return path;
    }

    Path artifactsDirectoryPath() {
        if (artifactsDirectory == null || artifactsDirectory.isBlank()) {
            return null;
        }
        Path path = Path.of(artifactsDirectory).normalize();
        if (!path.isAbsolute()) {
            throw new IllegalArgumentException("ACTIVATION_ARTIFACT_DIRECTORY_MUST_BE_ABSOLUTE");
        }
        return path;
    }

    @Override public String toString() { return "ActivationAuthorityProperties[redacted]"; }
}
