package com.frauddetection.enricher.ownerhandoff;

import com.frauddetection.common.events.source.PostPublicationOwnerHandoffJson;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;
import org.springframework.http.MediaType;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Clock;
import java.time.Instant;

@RestController
@RequestMapping("/internal/engine-assessments")
final class PostPublicationOwnerHandoffController {
    private final OwnerHandoffJwtVerifier jwtVerifier;
    private final PostPublicationOwnerHandoffService service;
    private final Clock clock;

    PostPublicationOwnerHandoffController(OwnerHandoffJwtVerifier jwtVerifier,
                                          PostPublicationOwnerHandoffService service, Clock clock) {
        this.jwtVerifier = jwtVerifier;
        this.service = service;
        this.clock = clock;
    }

    @PostMapping(value = "/owner-handoff", consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<byte[]> handoff(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestBody byte[] requestBytes
    ) {
        final PostPublicationOwnerHandoffRequest request;
        try { request = PostPublicationOwnerHandoffJson.decodeRequest(requestBytes); }
        catch (IllegalArgumentException invalid) { return ResponseEntity.badRequest().build(); }
        Instant now = clock.instant();
        if (!jwtVerifier.verifies(authorization, request, now)) { return ResponseEntity.status(401).build(); }
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON)
                .body(PostPublicationOwnerHandoffJson.encodeResponse(service.verify(request)));
    }
}
