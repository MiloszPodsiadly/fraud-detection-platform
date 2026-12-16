package com.frauddetection.enricher.graph;

import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Objects;

/** Strict bounded JSON codec for the internal investigation response contract. */
final class GraphInvestigationResponseCodec {
    static final int MAX_SERIALIZED_BYTES = 16_384;
    private static final JsonMapper MAPPER = JsonMapper.builder(JsonFactory.builder()
                    .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                    .streamReadConstraints(StreamReadConstraints.builder()
                            .maxNestingDepth(8).maxStringLength(128).maxNumberLength(19).build())
                    .build())
            .findAndAddModules()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    byte[] encode(GraphInvestigationResponse response) {
        Objects.requireNonNull(response, "GRAPH_RESPONSE_REQUIRED");
        try {
            byte[] encoded = MAPPER.writeValueAsBytes(response);
            if (encoded.length > MAX_SERIALIZED_BYTES) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_BYTE_LIMIT_EXCEEDED");
            }
            return encoded;
        } catch (IllegalArgumentException failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_ENCODING_FAILED");
        }
    }

    GraphInvestigationResponse decode(byte[] encoded) {
        Objects.requireNonNull(encoded, "GRAPH_RESPONSE_BYTES_REQUIRED");
        if (encoded.length == 0 || encoded.length > MAX_SERIALIZED_BYTES) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_BYTE_LIMIT_EXCEEDED");
        }
        try {
            Map<?, ?> envelope = MAPPER.readValue(encoded, Map.class);
            Object version = envelope.get("contractVersion");
            if (!isIntegralNumber(version)
                    || new BigDecimal(version.toString()).compareTo(
                    BigDecimal.valueOf(GraphInvestigationResponse.CONTRACT_VERSION)) != 0) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_VERSION_UNSUPPORTED");
            }
            validateIntegerLimits(envelope.get("limits"));
            validateWireTimestamps(envelope.get("witness"));
            GraphInvestigationResponse response = MAPPER.readValue(encoded, GraphInvestigationResponse.class);
            if (response.contractVersion() != GraphInvestigationResponse.CONTRACT_VERSION) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_VERSION_UNSUPPORTED");
            }
            return response;
        } catch (IllegalArgumentException failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_DECODING_FAILED");
        }
    }

    private static void validateIntegerLimits(Object value) {
        if (!(value instanceof Map<?, ?> limits)) { return; }
        for (String field : new String[]{"maxDepth", "maxNodes", "maxEdges", "maxWindowMillis",
                "maxHistoryRows", "maxPageSize", "maxQueryTimeMillis"}) {
            if (!isIntegralNumber(limits.get(field))) {
                throw new IllegalArgumentException("GRAPH_RESPONSE_LIMITS_INVALID");
            }
        }
    }

    private static boolean isIntegralNumber(Object value) {
        if (!(value instanceof Number number)) { return false; }
        try {
            return new BigDecimal(number.toString()).stripTrailingZeros().scale() <= 0;
        } catch (NumberFormatException invalid) {
            return false;
        }
    }

    private static void validateWireTimestamps(Object value) {
        if (!(value instanceof Map<?, ?> witness)) { return; }
        validateTimestamp(witness.get("associationObservedAt"));
        validateTimestamp(witness.get("readAt"));
        Object rawNodes = witness.get("nodes");
        if (!(rawNodes instanceof Iterable<?> nodes)) { return; }
        for (Object rawNode : nodes) {
            if (!(rawNode instanceof Map<?, ?> node)) { continue; }
            Object eventTime = node.get("eventTime");
            if (eventTime != null) { validateTimestamp(eventTime); }
        }
    }

    private static void validateTimestamp(Object value) {
        if (!(value instanceof String text)) {
            throw new IllegalArgumentException("GRAPH_RESPONSE_TIMESTAMP_INVALID");
        }
        GraphInvestigationResponse.validateWireInstantText(text);
    }
}
