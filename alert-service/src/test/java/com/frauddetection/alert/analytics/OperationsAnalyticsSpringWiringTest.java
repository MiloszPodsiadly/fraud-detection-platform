package com.frauddetection.alert.analytics;

import com.frauddetection.alert.controller.OperationsAnalyticsController;
import com.frauddetection.alert.persistence.OperationsAnalyticsReadStore;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.Mockito.mock;

class OperationsAnalyticsSpringWiringTest {

    @Test
    void createsAnalyticsServiceAndControllerUsingTheirProductionConstructors() {
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            context.registerBean(OperationsAnalyticsReadStore.class, () -> mock(OperationsAnalyticsReadStore.class));
            context.register(OperationsAnalyticsService.class, OperationsAnalyticsController.class);

            context.refresh();

            assertNotNull(context.getBean(OperationsAnalyticsService.class));
            assertNotNull(context.getBean(OperationsAnalyticsController.class));
        }
    }
}
