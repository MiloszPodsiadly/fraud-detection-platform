package com.frauddetection.scoring.orchestration.runtime;

import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Objects;

/** Reads deployment-mounted trust material on every verification so key revocation is not cached. */
final class ActivationAuthorityTrustFileProvider implements ActivationAuthorityTrustProvider {
    private static final long MAX_TRUST_BYTES = 16_384;

    private final ObjectMapper objectMapper;
    private final Path trustFile;
    private final long minimumGeneration;
    private long highestObservedGeneration;
    private ActivationAuthorityTrust.Snapshot lastSnapshot;

    ActivationAuthorityTrustFileProvider(ObjectMapper objectMapper, Path trustFile) {
        this(objectMapper, trustFile, 0);
    }

    ActivationAuthorityTrustFileProvider(ObjectMapper objectMapper, Path trustFile, long minimumGeneration) {
        this.objectMapper = Objects.requireNonNull(objectMapper);
        this.trustFile = trustFile;
        if (minimumGeneration < 0) {
            throw new IllegalArgumentException("ACTIVATION_TRUST_GENERATION_INVALID");
        }
        this.minimumGeneration = minimumGeneration;
        this.highestObservedGeneration = minimumGeneration;
    }

    @Override
    public synchronized ActivationAuthorityTrust.Snapshot current() {
        if (trustFile == null || !Files.exists(trustFile)) {
            return ActivationAuthorityTrust.Snapshot.empty();
        }
        try {
            if (!Files.isRegularFile(trustFile) || Files.size(trustFile) < 1
                    || Files.size(trustFile) > MAX_TRUST_BYTES) {
                throw new IllegalStateException("ACTIVATION_TRUST_FILE_INVALID");
            }
            try (var input = Files.newInputStream(trustFile)) {
                ActivationAuthorityTrust.Snapshot snapshot =
                        objectMapper.readValue(input, ActivationAuthorityTrust.Snapshot.class);
                if (snapshot.generation() < minimumGeneration) {
                    throw new IllegalStateException("ACTIVATION_TRUST_GENERATION_ROLLBACK");
                }
                if (snapshot.generation() < highestObservedGeneration) {
                    throw new IllegalStateException("ACTIVATION_TRUST_GENERATION_ROLLBACK");
                }
                if (snapshot.generation() == highestObservedGeneration && lastSnapshot != null
                        && !snapshot.equals(lastSnapshot)) {
                    throw new IllegalStateException("ACTIVATION_TRUST_GENERATION_REUSED");
                }
                highestObservedGeneration = snapshot.generation();
                lastSnapshot = snapshot;
                return snapshot;
            }
        } catch (IOException | RuntimeException invalidOrUnavailable) {
            throw new IllegalStateException("ACTIVATION_TRUST_MATERIAL_UNAVAILABLE", invalidOrUnavailable);
        }
    }
}
