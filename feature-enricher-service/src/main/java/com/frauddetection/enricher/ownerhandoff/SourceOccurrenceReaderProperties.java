package com.frauddetection.enricher.ownerhandoff;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.net.URI;
import java.util.Map;

@ConfigurationProperties("fraud.post-publication-handoff.source-occurrence-reader")
public record SourceOccurrenceReaderProperties(
        boolean enabled,
        String uri,
        String database,
        String expectedMongoUser,
        String activeEncryptionKeyId,
        Map<String, String> encryptionKeys,
        String sourcePurpose,
        String sourceAudience
) {
    public SourceOccurrenceReaderProperties {
        encryptionKeys = encryptionKeys == null ? Map.of() : Map.copyOf(encryptionKeys);
        if (enabled) {
            try {
                URI connection = URI.create(uri);
                if (!("mongodb".equalsIgnoreCase(connection.getScheme()) || "mongodb+srv".equalsIgnoreCase(connection.getScheme()))) {
                    throw new IllegalArgumentException();
                }
            } catch (RuntimeException invalid) {
                throw new IllegalArgumentException("POSTPUBLICATION_OCCURRENCE_READER_CONFIGURATION_INVALID");
            }
            if (database == null || !database.matches("[a-z][a-z0-9_]{0,63}") || !reference(expectedMongoUser)
                    || !reference(activeEncryptionKeyId) || encryptionKeys.isEmpty() || encryptionKeys.size() > 4
                    || !reference(sourcePurpose) || !reference(sourceAudience)) {
                throw new IllegalArgumentException("POSTPUBLICATION_OCCURRENCE_READER_CONFIGURATION_INVALID");
            }
        }
    }

    private static boolean reference(String value) { return value != null && value.matches("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}"); }
    @Override public String toString() { return "SourceOccurrenceReaderProperties[redacted]"; }
}
