package com.frauddetection.scoring.orchestration.runtime;

import com.frauddetection.common.events.source.SourceSignatureVerifier;
import com.frauddetection.common.events.source.SourceSignedInput;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Objects;

/** Reads the independently signed, exact-occurrence authority bundle for a runtime observation. */
interface ActivationArtifactProvider {
    Resolution resolve(EngineActivationPlan.ObservedExecutionBinding currentExecution, Instant now);

    enum Status { VERIFIED, MISSING, UNAVAILABLE, DENIED, EXPIRED, REVOKED }

    record Resolution(Status status, VerifiedActivationCapability capability,
                      EngineActivationPlanResolver.DenialReason denialReason) {
        public Resolution {
            Objects.requireNonNull(status);
            Objects.requireNonNull(denialReason);
            if ((status == Status.VERIFIED) != (capability != null)
                    || (status == Status.VERIFIED) != (denialReason == EngineActivationPlanResolver.DenialReason.NONE)) {
                throw new IllegalArgumentException("ACTIVATION_ARTIFACT_RESOLUTION_INVALID");
            }
        }

        static Resolution verified(VerifiedActivationCapability capability) {
            return new Resolution(Status.VERIFIED, Objects.requireNonNull(capability),
                    EngineActivationPlanResolver.DenialReason.NONE);
        }

        static Resolution denied(Status status, EngineActivationPlanResolver.DenialReason reason) {
            if (status == Status.VERIFIED) { throw new IllegalArgumentException("ACTIVATION_ARTIFACT_STATUS_INVALID"); }
            return new Resolution(status, null, reason);
        }
    }
}

final class SignedActivationArtifactFileProvider implements ActivationArtifactProvider {
    static final int DOCUMENT_VERSION = 1;
    static final long MAX_DOCUMENT_BYTES = 192 * 1024;
    private static final JsonMapper MAPPER = JsonMapper.builder(JsonFactory.builder()
                    .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                    .streamReadConstraints(StreamReadConstraints.builder()
                            .maxNestingDepth(24).maxStringLength(SourceSignedInput.MAX_PAYLOAD_BYTES * 2)
                            .maxNumberLength(32).build()).build())
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .build();

    private final Path artifactsDirectory;
    private final ActivationAuthorityTrustProvider trustProvider;
    private final EngineActivationPlanResolver resolver;

    SignedActivationArtifactFileProvider(Path artifactsDirectory, ActivationAuthorityTrustProvider trustProvider,
                                         EngineActivationPlanResolver resolver) {
        this.artifactsDirectory = artifactsDirectory;
        this.trustProvider = Objects.requireNonNull(trustProvider);
        this.resolver = Objects.requireNonNull(resolver);
    }

    static String artifactFileName(EngineActivationPlan.OccurrenceBinding occurrence, String engineId) {
        Objects.requireNonNull(occurrence);
        EngineActivationPlan.requireReference(engineId, "ACTIVATION_ENGINE_ID_INVALID");
        return digest(occurrence.sourceReceiptId() + "\0" + engineId) + ".json";
    }

    @Override
    public Resolution resolve(EngineActivationPlan.ObservedExecutionBinding currentExecution, Instant now) {
        if (currentExecution == null || now == null) {
            return Resolution.denied(Status.DENIED, EngineActivationPlanResolver.DenialReason.REQUIRED_INPUT_MISSING);
        }
        if (artifactsDirectory == null) {
            return Resolution.denied(Status.UNAVAILABLE, EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
        }
        final ActivationAuthorityTrust.Snapshot trust;
        try {
            trust = trustProvider.current();
        } catch (RuntimeException unavailable) {
            return Resolution.denied(Status.UNAVAILABLE, EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
        }
        if (trust == null || trust.keys().isEmpty()) {
            return Resolution.denied(Status.UNAVAILABLE, EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
        }

        final SignedArtifactDocument document;
        try {
            if (!Files.isDirectory(artifactsDirectory, LinkOption.NOFOLLOW_LINKS)
                    || Files.isSymbolicLink(artifactsDirectory)) {
                return Resolution.denied(Status.UNAVAILABLE, EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
            }
            Path file = artifactsDirectory.resolve(artifactFileName(
                    currentExecution.occurrence(), currentExecution.engineId()));
            if (!Files.exists(file, LinkOption.NOFOLLOW_LINKS)) {
                return Resolution.denied(Status.MISSING, EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
            }
            if (Files.isSymbolicLink(file) || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
                    || Files.size(file) < 1 || Files.size(file) > MAX_DOCUMENT_BYTES) {
                return Resolution.denied(Status.DENIED, EngineActivationPlanResolver.DenialReason.AUTHORITY_EVIDENCE_INVALID);
            }
            final byte[] bytes;
            try (var input = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
                bytes = input.readNBytes(Math.toIntExact(MAX_DOCUMENT_BYTES + 1));
            }
            if (bytes.length < 1 || bytes.length > MAX_DOCUMENT_BYTES) {
                return Resolution.denied(Status.DENIED, EngineActivationPlanResolver.DenialReason.AUTHORITY_EVIDENCE_INVALID);
            }
            document = MAPPER.readValue(bytes, SignedArtifactDocument.class);
        } catch (IOException unavailable) {
            return Resolution.denied(Status.UNAVAILABLE, EngineActivationPlanResolver.DenialReason.VERIFIED_AUTHORITY_MISSING);
        } catch (RuntimeException invalid) {
            return Resolution.denied(Status.DENIED, EngineActivationPlanResolver.DenialReason.AUTHORITY_EVIDENCE_INVALID);
        }
        if (document.version() != DOCUMENT_VERSION || document.trustGeneration() != trust.generation()) {
            return Resolution.denied(Status.DENIED, EngineActivationPlanResolver.DenialReason.AUTHORITY_EVIDENCE_INVALID);
        }

        final byte[] sourceProof;
        final byte[] sourcePayload;
        try {
            sourceProof = decodeCanonicalBase64Url(document.sourceProofBase64Url(), SourceSignedInput.MAX_PROOF_BYTES);
            sourcePayload = decodeCanonicalBase64Url(document.sourcePayloadBase64Url(), SourceSignedInput.MAX_PAYLOAD_BYTES);
        } catch (IllegalArgumentException invalid) {
            return Resolution.denied(Status.DENIED, EngineActivationPlanResolver.DenialReason.AUTHORITY_EVIDENCE_INVALID);
        }
        String sourcePurpose = document.plan().scope().environment() == EngineActivationPlan.Environment.LOCAL_SIMULATION
                ? ActivationAuthorityProof.SYNTHETIC_SOURCE_PURPOSE : "engine-activation-quality-source";
        SourceSignatureVerifier sourceVerifier;
        try {
            sourceVerifier = new SourceSignatureVerifier(trust.sourceVerificationProperties(), Clock.fixed(now, ZoneOffset.UTC));
        } catch (RuntimeException invalidTrust) {
            return Resolution.denied(Status.REVOKED, EngineActivationPlanResolver.DenialReason.AUTHORITY_REVOKED);
        }
        SourceSignatureVerifier.Result sourceResult = sourceVerifier.verify(sourceProof, sourcePayload,
                new SourceSignatureVerifier.Context(sourcePurpose, ActivationAuthorityProof.AUDIENCE));
        if (!(sourceResult instanceof SourceSignatureVerifier.Verified sourceEvidence)) {
            Status status = sourceResult == SourceSignatureVerifier.Denied.TRUST_ANCHOR_REVOKED
                    || sourceResult == SourceSignatureVerifier.Denied.TRUST_POLICY_CHANGED
                    ? Status.REVOKED
                    : sourceResult == SourceSignatureVerifier.Denied.EPOCH_INACTIVE ? Status.EXPIRED : Status.DENIED;
            EngineActivationPlanResolver.DenialReason reason = status == Status.REVOKED || status == Status.EXPIRED
                    ? EngineActivationPlanResolver.DenialReason.AUTHORITY_REVOKED
                    : EngineActivationPlanResolver.DenialReason.AUTHORITY_EVIDENCE_INVALID;
            return Resolution.denied(status, reason);
        }

        EngineActivationPlanResolver.Resolution resolution = resolver.resolve(
                document.plan(), currentExecution, document.authorityProof(), sourceEvidence, now);
        if (resolution.eligible()) {
            if (resolution.capability().trustGeneration() != document.trustGeneration()) {
                return Resolution.denied(Status.REVOKED, EngineActivationPlanResolver.DenialReason.AUTHORITY_REVOKED);
            }
            return Resolution.verified(resolution.capability());
        }
        ActivationArtifactProvider.Status status = switch (resolution.denialReason()) {
            case PLAN_EXPIRED -> ActivationArtifactProvider.Status.EXPIRED;
            case AUTHORITY_REVOKED -> ActivationArtifactProvider.Status.REVOKED;
            default -> ActivationArtifactProvider.Status.DENIED;
        };
        return Resolution.denied(status, resolution.denialReason());
    }

    private static byte[] decodeCanonicalBase64Url(String encoded, int maxBytes) {
        if (encoded == null || encoded.isEmpty() || encoded.length() > ((maxBytes + 2) / 3) * 4) {
            throw new IllegalArgumentException("ACTIVATION_SOURCE_EVIDENCE_SIZE_INVALID");
        }
        byte[] decoded = Base64.getUrlDecoder().decode(encoded);
        if (decoded.length < 1 || decoded.length > maxBytes
                || !Base64.getUrlEncoder().withoutPadding().encodeToString(decoded).equals(encoded)) {
            throw new IllegalArgumentException("ACTIVATION_SOURCE_EVIDENCE_ENCODING_INVALID");
        }
        return decoded;
    }

    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("ACTIVATION_ARTIFACT_REFERENCE_UNAVAILABLE");
        }
    }

    record SignedArtifactDocument(int version, long trustGeneration, EngineActivationPlan plan,
                                  ActivationAuthorityProof authorityProof, String sourceProofBase64Url,
                                  String sourcePayloadBase64Url) {
        SignedArtifactDocument {
            if (version != DOCUMENT_VERSION || trustGeneration < 1 || plan == null || authorityProof == null
                    || sourceProofBase64Url == null || sourcePayloadBase64Url == null) {
                throw new IllegalArgumentException("ACTIVATION_ARTIFACT_DOCUMENT_INVALID");
            }
        }

        @Override public String toString() { return "SignedActivationArtifactDocument[redacted]"; }
    }
}
