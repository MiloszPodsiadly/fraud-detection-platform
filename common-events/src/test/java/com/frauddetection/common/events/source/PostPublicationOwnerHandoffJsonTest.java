package com.frauddetection.common.events.source;

import com.frauddetection.common.events.engine.FraudEngineType;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PostPublicationOwnerHandoffJsonTest {
    private static final Instant NOW = Instant.parse("2026-12-22T12:00:00Z");

    @Test
    void roundTripsOneSharedRequestAndResponseWithAnExplicitHandoffEnvelope() {
        PostPublicationOwnerHandoffRequest request = request();
        var decodedRequest = PostPublicationOwnerHandoffJson.decodeRequest(PostPublicationOwnerHandoffJson.encodeRequest(request));
        var response = new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                request.digest(), NOW, NOW.plusSeconds(30), PostPublicationOwnerHandoffResponse.ResultEnvelope.engineResults(
                List.of(result(request.readRequests().getFirst()))));
        var decodedResponse = PostPublicationOwnerHandoffJson.decodeResponse(PostPublicationOwnerHandoffJson.encodeResponse(response));

        assertThat(decodedRequest).isEqualTo(request);
        assertThat(decodedRequest.digest()).isEqualTo(request.digest());
        assertThat(decodedResponse).isEqualTo(response);
        assertThat(decodedResponse.envelope().kind()).isEqualTo(PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT);
        assertThat(decodedResponse.evidenceDigest()).matches("[0-9a-f]{64}");
        assertThat(decodedResponse.evidenceReferences()).containsExactly("e".repeat(64));
    }

    @Test
    void rejectsUnknownDuplicateAndOversizedTransportFields() {
        String encoded = new String(PostPublicationOwnerHandoffJson.encodeRequest(request()), java.nio.charset.StandardCharsets.UTF_8);
        assertThatThrownBy(() -> PostPublicationOwnerHandoffJson.decodeRequest((encoded.substring(0, encoded.length() - 1)
                + ",\"unapproved\":true}").getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                .hasMessage("POSTPUBLICATION_OWNER_HANDOFF_JSON_INVALID");
        assertThatThrownBy(() -> PostPublicationOwnerHandoffJson.decodeRequest((encoded.substring(0, encoded.length() - 1)
                + ",\"purpose\":\"different\"}").getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                .hasMessage("POSTPUBLICATION_OWNER_HANDOFF_JSON_INVALID");
        assertThatThrownBy(() -> PostPublicationOwnerHandoffJson.decodeResponse(new byte[
                PostPublicationOwnerHandoffJson.MAX_RESPONSE_BYTES + 1]))
                .hasMessage("POSTPUBLICATION_OWNER_HANDOFF_JSON_INVALID");
    }

    @Test
    void supportsDiscriminatedEngineResultAndDenialWithoutInventedSuccessData() {
        var digest = "d".repeat(64);
        var result = new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.VERIFIED,
                digest, NOW, NOW.plusSeconds(20), PostPublicationOwnerHandoffResponse.ResultEnvelope.engineResults(
                List.of(result(request().readRequests().getFirst()))));
        var denial = new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.DENIED,
                digest, null, null, PostPublicationOwnerHandoffResponse.ResultEnvelope.engineDenial("INSUFFICIENT_COVERAGE"));

        assertThat(PostPublicationOwnerHandoffJson.decodeResponse(PostPublicationOwnerHandoffJson.encodeResponse(result))).isEqualTo(result);
        assertThat(PostPublicationOwnerHandoffJson.decodeResponse(PostPublicationOwnerHandoffJson.encodeResponse(denial))).isEqualTo(denial);
        var wrongEngineRequest = new PostPublicationOwnerHandoffRequest.EngineReadRequest("merchant.primary", FraudEngineType.MERCHANT_RISK,
                PostPublicationOwnerHandoffRequest.DiagnosticType.MERCHANT_HISTORY, "f".repeat(64), "e".repeat(64),
                NOW.minusSeconds(20), NOW.minusSeconds(2), NOW, 2, true);
        assertThat(result.envelope().engineResults().getFirst().matches(wrongEngineRequest)).isFalse();
    }

    private static PostPublicationOwnerHandoffRequest request() {
        return new PostPublicationOwnerHandoffRequest(PostPublicationOwnerHandoffRequest.AUDIENCE,
                PostPublicationOwnerHandoffRequest.PURPOSE, "a".repeat(64), "b".repeat(64), "issuer", "institution", "source",
                "epoch", "source-event", "key-1", NOW.minusSeconds(60), "TRANSACTION_SOURCE_ATTESTATION",
                "transaction-ingest", "c".repeat(64), "scored-event", NOW.minusSeconds(5), "d".repeat(64), "initial",
                List.of(new SourceScoredOccurrence.EngineIdentity("velocity.primary", FraudEngineType.VELOCITY)),
                List.of(new PostPublicationOwnerHandoffRequest.EngineReadRequest("velocity.primary", FraudEngineType.VELOCITY,
                        PostPublicationOwnerHandoffRequest.DiagnosticType.VELOCITY_SNAPSHOT, "f".repeat(64), "e".repeat(64),
                        NOW.minusSeconds(20), NOW.minusSeconds(2), NOW, 2, true)), NOW.plusSeconds(300));
    }

    private static PostPublicationOwnerHandoffResponse.EngineReadResult result(
            PostPublicationOwnerHandoffRequest.EngineReadRequest request
    ) {
        return new PostPublicationOwnerHandoffResponse.EngineReadResult(request.engineId(), request.engineType(),
                request.diagnosticType(), request.grantReference(), request.evidenceReference(), request.windowStart(),
                request.windowEnd(), request.cutoffAt(), NOW.minusSeconds(2), NOW, NOW.plusSeconds(20), 4, 3, true,
                "VELOCITY_RAPID_BURST", "1".repeat(64));
    }
}
