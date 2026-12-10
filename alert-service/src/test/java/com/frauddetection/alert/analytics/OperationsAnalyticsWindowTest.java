package com.frauddetection.alert.analytics;

import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OperationsAnalyticsWindowTest {

    @Test
    void acceptsUtcAlignedWindowAtMaximumBucketCount() {
        Instant from = Instant.parse("2026-01-01T00:00:00Z");
        Instant to = from.plusSeconds(300L * 3_600L);

        OperationsAnalyticsWindow window = new OperationsAnalyticsWindow(from, to, 3_600);

        assertThat(window.from()).isEqualTo(from);
        assertThat(window.to()).isEqualTo(to);
    }

    @Test
    void rejectsMissingOrReversedWindow() {
        Instant instant = Instant.parse("2026-01-01T00:00:00Z");

        assertThatThrownBy(() -> new OperationsAnalyticsWindow(null, instant, 3_600))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
        assertThatThrownBy(() -> new OperationsAnalyticsWindow(instant, instant, 3_600))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
        assertThatThrownBy(() -> new OperationsAnalyticsWindow(instant.plusSeconds(3_600), instant, 3_600))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
    }

    @Test
    void rejectsUnsupportedGranularityAndUnalignedBoundaries() {
        Instant from = Instant.parse("2026-01-01T00:00:00Z");

        assertThatThrownBy(() -> new OperationsAnalyticsWindow(from, from.plusSeconds(900), 900))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
        assertThatThrownBy(() -> new OperationsAnalyticsWindow(from.plusSeconds(1), from.plusSeconds(3_601), 3_600))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
        assertThatThrownBy(() -> new OperationsAnalyticsWindow(from, from.plusSeconds(3_601), 3_600))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
    }

    @Test
    void rejectsWindowBeyondMaximumDurationOrBucketCount() {
        Instant from = Instant.parse("2026-01-01T00:00:00Z");

        assertThatThrownBy(() -> new OperationsAnalyticsWindow(from, from.plusSeconds(31L * 86_400), 86_400))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
        assertThatThrownBy(() -> new OperationsAnalyticsWindow(from, from.plusSeconds(301L * 3_600), 3_600))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
    }

    @Test
    void acceptsOnlyClosedBucketsAtTheCurrentInstant() {
        Instant from = Instant.parse("2026-01-01T10:00:00Z");
        Instant now = Instant.parse("2026-01-01T11:47:23Z");

        new OperationsAnalyticsWindow(from, Instant.parse("2026-01-01T11:45:00Z"), 300)
                .requireCompletedBucketsAt(now);

        assertThatThrownBy(() -> new OperationsAnalyticsWindow(from, Instant.parse("2026-01-01T11:50:00Z"), 300)
                .requireCompletedBucketsAt(now))
                .isInstanceOf(InvalidOperationsAnalyticsWindowException.class);
    }
}
