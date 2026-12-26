package com.frauddetection.scoring.context;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.features.FraudFeatureContract;
import com.frauddetection.common.events.features.FeatureSnapshotWireValueNormalizer;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import tools.jackson.databind.json.JsonMapper;
import org.junit.jupiter.api.Test;

import java.lang.reflect.RecordComponent;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ScoringContextFactoryTest {

    private final ScoringContextFactory factory = new ScoringContextFactory();
    private final Instant receivedAt = Instant.parse("2026-05-25T11:00:00Z");

    @Test
    void createsContextFromExistingRequestWithoutDerivingOutputs() {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();
        FraudScoringRequest request = new FraudScoringRequest(event, Map.of("velocity", 3));

        ScoringContext context = factory.from(request, ScoringMode.COMPARE, receivedAt);

        assertThat(context.transaction()).isSameAs(event);
        assertThat(context.featureSnapshot()).containsExactlyEntriesOf(request.featureSnapshot());
        assertThat(context.mode()).isEqualTo(ScoringMode.COMPARE);
        assertThat(context.correlationId()).isEqualTo(event.correlationId());
        assertThat(context.receivedAt()).isEqualTo(receivedAt);
        assertThat(Arrays.stream(ScoringContext.class.getRecordComponents())
                .map(RecordComponent::getName))
                .doesNotContain("metadata", "score", "riskLevel", "engineResults");
    }

    @Test
    void rejectsMissingRequestInputs() {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();

        assertThatThrownBy(() -> factory.from(null, ScoringMode.RULE_BASED, receivedAt))
                .isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> factory.from(new FraudScoringRequest(null, Map.of()), ScoringMode.RULE_BASED, receivedAt))
                .isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> factory.from(new FraudScoringRequest(event, null), ScoringMode.RULE_BASED, receivedAt))
                .isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> factory.from(new FraudScoringRequest(event, Map.of()), null, receivedAt))
                .isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> factory.from(new FraudScoringRequest(event, Map.of()), ScoringMode.RULE_BASED, null))
                .isInstanceOf(NullPointerException.class);
    }

    @Test
    void rejectsInvalidCorrelationIdFromTransaction() {
        TransactionEnrichedEvent validEvent = TransactionFixtures.enrichedTransaction().build();
        TransactionEnrichedEvent invalidEvent = new TransactionEnrichedEvent(
                validEvent.eventId(),
                validEvent.transactionId(),
                "not a machine readable correlation id",
                validEvent.customerId(),
                validEvent.accountId(),
                validEvent.createdAt(),
                validEvent.transactionTimestamp(),
                validEvent.transactionAmount(),
                validEvent.merchantInfo(),
                validEvent.deviceInfo(),
                validEvent.locationInfo(),
                validEvent.customerContext(),
                validEvent.featureSnapshot()
        );

        assertThatThrownBy(() -> factory.from(
                new FraudScoringRequest(invalidEvent, Map.of()),
                ScoringMode.RULE_BASED,
                receivedAt
        )).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void rejectsRequestWithNullFeatureSnapshotValue() {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();
        Map<String, Object> snapshot = new HashMap<>();
        snapshot.put("velocity", null);

        assertThatThrownBy(() -> factory.from(
                new FraudScoringRequest(event, snapshot),
                ScoringMode.RULE_BASED,
                receivedAt
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("null values");
    }

    @Test
    void rejectsRequestWithNullFeatureSnapshotKey() {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();
        Map<String, Object> snapshot = new HashMap<>();
        snapshot.put(null, 3);

        assertThatThrownBy(() -> factory.from(
                new FraudScoringRequest(event, snapshot),
                ScoringMode.RULE_BASED,
                receivedAt
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("null keys");
    }

    @Test
    void deeplyFreezesNestedValuesAndSharesTheCanonicalNormalizedSnapshot() {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();
        List<Object> nestedSignals = new ArrayList<>();
        nestedSignals.add("velocity");
        nestedSignals.add(null);
        Map<String, Object> nested = new HashMap<>();
        nested.put("signals", nestedSignals);
        Map<String, Object> snapshot = new HashMap<>();
        snapshot.put("diagnostics", nested);

        FraudScoringRequest request = new FraudScoringRequest(event, snapshot);
        ScoringContext context = factory.from(
                request,
                ScoringMode.RULE_BASED,
                receivedAt
        );
        snapshot.put("lateAddition", "ignored");
        nestedSignals.add("new-signal");
        nested.put("lateNestedAddition", true);

        Map<?, ?> frozenNested = (Map<?, ?>) context.featureSnapshot().get("diagnostics");
        List<?> frozenSignals = (List<?>) frozenNested.get("signals");
        assertThat(context.featureSnapshot()).doesNotContainKey("lateAddition");
        assertThat(frozenNested.containsKey("lateNestedAddition")).isFalse();
        assertThat(frozenSignals).isEqualTo(Arrays.asList("velocity", null));
        assertThat(context.featureSnapshot()).isSameAs(request.featureSnapshot());
        assertThatThrownBy(() -> context.featureSnapshot().put("score", 1))
                .isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(frozenNested::clear)
                .isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(frozenSignals::clear)
                .isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void equivalentRecognizedIntegerWireFormsShareTheSameCanonicalSnapshot() {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();
        FraudScoringRequest byteValue = new FraudScoringRequest(
                event,
                Map.of(FraudFeatureContract.RECENT_TRANSACTION_COUNT, (byte) 4)
        );
        FraudScoringRequest longValue = new FraudScoringRequest(
                event,
                Map.of(FraudFeatureContract.RECENT_TRANSACTION_COUNT, 4L)
        );

        assertThat(byteValue.featureSnapshot()).isEqualTo(longValue.featureSnapshot());
        assertThat(byteValue.featureSnapshot().get(FraudFeatureContract.RECENT_TRANSACTION_COUNT))
                .isInstanceOf(Integer.class)
                .isEqualTo(4);
        ScoringContext context = factory.from(byteValue, ScoringMode.RULE_BASED, receivedAt);
        assertThat(context.featureSnapshot()).isSameAs(byteValue.featureSnapshot());
    }

    @Test
    void rejectsUnsupportedMutableNestedSnapshotValues() {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();
        java.util.concurrent.atomic.AtomicInteger mutableNumber = new java.util.concurrent.atomic.AtomicInteger(4);

        assertThatThrownBy(() -> new FraudScoringRequest(event, Map.of("unregistered", mutableNumber)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("unsupported mutable");
    }

    @Test
    void jsonSnapshotPreservesNestedNullAndRejectsTopLevelNull() throws Exception {
        JsonMapper mapper = JsonMapper.builder().build();
        Map<String, Object> snapshot = FeatureSnapshotWireValueNormalizer.normalizeJsonObject(
                mapper.readTree("{\"diagnostics\":{\"signals\":[\"velocity\",null]}}")
        );
        Map<?, ?> diagnostics = (Map<?, ?>) snapshot.get("diagnostics");
        List<?> signals = (List<?>) diagnostics.get("signals");

        assertThat(signals).isEqualTo(Arrays.asList("velocity", null));

        var topLevelNull = mapper.readTree("{\"velocity\":null}");
        assertThatThrownBy(() -> FeatureSnapshotWireValueNormalizer.normalizeJsonObject(topLevelNull))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("null values");
    }

    @Test
    void requestSerializationAndToStringDoNotExposeOccurrencePrivateState() throws Exception {
        TransactionEnrichedEvent event = TransactionFixtures.enrichedTransaction().build();
        FraudScoringRequest request = FraudScoringRequest.from(
                event,
                SourceLineage.unavailable(SourceLineage.State.UNVERIFIED),
                "rescore:private-run"
        );
        String json = JsonMapper.builder().findAndAddModules().build().writeValueAsString(request);

        assertThat(json).doesNotContain("runId", "rescore:private-run", "occurrenceResults", "sourceLineage");
        assertThat(request.toString()).doesNotContain("rescore:private-run", "sourceLineage", "featureSnapshot");
    }
}
