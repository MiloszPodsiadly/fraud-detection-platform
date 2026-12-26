package com.frauddetection.scoring.source;

import com.frauddetection.common.events.source.PostPublicationOwnerHandoffJson;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;
import org.springframework.http.MediaType;
import com.frauddetection.scoring.config.InternalServiceAuthHeaders;
import org.springframework.web.client.RestClient;

import java.util.Objects;

final class HttpPostPublicationOwnerHandoffClient implements PostPublicationOwnerHandoffClient {
    private final RestClient restClient;
    private final InternalServiceAuthHeaders authHeaders;
    private final PostPublicationOwnerHandoffClientProperties properties;

    HttpPostPublicationOwnerHandoffClient(RestClient restClient, InternalServiceAuthHeaders authHeaders,
                                          PostPublicationOwnerHandoffClientProperties properties) {
        this.restClient = Objects.requireNonNull(restClient);
        this.authHeaders = Objects.requireNonNull(authHeaders);
        this.properties = Objects.requireNonNull(properties);
    }

    @Override
    public PostPublicationOwnerHandoffResponse submit(PostPublicationOwnerHandoffRequest request) {
        Objects.requireNonNull(request);
        byte[] response = restClient.post()
                .uri("/internal/engine-assessments/owner-handoff")
                .headers(headers -> authHeaders.applyForTarget(headers, properties.audience(), properties.authority(),
                        request.purpose(), request.digest()))
                .contentType(MediaType.APPLICATION_JSON)
                .body(PostPublicationOwnerHandoffJson.encodeRequest(request))
                .retrieve()
                .body(byte[].class);
        return PostPublicationOwnerHandoffJson.decodeResponse(response);
    }
}
