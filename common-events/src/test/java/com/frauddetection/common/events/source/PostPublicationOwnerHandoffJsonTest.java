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
                request.digest(), NOW, NOW.plusSeconds(30));
        var decodedResponse = PostPublicationOwnerHandoffJson.decodeResponse(PostPublicationOwnerHandoffJson.encodeResponse(response));

        assertThat(decodedRequest).isEqualTo(request);
        assertThat(decodedRequest.digest()).isEqualTo(request.digest());
        assertThat(decodedResponse).isEqualTo(response);
        assertThat(decodedResponse.envelope().kind()).isEqualTo(PostPublicationOwnerHandoffResponse.ResultKind.HANDOFF_STATUS);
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
                digest, NOW, NOW.plusSeconds(20), new PostPublicationOwnerHandoffResponse.ResultEnvelope(
                PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT, "velocity.primary", "VELOCITY_RAPID_BURST",
                "e".repeat(64), null));
        var denial = new PostPublicationOwnerHandoffResponse(PostPublicationOwnerHandoffResponse.Status.DENIED,
                digest, null, null, new PostPublicationOwnerHandoffResponse.ResultEnvelope(
                PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_DENIAL, "device.primary", null, null,
                "INSUFFICIENT_COVERAGE"));

        assertThat(PostPublicationOwnerHandoffJson.decodeResponse(PostPublicationOwnerHandoffJson.encodeResponse(result))).isEqualTo(result);
        assertThat(PostPublicationOwnerHandoffJson.decodeResponse(PostPublicationOwnerHandoffJson.encodeResponse(denial))).isEqualTo(denial);
    }

    private static PostPublicationOwnerHandoffRequest request() {
        return new PostPublicationOwnerHandoffRequest(PostPublicationOwnerHandoffRequest.AUDIENCE,
                PostPublicationOwnerHandoffRequest.PURPOSE, "a".repeat(64), "b".repeat(64), "issuer", "institution", "source",
                "epoch", "source-event", "key-1", NOW.minusSeconds(60), "TRANSACTION_SOURCE_ATTESTATION",
                "transaction-ingest", "c".repeat(64), "scored-event", NOW.minusSeconds(5), "d".repeat(64), "initial",
                List.of(new SourceScoredOccurrence.EngineIdentity("rules.primary", FraudEngineType.RULES)), NOW.plusSeconds(300));
    }
}
