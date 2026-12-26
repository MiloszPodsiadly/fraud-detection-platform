package com.frauddetection.ingest.source;

import com.frauddetection.common.events.source.SourceSignatureVerifier;
import com.frauddetection.common.events.source.SourceSignedInput;
import com.frauddetection.common.events.source.SourcePurpose;
import com.frauddetection.ingest.api.IngestTransactionRequest;
import com.frauddetection.ingest.api.IngestTransactionResponse;
import com.frauddetection.ingest.config.KafkaTopicProperties;
import com.frauddetection.ingest.mapper.TransactionRequestMapper;
import com.frauddetection.ingest.messaging.TransactionRawEventProducer;
import com.frauddetection.ingest.observability.CorrelationIdProvider;
import jakarta.validation.Validator;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;

/** Separate ingress: a rejected attestation never silently falls back to ordinary ingestion. */
@Service
public class AttestedTransactionIngestService {
    public static final String PURPOSE = "TRANSACTION_SOURCE_ATTESTATION";
    public static final String AUDIENCE = "fraud-platform.ingest.v1";
    private static final JsonMapper MAPPER = JsonMapper.builder(JsonFactory.builder()
                    .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).streamReadConstraints(StreamReadConstraints.builder()
                            .maxNestingDepth(32).maxStringLength(SourceSignedInput.MAX_PAYLOAD_BYTES).maxNumberLength(128).build()).build())
            .findAndAddModules().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
    private final TransactionRequestMapper mapper;
    private final SourceSignatureVerifier verifier;
    private final SourceReceiptStore receipts;
    private final TransactionRawEventProducer publisher;
    private final CorrelationIdProvider correlation;
    private final KafkaTopicProperties topics;
    private final Validator validator;
    private final AttestedSourceIngressProperties ingressProperties;

    @Autowired
    public AttestedTransactionIngestService(TransactionRequestMapper mapper, SourceSignatureVerifier verifier,
                                            ObjectProvider<SourceReceiptStore> receipts, TransactionRawEventProducer publisher,
                                            CorrelationIdProvider correlation,
                                            KafkaTopicProperties topics, Validator validator,
                                            AttestedSourceIngressProperties ingressProperties) {
        this(mapper, verifier, receipts.getIfAvailable(), publisher, correlation, topics, validator, ingressProperties);
    }

    public AttestedTransactionIngestService(TransactionRequestMapper mapper, SourceSignatureVerifier verifier,
                                            SourceReceiptStore receipts, TransactionRawEventProducer publisher,
                                            CorrelationIdProvider correlation, KafkaTopicProperties topics, Validator validator) {
        this(mapper, verifier, receipts, publisher, correlation, topics, validator,
                new AttestedSourceIngressProperties(SourcePurpose.TRANSACTION_SOURCE_ATTESTATION));
    }

    public AttestedTransactionIngestService(TransactionRequestMapper mapper, SourceSignatureVerifier verifier,
                                            SourceReceiptStore receipts, TransactionRawEventProducer publisher,
                                            CorrelationIdProvider correlation, KafkaTopicProperties topics, Validator validator,
                                            AttestedSourceIngressProperties ingressProperties) {
        this.mapper = mapper; this.verifier = verifier; this.receipts = receipts; this.publisher = publisher;
        this.correlation = correlation; this.topics = topics; this.validator = validator;
        this.ingressProperties = ingressProperties;
    }

    public IngestTransactionResponse ingest(String encodedProof, byte[] payload) {
        if (payload == null || payload.length == 0) { throw reject(HttpStatus.BAD_REQUEST, "SOURCE_TRANSACTION_REQUIRED"); }
        if (payload.length > SourceSignedInput.MAX_PAYLOAD_BYTES) { throw reject(HttpStatus.PAYLOAD_TOO_LARGE, "SOURCE_TRANSACTION_TOO_LARGE"); }
        payload = payload.clone();
        byte[] proof;
        try {
            if (encodedProof == null || encodedProof.length() > 5_462) { throw new IllegalArgumentException(); }
            proof = Base64.getUrlDecoder().decode(encodedProof);
            if (!Base64.getUrlEncoder().withoutPadding().encodeToString(proof).equals(encodedProof)) { throw new IllegalArgumentException(); }
        } catch (RuntimeException malformed) { throw reject(HttpStatus.FORBIDDEN, "SOURCE_PROOF_INVALID"); }
        var verification = verifier.verify(proof, payload,
                new SourceSignatureVerifier.Context(ingressProperties.purpose(), AUDIENCE));
        if (!(verification instanceof SourceSignatureVerifier.Verified verified)) {
            throw reject(HttpStatus.FORBIDDEN, "SOURCE_PROOF_NOT_ADMITTED");
        }
        IngestTransactionRequest request;
        try {
            String json = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(payload)).toString();
            request = MAPPER.readValue(json, IngestTransactionRequest.class);
            if (request == null || !validator.validate(request).isEmpty()) { throw new IllegalArgumentException(); }
        } catch (Exception malformed) { throw reject(HttpStatus.BAD_REQUEST, "SOURCE_TRANSACTION_INVALID"); }
        if (receipts == null) { throw reject(HttpStatus.SERVICE_UNAVAILABLE, "SOURCE_LINEAGE_UNAVAILABLE"); }
        String correlationId = correlation.currentOrGenerate();
        var accepted = receipts.acceptRaw(verified, mapper.toEvent(request, correlationId,
                verified.scope().sourceEventId(), verified.scope().eventTime()));
        if (accepted.status() != SourceReceiptStore.Status.ADMITTED && accepted.status() != SourceReceiptStore.Status.EXISTING) {
            HttpStatus status = accepted.status() == SourceReceiptStore.Status.CONFLICT ? HttpStatus.CONFLICT
                    : accepted.status() == SourceReceiptStore.Status.REVOKED ? HttpStatus.FORBIDDEN : HttpStatus.SERVICE_UNAVAILABLE;
            throw reject(status, "SOURCE_RECEIPT_" + accepted.status().name());
        }
        var event = accepted.event();
        try { receipts.recoverRawPublications(publisher, 1); }
        catch (RuntimeException ignored) { /* The durable intent remains available to the independent recovery worker. */ }
        // ACCEPTED means the majority-durable, replayable RAW intent exists; delivery remains recoverable separately.
        return new IngestTransactionResponse(event.transactionId(), event.eventId(), event.correlationId(),
                topics.transactionRaw(), Instant.now(), "ACCEPTED");
    }
    private static SourceIngestException reject(HttpStatus status, String reason) { return new SourceIngestException(status, reason); }
}
