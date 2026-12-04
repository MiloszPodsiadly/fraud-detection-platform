package com.frauddetection.enricher.device;

import com.frauddetection.enricher.graph.GraphReadReason;
import org.junit.jupiter.api.Test;

import java.util.concurrent.FutureTask;

import static org.assertj.core.api.Assertions.assertThat;

class DeviceGraphRelationAuthorityTest {

    @Test
    void classifiesInterruptedOwnerReadAsDeadlineOnlyWhenItsBudgetIsExhausted() {
        assertThat(DeviceGraphRelationAuthority.interruptedOwnerReadReason(true))
                .isEqualTo(GraphReadReason.DEADLINE_EXCEEDED);
        assertThat(DeviceGraphRelationAuthority.interruptedOwnerReadReason(false))
                .isEqualTo(GraphReadReason.OWNER_UNAVAILABLE);
    }

    @Test
    void cancelsTheOwnerReadAndRestoresTheInterruptFlag() {
        FutureTask<Void> ownerRead = new FutureTask<>(() -> null);
        try {
            assertThat(DeviceGraphRelationAuthority.cancelInterruptedOwnerRead(ownerRead, true))
                    .isEqualTo(GraphReadReason.DEADLINE_EXCEEDED);
            assertThat(ownerRead.isCancelled()).isTrue();
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }
    }
}
