package com.frauddetection.common.events.source;

import org.bson.Document;
import org.bson.types.Binary;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/** Exact scored payload is encrypted at rest; independently configured keys never enter Mongo or event contracts. */
public final class SourceOccurrenceCipher {
    static final int MAX_BYTES = 262_144;
    static final int MAX_BASELINE_BYTES = 131_072;
    static final int MAX_LATER_ASSESSMENT_BYTES = LaterRiskAssessmentJson.MAX_SERIALIZED_BYTES;
    static final int MAX_OWNER_EVIDENCE_BYTES = PostPublicationOwnerHandoffJson.MAX_RESPONSE_BYTES;
    private final String active;
    private final Map<String, SecretKeySpec> keys;
    private final SecureRandom random = new SecureRandom();
    public SourceOccurrenceCipher(String activeKeyId, Map<String, String> configuredKeys) {
        try {
            SourceScope.requireReference(activeKeyId);
            if (configuredKeys == null || configuredKeys.isEmpty() || configuredKeys.size() > 4) { throw new IllegalArgumentException(); }
            Map<String, SecretKeySpec> parsed = new HashMap<>();
            configuredKeys.forEach((id, encoded) -> {
                SourceScope.requireReference(id);
                if (encoded == null || encoded.length() != 44) { throw new IllegalArgumentException(); }
                byte[] bytes = Base64.getDecoder().decode(encoded);
                if (bytes.length != 32 || !Base64.getEncoder().encodeToString(bytes).equals(encoded)) { throw new IllegalArgumentException(); }
                parsed.put(id, new SecretKeySpec(bytes, "AES"));
            });
            if (!parsed.containsKey(activeKeyId)) { throw new IllegalArgumentException(); }
            active = activeKeyId; keys = Map.copyOf(parsed);
        } catch (RuntimeException invalid) { throw new IllegalArgumentException("SOURCE_OCCURRENCE_ENCRYPTION_CONFIGURATION_INVALID"); }
    }
    void encrypt(Document row, byte[] plaintext) {
        if (plaintext.length == 0 || plaintext.length > MAX_BYTES) { throw invalid(); }
        byte[] nonce = new byte[12]; random.nextBytes(nonce);
        row.append("keyId", active).append("nonce", new Binary(nonce));
        row.append("ciphertext", new Binary(crypt(Cipher.ENCRYPT_MODE, row, plaintext)));
    }
    byte[] decrypt(Document row) {
        Binary payload = row.get("ciphertext", Binary.class);
        if (payload == null || payload.length() < 17 || payload.length() > MAX_BYTES + 16) { throw invalid(); }
        return crypt(Cipher.DECRYPT_MODE, row, payload.getData());
    }

    void encryptEnrichedInput(Document row, byte[] plaintext) {
        if (plaintext == null || plaintext.length == 0 || plaintext.length > MAX_BYTES) { throw invalid(); }
        byte[] nonce = new byte[12]; random.nextBytes(nonce);
        row.append("inputKeyId", active).append("inputNonce", new Binary(nonce))
                .append("inputCommitment", commitment(plaintext));
        row.append("inputCiphertext", new Binary(cryptEnrichedInput(Cipher.ENCRYPT_MODE, row, plaintext)));
    }

    byte[] decryptEnrichedInput(Document row) {
        Binary payload = row.get("inputCiphertext", Binary.class);
        if (payload == null || payload.length() < 17 || payload.length() > MAX_BYTES + 16) { throw invalid(); }
        byte[] plaintext = cryptEnrichedInput(Cipher.DECRYPT_MODE, row, payload.getData());
        if (!commitment(plaintext).equals(row.getString("inputCommitment"))) { throw invalid(); }
        return plaintext;
    }

    void encryptBaseline(Document row, byte[] plaintext) {
        if (plaintext == null || plaintext.length == 0 || plaintext.length > MAX_BASELINE_BYTES) { throw invalid(); }
        byte[] nonce = new byte[12]; random.nextBytes(nonce);
        row.append("baselineKeyId", active)
                .append("baselineNonce", new Binary(nonce))
                .append("baselineCommitment", commitment(plaintext));
        row.append("baselineCiphertext", new Binary(cryptBaseline(Cipher.ENCRYPT_MODE, row, plaintext)));
    }

    byte[] decryptBaseline(Document row) {
        Binary payload = row.get("baselineCiphertext", Binary.class);
        if (payload == null || payload.length() < 17 || payload.length() > MAX_BASELINE_BYTES + 16) { throw invalid(); }
        byte[] plaintext = cryptBaseline(Cipher.DECRYPT_MODE, row, payload.getData());
        if (!commitment(plaintext).equals(row.getString("baselineCommitment"))) { throw invalid(); }
        return plaintext;
    }

    void encryptLaterAssessment(Document row, byte[] plaintext) {
        if (plaintext == null || plaintext.length == 0 || plaintext.length > MAX_LATER_ASSESSMENT_BYTES) { throw invalid(); }
        byte[] nonce = new byte[12]; random.nextBytes(nonce);
        row.append("laterAssessmentCommitment", commitment(plaintext))
                .append("laterAssessmentKeyId", active)
                .append("laterAssessmentNonce", new Binary(nonce))
                .append("laterAssessmentCiphertext", new Binary(cryptLaterAssessment(Cipher.ENCRYPT_MODE, row, plaintext)));
    }

    byte[] decryptLaterAssessment(Document row) {
        Binary payload = row.get("laterAssessmentCiphertext", Binary.class);
        if (payload == null || payload.length() < 17 || payload.length() > MAX_LATER_ASSESSMENT_BYTES + 16) { throw invalid(); }
        byte[] plaintext = cryptLaterAssessment(Cipher.DECRYPT_MODE, row, payload.getData());
        if (!commitment(plaintext).equals(row.getString("laterAssessmentCommitment"))) { throw invalid(); }
        return plaintext;
    }

    void encryptPostPublicationEvidence(Document row, byte[] plaintext) {
        if (plaintext == null || plaintext.length == 0 || plaintext.length > MAX_OWNER_EVIDENCE_BYTES) { throw invalid(); }
        byte[] nonce = new byte[12]; random.nextBytes(nonce);
        row.append("postPublicationEvidenceKeyId", active).append("postPublicationEvidenceNonce", new Binary(nonce));
        row.append("postPublicationEvidenceCiphertext",
                new Binary(cryptPostPublicationEvidence(Cipher.ENCRYPT_MODE, row, plaintext)));
    }

    byte[] decryptPostPublicationEvidence(Document row) {
        Binary payload = row.get("postPublicationEvidenceCiphertext", Binary.class);
        if (payload == null || payload.length() < 17 || payload.length() > MAX_OWNER_EVIDENCE_BYTES + 16) { throw invalid(); }
        return cryptPostPublicationEvidence(Cipher.DECRYPT_MODE, row, payload.getData());
    }

    private byte[] cryptEnrichedInput(int mode, Document row, byte[] input) {
        try {
            var key = keys.get(row.getString("inputKeyId"));
            Binary nonce = row.get("inputNonce", Binary.class);
            if (key == null || nonce == null || nonce.length() != 12 || row.getString("inputCommitment") == null) {
                throw invalid();
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce.getData()));
            cipher.updateAAD(SourceReceiptIdentity.digest("source-scored-enriched-input/v1", row.getString("_id"),
                    row.getString("receiptId"), row.getString("enrichedCommitment"), row.getString("runId"),
                    row.getString("eventId"), row.getString("eventCreatedAt"), row.getString("fingerprint"),
                    row.getDate("createdAt").toInstant().toString(), row.getDate("expiresAt").toInstant().toString(),
                    row.getString("inputCommitment"), row.getString("inputKeyId")).getBytes(StandardCharsets.US_ASCII));
            return cipher.doFinal(input);
        } catch (Exception unavailable) { throw invalid(); }
    }

    private byte[] cryptPostPublicationEvidence(int mode, Document row, byte[] input) {
        try {
            var key = keys.get(row.getString("postPublicationEvidenceKeyId"));
            Binary nonce = row.get("postPublicationEvidenceNonce", Binary.class);
            if (key == null || nonce == null || nonce.length() != 12
                    || row.getString("postPublicationRequestDigest") == null
                    || row.getString("postPublicationEvidenceDigest") == null) { throw invalid(); }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce.getData()));
            cipher.updateAAD(SourceReceiptIdentity.digest("source-scored-postpublication-evidence/v1", row.getString("_id"),
                    row.getString("receiptId"), row.getString("enrichedCommitment"), row.getString("runId"),
                    row.getString("eventId"), row.getString("eventCreatedAt"), row.getString("fingerprint"),
                    row.getString("postPublicationRequestDigest"), row.getString("postPublicationEvidenceDigest"),
                    row.getDate("postPublicationVerifiedAt").toInstant().toString(),
                    row.getDate("postPublicationValidUntil").toInstant().toString(),
                    row.getString("postPublicationEvidenceKeyId")).getBytes(StandardCharsets.US_ASCII));
            return cipher.doFinal(input);
        } catch (Exception unavailable) { throw invalid(); }
    }
    private byte[] crypt(int mode, Document row, byte[] input) {
        try {
            var key = keys.get(row.getString("keyId"));
            Binary nonce = row.get("nonce", Binary.class);
            if (key == null || nonce == null || nonce.length() != 12) { throw invalid(); }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce.getData()));
            cipher.updateAAD(SourceReceiptIdentity.digest("source-scored-outbox/v1", row.getString("_id"), row.getString("receiptId"),
                    row.getString("enrichedCommitment"), row.getString("runId"), row.getString("eventId"), row.getString("eventCreatedAt"),
                    row.getString("fingerprint"), row.getDate("createdAt").toInstant().toString(),
                    row.getDate("expiresAt").toInstant().toString(), row.getString("keyId")).getBytes(StandardCharsets.US_ASCII));
            return cipher.doFinal(input);
        } catch (Exception unavailable) { throw invalid(); }
    }

    private byte[] cryptBaseline(int mode, Document row, byte[] input) {
        try {
            var key = keys.get(row.getString("baselineKeyId"));
            Binary nonce = row.get("baselineNonce", Binary.class);
            if (key == null || nonce == null || nonce.length() != 12) { throw invalid(); }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce.getData()));
            cipher.updateAAD(SourceReceiptIdentity.digest("source-scored-baseline/v1", row.getString("_id"),
                    row.getString("receiptId"), row.getString("enrichedCommitment"), row.getString("runId"),
                    row.getString("eventId"), row.getString("eventCreatedAt"), row.getString("fingerprint"),
                    row.getDate("createdAt").toInstant().toString(), row.getDate("expiresAt").toInstant().toString(),
                    row.getString("baselineCommitment"), row.getString("baselineKeyId")).getBytes(StandardCharsets.US_ASCII));
            return cipher.doFinal(input);
        } catch (Exception unavailable) { throw invalid(); }
    }

    private byte[] cryptLaterAssessment(int mode, Document row, byte[] input) {
        try {
            var key = keys.get(row.getString("laterAssessmentKeyId"));
            Binary nonce = row.get("laterAssessmentNonce", Binary.class);
            if (key == null || nonce == null || nonce.length() != 12 || row.getString("laterAssessmentCommitment") == null) {
                throw invalid();
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce.getData()));
            cipher.updateAAD(SourceReceiptIdentity.digest("source-scored-later-assessment/v1", row.getString("_id"),
                    row.getString("receiptId"), row.getString("enrichedCommitment"), row.getString("runId"),
                    row.getString("eventId"), row.getString("eventCreatedAt"), row.getString("fingerprint"),
                    row.getDate("createdAt").toInstant().toString(), row.getDate("expiresAt").toInstant().toString(),
                    row.getString("postPublicationRequestDigest"),
                    row.getString("baselineCommitment") == null ? "baseline-missing" : row.getString("baselineCommitment"),
                    row.getString("laterAssessmentCommitment"), row.getString("laterAssessmentKeyId"))
                    .getBytes(StandardCharsets.US_ASCII));
            return cipher.doFinal(input);
        } catch (Exception unavailable) { throw invalid(); }
    }

    private static String commitment(byte[] plaintext) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(plaintext)); }
        catch (Exception unavailable) { throw invalid(); }
    }
    private static IllegalStateException invalid() { return new IllegalStateException("SOURCE_OCCURRENCE_PAYLOAD_UNAVAILABLE"); }
    @Override public String toString() { return "SourceOccurrenceCipher[redacted]"; }
}
