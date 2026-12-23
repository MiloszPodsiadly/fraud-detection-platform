package com.frauddetection.ingest.source;

import com.frauddetection.common.events.contract.TransactionRawEvent;
import com.frauddetection.common.events.source.SourceSignatureVerifier;
import com.frauddetection.common.events.source.SourceVerificationProperties;
import com.frauddetection.ingest.config.KafkaTopicProperties;
import com.frauddetection.ingest.mapper.TransactionRequestMapper;
import com.frauddetection.ingest.messaging.TransactionRawEventProducer;
import com.frauddetection.ingest.observability.CorrelationIdProvider;
import jakarta.validation.Validator;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AttestedTransactionIngestServiceTest {
    @Test
    void bindsRawEventIdAndCreatedAtToTheVerifiedSourceClaims() throws Exception {
        byte[] payload = """
                {"transactionId":"local-txn-1","customerId":"local-customer-1","accountId":"local-account-1",
                 "paymentInstrumentId":"local-card-1","transactionTimestamp":"2026-11-08T09:00:00Z",
                 "transactionAmount":{"amount":25.00,"currency":"USD"},
                 "merchantInfo":{"merchantId":"local-merchant-1","merchantName":"Local Market","merchantCategoryCode":"5411",
                   "merchantCategory":"grocery","acquiringCountryCode":"PL","channel":"ECOMMERCE","cardPresent":false,"attributes":{}},
                 "deviceInfo":{"deviceId":"local-device-1","fingerprint":"fingerprint-local-1","ipAddress":"192.0.2.1",
                   "userAgent":"local-simulation","platform":"WEB","browser":"CHROME","trustedDevice":false,
                   "proxyDetected":false,"vpnDetected":false,"attributes":{}},
                 "locationInfo":{"countryCode":"PL","region":"mazowieckie","city":"Warsaw","postalCode":"00-001",
                   "latitude":52.23,"longitude":21.01,"timezone":"Europe/Warsaw","highRiskCountry":false},
                 "customerContext":{"customerId":"local-customer-1","accountId":"local-account-1","segment":"STANDARD",
                   "emailDomain":"example.test","accountAgeDays":200,"emailVerified":true,"phoneVerified":true,
                   "homeCountryCode":"PL","preferredCurrency":"USD","knownDeviceIds":["local-device-1"],"attributes":{}},
                 "transactionType":"PURCHASE","authorizationMethod":"CARD","sourceSystem":"LOCAL_SIMULATION",
                 "traceId":"local-trace-1","attributes":{"independentScenarioLabel":"LEGITIMATE"}}
                """.getBytes(StandardCharsets.UTF_8);
        String sourceEventId = "local-source-event-1";
        byte[] proof = TestSourceIssuer.proof(payload, Map.of("sourceEventId", sourceEventId), 0);
        String encodedProof = Base64.getUrlEncoder().withoutPadding().encodeToString(proof);
        Clock clock = Clock.fixed(TestSourceIssuer.NOW, ZoneOffset.UTC);
        SourceSignatureVerifier verifier = new SourceSignatureVerifier(
                new SourceVerificationProperties(List.of(TestSourceIssuer.policy(0, false))), clock);
        SourceReceiptStore receipts = mock(SourceReceiptStore.class);
        Validator validator = mock(Validator.class);
        when(validator.validate(any())).thenReturn(Set.of());
        when(receipts.acceptRaw(any(), any())).thenAnswer(invocation -> {
            SourceSignatureVerifier.Verified evidence = invocation.getArgument(0);
            TransactionRawEvent event = invocation.getArgument(1);
            var receipt = new SourceReceiptStore.Receipt("a".repeat(64), evidence.scope(), evidence.keyCommitment(),
                    evidence.policyVersion(), evidence.verifiedAt(), TestSourceIssuer.NOW, TestSourceIssuer.NOW.plusSeconds(3600));
            return new SourceReceiptStore.RawResult(SourceReceiptStore.Status.ADMITTED, receipt, event);
        });
        AttestedTransactionIngestService service = new AttestedTransactionIngestService(new TransactionRequestMapper(), verifier,
                receipts, mock(TransactionRawEventProducer.class), new CorrelationIdProvider(),
                new KafkaTopicProperties("transactions.raw"), validator);

        var response = service.ingest(encodedProof, payload);

        assertThat(response.eventId()).isEqualTo(sourceEventId);
        org.mockito.ArgumentCaptor<TransactionRawEvent> event = org.mockito.ArgumentCaptor.forClass(TransactionRawEvent.class);
        org.mockito.Mockito.verify(receipts).acceptRaw(any(), event.capture());
        assertThat(event.getValue().eventId()).isEqualTo(sourceEventId);
        assertThat(event.getValue().createdAt()).isEqualTo(TestSourceIssuer.NOW.minusSeconds(10));
        assertThat(event.getValue().sourceSystem()).isEqualTo("LOCAL_SIMULATION");
    }
}
