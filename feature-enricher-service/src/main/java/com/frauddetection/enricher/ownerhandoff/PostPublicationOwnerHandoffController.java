package com.frauddetection.enricher.ownerhandoff;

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

    @PostMapping("/owner-handoff")
    ResponseEntity<PostPublicationOwnerHandoffResponse> handoff(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestBody PostPublicationOwnerHandoffRequest request
    ) {
        Instant now = clock.instant();
        if (!jwtVerifier.verifies(authorization, request, now)) { return ResponseEntity.status(401).build(); }
        return ResponseEntity.ok(service.verify(request));
    }
}
