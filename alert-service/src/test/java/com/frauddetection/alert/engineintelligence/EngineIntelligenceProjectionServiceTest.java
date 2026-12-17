package com.frauddetection.alert.engineintelligence;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.frauddetection.alert.mapper.ScoredTransactionDocumentMapper;
import com.frauddetection.alert.observability.AlertServiceMetrics;
import com.frauddetection.alert.persistence.ScoredTransactionDocument;
import com.frauddetection.alert.persistence.ScoredTransactionRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class EngineIntelligenceProjectionServiceTest {

    private static final Instant NOW = Instant.parse("2026-06-02T08:00:00Z");
    private static final Instant LATER = Instant.parse("2026-06-02T08:05:00Z");

    private final EngineIntelligenceProjectionWriteFence writeFence = mock(
            EngineIntelligenceProjectionWriteFence.class,
            invocation -> {
                if ("write".equals(invocation.getMethod().getName())) {
                    EngineIntelligenceProjection projection = invocation.getArgument(0);
                    if (projection == null) {
                        return null;
                    }
                    return new EngineIntelligenceProjectionWriteResult(
                            EngineIntelligenceProjectionWriteResult.Status.ACCEPTED,
                            projection
                    );
                }
                return null;
            }
    );
    private final EngineIntelligenceProjectionMapper mapper = new EngineIntelligenceProjectionMapper(
            new EngineIntelligenceProjectionPolicy(),
            Clock.fixed(NOW, ZoneOffset.UTC)
    );
    private final SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
    private final AlertServiceMetrics metrics = new AlertServiceMetrics(meterRegistry);
    private final ScoredTransactionRepository scoredTransactionRepository = mock(ScoredTransactionRepository.class);
    private final EngineIntelligenceProjectionService service = new EngineIntelligenceProjectionService(
            writeFence,
            mapper,
            metrics,
            scoredTransactionRepository
    );

    @Test
    void nullEventReturnsInvalidShape() {
        EngineIntelligenceProjectionResult result = service.project(null);

        assertThat(result.projection()).isEmpty();
        assertThat(result.omissionReason()).contains(
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE
        );
        verify(writeFence, never()).write(any());
    }

    @Test
    void nullEventRecordsProjectionLatencyExactlyOnce() {
        service.project(null);

        assertProjectionMetricShape(1.0d, 1L, 0.0d, 1.0d, 0.0d);
        assertThat(counter("engine_intelligence_projection_omitted_total", "INVALID_PROJECTION_SHAPE"))
                .isEqualTo(1.0d);
    }

    @Test
    void oldEventWithoutEngineIntelligenceKeepsProjectionUnchanged() {
        var event = EngineIntelligenceProjectionTestFixtures.oldEvent();
        EngineIntelligenceProjectionResult result = service.project(event);

        assertThat(result.projection()).isEmpty();
        assertThat(result.omissionReason()).contains(
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_ABSENT
        );
        verify(writeFence, never()).write(any());
    }

    @Test
    void absentEngineIntelligenceRecordsProjectionLatencyExactlyOnce() {
        service.project(EngineIntelligenceProjectionTestFixtures.oldEvent());

        assertProjectionMetricShape(1.0d, 1L, 0.0d, 1.0d, 0.0d);
        assertThat(counter("engine_intelligence_projection_omitted_total", "ENGINE_INTELLIGENCE_ABSENT"))
                .isEqualTo(1.0d);
    }

    @Test
    void absentEngineIntelligenceDoesNotLogWarning() {
        Logger logger = (Logger) LoggerFactory.getLogger(EngineIntelligenceProjectionService.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);

        try {
            service.project(EngineIntelligenceProjectionTestFixtures.oldEvent());
        } finally {
            logger.detachAppender(appender);
        }

        assertThat(appender.list).isEmpty();
    }

    @Test
    void minimalEngineIntelligenceEventProjectsInternally() {
        EngineIntelligenceProjectionResult result =
                service.project(EngineIntelligenceProjectionTestFixtures.event(
                        EngineIntelligenceProjectionTestFixtures.minimalSummary()
                ));

        assertThat(result.projection()).isPresent();
        verify(writeFence).write(any(EngineIntelligenceProjection.class));
        assertProjectionMetricShape(1.0d, 1L, 1.0d, 0.0d, 0.0d);
    }

    @Test
    void successfulProjectionRecordsLatencyExactlyOnce() {
        service.project(EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        ));

        assertProjectionMetricShape(1.0d, 1L, 1.0d, 0.0d, 0.0d);
    }

    @Test
    void fullBoundedEngineIntelligenceEventProjectsInternally() {
        EngineIntelligenceProjection projection = service.project(EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.fullSummary()
        )).projection().orElseThrow();

        assertThat(projection.getEngines()).hasSize(6);
        assertThat(projection.getDiagnosticSignals()).hasSize(2);
        assertThat(projection.getWarnings()).hasSize(2);
    }

    @Test
    void projectionUsesEngineIntelligenceMlIdentityNotTopLevelFinalScoreModelVersion() {
        EngineIntelligenceProjection projection = service.project(EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.disagreementSummary()
        )).projection().orElseThrow();

        assertThat(projection.getEngines())
                .filteredOn(engine -> engine.engineId().equals("ml.python.primary"))
                .singleElement()
                .satisfies(engine -> assertThat(engine.modelIdentity().modelVersion())
                        .isEqualTo("2026-05-30.v1")
                        .isNotEqualTo("v2"));
    }

    @Test
    void sameEventProjectedTwiceDoesNotDuplicateEngineIntelligence() {
        AtomicReference<EngineIntelligenceProjection> state = new AtomicReference<>();
        when(writeFence.write(any(EngineIntelligenceProjection.class))).thenAnswer(invocation -> {
            EngineIntelligenceProjection projection = invocation.getArgument(0);
            state.set(projection);
            return accepted(projection);
        });

        var event = EngineIntelligenceProjectionTestFixtures.event(EngineIntelligenceProjectionTestFixtures.fullSummary());
        service.project(event);
        service.project(event);

        assertThat(state.get()).isNotNull();
        assertThat(state.get().getEngines()).hasSize(6);
        assertThat(state.get().getEngines().stream()
                .filter(engine -> engine.engineId().equals("ml.python.primary"))
                .findFirst()
                .orElseThrow()
                .modelIdentity()).isNull();
        assertThat(state.get().getDiagnosticSignals()).hasSize(2);
        assertThat(state.get().getWarnings()).hasSize(2);
        assertThat(state.get().getCreatedAt()).isEqualTo(NOW);
        assertThat(state.get().getUpdatedAt()).isEqualTo(NOW);
    }

    @Test
    void replayPreservesCreatedAtAndRefreshesUpdatedAt() {
        AtomicReference<EngineIntelligenceProjection> state = new AtomicReference<>();
        when(writeFence.write(any(EngineIntelligenceProjection.class))).thenAnswer(invocation -> {
            EngineIntelligenceProjection projection = invocation.getArgument(0);
            if (state.get() != null) {
                projection = withCreatedAt(projection, state.get().getCreatedAt());
            }
            state.set(projection);
            return accepted(projection);
        });
        EngineIntelligenceProjectionService first = serviceAt(NOW);
        EngineIntelligenceProjectionService second = serviceAt(LATER);
        var event = EngineIntelligenceProjectionTestFixtures.event(EngineIntelligenceProjectionTestFixtures.fullSummary());

        first.project(event);
        second.project(event);

        assertThat(state.get()).isNotNull();
        assertThat(state.get().getCreatedAt()).isEqualTo(NOW);
        assertThat(state.get().getUpdatedAt()).isEqualTo(LATER);
        assertThat(state.get().getEngines()).hasSize(6);
        assertThat(state.get().getDiagnosticSignals()).hasSize(2);
        assertThat(state.get().getWarnings()).hasSize(2);
    }

    @Test
    void engineIntelligenceProjectionDoesNotChangeAlertDecisioning() {
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.disagreementSummary()
        );

        service.project(event);

        assertThat(event.fraudScore()).isEqualTo(0.82d);
        assertThat(event.riskLevel()).isEqualTo(RiskLevel.HIGH);
        assertThat(event.alertRecommended()).isTrue();
    }

    @Test
    void incompleteEngineInventoryIsOmittedWithoutSave() {
        EngineIntelligenceSummary summary = mock(EngineIntelligenceSummary.class);
        when(summary.generatedAt()).thenReturn(EngineIntelligenceProjectionTestFixtures.GENERATED_AT);
        when(summary.engines()).thenReturn(List.of());
        when(summary.comparison()).thenReturn(EngineIntelligenceProjectionTestFixtures.comparison(
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
        ));
        when(summary.diagnosticSignals()).thenReturn(List.of());
        when(summary.warnings()).thenReturn(List.of());
        EngineIntelligenceProjectionResult result =
                service.project(EngineIntelligenceProjectionTestFixtures.event(summary));

        assertThat(result.projection()).isEmpty();
        assertThat(result.omissionReason()).contains(
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE
        );
        verify(writeFence, never()).write(any());
        assertThat(meterRegistry.get("engine_intelligence_projection_omitted_total")
                .tag("reason", "INVALID_PROJECTION_SHAPE")
                .counter()
                .count()).isEqualTo(1.0d);
    }

    @Test
    void incompleteProjectionIsOmittedWithoutSaveAndRecordsMetrics() {
        EngineIntelligenceSummary summary = mock(EngineIntelligenceSummary.class);
        EngineIntelligenceProjectionResult result =
                service.project(EngineIntelligenceProjectionTestFixtures.event(summary));

        assertThat(result.projection()).isEmpty();
        assertThat(result.omissionReason()).contains(
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE
        );
        verify(writeFence, never()).write(any());
        assertProjectionMetricShape(1.0d, 1L, 0.0d, 1.0d, 0.0d);
        assertThat(counter("engine_intelligence_projection_omitted_total", "INVALID_PROJECTION_SHAPE"))
                .isEqualTo(1.0d);
    }

    @Test
    void projectionStoreFailureIsOmittedBoundedly() {
        when(writeFence.write(any(EngineIntelligenceProjection.class)))
                .thenThrow(new IllegalStateException("raw-secret-stacktrace"));

        EngineIntelligenceProjectionResult result = service.project(EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        ));

        assertThat(result.projection()).isEmpty();
        assertThat(result.omissionReason()).contains(
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_PROJECTION_FAILED
        );
        assertThat(meterRegistry.get("engine_intelligence_projection_failure_total")
                .tag("reason", "STORE_UNAVAILABLE")
                .counter()
                .count()).isEqualTo(1.0d);
    }

    @Test
    void currentOccurrenceProjectionPersistsPrivateOccurrenceOwner() {
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        );
        when(scoredTransactionRepository.findById(event.transactionId()))
                .thenReturn(Optional.of(new ScoredTransactionDocumentMapper().toDocument(event)));
        EngineIntelligenceProjection projection = service.projectCurrentOccurrence(event)
                .projection()
                .orElseThrow();

        assertThat(projection.getSourceEventId()).isEqualTo(event.eventId());
        verify(writeFence).write(projection);
    }

    @Test
    void staleOccurrenceCannotOverwriteCurrentDiagnostics() {
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        );
        Instant newerTime = event.createdAt().plusSeconds(1);
        ScoredTransactionDocument current = new ScoredTransactionDocument();
        current.setTransactionId(event.transactionId());
        current.setSourceEventId("event-newer");
        current.setSourceEventCreatedAt(newerTime.toString());
        current.setSourceEventCreatedAtEpochSecond(newerTime.getEpochSecond());
        current.setSourceEventCreatedAtNano(newerTime.getNano());
        current.setSourceEventFingerprint("a".repeat(64));
        when(scoredTransactionRepository.findById(event.transactionId())).thenReturn(Optional.of(current));

        EngineIntelligenceProjectionResult result = service.projectCurrentOccurrence(event);

        assertThat(result.omissionReason())
                .contains(EngineIntelligenceProjectionOmissionReason.SCORING_OCCURRENCE_NOT_CURRENT);
        verify(writeFence, never()).write(any());
    }

    @Test
    void currentOccurrenceStoreFailureEscapesForIndependentConsumerRecovery() {
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        );
        when(scoredTransactionRepository.findById(event.transactionId()))
                .thenReturn(Optional.of(new ScoredTransactionDocumentMapper().toDocument(event)));
        when(writeFence.write(any())).thenThrow(new IllegalStateException("raw store failure"));

        assertThat(catchThrowableOfType(
                () -> service.projectCurrentOccurrence(event),
                EngineIntelligenceProjectionService.ProjectionStoreUnavailableException.class
        )).hasMessage("ENGINE_INTELLIGENCE_PROJECTION_STORE_UNAVAILABLE");
    }

    @Test
    void storeUnavailableRecordsProjectionLatencyExactlyOnce() {
        when(writeFence.write(any(EngineIntelligenceProjection.class)))
                .thenThrow(new IllegalStateException("raw-secret-stacktrace"));

        service.project(EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        ));

        assertProjectionMetricShape(1.0d, 1L, 0.0d, 0.0d, 1.0d);
        assertThat(counter("engine_intelligence_projection_failure_total", "STORE_UNAVAILABLE"))
                .isEqualTo(1.0d);
    }

    @Test
    void rawPayloadDoesNotAppearInExceptionMessageOrLogs() {
        when(writeFence.write(any(EngineIntelligenceProjection.class)))
                .thenThrow(new IllegalStateException("rawPayload-secret-stacktrace-token-endpoint-payload"));
        Logger logger = (Logger) LoggerFactory.getLogger(EngineIntelligenceProjectionService.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        EngineIntelligenceProjectionValidationException validationException = catchThrowableOfType(
                () -> new EngineIntelligenceProjectionPolicy().validatedTransactionId("txn invalid rawPayload-secret"),
                EngineIntelligenceProjectionValidationException.class
        );

        EngineIntelligenceProjectionResult result;
        try {
            result = service.project(EngineIntelligenceProjectionTestFixtures.event(
                    EngineIntelligenceProjectionTestFixtures.minimalSummary()
            ));
        } finally {
            logger.detachAppender(appender);
        }

        assertThat(result.omissionReason()).contains(
                EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_PROJECTION_FAILED
        );
        assertThat(validationException)
                .hasMessage(EngineIntelligenceProjectionOmissionReason.ENGINE_INTELLIGENCE_INVALID_SHAPE.name())
                .hasMessageNotContaining("rawPayload")
                .hasMessageNotContaining("secret");
        assertThat(logText(appender.list))
                .contains("Engine intelligence internal projection omitted.")
                .contains("ENGINE_INTELLIGENCE_PROJECTION_FAILED")
                .doesNotContain("rawPayload", "secret", "stacktrace", "token", "endpoint", "payload");
    }

    private EngineIntelligenceProjectionService serviceAt(Instant instant) {
        return new EngineIntelligenceProjectionService(
                writeFence,
                new EngineIntelligenceProjectionMapper(
                        new EngineIntelligenceProjectionPolicy(),
                        Clock.fixed(instant, ZoneOffset.UTC)
                ),
                metrics,
                scoredTransactionRepository,
                Clock.fixed(instant, ZoneOffset.UTC)
        );
    }

    private EngineIntelligenceProjectionWriteResult accepted(EngineIntelligenceProjection projection) {
        return new EngineIntelligenceProjectionWriteResult(
                EngineIntelligenceProjectionWriteResult.Status.ACCEPTED,
                projection
        );
    }

    private EngineIntelligenceProjection withCreatedAt(
            EngineIntelligenceProjection projection,
            Instant createdAt
    ) {
        return new EngineIntelligenceProjection(
                projection.getTransactionId(),
                projection.scoringOccurrenceOwnership(),
                projection.getGeneratedAt(),
                projection.getComparisonType(),
                projection.getComparedEngineIds(),
                projection.getComparisonStatus(),
                projection.getRiskMismatchStatus(),
                projection.getScoreDeltaBucket(),
                projection.getEngines(),
                projection.getDiagnosticSignals(),
                projection.getWarnings(),
                createdAt,
                projection.getUpdatedAt()
        );
    }

    private void assertProjectionMetricShape(
            double expectedAttemptCount,
            long expectedLatencyCount,
            double expectedSuccessCount,
            double expectedOmittedCount,
            double expectedFailureCount
    ) {
        assertThat(counter("engine_intelligence_projection_attempt_total")).isEqualTo(expectedAttemptCount);
        assertThat(timerCount("engine_intelligence_projection_latency_seconds")).isEqualTo(expectedLatencyCount);
        assertThat(counter("engine_intelligence_projection_success_total")).isEqualTo(expectedSuccessCount);
        assertThat(counter("engine_intelligence_projection_omitted_total")).isEqualTo(expectedOmittedCount);
        assertThat(counter("engine_intelligence_projection_failure_total")).isEqualTo(expectedFailureCount);
    }

    private double counter(String name) {
        return meterRegistry.find(name).counters().stream()
                .mapToDouble(Counter::count)
                .sum();
    }

    private double counter(String name, String reason) {
        Counter counter = meterRegistry.find(name).tag("reason", reason).counter();
        return counter == null ? 0.0d : counter.count();
    }

    private long timerCount(String name) {
        var timer = meterRegistry.find(name).timer();
        return timer == null ? 0L : timer.count();
    }

    private String logText(List<ILoggingEvent> events) {
        return events.stream()
                .map(event -> event.getFormattedMessage() + " " + event.getKeyValuePairs())
                .reduce("", (left, right) -> left + "\n" + right);
    }
}
