package com.frauddetection.enricher.graph;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Java consumes the same test-only wire contract corpus as the frontend Vitest suite. */
class GraphInvestigationContractCorpusTest {
    private static final String RESOURCE_ROOT = "/graph-investigation/";
    private static final JsonMapper JSON = JsonMapper.builder().findAndAddModules().build();
    private final GraphInvestigationResponseCodec codec = new GraphInvestigationResponseCodec();

    @Test
    void javaEncodingMatchesTheCanonicalWireFixtureConsumedByTypescript() throws Exception {
        byte[] fixture = resource("positive-response-v1.json");
        GraphInvestigationResponse decoded = codec.decode(fixture);
        byte[] encoded = codec.encode(decoded);

        assertThat(new String(encoded, StandardCharsets.UTF_8))
                .isEqualTo(new String(fixture, StandardCharsets.UTF_8).trim());
        assertThat(encoded).hasSizeLessThanOrEqualTo(GraphInvestigationResponseCodec.MAX_SERIALIZED_BYTES);
        assertThat(decoded.witness().nodes().get(2).eventTime().getNano()).isZero();
    }

    @Test
    void javaCodecAgreesWithEverySharedCompatibilityVector() throws Exception {
        Map<String, Object> canonical = readObject(resource("positive-response-v1.json"));
        List<Map<String, Object>> vectors = readObjects(resource("response-v1-vectors.json"));

        for (Map<String, Object> vector : vectors) {
            String name = (String) vector.get("name");
            boolean expectedValid = Boolean.TRUE.equals(vector.get("valid"));
            Map<String, Object> candidate = deepCopy(canonical);
            applyOperations(candidate, (List<Map<String, Object>>) vector.get("operations"));
            byte[] encoded = JSON.writeValueAsBytes(candidate);

            if (expectedValid) {
                GraphInvestigationResponse decoded = codec.decode(encoded);
                assertThat(decoded).as(name).isNotNull();
                if ("nanosecond-within-lookback".equals(name)) {
                    assertThat(decoded.witness().nodes().get(2).eventTime().getNano()).as(name).isEqualTo(1);
                }
            } else {
                assertThatThrownBy(() -> codec.decode(encoded)).as(name)
                        .isInstanceOf(IllegalArgumentException.class);
            }
        }
    }

    @Test
    void integralValuedJsonNumbersAreAcceptedButFractionalAndStringLimitsAreRejected() throws Exception {
        String fixture = new String(resource("positive-response-v1.json"), StandardCharsets.UTF_8);
        assertThat(codec.decode(fixture.replace("\"contractVersion\":1", "\"contractVersion\":1.0")
                .replace("\"maxDepth\":2", "\"maxDepth\":2.0").getBytes(StandardCharsets.UTF_8)))
                .isNotNull();
        assertThatThrownBy(() -> codec.decode(fixture.replace("\"maxDepth\":2", "\"maxDepth\":1.5")
                .getBytes(StandardCharsets.UTF_8))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> codec.decode(fixture.replace("\"maxDepth\":2", "\"maxDepth\":\"2\"")
                .getBytes(StandardCharsets.UTF_8))).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void strictWireCodecRejectsMalformedJsonAndUnsupportedTimestampPrecision() throws Exception {
        byte[] fixture = resource("positive-response-v1.json");
        String canonical = new String(fixture, StandardCharsets.UTF_8);
        assertThatThrownBy(() -> codec.decode("{".getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> codec.decode(canonical.replace("2026-12-01T10:00:00Z",
                "2026-12-01T10:00:00.1Z").getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> codec.decode(canonical.replace("2026-12-01T10:00:00Z",
                "2026-12-01T10:00:00+00:00").getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static byte[] resource(String name) throws IOException {
        try (InputStream input = GraphInvestigationContractCorpusTest.class
                .getResourceAsStream(RESOURCE_ROOT + name)) {
            if (input == null) {
                throw new IOException("Missing graph investigation contract resource: " + name);
            }
            return input.readAllBytes();
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> readObject(byte[] json) throws IOException {
        return (Map<String, Object>) JSON.readValue(json, Map.class);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> readObjects(byte[] json) throws IOException {
        return (List<Map<String, Object>>) JSON.readValue(json, List.class);
    }

    private static Map<String, Object> deepCopy(Map<String, Object> source) throws IOException {
        return readObject(JSON.writeValueAsBytes(source));
    }

    private static void applyOperations(Map<String, Object> root, List<Map<String, Object>> operations) {
        for (Map<String, Object> operation : operations) {
            String type = (String) operation.get("op");
            String pointer = (String) operation.get("path");
            if ("append".equals(type)) {
                Object target = valueAt(root, pointer);
                ((List<Object>) target).add(operation.get("value"));
            } else {
                Parent parent = parentAt(root, pointer);
                if ("set".equals(type)) {
                    parent.set(operation.get("value"));
                } else if ("remove".equals(type)) {
                    parent.remove();
                } else {
                    throw new IllegalArgumentException("Unsupported contract vector operation");
                }
            }
        }
    }

    private static Object valueAt(Object root, String pointer) {
        Object current = root;
        for (String segment : segments(pointer)) {
            current = child(current, segment);
        }
        return current;
    }

    private static Parent parentAt(Object root, String pointer) {
        List<String> segments = segments(pointer);
        if (segments.isEmpty()) {
            throw new IllegalArgumentException("Contract vector cannot replace the response root");
        }
        Object parent = root;
        for (int index = 0; index < segments.size() - 1; index++) {
            parent = child(parent, segments.get(index));
        }
        return new Parent(parent, segments.getLast());
    }

    private static Object child(Object parent, String key) {
        if (parent instanceof Map<?, ?> map) {
            return map.get(key);
        }
        if (parent instanceof List<?> list) {
            return list.get(Integer.parseInt(key));
        }
        throw new IllegalArgumentException("Invalid contract vector path");
    }

    private static List<String> segments(String pointer) {
        if (!pointer.startsWith("/")) {
            throw new IllegalArgumentException("Contract vector path must be a JSON pointer");
        }
        List<String> segments = new ArrayList<>();
        for (String segment : pointer.substring(1).split("/")) {
            segments.add(segment.replace("~1", "/").replace("~0", "~"));
        }
        return segments;
    }

    private record Parent(Object value, String key) {
        @SuppressWarnings("unchecked")
        private void set(Object next) {
            if (value instanceof Map<?, ?> map) {
                ((Map<String, Object>) map).put(key, next);
            } else if (value instanceof List<?> list) {
                ((List<Object>) list).set(Integer.parseInt(key), next);
            } else {
                throw new IllegalArgumentException("Invalid contract vector parent");
            }
        }

        @SuppressWarnings("unchecked")
        private void remove() {
            if (value instanceof Map<?, ?> map) {
                ((Map<String, Object>) map).remove(key);
            } else if (value instanceof List<?> list) {
                ((List<Object>) list).remove(Integer.parseInt(key));
            } else {
                throw new IllegalArgumentException("Invalid contract vector parent");
            }
        }
    }
}
