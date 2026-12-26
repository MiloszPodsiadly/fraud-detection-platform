package com.frauddetection.enricher.ownerhandoff;

import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Objects;

final class OwnerHandoffTrustFileProvider {
    private static final long MAX_BYTES = 16_384;
    private final ObjectMapper objectMapper;
    private final Path trustFile;
    private final long minimumGeneration;
    private long highestGeneration;
    private OwnerHandoffTrustMaterial previous;

    OwnerHandoffTrustFileProvider(ObjectMapper objectMapper, OwnerHandoffTrustProperties properties) {
        this.objectMapper = Objects.requireNonNull(objectMapper);
        this.trustFile = properties.trustFilePath();
        this.minimumGeneration = properties.minimumTrustGeneration();
        this.highestGeneration = minimumGeneration;
    }

    synchronized OwnerHandoffTrustMaterial current() {
        if (trustFile == null || !Files.exists(trustFile)) { return new OwnerHandoffTrustMaterial(0, java.util.List.of()); }
        try {
            long size = Files.size(trustFile);
            if (!Files.isRegularFile(trustFile) || size < 1 || size > MAX_BYTES) { throw unavailable(); }
            OwnerHandoffTrustMaterial current;
            try (var input = Files.newInputStream(trustFile)) {
                current = objectMapper.readValue(input, OwnerHandoffTrustMaterial.class);
            }
            if (current.generation() < minimumGeneration || current.generation() < highestGeneration
                    || current.generation() == highestGeneration && previous != null && !previous.equals(current)) {
                throw unavailable();
            }
            highestGeneration = current.generation();
            previous = current;
            return current;
        } catch (IOException | RuntimeException invalidOrUnavailable) {
            throw unavailable();
        }
    }

    private static IllegalStateException unavailable() {
        return new IllegalStateException("POSTPUBLICATION_OWNER_TRUST_UNAVAILABLE");
    }
}
