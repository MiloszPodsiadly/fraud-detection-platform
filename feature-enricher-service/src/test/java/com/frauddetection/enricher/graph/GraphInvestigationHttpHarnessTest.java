package com.frauddetection.enricher.graph;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.security.Principal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.LongSupplier;
import java.util.function.Predicate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Test-scope HTTP composition only; it is not included in the feature-enricher runtime artifact. */
class GraphInvestigationHttpHarnessTest {
    private static final String PATH = "/__test/graph-investigations";
    private static final Instant ROOT_TIME = Instant.parse("2026-11-18T10:00:00Z");
    private static final Instant READ_AT = Instant.parse("2026-11-18T12:00:00Z");
    private static final String BODY = selectionJson("selected-score-row", "2026-11-18T09:00:00Z",
            "2026-11-18T12:00:00Z", 20);
    private final GraphQueryLimits limits = GraphQueryLimits.DEFAULT;
    private final GraphOccurrenceRef root = occurrence("root-selection", ROOT_TIME);
    private final GraphDeviceWitnessOutcome verified = verifiedOutcome(root);
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = mvc(principal -> principal.equals("analyst"),
                (principal, hint, remaining) -> Optional.of(root),
                (principal, query, remaining) -> verified,
                limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);
    }

    @Test
    void authorizedRequestReturnsBoundedRetrospectiveViewWithNoStore() throws Exception {
        var result = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();

        assertThat(result.getResponse().getStatus()).isEqualTo(200);
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        assertThat(result.getResponse().getHeader("Pragma")).isEqualTo("no-cache");
        GraphInvestigationResponse response = new GraphInvestigationResponseCodec()
                .decode(result.getResponse().getContentAsByteArray());
        assertThat(response.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(response.semantics()).isEqualTo(GraphInvestigationResponse.EvidenceSemantics.RETROSPECTIVE_ONLY);
        assertThat(response.witness().nodes()).hasSize(3);
        assertThat(response.witness().edges()).hasSize(2);
    }

    @Test
    void rejectsPositiveOutcomeForDifferentOccurrenceEvenWhenEventTimeMatches() throws Exception {
        GraphOccurrenceRef staleRoot = new GraphOccurrenceRef(root.scope(), token("different-occurrence"), ROOT_TIME);
        mockMvc = mvc(principal -> true, (name, hint, remaining) -> Optional.of(root),
                (name, query, remaining) -> verifiedOutcome(staleRoot), limits,
                Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        var result = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();

        assertThat(result.getResponse().getStatus()).isEqualTo(503);
        GraphInvestigationResponse response = new GraphInvestigationResponseCodec()
                .decode(result.getResponse().getContentAsByteArray());
        assertThat(response.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
        assertThat(response.reason()).isEqualTo(GraphReadReason.REFERENCE_INVALID);
        assertThat(response.witness()).isNull();
    }

    @Test
    void rejectsPositiveOutcomesFromEveryDifferentIdentityScopeDimension() throws Exception {
        GraphIdentityScope scope = root.scope();
        List<GraphIdentityScope> differentScopes = List.of(
                new GraphIdentityScope(token("different-issuer"), scope.institutionToken(), scope.sourceToken(),
                        scope.sourceEpochToken(), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), token("different-institution"), scope.sourceToken(),
                        scope.sourceEpochToken(), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), scope.institutionToken(), token("different-source"),
                        scope.sourceEpochToken(), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), scope.institutionToken(), scope.sourceToken(),
                        token("different-epoch"), scope.identityVersion()),
                new GraphIdentityScope(scope.sourceIssuerToken(), scope.institutionToken(), scope.sourceToken(),
                        scope.sourceEpochToken(), scope.identityVersion() + 1));

        for (GraphIdentityScope differentScope : differentScopes) {
            GraphOccurrenceRef staleRoot = new GraphOccurrenceRef(differentScope, token("same-selection-hint"), ROOT_TIME);
            mockMvc = mvc(principal -> true, (name, hint, remaining) -> Optional.of(root),
                    (name, query, remaining) -> verifiedOutcome(staleRoot), limits,
                    Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

            var result = mockMvc.perform(post(PATH).principal(principal("analyst"))
                            .contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andReturn();
            GraphInvestigationResponse response = new GraphInvestigationResponseCodec()
                    .decode(result.getResponse().getContentAsByteArray());

            assertThat(result.getResponse().getStatus()).isEqualTo(503);
            assertThat(response.state()).isEqualTo(GraphProjectionState.UNAVAILABLE);
            assertThat(response.reason()).isEqualTo(GraphReadReason.REFERENCE_INVALID);
            assertThat(response.witness()).isNull();
        }
    }

    @Test
    void acceptsInclusiveLowerBoundaryAndRejectsPriorOneMillisecondBeforeIt() throws Exception {
        Instant from = ROOT_TIME.minusSeconds(3_600);
        String body = selectionJson("selected-score-row", from.toString(), READ_AT.toString(), 20);
        GraphOccurrenceRef atBoundary = occurrence("prior-at-boundary", from);
        GraphOccurrenceRef outsideBoundary = occurrence("prior-before-boundary", from.minusMillis(1));
        AtomicInteger reads = new AtomicInteger();
        mockMvc = mvc(principal -> true, (name, hint, remaining) -> Optional.of(root),
                (name, query, remaining) -> {
                    reads.incrementAndGet();
                    return verifiedOutcome(root, reads.get() == 1 ? atBoundary : outsideBoundary);
                }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        var inclusive = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andReturn();
        var outside = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andReturn();

        assertThat(inclusive.getResponse().getStatus()).isEqualTo(200);
        GraphInvestigationResponse accepted = new GraphInvestigationResponseCodec()
                .decode(inclusive.getResponse().getContentAsByteArray());
        assertThat(accepted.state()).isEqualTo(GraphProjectionState.VERIFIED_BOUNDED);
        assertThat(outside.getResponse().getStatus()).isEqualTo(503);
        GraphInvestigationResponse rejected = new GraphInvestigationResponseCodec()
                .decode(outside.getResponse().getContentAsByteArray());
        assertThat(rejected.witness()).isNull();
    }

    @Test
    void unauthenticatedAndUnauthorizedRequestsStopBeforeOccurrenceResolution() throws Exception {
        AtomicInteger resolutions = new AtomicInteger();
        AtomicInteger reads = new AtomicInteger();
        mockMvc = mvc(principal -> principal.equals("analyst"), (principal, hint, remaining) -> {
                    resolutions.incrementAndGet();
                    return Optional.of(root);
                }, (principal, query, remaining) -> {
                    reads.incrementAndGet();
                    return verified;
                }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        var unauthenticated = mockMvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();
        var unauthorized = mockMvc.perform(post(PATH).principal(principal("unprivileged"))
                        .contentType(MediaType.APPLICATION_JSON).content("not-json"))
                .andReturn();

        assertThat(unauthenticated.getResponse().getStatus()).isEqualTo(401);
        assertThat(unauthorized.getResponse().getStatus()).isEqualTo(403);
        assertThat(resolutions).hasValue(0);
        assertThat(reads).hasValue(0);
    }

    @Test
    void malformedOrUnknownContractRequestsAreRejectedBeforeOwnerResolution() throws Exception {
        AtomicInteger resolutions = new AtomicInteger();
        mockMvc = mvc(principal -> true, (principal, hint, remaining) -> {
                    resolutions.incrementAndGet();
                    return Optional.of(root);
                }, (principal, query, remaining) -> verified,
                limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        var unknownVersion = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(BODY.replace("\"contractVersion\":1", "\"contractVersion\":99")))
                .andReturn();
        var forgedAuthority = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(BODY.replace("\"requestedPageSize\":20", "\"requestedPageSize\":20,\"grant\":\"x\"")))
                .andReturn();

        assertThat(unknownVersion.getResponse().getStatus()).isEqualTo(400);
        assertThat(forgedAuthority.getResponse().getStatus()).isEqualTo(400);
        assertThat(resolutions).hasValue(0);
    }

    @Test
    void resolverReceivesOnlySelectionHintAndReaderGetsSameRemainingBudget() throws Exception {
        AtomicLong ticker = new AtomicLong(100);
        AtomicLong resolverBudget = new AtomicLong();
        AtomicLong readerBudget = new AtomicLong();
        mockMvc = mvc(principal -> principal.equals("analyst"), (principal, hint, remaining) -> {
                    assertThat(principal).isEqualTo("analyst");
                    assertThat(hint).isEqualTo("selected-score-row");
                    resolverBudget.set(remaining.toNanos());
                    ticker.addAndGet(Duration.ofMillis(25).toNanos());
                    return Optional.of(root);
                }, (principal, query, remaining) -> {
                    readerBudget.set(remaining.toNanos());
                    assertThat(query.resolvedRoot()).isEqualTo(root);
                    assertThat(query.pageSize()).isEqualTo(20);
                    assertThat(query.serverLimits().maxDepth()).isEqualTo(limits.maxDepth());
                    assertThat(query.serverLimits().maxNodes()).isEqualTo(limits.maxNodes());
                    assertThat(query.serverLimits().maxEdges()).isEqualTo(limits.maxEdges());
                    assertThat(query.serverLimits().maxWindow()).isEqualTo(limits.maxWindow());
                    assertThat(query.serverLimits().maxHistoryRows()).isEqualTo(limits.maxHistoryRows());
                    assertThat(query.serverLimits().maxPageSize()).isEqualTo(limits.maxPageSize());
                    assertThat(query.serverLimits().maxQueryTime()).isEqualTo(remaining);
                    return verified;
                }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), ticker::get);

        var result = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();

        assertThat(result.getResponse().getStatus()).isEqualTo(200);
        assertThat(resolverBudget.get()).isEqualTo(limits.maxQueryTime().toNanos());
        assertThat(readerBudget.get()).isEqualTo(limits.maxQueryTime().minusMillis(25).toNanos());
    }

    @Test
    void invalidWindowAndOversizedPageStopBeforeGraphRead() throws Exception {
        AtomicInteger reads = new AtomicInteger();
        mockMvc = mvc(principal -> true, (principal, hint, remaining) -> Optional.of(root),
                (principal, query, remaining) -> {
                    reads.incrementAndGet();
                    return verified;
                }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        var oversizedWindow = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(selectionJson("selected-score-row", "2026-10-01T00:00:00Z",
                                "2026-11-18T12:00:00Z", 20)))
                .andReturn();
        var oversizedPage = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(selectionJson("selected-score-row", "2026-11-18T09:00:00Z",
                                "2026-11-18T12:00:00Z", limits.maxPageSize() + 1)))
                .andReturn();

        assertThat(oversizedWindow.getResponse().getStatus()).isEqualTo(400);
        assertThat(oversizedPage.getResponse().getStatus()).isEqualTo(400);
        assertThat(reads).hasValue(0);
    }

    @Test
    void missingOccurrenceIsIndistinguishableFromAReadGrantDenial() throws Exception {
        AtomicInteger reads = new AtomicInteger();
        mockMvc = mvc(principal -> true, (principal, hint, remaining) -> Optional.empty(),
                (principal, query, remaining) -> {
                    reads.incrementAndGet();
                    return verified;
                }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        var missing = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();

        assertThat(missing.getResponse().getStatus()).isEqualTo(404);
        assertThat(missing.getResponse().getContentAsByteArray()).isEmpty();
        assertThat(reads).hasValue(0);
    }

    @Test
    void typedUnavailableConflictAndDeadlineResponsesNeverContainPartialWitnesses() throws Exception {
        assertTypedOutcome(GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                GraphReadReason.SOURCE_UNAVAILABLE), 503, true);
        assertTypedOutcome(GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.UNAVAILABLE,
                GraphReadReason.DEADLINE_EXCEEDED), 504, true);
        assertTypedOutcome(GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.CONFLICT,
                GraphReadReason.CONFLICTING_EVIDENCE), 409, true);
        assertTypedOutcome(GraphDeviceWitnessOutcome.nonVerified(GraphProjectionState.DENIED,
                GraphReadReason.GRANT_DENIED), 404, false);
    }

    @Test
    void deadlineConsumedDuringResolutionPreventsGraphRead() throws Exception {
        AtomicLong ticker = new AtomicLong(0);
        AtomicInteger reads = new AtomicInteger();
        mockMvc = mvc(principal -> true, (principal, hint, remaining) -> {
                    ticker.addAndGet(limits.maxQueryTime().toNanos());
                    return Optional.of(root);
                }, (principal, query, remaining) -> {
                    reads.incrementAndGet();
                    return verified;
                }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), ticker::get);

        var expired = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();

        assertThat(expired.getResponse().getStatus()).isEqualTo(504);
        assertThat(expired.getResponse().getContentAsByteArray()).isEmpty();
        assertThat(reads).hasValue(0);
    }

    @Test
    void callerReturnsAtTheSharedDeadlineAndDiscardsALatePositiveReaderResult() throws Exception {
        CountDownLatch readerEntered = new CountDownLatch(1);
        CountDownLatch allowLateCompletion = new CountDownLatch(1);
        CountDownLatch lateCompletion = new CountDownLatch(1);
        AtomicInteger latePositiveResults = new AtomicInteger();
        GraphQueryLimits shortDeadline = limits(Duration.ofMillis(750));
        mockMvc = mvc(principal -> true, (principal, hint, remaining) -> Optional.of(root),
                (principal, query, remaining) -> {
                    readerEntered.countDown();
                    boolean released = false;
                    while (!released) {
                        try {
                            released = allowLateCompletion.await(2, TimeUnit.SECONDS);
                        } catch (InterruptedException cancelled) {
                            // Simulate synchronous I/O that observes cancellation late; caller still has a hard cutoff.
                        }
                    }
                    latePositiveResults.incrementAndGet();
                    lateCompletion.countDown();
                    return verified;
                }, shortDeadline, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

        long started = System.nanoTime();
        var timedOut = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();
        long elapsedMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);

        assertThat(readerEntered.await(1, TimeUnit.SECONDS)).isTrue();
        assertThat(timedOut.getResponse().getStatus()).isEqualTo(504);
        assertThat(timedOut.getResponse().getContentAsByteArray()).isEmpty();
        assertThat(elapsedMillis).isLessThan(3_000);

        allowLateCompletion.countDown();
        assertThat(lateCompletion.await(1, TimeUnit.SECONDS)).isTrue();
        assertThat(latePositiveResults).hasValue(1);
        assertThat(timedOut.getResponse().getStatus()).isEqualTo(504);
        assertThat(timedOut.getResponse().getContentAsByteArray()).isEmpty();
    }

    @Test
    void boundedHttpReadPoolRejectsSaturationWithoutQueueingOrReturningPositiveEvidence() throws Exception {
        int workerCount = 8;
        CountDownLatch entered = new CountDownLatch(workerCount);
        CountDownLatch release = new CountDownLatch(1);
        List<Future<?>> occupyingReads = new ArrayList<>();
        try {
            for (int index = 0; index < workerCount; index++) {
                occupyingReads.add(TestOnlyController.REQUEST_READ_WORKERS.submit(() -> {
                    entered.countDown();
                    try {
                        release.await();
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                    }
                }));
            }
            assertThat(entered.await(2, TimeUnit.SECONDS)).isTrue();
            AtomicInteger resolutions = new AtomicInteger();
            AtomicInteger reads = new AtomicInteger();
            mockMvc = mvc(principal -> true, (name, hint, remaining) -> {
                        resolutions.incrementAndGet();
                        return Optional.of(root);
                    }, (name, query, remaining) -> {
                        reads.incrementAndGet();
                        return verified;
                    }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);

            var saturated = mockMvc.perform(post(PATH).principal(principal("analyst"))
                            .contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andReturn();

            assertThat(saturated.getResponse().getStatus()).isEqualTo(503);
            assertThat(saturated.getResponse().getContentAsByteArray()).isEmpty();
            assertThat(resolutions).hasValue(0);
            assertThat(reads).hasValue(0);
        } finally {
            release.countDown();
            for (Future<?> read : occupyingReads) { read.cancel(true); }
        }
    }

    @Test
    void interruptedHttpCallerCancelsTheWorkerAndReturnsNoPositiveBody() throws Exception {
        CountDownLatch readerEntered = new CountDownLatch(1);
        CountDownLatch releaseReader = new CountDownLatch(1);
        AtomicReference<org.springframework.test.web.servlet.MvcResult> result = new AtomicReference<>();
        AtomicBoolean callerInterruptPreserved = new AtomicBoolean();
        mockMvc = mvc(principal -> true, (principal, hint, remaining) -> Optional.of(root),
                (principal, query, remaining) -> {
                    readerEntered.countDown();
                    try {
                        releaseReader.await();
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        return verified;
                    }
                    return verified;
                }, limits, Clock.fixed(READ_AT, ZoneOffset.UTC), System::nanoTime);
        Thread caller = new Thread(() -> {
            try {
                result.set(mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY)).andReturn());
                callerInterruptPreserved.set(Thread.currentThread().isInterrupted());
            } catch (Exception failure) {
                throw new AssertionError(failure);
            }
        }, "graph-http-interrupted-test-caller");
        caller.setDaemon(true);

        try {
            caller.start();
            assertThat(readerEntered.await(1, TimeUnit.SECONDS)).isTrue();
            caller.interrupt();
            caller.join(1_000);

            assertThat(caller.isAlive()).isFalse();
            assertThat(result.get()).isNotNull();
            assertThat(result.get().getResponse().getStatus()).isEqualTo(503);
            assertThat(result.get().getResponse().getContentAsByteArray()).isEmpty();
            assertThat(callerInterruptPreserved).isTrue();
        } finally {
            releaseReader.countDown();
            caller.interrupt();
        }
    }

    private static GraphQueryLimits limits(Duration maxQueryTime) {
        return new GraphQueryLimits(GraphQueryLimits.DEFAULT.maxDepth(), GraphQueryLimits.DEFAULT.maxNodes(),
                GraphQueryLimits.DEFAULT.maxEdges(), GraphQueryLimits.DEFAULT.maxWindow(),
                GraphQueryLimits.DEFAULT.maxHistoryRows(), GraphQueryLimits.DEFAULT.maxPageSize(), maxQueryTime);
    }

    private void assertTypedOutcome(GraphDeviceWitnessOutcome outcome, int expectedStatus, boolean typedBody)
            throws Exception {
        mockMvc = mvc(principal -> true, (principal, hint, remaining) -> Optional.of(root),
                (principal, query, remaining) -> outcome, limits, Clock.fixed(READ_AT, ZoneOffset.UTC),
                System::nanoTime);

        var result = mockMvc.perform(post(PATH).principal(principal("analyst"))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andReturn();

        assertThat(result.getResponse().getStatus()).isEqualTo(expectedStatus);
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        if (typedBody) {
            GraphInvestigationResponse response = new GraphInvestigationResponseCodec()
                    .decode(result.getResponse().getContentAsByteArray());
            assertThat(response.state()).isEqualTo(outcome.state());
            assertThat(response.reason()).isEqualTo(outcome.reason());
            assertThat(response.witness()).isNull();
        } else {
            assertThat(result.getResponse().getContentAsByteArray()).isEmpty();
        }
    }

    private MockMvc mvc(Predicate<String> authorization,
                        OccurrenceResolver resolver,
                        GraphReadPort reader,
                        GraphQueryLimits queryLimits,
                        Clock clock,
                        LongSupplier nanoTime) {
        return MockMvcBuilders.standaloneSetup(new TestOnlyController(authorization, resolver, reader,
                queryLimits, clock, nanoTime)).build();
    }

    private static String selectionJson(String hint, String from, String until, int pageSize) {
        return "{\"contractVersion\":1,\"occurrenceSelectionHint\":\"" + hint
                + "\",\"fromInclusive\":\"" + from + "\",\"untilExclusive\":\"" + until
                + "\",\"requestedPageSize\":" + pageSize + "}";
    }

    private static Principal principal(String name) { return () -> name; }

    private static GraphOccurrenceRef occurrence(String value, Instant eventTime) {
        GraphIdentityScope scope = new GraphIdentityScope(token("issuer"), token("institution"),
                token("source"), token("epoch"), 2);
        return new GraphOccurrenceRef(scope, token(value), eventTime);
    }

    private static GraphDeviceWitnessOutcome verifiedOutcome(GraphOccurrenceRef root) {
        GraphOccurrenceRef prior = new GraphOccurrenceRef(root.scope(), token("prior-occurrence"),
                root.eventTime().minusSeconds(60));
        return verifiedOutcome(root, prior);
    }

    private static GraphDeviceWitnessOutcome verifiedOutcome(GraphOccurrenceRef root, GraphOccurrenceRef prior) {
        return GraphDeviceWitnessOutcome.verified(new GraphDeviceWitnessOutcome.Witness(root, prior, 19,
                root.eventTime().plusMillis(1), READ_AT, "c".repeat(64)));
    }

    private static String token(String value) { return GraphCanonical.digest("http-harness-test", value); }

    @FunctionalInterface
    private interface OccurrenceResolver {
        Optional<GraphOccurrenceRef> resolve(String principal, String selectionHint, Duration remainingBudget);
    }

    @FunctionalInterface
    private interface GraphReadPort {
        GraphDeviceWitnessOutcome read(String principal, GraphResolvedInvestigationQuery query,
                                       Duration remainingBudget);
    }

    @RestController
    @RequestMapping(PATH)
    private static final class TestOnlyController {
        private static final int MAX_REQUEST_READ_WORKERS = 8;
        private static final AtomicInteger WORKER_SEQUENCE = new AtomicInteger();
        private static final ThreadPoolExecutor REQUEST_READ_WORKERS = new ThreadPoolExecutor(0,
                MAX_REQUEST_READ_WORKERS, 30, TimeUnit.SECONDS, new SynchronousQueue<>(), task -> {
                    Thread worker = new Thread(task, "graph-test-http-read-" + WORKER_SEQUENCE.incrementAndGet());
                    worker.setDaemon(true);
                    return worker;
                }, new ThreadPoolExecutor.AbortPolicy());

        static { REQUEST_READ_WORKERS.allowCoreThreadTimeOut(true); }

        private final Predicate<String> authorization;
        private final OccurrenceResolver resolver;
        private final GraphReadPort reader;
        private final GraphQueryLimits limits;
        private final Clock clock;
        private final LongSupplier nanoTime;
        private final GraphInvestigationRequestCodec requestCodec = new GraphInvestigationRequestCodec();
        private final GraphInvestigationResponseCodec responseCodec = new GraphInvestigationResponseCodec();

        private TestOnlyController(Predicate<String> authorization, OccurrenceResolver resolver,
                                   GraphReadPort reader, GraphQueryLimits limits, Clock clock,
                                   LongSupplier nanoTime) {
            this.authorization = authorization;
            this.resolver = resolver;
            this.reader = reader;
            this.limits = limits;
            this.clock = clock;
            this.nanoTime = nanoTime;
        }

        @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
        ResponseEntity<byte[]> investigate(@RequestBody(required = false) byte[] body, Principal principal) {
            if (principal == null || principal.getName() == null || principal.getName().isBlank()) {
                return empty(401);
            }
            final boolean allowed;
            try {
                allowed = authorization.test(principal.getName());
            } catch (RuntimeException unavailable) {
                return empty(503);
            }
            if (!allowed) {
                return empty(403);
            }

            final GraphInvestigationSelectionRequest request;
            try {
                request = requestCodec.decode(body);
            } catch (RuntimeException invalid) {
                return empty(400);
            }

            // The one monotonic budget starts at the authorized request boundary and is shared by every read stage.
            RemainingBudget budget = new RemainingBudget(limits.maxQueryTime(), nanoTime);
            if (budget.expired()) {
                return empty(504);
            }

            BoundedCall<Optional<GraphOccurrenceRef>> resolution = callBounded(() -> {
                if (budget.expired()) { throw new RequestDeadlineExpired(); }
                return resolver.resolve(principal.getName(), request.occurrenceSelectionHint(), budget.remaining());
            }, budget);
            if (resolution.failureStatus() != 0) { return empty(resolution.failureStatus()); }
            Optional<GraphOccurrenceRef> resolved = resolution.value();
            if (budget.expired()) {
                return empty(504);
            }
            if (resolved == null || resolved.isEmpty()) {
                return empty(404);
            }

            final GraphResolvedInvestigationQuery originalQuery;
            try {
                originalQuery = GraphResolvedInvestigationQuery.afterServerResolution(request, resolved.get(),
                        clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS), limits);
            } catch (RuntimeException invalid) {
                return empty(400);
            }
            final GraphResolvedInvestigationQuery query;
            try {
                query = originalQuery.withRemainingBudget(budget.remaining());
            } catch (RuntimeException expired) {
                return empty(budget.remaining().toMillis() < 1 ? 504 : 400);
            }
            if (budget.expired()) {
                return empty(504);
            }
            BoundedCall<GraphDeviceWitnessOutcome> read = callBounded(() -> {
                if (budget.expired()) { throw new RequestDeadlineExpired(); }
                return reader.read(principal.getName(), query, budget.remaining());
            }, budget);
            if (read.failureStatus() != 0) { return empty(read.failureStatus()); }
            GraphDeviceWitnessOutcome outcome = read.value();
            if (budget.expired()) {
                return empty(504);
            }
            if (outcome == null) {
                return empty(503);
            }
            GraphDeviceWitnessOutcome boundOutcome = query.bindVerifiedOutcome(outcome);
            if (boundOutcome.state() == GraphProjectionState.DENIED) {
                return empty(404);
            }

            final byte[] response;
            try {
                response = responseCodec.encode(GraphInvestigationResponse.from(boundOutcome, query.serverLimits()));
            } catch (RuntimeException invalid) {
                return empty(503);
            }
            if (budget.expired()) { return empty(504); }
            int status = boundOutcome.reason() == GraphReadReason.DEADLINE_EXCEEDED ? 504 : switch (boundOutcome.state()) {
                case VERIFIED_BOUNDED -> 200;
                case CONFLICT -> 409;
                case PENDING, UNAVAILABLE -> 503;
                case DENIED -> 404;
            };
            return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                    .header("Pragma", "no-cache").contentType(MediaType.APPLICATION_JSON).body(response);
        }

        private static <T> BoundedCall<T> callBounded(Callable<T> work, RemainingBudget budget) {
            long remainingNanos = budget.remainingNanos();
            if (remainingNanos <= 0) { return BoundedCall.failed(504); }
            final Future<T> future;
            try {
                future = REQUEST_READ_WORKERS.submit(work);
            } catch (RejectedExecutionException saturated) {
                return BoundedCall.failed(budget.expired() ? 504 : 503);
            }
            try {
                T value = future.get(remainingNanos, TimeUnit.NANOSECONDS);
                return budget.expired() ? BoundedCall.failed(504) : BoundedCall.success(value);
            } catch (TimeoutException expired) {
                future.cancel(true);
                return BoundedCall.failed(504);
            } catch (InterruptedException interrupted) {
                future.cancel(true);
                Thread.currentThread().interrupt();
                return BoundedCall.failed(budget.expired() ? 504 : 503);
            } catch (ExecutionException unavailable) {
                return BoundedCall.failed(budget.expired() ? 504 : 503);
            } catch (RuntimeException unavailable) {
                future.cancel(true);
                return BoundedCall.failed(budget.expired() ? 504 : 503);
            }
        }

        private record BoundedCall<T>(T value, int failureStatus) {
            private static <T> BoundedCall<T> success(T value) { return new BoundedCall<>(value, 0); }
            private static <T> BoundedCall<T> failed(int status) { return new BoundedCall<>(null, status); }
        }

        private static final class RequestDeadlineExpired extends RuntimeException { }

        private ResponseEntity<byte[]> empty(int status) {
            return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                    .header("Pragma", "no-cache").build();
        }
    }

    private static final class RemainingBudget {
        private final long deadlineNanos;
        private final LongSupplier nanoTime;

        private RemainingBudget(Duration budget, LongSupplier nanoTime) {
            this.nanoTime = nanoTime;
            this.deadlineNanos = nanoTime.getAsLong() + budget.toNanos();
        }

        private Duration remaining() {
            return Duration.ofNanos(remainingNanos());
        }

        private long remainingNanos() { return Math.max(0, deadlineNanos - nanoTime.getAsLong()); }

        private boolean expired() { return remainingNanos() == 0; }
    }
}
