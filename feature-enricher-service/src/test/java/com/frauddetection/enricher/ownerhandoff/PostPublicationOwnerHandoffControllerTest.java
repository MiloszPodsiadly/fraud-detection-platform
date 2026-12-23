package com.frauddetection.enricher.ownerhandoff;

import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceLineageAccess;
import com.frauddetection.common.events.source.SourceOccurrenceAccess;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffJson;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import tools.jackson.databind.json.JsonMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Date;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class PostPublicationOwnerHandoffControllerTest {
    private static final Instant NOW = Instant.parse("2026-12-22T12:00:00Z");
    private static final String RECEIPT = "b".repeat(64);
    private static final String ENRICHED = "c".repeat(64);
    private static final SourceScoredOccurrence.EngineIdentity RULES =
            new SourceScoredOccurrence.EngineIdentity("rules.primary", FraudEngineType.RULES);

    @TempDir Path temp;

    @Test
    void realJwtVerifierAndOwnerReadCompleteAnExactBoundedRoundtrip() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair keyPair = generator.generateKeyPair();
        Path trustFile = temp.resolve("owner-trust.json");
        OwnerHandoffTrustProperties trust = new OwnerHandoffTrustProperties(trustFile.toString(), 1, "issuer",
                "fraud-scoring-service", PostPublicationOwnerHandoffRequest.AUDIENCE, "post-publication-handoff");
        var trustedKey = new OwnerHandoffTrustMaterial.TrustedKey("issuer", "signing-key-1", "fraud-scoring-service",
                PostPublicationOwnerHandoffRequest.AUDIENCE, "post-publication-handoff",
                Base64.getEncoder().encodeToString(keyPair.getPublic().getEncoded()), NOW.minusSeconds(60), NOW.plusSeconds(3600), false);
        var mapper = JsonMapper.builder().findAndAddModules().build();
        Files.writeString(trustFile, mapper.writeValueAsString(new OwnerHandoffTrustMaterial(1, List.of(trustedKey))));

        PostPublicationOwnerHandoffRequest request = request("epoch-1");
        String bearer = signedToken(keyPair, request);
        OwnerHandoffJwtVerifier verifier = new OwnerHandoffJwtVerifier(new OwnerHandoffTrustFileProvider(mapper, trust), trust);
        SourceLineageAccess source = mock(SourceLineageAccess.class);
        SourceOccurrenceAccess occurrences = mock(SourceOccurrenceAccess.class);
        SourceLineage authorization = mock(SourceLineage.class);
        SourceScoredOccurrence occurrence = mock(SourceScoredOccurrence.class);
        SourceScope sourceScope = sourceScope("epoch-1");
        when(source.recoverEnriched(RECEIPT, ENRICHED)).thenReturn(authorization);
        when(authorization.state()).thenReturn(SourceLineage.State.VERIFIED);
        when(authorization.receiptId()).thenReturn(RECEIPT);
        when(authorization.eventCommitment()).thenReturn(ENRICHED);
        when(authorization.source()).thenReturn(sourceScope);
        when(occurrences.resolve(eq(authorization), eq(request.occurrenceReference()), any(Duration.class)))
                .thenReturn(SourceOccurrenceAccess.Resolution.verified(occurrence));
        when(occurrence.runId()).thenReturn("initial");
        when(occurrence.receiptId()).thenReturn(RECEIPT);
        when(occurrence.enrichedCommitment()).thenReturn(ENRICHED);
        when(occurrence.scoredEventId()).thenReturn("scored-event-1");
        when(occurrence.scoredCreatedAt()).thenReturn(NOW.minusSeconds(5));
        when(occurrence.scoredFingerprint()).thenReturn("d".repeat(64));
        when(occurrence.source()).thenReturn(sourceScope);
        when(occurrence.engineIdentityCommitment()).thenReturn(SourceScoredOccurrence.engineIdentityCommitment(List.of(RULES)));

        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        PostPublicationOwnerHandoffService service = new PostPublicationOwnerHandoffService(source, occurrences, clock);
        PostPublicationOwnerHandoffController controller = new PostPublicationOwnerHandoffController(verifier, service, clock);

        var accepted = controller.handoff("Bearer " + bearer, PostPublicationOwnerHandoffJson.encodeRequest(request));
        var altered = request("epoch-2");
        var rejected = controller.handoff("Bearer " + bearer, PostPublicationOwnerHandoffJson.encodeRequest(altered));

        assertThat(accepted.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(accepted.getBody()).isNotNull();
        var acceptedResponse = PostPublicationOwnerHandoffJson.decodeResponse(accepted.getBody());
        assertThat(acceptedResponse.status()).isEqualTo(PostPublicationOwnerHandoffResponse.Status.VERIFIED);
        assertThat(acceptedResponse.requestDigest()).isEqualTo(request.digest());
        assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(source).recoverEnriched(RECEIPT, ENRICHED);
        verify(occurrences).resolve(eq(authorization), eq(request.occurrenceReference()), any(Duration.class));
        verifyNoMoreInteractions(source, occurrences);
    }

    private static PostPublicationOwnerHandoffRequest request(String epoch) {
        return new PostPublicationOwnerHandoffRequest(PostPublicationOwnerHandoffRequest.AUDIENCE,
                PostPublicationOwnerHandoffRequest.PURPOSE, RECEIPT, ENRICHED, "issuer", "institution", "source", epoch,
                "source-event", "source-key-1", NOW.minusSeconds(60), "TRANSACTION_SOURCE_ATTESTATION", "transaction-ingest",
                "a".repeat(64), "scored-event-1", NOW.minusSeconds(5), "d".repeat(64), "initial", List.of(RULES), NOW.plusSeconds(300));
    }

    private static SourceScope sourceScope(String epoch) {
        return new SourceScope("issuer", "institution", "source", epoch, "source-key-1", "source-event", NOW.minusSeconds(60),
                "TRANSACTION_SOURCE_ATTESTATION", "transaction-ingest", "a".repeat(64));
    }

    private static String signedToken(KeyPair keyPair, PostPublicationOwnerHandoffRequest request) throws Exception {
        JWTClaimsSet claims = new JWTClaimsSet.Builder().issuer("issuer").audience(request.audience())
                .issueTime(Date.from(NOW)).expirationTime(Date.from(NOW.plusSeconds(30)))
                .claim("service_name", "fraud-scoring-service").claim("authorities", List.of("post-publication-handoff"))
                .claim("purpose", request.purpose()).claim("request_digest", request.digest()).build();
        SignedJWT token = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).type(JOSEObjectType.JWT)
                .keyID("signing-key-1").build(), claims);
        token.sign(new RSASSASigner(keyPair.getPrivate()));
        return token.serialize();
    }
}
