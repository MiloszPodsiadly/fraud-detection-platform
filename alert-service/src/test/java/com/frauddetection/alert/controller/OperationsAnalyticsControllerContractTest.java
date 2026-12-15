package com.frauddetection.alert.controller;

import com.frauddetection.alert.analytics.OperationsAnalyticsService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class OperationsAnalyticsControllerContractTest {

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(new OperationsAnalyticsController(
                mock(OperationsAnalyticsService.class),
                Clock.fixed(Instant.parse("2026-01-01T11:47:23Z"), ZoneOffset.UTC)
        )).build();
    }

    @Test
    void invalidWindowReturnsStableClientErrorWithoutCallingAnalyticsService() throws Exception {
        mockMvc.perform(get("/api/v1/operations/analytics/transactions")
                        .param("from", "2026-01-01T00:00:00Z")
                        .param("to", "2026-01-01T00:10:00Z")
                        .param("bucketSeconds", "900"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ANALYTICS_WINDOW"));
    }

    @Test
    void missingWindowParameterReturnsStableRequestError() throws Exception {
        mockMvc.perform(get("/api/v1/operations/analytics/transactions")
                        .param("from", "2026-01-01T00:00:00Z")
                        .param("bucketSeconds", "300"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ANALYTICS_REQUEST"));
    }

    @Test
    void rejectsTheCurrentIncompleteBucket() throws Exception {
        mockMvc.perform(get("/api/v1/operations/analytics/transactions")
                        .param("from", "2026-01-01T10:00:00Z")
                        .param("to", "2026-01-01T11:50:00Z")
                        .param("bucketSeconds", "300"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ANALYTICS_WINDOW"));
    }
}
