package com.frauddetection.common.events.source;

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

/** Bounded authenticated owner response; a handoff acknowledgement is not an engine result. */
public record PostPublicationOwnerHandoffResponse(
        Status status,
        String requestDigest,
        Instant verifiedAt,
        Instant validUntil,
        ResultEnvelope envelope
) {
    public PostPublicationOwnerHandoffResponse(Status status, String requestDigest, Instant verifiedAt, Instant validUntil) {
        this(status, requestDigest, verifiedAt, validUntil, ResultEnvelope.handoffStatus());
    }

    public PostPublicationOwnerHandoffResponse {
        Objects.requireNonNull(status);
        if (requestDigest == null || !requestDigest.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
        Objects.requireNonNull(envelope);
        if (status == Status.VERIFIED && (verifiedAt == null || validUntil == null || !validUntil.isAfter(verifiedAt))
                || status != Status.VERIFIED && (verifiedAt != null || validUntil != null)
                || status == Status.VERIFIED && envelope.kind() == ResultKind.ENGINE_DENIAL
                || status == Status.DENIED && envelope.kind() == ResultKind.ENGINE_RESULT
                || status != Status.VERIFIED && status != Status.DENIED && envelope.kind() != ResultKind.HANDOFF_STATUS
                || status == Status.VERIFIED && envelope.kind() == ResultKind.ENGINE_RESULT
                    && envelope.engineResults().stream().anyMatch(result -> result.readAt().isAfter(verifiedAt)
                        || result.validUntil().isAfter(validUntil))) {
            throw new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
    }

    public enum Status { VERIFIED, PENDING, UNAVAILABLE, DENIED, CONFLICT }
    public enum ResultKind { HANDOFF_STATUS, ENGINE_RESULT, ENGINE_DENIAL }

    public record ResultEnvelope(ResultKind kind, List<EngineReadResult> engineResults, String denialCode) {
        public ResultEnvelope {
            Objects.requireNonNull(kind);
            engineResults = engineResults == null ? List.of() : List.copyOf(engineResults);
            switch (kind) {
                case HANDOFF_STATUS -> {
                    if (!engineResults.isEmpty() || denialCode != null) { throw invalid(); }
                }
                case ENGINE_RESULT -> {
                    if (engineResults.isEmpty() || engineResults.size() > PostPublicationOwnerHandoffRequest.MAX_ENGINE_READS
                            || engineResults.stream().map(EngineReadResult::engineId).distinct().count() != engineResults.size()
                            || denialCode != null) { throw invalid(); }
                }
                case ENGINE_DENIAL -> {
                    if (!engineResults.isEmpty() || denialCode == null
                            || !denialCode.matches("[A-Z][A-Z0-9_]{0,63}")) { throw invalid(); }
                }
            }
        }

        public static ResultEnvelope handoffStatus() {
            return new ResultEnvelope(ResultKind.HANDOFF_STATUS, List.of(), null);
        }

        public static ResultEnvelope engineResults(List<EngineReadResult> results) {
            return new ResultEnvelope(ResultKind.ENGINE_RESULT, results, null);
        }

        public static ResultEnvelope engineDenial(String denialCode) {
            return new ResultEnvelope(ResultKind.ENGINE_DENIAL, List.of(), denialCode);
        }

        private static IllegalArgumentException invalid() {
            return new IllegalArgumentException("POSTPUBLICATION_OWNER_RESPONSE_INVALID");
        }
    }

    /** Safe commitment-only summary of one current owner read. */
    public record EngineReadResult(
            String engineId,
            FraudEngineType engineType,
            PostPublicationOwnerHandoffRequest.DiagnosticType diagnosticType,
            String grantReference,
            String evidenceReference,
            Instant windowStart,
            Instant windowEnd,
            Instant cutoffAt,
            Instant inputAvailableAt,
            Instant readAt,
            Instant validUntil,
            int expectedCount,
            int observedCount,
            boolean coverageComplete,
            String category,
            String evidenceCommitment
    ) {
        public EngineReadResult {
            Objects.requireNonNull(engineType);
            Objects.requireNonNull(diagnosticType);
            if (!FraudEngineIdentityContract.hasExpectedType(engineId, engineType)
                    || PostPublicationOwnerHandoffRequest.diagnosticFor(engineId) != diagnosticType) {
                throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_RESULT_IDENTITY_INVALID");
            }
            requireHash(grantReference);
            requireHash(evidenceReference);
            Objects.requireNonNull(windowStart);
            Objects.requireNonNull(windowEnd);
            Objects.requireNonNull(cutoffAt);
            Objects.requireNonNull(inputAvailableAt);
            Objects.requireNonNull(readAt);
            Objects.requireNonNull(validUntil);
            if (!windowEnd.isAfter(windowStart) || windowEnd.isAfter(cutoffAt)
                    || inputAvailableAt.isAfter(readAt) || !validUntil.isAfter(readAt)
                    || expectedCount < 1 || expectedCount > 100_000 || observedCount < 1
                    || observedCount > expectedCount || !coverageComplete
                    || category == null || !category.matches("[A-Z0-9_]{1,64}")) {
                throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_RESULT_INVALID");
            }
            requireHash(evidenceCommitment);
        }

        public boolean matches(PostPublicationOwnerHandoffRequest.EngineReadRequest request) {
            return request != null && engineId.equals(request.engineId()) && engineType == request.engineType()
                    && diagnosticType == request.diagnosticType() && grantReference.equals(request.grantReference())
                    && evidenceReference.equals(request.evidenceReference()) && windowStart.equals(request.windowStart())
                    && windowEnd.equals(request.windowEnd()) && cutoffAt.equals(request.cutoffAt())
                    && observedCount >= request.minimumSupport() && coverageComplete == request.completeCoverageRequired();
        }
    }

    /** Stable digest for durable, non-sensitive evidence binding metadata. */
    public String evidenceDigest() {
        if (envelope.kind() != ResultKind.ENGINE_RESULT) {
            throw new IllegalStateException("POSTPUBLICATION_ENGINE_EVIDENCE_REQUIRED");
        }
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            DataOutputStream output = new DataOutputStream(bytes);
            write(output, "fdp-postpublication-owner-read-result-v1", requestDigest, verifiedAt.toString(), validUntil.toString());
            output.writeInt(envelope.engineResults().size());
            for (EngineReadResult result : envelope.engineResults()) {
                write(output, result.engineId(), result.engineType().name(), result.diagnosticType().name(),
                        result.grantReference(), result.evidenceReference(), result.windowStart().toString(),
                        result.windowEnd().toString(), result.cutoffAt().toString(), result.inputAvailableAt().toString(),
                        result.readAt().toString(), result.validUntil().toString(), Integer.toString(result.expectedCount()),
                        Integer.toString(result.observedCount()), Boolean.toString(result.coverageComplete()),
                        result.category(), result.evidenceCommitment());
            }
            output.flush();
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray()));
        } catch (IOException | NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("POSTPUBLICATION_ENGINE_EVIDENCE_BINDING_UNAVAILABLE");
        }
    }

    public List<String> evidenceReferences() {
        if (envelope.kind() != ResultKind.ENGINE_RESULT) { return List.of(); }
        return envelope.engineResults().stream().map(EngineReadResult::evidenceReference).toList();
    }

    private static void write(DataOutputStream output, String... values) throws IOException {
        for (String value : values) {
            byte[] field = value.getBytes(StandardCharsets.UTF_8);
            output.writeInt(field.length);
            output.write(field);
        }
    }

    private static void requireHash(String value) {
        if (value == null || !value.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("POSTPUBLICATION_ENGINE_REFERENCE_INVALID");
        }
    }

    @Override public String toString() { return "PostPublicationOwnerHandoffResponse[" + status + "]"; }
}
