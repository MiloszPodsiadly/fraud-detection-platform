package com.frauddetection.enricher.graph;

import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.util.Map;
import java.util.Objects;

/** Strict bounded decoder for untrusted Graph investigation selection hints. */
final class GraphInvestigationRequestCodec {
    static final int MAX_REQUEST_BYTES = 4_096;
    private static final JsonMapper MAPPER = JsonMapper.builder(JsonFactory.builder()
                    .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                    .streamReadConstraints(StreamReadConstraints.builder()
                            .maxNestingDepth(4).maxStringLength(128).maxNumberLength(19).build())
                    .build())
            .findAndAddModules()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    GraphInvestigationSelectionRequest decode(byte[] encoded) {
        Objects.requireNonNull(encoded, "GRAPH_REQUEST_BYTES_REQUIRED");
        if (encoded.length == 0 || encoded.length > MAX_REQUEST_BYTES) {
            throw new IllegalArgumentException("GRAPH_REQUEST_BYTE_LIMIT_EXCEEDED");
        }
        try {
            Map<?, ?> envelope = MAPPER.readValue(encoded, Map.class);
            Object version = envelope.get("contractVersion");
            if (!(version instanceof Number number)
                    || number.intValue() != GraphInvestigationSelectionRequest.CONTRACT_VERSION
                    || number.doubleValue() != GraphInvestigationSelectionRequest.CONTRACT_VERSION) {
                throw new IllegalArgumentException("GRAPH_REQUEST_VERSION_UNSUPPORTED");
            }
            return MAPPER.readValue(encoded, GraphInvestigationSelectionRequest.class);
        } catch (IllegalArgumentException failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw new IllegalArgumentException("GRAPH_REQUEST_INVALID");
        }
    }
}
