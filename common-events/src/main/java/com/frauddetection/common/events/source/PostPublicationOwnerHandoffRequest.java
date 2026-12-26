package com.frauddetection.common.events.source;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;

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

/** Bounded reference-only transport contract for post-publication owner reads. */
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
        List<EngineReadRequest> readRequests,
        Instant deadline
) {
    public static final String AUDIENCE = "feature-enricher-service";
    public static final String PURPOSE = "INITIAL_POSTPUBLICATION_ENGINE_ASSESSMENT";
    private static final String VERSION = "fdp-postpublication-owner-handoff-v1";
    public static final int MAX_ENGINE_READS = FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES;

    /** Backward source compatibility for status-only callers; empty reads never imply evidence readiness. */
    public PostPublicationOwnerHandoffRequest(
            String audience, String purpose, String receiptId, String enrichedCommitment,
            String sourceIssuer, String institution, String source, String sourceEpoch, String sourceEventId,
            String sourceSigningKeyVersion, Instant sourceEventTime, String sourcePurpose, String sourceAudience,
            String sourcePayloadCommitment, String scoredEventId, Instant scoredCreatedAt, String scoredFingerprint,
            String runId, List<SourceScoredOccurrence.EngineIdentity> engines, Instant deadline
    ) {
        this(audience, purpose, receiptId, enrichedCommitment, sourceIssuer, institution, source, sourceEpoch,
                sourceEventId, sourceSigningKeyVersion, sourceEventTime, sourcePurpose, sourceAudience,
                sourcePayloadCommitment, scoredEventId, scoredCreatedAt, scoredFingerprint, runId, engines,
                List.of(), deadline);
    }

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
        if (engines.isEmpty() || engines.size() > MAX_ENGINE_READS || engines.stream().distinct().count() != engines.size()) {
            throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_SCOPE_INVALID");
        }
        Objects.requireNonNull(deadline);
        readRequests = readRequests == null ? List.of() : List.copyOf(readRequests);
        List<SourceScoredOccurrence.EngineIdentity> engineScope = engines;
        List<EngineReadRequest> boundedReadRequests = readRequests;
        if (readRequests.size() > MAX_ENGINE_READS || readRequests.stream().distinct().count() != readRequests.size()
                || readRequests.stream().map(EngineReadRequest::engineId).distinct().count() != readRequests.size()
                || boundedReadRequests.stream().anyMatch(read -> engineScope.stream().noneMatch(engine ->
                    engine.engineId().equals(read.engineId()) && engine.engineType() == read.engineType())
                    || read.cutoffAt().isAfter(deadline))) {
            throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_READ_SCOPE_INVALID");
        }
    }

    public static PostPublicationOwnerHandoffRequest from(
            SourceLineage authorization,
            SourceOccurrenceAccess.Reference reference,
            TransactionScoredEvent event,
            Instant deadline
    ) {
        return from(authorization, reference, event, List.of(), deadline);
    }

    public static PostPublicationOwnerHandoffRequest from(
            SourceLineage authorization,
            SourceOccurrenceAccess.Reference reference,
            TransactionScoredEvent event,
            List<EngineReadRequest> readRequests,
            Instant deadline
    ) {
        Objects.requireNonNull(authorization);
        Objects.requireNonNull(reference);
        if (authorization.state() != SourceLineage.State.VERIFIED || event == null || event.engineIntelligence() == null) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_AUTHORITY_REQUIRED");
        }
        SourceScope scope = authorization.source();
        List<SourceScoredOccurrence.EngineIdentity> engines = event.engineIntelligence().engines().stream()
                .map(engine -> new SourceScoredOccurrence.EngineIdentity(engine.engineId(), engine.engineType())).toList();
        return new PostPublicationOwnerHandoffRequest(AUDIENCE, PURPOSE, authorization.receiptId(), authorization.eventCommitment(),
                scope.issuer(), scope.institution(), scope.source(), scope.sourceEpoch(), scope.sourceEventId(),
                scope.signingKeyVersion(), scope.eventTime(), scope.purpose(), scope.audience(), scope.payloadCommitment(),
                reference.eventId(), reference.createdAt(), reference.fingerprint(), SourceOccurrenceRunId.INITIAL_RUN,
                engines, readRequests, deadline);
    }

    /** Digest of the authenticated durable occurrence binding, independent of owner-read request details. */
    public String occurrenceDigest() {
        return hash(output -> {
            write(output, VERSION, audience, purpose, receiptId, enrichedCommitment, sourceIssuer, institution, source,
                    sourceEpoch, sourceEventId, sourceSigningKeyVersion, sourceEventTime.toString(), sourcePurpose,
                    sourceAudience, sourcePayloadCommitment, scoredEventId, scoredCreatedAt.toString(),
                    scoredFingerprint, runId);
            output.writeInt(engines.size());
            for (SourceScoredOccurrence.EngineIdentity engine : engines) {
                write(output, engine.engineId(), engine.engineType().name());
            }
            write(output, deadline.toString());
        });
    }

    /** Full request digest includes each diagnostic, grant reference and bounded read window. */
    public String digest() {
        return hash(output -> {
            write(output, "fdp-postpublication-owner-read-request-v1", occurrenceDigest());
            output.writeInt(readRequests.size());
            for (EngineReadRequest request : readRequests) {
                write(output, request.engineId(), request.engineType().name(), request.diagnosticType().name(),
                        request.grantReference(), request.evidenceReference(), request.windowStart().toString(),
                        request.windowEnd().toString(), request.cutoffAt().toString(),
                        Integer.toString(request.minimumSupport()), Boolean.toString(request.completeCoverageRequired()));
            }
        });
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

    public enum DiagnosticType { VELOCITY_SNAPSHOT, DEVICE_HISTORY, MERCHANT_HISTORY, GRAPH_HISTORY }

    /** No private identifiers or history rows cross the service boundary. */
    public record EngineReadRequest(
            String engineId,
            FraudEngineType engineType,
            DiagnosticType diagnosticType,
            String grantReference,
            String evidenceReference,
            Instant windowStart,
            Instant windowEnd,
            Instant cutoffAt,
            int minimumSupport,
            boolean completeCoverageRequired
    ) {
        public EngineReadRequest {
            Objects.requireNonNull(engineType);
            Objects.requireNonNull(diagnosticType);
            if (!FraudEngineIdentityContract.hasExpectedType(engineId, engineType)
                    || diagnosticFor(engineId) != diagnosticType) {
                throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_READ_IDENTITY_INVALID");
            }
            requireHash(grantReference);
            requireHash(evidenceReference);
            Objects.requireNonNull(windowStart);
            Objects.requireNonNull(windowEnd);
            Objects.requireNonNull(cutoffAt);
            if (!windowEnd.isAfter(windowStart) || windowEnd.isAfter(cutoffAt)
                    || minimumSupport < 1 || minimumSupport > 100_000 || !completeCoverageRequired) {
                throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_READ_WINDOW_INVALID");
            }
        }
    }

    public static DiagnosticType diagnosticFor(String engineId) {
        if (FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID.equals(engineId)) { return DiagnosticType.VELOCITY_SNAPSHOT; }
        if (FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId)) { return DiagnosticType.DEVICE_HISTORY; }
        if (FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID.equals(engineId)) { return DiagnosticType.MERCHANT_HISTORY; }
        if (FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID.equals(engineId)) { return DiagnosticType.GRAPH_HISTORY; }
        return null;
    }

    private static String hash(Encoder encoder) {
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            DataOutputStream output = new DataOutputStream(bytes);
            encoder.write(output);
            output.flush();
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray()));
        } catch (IOException | NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("POSTPUBLICATION_HANDOFF_BINDING_UNAVAILABLE");
        }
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

    @FunctionalInterface
    private interface Encoder { void write(DataOutputStream output) throws IOException; }

    @Override public String toString() { return "PostPublicationOwnerHandoffRequest[redacted]"; }
}
