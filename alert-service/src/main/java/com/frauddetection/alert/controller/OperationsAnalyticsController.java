package com.frauddetection.alert.controller;

import com.frauddetection.alert.analytics.OperationsAnalyticsService;
import com.frauddetection.alert.analytics.OperationsAnalyticsWindow;
import com.frauddetection.alert.analytics.InvalidOperationsAnalyticsWindowException;
import com.frauddetection.alert.api.analytics.OperationsAnalyticsResponses;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Clock;
import java.time.Instant;

@Validated
@RestController
@RequestMapping("/api/v1/operations/analytics")
public class OperationsAnalyticsController {

    private final OperationsAnalyticsService service;
    private final Clock clock;

    @Autowired
    public OperationsAnalyticsController(OperationsAnalyticsService service) {
        this(service, Clock.systemUTC());
    }

    OperationsAnalyticsController(OperationsAnalyticsService service, Clock clock) {
        this.service = service;
        this.clock = clock;
    }

    @GetMapping("/transactions")
    public OperationsAnalyticsResponses.TransactionAnalytics transactions(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
            @RequestParam int bucketSeconds
    ) {
        return service.transactions(window(from, to, bucketSeconds));
    }

    @GetMapping("/alerts")
    public OperationsAnalyticsResponses.AlertAnalytics alerts(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
            @RequestParam int bucketSeconds
    ) {
        return service.alerts(window(from, to, bucketSeconds));
    }

    @GetMapping("/suspicious-signals")
    public OperationsAnalyticsResponses.SuspiciousSignalAnalytics suspiciousSignals(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
            @RequestParam int bucketSeconds
    ) {
        return service.suspiciousSignals(window(from, to, bucketSeconds));
    }

    @GetMapping("/fraud-cases")
    public OperationsAnalyticsResponses.FraudCaseLifecycleAnalytics fraudCaseLifecycle() {
        return service.fraudCaseLifecycle();
    }

    @ExceptionHandler(InvalidOperationsAnalyticsWindowException.class)
    ResponseEntity<OperationsAnalyticsResponses.AnalyticsError> invalidWindow(
            InvalidOperationsAnalyticsWindowException ignored) {
        return ResponseEntity.badRequest().body(new OperationsAnalyticsResponses.AnalyticsError(
                "INVALID_ANALYTICS_WINDOW", "Analytics window is invalid or includes an incomplete bucket."));
    }

    @ExceptionHandler({MissingServletRequestParameterException.class, MethodArgumentTypeMismatchException.class})
    ResponseEntity<OperationsAnalyticsResponses.AnalyticsError> invalidRequest(Exception ignored) {
        return ResponseEntity.badRequest().body(new OperationsAnalyticsResponses.AnalyticsError(
                "INVALID_ANALYTICS_REQUEST", "Analytics query parameters are invalid."));
    }

    private OperationsAnalyticsWindow window(Instant from, Instant to, int bucketSeconds) {
        OperationsAnalyticsWindow window = new OperationsAnalyticsWindow(from, to, bucketSeconds);
        window.requireCompletedBucketsAt(clock.instant());
        return window;
    }
}
