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
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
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
                    assertThat(query.serverLimits()).isEqualTo(limits);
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
        GraphOccurrenceRef prior = occurrence("prior-occurrence", ROOT_TIME.minusSeconds(60));
        return GraphDeviceWitnessOutcome.verified(new GraphDeviceWitnessOutcome.Witness(root, prior, 19,
                ROOT_TIME.plusMillis(1), READ_AT, "c".repeat(64)));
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
            RemainingBudget budget = new RemainingBudget(limits.maxQueryTime(), nanoTime);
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
            if (budget.expired()) {
                return empty(504);
            }

            final Optional<GraphOccurrenceRef> resolved;
            try {
                resolved = resolver.resolve(principal.getName(), request.occurrenceSelectionHint(), budget.remaining());
            } catch (RuntimeException unavailable) {
                return empty(budget.expired() ? 504 : 503);
            }
            if (budget.expired()) {
                return empty(504);
            }
            if (resolved == null || resolved.isEmpty()) {
                return empty(404);
            }

            final GraphResolvedInvestigationQuery query;
            try {
                query = GraphResolvedInvestigationQuery.afterServerResolution(request, resolved.get(),
                        clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS), limits);
            } catch (RuntimeException invalid) {
                return empty(400);
            }
            if (budget.expired()) {
                return empty(504);
            }
            final GraphDeviceWitnessOutcome outcome;
            try {
                outcome = reader.read(principal.getName(), query, budget.remaining());
            } catch (RuntimeException unavailable) {
                return empty(budget.expired() ? 504 : 503);
            }
            if (budget.expired()) {
                return empty(504);
            }
            if (outcome == null) {
                return empty(503);
            }
            if (outcome.state() == GraphProjectionState.DENIED) {
                return empty(404);
            }

            final byte[] response;
            try {
                response = responseCodec.encode(GraphInvestigationResponse.from(outcome, limits));
            } catch (RuntimeException invalid) {
                return empty(503);
            }
            int status = outcome.reason() == GraphReadReason.DEADLINE_EXCEEDED ? 504 : switch (outcome.state()) {
                case VERIFIED_BOUNDED -> 200;
                case CONFLICT -> 409;
                case PENDING, UNAVAILABLE -> 503;
                case DENIED -> 404;
            };
            return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                    .header("Pragma", "no-cache").contentType(MediaType.APPLICATION_JSON).body(response);
        }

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
            return Duration.ofNanos(Math.max(0, deadlineNanos - nanoTime.getAsLong()));
        }

        private boolean expired() { return remaining().isZero(); }
    }
}
