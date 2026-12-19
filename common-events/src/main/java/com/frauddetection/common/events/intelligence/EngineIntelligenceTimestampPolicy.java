package com.frauddetection.common.events.intelligence;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Objects;
import java.util.regex.Pattern;

/** Canonical UTC timestamp contract for Engine Intelligence boundaries. */
public final class EngineIntelligenceTimestampPolicy {
    private static final Pattern CANONICAL_SHAPE = Pattern.compile(
            "(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]"
                    + "(?:\\.[0-9]{3}(?:[0-9]{3}(?:[0-9]{3})?)?)?Z"
    );

    private EngineIntelligenceTimestampPolicy() {
    }

    public static Instant parseCanonical(String value) {
        if (value == null || !CANONICAL_SHAPE.matcher(value).matches()) {
            throw invalidTimestamp();
        }
        try {
            Instant parsed = Instant.parse(value);
            if (!parsed.toString().equals(value)) {
                throw invalidTimestamp();
            }
            return parsed;
        } catch (DateTimeParseException exception) {
            throw invalidTimestamp();
        }
    }

    public static void requireCanonical(Instant value) {
        parseCanonical(Objects.requireNonNull(value, "generatedAt is required").toString());
    }

    private static IllegalArgumentException invalidTimestamp() {
        return new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
    }
}
