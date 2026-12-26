package com.frauddetection.common.events.source;

import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.cfg.EnumFeature;
import tools.jackson.databind.json.JsonMapper;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;

/** Strict bounded JSON codec shared by the handoff sender and receiver. */
public final class PostPublicationOwnerHandoffJson {
    public static final int MAX_REQUEST_BYTES = 8_192;
    public static final int MAX_RESPONSE_BYTES = 4_096;
    private static final JsonFactory FACTORY = JsonFactory.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .streamReadConstraints(StreamReadConstraints.builder()
                    .maxNestingDepth(6).maxStringLength(256).maxNumberLength(20).build())
            .build();
    private static final JsonMapper MAPPER = JsonMapper.builder(FACTORY).findAndAddModules()
            .enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
            .enable(EnumFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private PostPublicationOwnerHandoffJson() { }

    public static byte[] encodeRequest(PostPublicationOwnerHandoffRequest request) {
        return encode(request, MAX_REQUEST_BYTES);
    }

    public static PostPublicationOwnerHandoffRequest decodeRequest(byte[] bytes) {
        return decode(bytes, MAX_REQUEST_BYTES, PostPublicationOwnerHandoffRequest.class, false);
    }

    public static byte[] encodeResponse(PostPublicationOwnerHandoffResponse response) {
        return encode(response, MAX_RESPONSE_BYTES);
    }

    public static PostPublicationOwnerHandoffResponse decodeResponse(byte[] bytes) {
        return decode(bytes, MAX_RESPONSE_BYTES, PostPublicationOwnerHandoffResponse.class, true);
    }

    private static byte[] encode(Object value, int maxBytes) {
        if (value == null) { throw invalid(); }
        try {
            byte[] bytes = MAPPER.writeValueAsBytes(value);
            requireSize(bytes, maxBytes);
            return bytes;
        } catch (RuntimeException failure) { throw invalid(); }
    }

    private static <T> T decode(byte[] bytes, int maxBytes, Class<T> type, boolean response) {
        requireSize(bytes, maxBytes);
        try {
            String json = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
            if (json.stripLeading().isEmpty() || json.stripLeading().charAt(0) != '{') { throw invalid(); }
            requireStringTimestamps(json, response);
            T value = MAPPER.readValue(json, type);
            if (value == null) { throw invalid(); }
            return value;
        } catch (CharacterCodingException | RuntimeException failure) { throw invalid(); }
    }

    private static void requireStringTimestamps(String json, boolean response) {
        try (JsonParser parser = FACTORY.createParser(json)) {
            while (parser.nextToken() != null) {
                if (parser.currentToken() != JsonToken.PROPERTY_NAME) { continue; }
                String name = parser.currentName();
                boolean required = switch (name) {
                    case "sourceEventTime", "scoredCreatedAt", "deadline", "windowStart", "windowEnd",
                            "cutoffAt", "inputAvailableAt", "readAt" -> true;
                    default -> false;
                };
                boolean nullable = response && ("verifiedAt".equals(name) || "validUntil".equals(name));
                if (required) {
                    if (parser.nextToken() != JsonToken.VALUE_STRING) { throw invalid(); }
                } else if (nullable || response && "validUntil".equals(name)) {
                    JsonToken value = parser.nextToken();
                    if (value != JsonToken.VALUE_STRING && value != JsonToken.VALUE_NULL) { throw invalid(); }
                }
            }
        } catch (RuntimeException failure) { throw invalid(); }
    }

    private static void requireSize(byte[] bytes, int maxBytes) {
        if (bytes == null || bytes.length < 1 || bytes.length > maxBytes) { throw invalid(); }
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("POSTPUBLICATION_OWNER_HANDOFF_JSON_INVALID");
    }
}
