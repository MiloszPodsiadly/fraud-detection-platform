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
    private static final SourceScoredOccurrence.EngineIdentity VELOCITY =
            new SourceScoredOccurrence.EngineIdentity("velocity.primary", FraudEngineType.VELOCITY);

    @TempDir Path temp;

    @Test
    void realJwtVerifierAndMissingOwnerAdapterReturnUnavailableWithoutInventingEvidence() throws Exception {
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
        when(occurrence.engineIdentityCommitment()).thenReturn(SourceScoredOccurrence.engineIdentityCommitment(request.engines()));

        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        PostPublicationOwnerHandoffService service = new PostPublicationOwnerHandoffService(source, occurrences, clock);
        PostPublicationOwnerHandoffController controller = new PostPublicationOwnerHandoffController(verifier, service, clock);

        var accepted = controller.handoff("Bearer " + bearer, PostPublicationOwnerHandoffJson.encodeRequest(request));
        var altered = request("epoch-2");
        var rejected = controller.handoff("Bearer " + bearer, PostPublicationOwnerHandoffJson.encodeRequest(altered));

        assertThat(accepted.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(accepted.getBody()).isNotNull();
        var acceptedResponse = PostPublicationOwnerHandoffJson.decodeResponse(accepted.getBody());
        assertThat(acceptedResponse.status()).isEqualTo(PostPublicationOwnerHandoffResponse.Status.UNAVAILABLE);
        assertThat(acceptedResponse.requestDigest()).isEqualTo(request.digest());
        assertThat(acceptedResponse.envelope().kind()).isEqualTo(PostPublicationOwnerHandoffResponse.ResultKind.HANDOFF_STATUS);
        assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(source).recoverEnriched(RECEIPT, ENRICHED);
        verify(occurrences).resolve(eq(authorization), eq(request.occurrenceReference()), any(Duration.class));
        verifyNoMoreInteractions(source, occurrences);
    }

    @Test
    void verifiedOwnerReadIsReturnedOnlyAfterExactOccurrenceAndSourceAreRechecked() {
        PostPublicationOwnerHandoffRequest request = request("epoch-1");
        SourceLineageAccess source = mock(SourceLineageAccess.class);
        SourceOccurrenceAccess occurrences = mock(SourceOccurrenceAccess.class);
        SourceLineage authorization = mock(SourceLineage.class);
        SourceScoredOccurrence occurrence = mock(SourceScoredOccurrence.class);
        SourceScope scope = sourceScope("epoch-1");
        when(source.recoverEnriched(RECEIPT, ENRICHED)).thenReturn(authorization);
        when(authorization.state()).thenReturn(SourceLineage.State.VERIFIED);
        when(authorization.receiptId()).thenReturn(RECEIPT);
        when(authorization.eventCommitment()).thenReturn(ENRICHED);
        when(authorization.source()).thenReturn(scope);
        when(occurrences.resolve(eq(authorization), eq(request.occurrenceReference()), any(Duration.class)))
                .thenReturn(SourceOccurrenceAccess.Resolution.verified(occurrence));
        when(occurrence.runId()).thenReturn("initial");
        when(occurrence.receiptId()).thenReturn(RECEIPT);
        when(occurrence.enrichedCommitment()).thenReturn(ENRICHED);
        when(occurrence.scoredEventId()).thenReturn("scored-event-1");
        when(occurrence.scoredCreatedAt()).thenReturn(NOW.minusSeconds(5));
        when(occurrence.scoredFingerprint()).thenReturn("d".repeat(64));
        when(occurrence.source()).thenReturn(scope);
        when(occurrence.engineIdentityCommitment()).thenReturn(SourceScoredOccurrence.engineIdentityCommitment(request.engines()));

        PostPublicationEngineEvidenceReader reader = new PostPublicationEngineEvidenceReader() {
            @Override public boolean supports(PostPublicationOwnerHandoffRequest.EngineReadRequest candidate) {
                return candidate.equals(request.readRequests().get(0));
            }
            @Override public ReadOutcome read(SourceLineage currentAuthorization, SourceScoredOccurrence exactOccurrence,
                                              PostPublicationOwnerHandoffRequest.EngineReadRequest readRequest,
                                              Instant now, Instant deadline) {
                assertThat(currentAuthorization).isSameAs(authorization);
                assertThat(exactOccurrence).isSameAs(occurrence);
                return ReadOutcome.available(new PostPublicationOwnerHandoffResponse.EngineReadResult(
                        readRequest.engineId(), readRequest.engineType(), readRequest.diagnosticType(), readRequest.grantReference(),
                        readRequest.evidenceReference(), readRequest.windowStart(), readRequest.windowEnd(), readRequest.cutoffAt(),
                        NOW.minusSeconds(2), NOW, NOW.plusSeconds(60), 4, 3, true, "VELOCITY_RAPID_BURST", "e".repeat(64)));
            }
        };
        var router = new PostPublicationEngineEvidenceRouter(List.of(reader));
        var service = new PostPublicationOwnerHandoffService(source, occurrences, router, Clock.fixed(NOW, ZoneOffset.UTC));

        var response = service.verify(request);

        assertThat(response.status()).isEqualTo(PostPublicationOwnerHandoffResponse.Status.VERIFIED);
        assertThat(response.envelope().kind()).isEqualTo(PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT);
        assertThat(response.envelope().engineResults()).hasSize(1);
        verify(source, times(2)).recoverEnriched(RECEIPT, ENRICHED);
        verify(occurrences, times(2)).resolve(eq(authorization), eq(request.occurrenceReference()), any(Duration.class));
    }

    private static PostPublicationOwnerHandoffRequest request(String epoch) {
        return new PostPublicationOwnerHandoffRequest(PostPublicationOwnerHandoffRequest.AUDIENCE,
                PostPublicationOwnerHandoffRequest.PURPOSE, RECEIPT, ENRICHED, "issuer", "institution", "source", epoch,
                "source-event", "source-key-1", NOW.minusSeconds(60), "TRANSACTION_SOURCE_ATTESTATION", "transaction-ingest",
                "a".repeat(64), "scored-event-1", NOW.minusSeconds(5), "d".repeat(64), "initial", List.of(RULES, VELOCITY),
                List.of(new PostPublicationOwnerHandoffRequest.EngineReadRequest("velocity.primary", FraudEngineType.VELOCITY,
                        PostPublicationOwnerHandoffRequest.DiagnosticType.VELOCITY_SNAPSHOT, "f".repeat(64), "e".repeat(64),
                        NOW.minusSeconds(20), NOW.minusSeconds(2), NOW, 2, true)), NOW.plusSeconds(300));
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
