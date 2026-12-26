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
import java.security.MessageDigest;
import java.util.HexFormat;

/** Strict bounded codec for the one later-risk fact. */
public final class LaterRiskAssessmentJson {
    public static final int MAX_SERIALIZED_BYTES = 16_384;
    private static final JsonFactory JSON_FACTORY = JsonFactory.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .streamReadConstraints(StreamReadConstraints.builder()
                    .maxNestingDepth(8).maxStringLength(256).maxNumberLength(20).build())
            .build();
    private static final JsonMapper MAPPER = JsonMapper.builder(JSON_FACTORY)
            .findAndAddModules()
            .enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
            .enable(EnumFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private LaterRiskAssessmentJson() { }

    public static byte[] encode(LaterRiskAssessment assessment) {
        if (assessment == null) { throw invalid(); }
        try {
            byte[] bytes = MAPPER.writeValueAsBytes(assessment);
            requireSize(bytes);
            return bytes;
        } catch (RuntimeException exception) { throw invalid(); }
    }

    public static LaterRiskAssessment decode(byte[] bytes) {
        requireSize(bytes);
        try {
            String json = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
            if (json.stripLeading().isEmpty() || json.stripLeading().charAt(0) != '{') { throw invalid(); }
            requireStringTimestamps(json);
            LaterRiskAssessment assessment = MAPPER.readValue(json, LaterRiskAssessment.class);
            if (assessment == null) { throw invalid(); }
            return assessment;
        } catch (CharacterCodingException | RuntimeException exception) { throw invalid(); }
    }

    public static String commitment(byte[] bytes) {
        requireSize(bytes);
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (Exception unavailable) { throw invalid(); }
    }

    private static void requireStringTimestamps(String json) {
        try (JsonParser parser = JSON_FACTORY.createParser(json)) {
            while (parser.nextToken() != null) {
                if (parser.currentToken() != JsonToken.PROPERTY_NAME) { continue; }
                String name = parser.currentName();
                boolean required = switch (name) {
                    case "businessEventAt", "scoredCreatedAt", "baselineInputAvailableAt", "inputCutoffAt",
                            "cutoffAt", "assessedAt", "committedAt" -> true;
                    default -> false;
                };
                boolean nullable = switch (name) {
                    case "evidenceAvailableAt", "evidenceObservedAt", "authorityVerifiedAt",
                            "evaluationStartedAt", "evaluatedAt" -> true;
                    default -> false;
                };
                if (required || nullable) {
                    JsonToken value = parser.nextToken();
                    if (value != JsonToken.VALUE_STRING && !(nullable && value == JsonToken.VALUE_NULL)) { throw invalid(); }
                }
            }
        } catch (RuntimeException exception) { throw invalid(); }
    }

    private static void requireSize(byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_SERIALIZED_BYTES) { throw invalid(); }
    }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("LATER_RISK_ASSESSMENT_JSON_INVALID"); }
}
