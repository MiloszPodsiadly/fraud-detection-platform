package com.frauddetection.common.events.source;

import com.frauddetection.common.events.contract.TransactionScoredEvent;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;

/** Bounded reference-only transport contract for the post-publication owner check. */
public record PostPublicationOwnerHandoffRequest(
        String audience,
        String purpose,
        String receiptId,
        String enrichedCommitment,
        String sourceIssuer,
        String institution,
        String source,
        String sourceEpoch,
        String sourceEventId,
        String sourceSigningKeyVersion,
        Instant sourceEventTime,
        String sourcePurpose,
        String sourceAudience,
        String sourcePayloadCommitment,
        String scoredEventId,
        Instant scoredCreatedAt,
        String scoredFingerprint,
        String runId,
        List<SourceScoredOccurrence.EngineIdentity> engines,
        Instant deadline
) {
    public static final String AUDIENCE = "feature-enricher-service";
    public static final String PURPOSE = "INITIAL_POSTPUBLICATION_ENGINE_ASSESSMENT";
    private static final String VERSION = "fdp-postpublication-owner-handoff-v1";

    public PostPublicationOwnerHandoffRequest {
        requireReference(audience);
        requireReference(purpose);
        requireHash(receiptId);
        requireHash(enrichedCommitment);
        requireReference(sourceIssuer);
        requireReference(institution);
        requireReference(source);
        requireReference(sourceEpoch);
        requireReference(sourceEventId);
        requireReference(sourceSigningKeyVersion);
        Objects.requireNonNull(sourceEventTime);
        requireReference(sourcePurpose);
        requireReference(sourceAudience);
        requireHash(sourcePayloadCommitment);
        requireReference(scoredEventId);
        Objects.requireNonNull(scoredCreatedAt);
        requireHash(scoredFingerprint);
        if (!SourceOccurrenceRunId.isInitial(runId)) { throw new IllegalArgumentException("POSTPUBLICATION_INITIAL_RUN_REQUIRED"); }
        requireReference(runId);
        engines = List.copyOf(Objects.requireNonNull(engines));
        if (engines.isEmpty() || engines.size() > 16 || engines.stream().distinct().count() != engines.size()) {
            throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_SCOPE_INVALID");
        }
        Objects.requireNonNull(deadline);
    }

    public static PostPublicationOwnerHandoffRequest from(
            SourceLineage authorization,
            SourceOccurrenceAccess.Reference reference,
            TransactionScoredEvent event,
            Instant deadline
    ) {
        Objects.requireNonNull(authorization);
        if (authorization.state() != SourceLineage.State.VERIFIED || event == null || event.engineIntelligence() == null) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_AUTHORITY_REQUIRED");
        }
        SourceScope scope = authorization.source();
        List<SourceScoredOccurrence.EngineIdentity> engines = event.engineIntelligence().engines().stream()
                .map(engine -> new SourceScoredOccurrence.EngineIdentity(engine.engineId(), engine.engineType())).toList();
        return new PostPublicationOwnerHandoffRequest(AUDIENCE, PURPOSE, authorization.receiptId(), authorization.eventCommitment(),
                scope.issuer(), scope.institution(), scope.source(), scope.sourceEpoch(), scope.sourceEventId(),
                scope.signingKeyVersion(), scope.eventTime(), scope.purpose(), scope.audience(), scope.payloadCommitment(),
                reference.eventId(), reference.createdAt(), reference.fingerprint(), SourceOccurrenceRunId.INITIAL_RUN, engines, deadline);
    }

    public String digest() {
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            DataOutputStream output = new DataOutputStream(bytes);
            write(output, VERSION, audience, purpose, receiptId, enrichedCommitment, sourceIssuer, institution, source,
                    sourceEpoch, sourceEventId, sourceSigningKeyVersion, sourceEventTime.toString(), sourcePurpose,
                    sourceAudience, sourcePayloadCommitment, scoredEventId, scoredCreatedAt.toString(), scoredFingerprint, runId);
            output.writeInt(engines.size());
            for (SourceScoredOccurrence.EngineIdentity engine : engines) {
                write(output, engine.engineId(), engine.engineType().name());
            }
            write(output, deadline.toString());
            output.flush();
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray()));
        } catch (IOException | NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("POSTPUBLICATION_HANDOFF_BINDING_UNAVAILABLE");
        }
    }

    public SourceOccurrenceAccess.Reference occurrenceReference() {
        return new SourceOccurrenceAccess.Reference(scoredEventId, scoredCreatedAt, scoredFingerprint);
    }

    public boolean matches(SourceScope scope) {
        return scope != null && sourceIssuer.equals(scope.issuer()) && institution.equals(scope.institution())
                && source.equals(scope.source()) && sourceEpoch.equals(scope.sourceEpoch())
                && sourceEventId.equals(scope.sourceEventId()) && sourceSigningKeyVersion.equals(scope.signingKeyVersion())
                && sourceEventTime.equals(scope.eventTime()) && sourcePurpose.equals(scope.purpose())
                && sourceAudience.equals(scope.audience()) && sourcePayloadCommitment.equals(scope.payloadCommitment());
    }

    private static void write(DataOutputStream output, String... values) throws IOException {
        for (String value : values) {
            byte[] field = value.getBytes(StandardCharsets.UTF_8);
            output.writeInt(field.length);
            output.write(field);
        }
    }

    private static void requireReference(String value) {
        if (value == null || !value.matches("[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}")) {
            throw new IllegalArgumentException("POSTPUBLICATION_REFERENCE_INVALID");
        }
    }

    private static void requireHash(String value) {
        if (value == null || !value.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("POSTPUBLICATION_COMMITMENT_INVALID");
        }
    }

    @Override public String toString() { return "PostPublicationOwnerHandoffRequest[redacted]"; }
}
