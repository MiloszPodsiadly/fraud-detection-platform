package com.frauddetection.scoring.graph;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.engine.FraudEngineConfidence;
import com.frauddetection.common.events.engine.FraudEngineEvidenceStatus;
import com.frauddetection.common.events.engine.FraudEngineEvidenceType;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.context.ScoringContext;
import com.frauddetection.scoring.engine.FraudSignalEvaluation;
import com.frauddetection.scoring.orchestration.FraudSignalEngineRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static com.frauddetection.scoring.graph.GraphRiskDiagnosticPolicy.ReasonCode;
import static com.frauddetection.scoring.graph.GraphRiskEvidenceRead.Reason;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Candidate unit tests use controlled access doubles; they do not claim signed end-to-end proof. */
class GraphRiskSignalEngineTest {
    private static final Instant PRIOR = Instant.parse("2026-10-01T10:00:00Z");
    private static final Instant ROOT = Instant.parse("2026-10-02T10:00:00Z");
    private static final Instant GRAPH_ADMITTED = ROOT.plusSeconds(60);
    private static final Instant READ_AT = Instant.parse("2026-10-03T10:00:00Z");

    @Test
    void candidateDescriptorUsesCanonicalIdentityButRegistryRequiresBaselineEngines() {
        var engine = new GraphRiskSignalEngine();
        assertThat(engine.descriptor().engineId()).isEqualTo("graph.primary");
        assertThat(engine.descriptor().engineType()).isEqualTo(FraudEngineType.GRAPH_RISK);
        assertThat(engine.descriptor().engineLanguage()).isEqualTo("java");
        assertThat(engine.descriptor().version()).isEqualTo("graph-v1");
        assertThat(engine.descriptor().required()).isFalse();
        assertThatThrownBy(() -> new FraudSignalEngineRegistry(List.of(engine)))
                .hasMessage("ENGINE_REGISTRY_REQUIRED_ENGINE_MISSING");
        assertThat(new EngineIntelligenceEngineResult("graph.primary", FraudEngineType.GRAPH_RISK,
                FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()).status())
                .isEqualTo(FraudEngineStatus.SKIPPED);
        assertThat(FraudEngineIdentityContract.engineOrder())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
        assertThat(FraudEngineIdentityContract.maxEngineIntelligenceEngines()).isEqualTo(6);
        assertThat(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES).isEqualTo(16_384);
    }

    @Test
    void defaultCandidateHasNoProviderAndAlwaysReturnsNonRiskUnavailableResult() {
        var engine = new GraphRiskSignalEngine();
        FraudSignalEvaluation result = engine.evaluate(context());

        assertUnavailable(result, ReasonCode.GRAPH_PROVIDER_NOT_CONFIGURED);
        assertThat(result.evidence()).singleElement().satisfies(evidence -> {
            assertThat(evidence.evidenceType()).isEqualTo(FraudEngineEvidenceType.GRAPH_SIGNAL);
            assertThat(evidence.status()).isEqualTo(FraudEngineEvidenceStatus.UNAVAILABLE);
        });
    }

    @Test
    void anUnverifiedSourceContextCannotMintBoundPositiveEvidence() {
        ScoringContext context = context();
        assertThatThrownBy(() -> boundPositive(context))
                .hasMessage("GRAPH_EVIDENCE_BINDING_SOURCE_INVALID");
    }

    @Test
    void anUnboundPositiveDescriptionIsDeniedAndNeverReusesEvidence() {
        ScoringContext context = context();
        GraphRiskEvidenceRead unboundPositive = GraphRiskEvidenceRead.verifiedPositive(witness());
        GraphRiskEvidenceAccess unbound = current -> unboundPositive;
        assertUnavailable(candidate(unbound).evaluate(context), ReasonCode.GRAPH_AUTHORITY_DENIED);
    }

    @Test
    void unboundPositiveCannotReachTheFreshOwnerCheck() {
        ScoringContext context = context();
        AtomicInteger bindingChecks = new AtomicInteger();
        GraphRiskEvidenceAccess conflictBetweenChecks = new GraphRiskEvidenceAccess() {
            @Override public GraphRiskEvidenceRead read(ScoringContext current) {
                return GraphRiskEvidenceRead.verifiedPositive(witness());
            }

            @Override public GraphRiskEvidenceRead requireOccurrence(ScoringContext current,
                                                                      GraphRiskEvidenceRead candidate) {
                bindingChecks.incrementAndGet();
                return GraphRiskEvidenceRead.conflict();
            }
        };

        assertUnavailable(candidate(conflictBetweenChecks).evaluate(context), ReasonCode.GRAPH_AUTHORITY_DENIED);
        assertThat(bindingChecks).hasValue(0);
    }

    @Test
    void everyNonPositiveAuthorityStatusStaysUnavailableWithItsTypedReason() {
        assertReadUnavailable(GraphRiskEvidenceRead.pending(Reason.OWNER_PENDING),
                ReasonCode.GRAPH_OWNER_EVIDENCE_PENDING);
        assertReadUnavailable(GraphRiskEvidenceRead.unavailable(Reason.OWNER_UNAVAILABLE),
                ReasonCode.GRAPH_AUTHORITY_UNAVAILABLE);
        assertReadUnavailable(GraphRiskEvidenceRead.unavailable(Reason.DEADLINE_EXCEEDED),
                ReasonCode.GRAPH_READ_DEADLINE_EXCEEDED);
        assertReadUnavailable(GraphRiskEvidenceRead.denied(), ReasonCode.GRAPH_AUTHORITY_DENIED);
        assertReadUnavailable(GraphRiskEvidenceRead.conflict(), ReasonCode.GRAPH_OWNER_CONFLICT);
        assertReadUnavailable(GraphRiskEvidenceRead.truncated(), ReasonCode.GRAPH_CANDIDATE_SET_INCOMPLETE);
    }

    @Test
    void providerFailuresAreSanitizedAndKeepDenialDistinctFromUnavailable() {
        String secret = "private-owner-path-and-token";
        FraudSignalEvaluation denied = candidate(current -> { throw new SecurityException(secret); }).evaluate(context());
        assertUnavailable(denied, ReasonCode.GRAPH_AUTHORITY_DENIED);
        assertThat(denied.toString()).doesNotContain(secret);

        FraudSignalEvaluation unavailable = candidate(current -> { throw new IllegalStateException(secret); }).evaluate(context());
        assertUnavailable(unavailable, ReasonCode.GRAPH_AUTHORITY_UNAVAILABLE);
        assertThat(unavailable.toString()).doesNotContain(secret);
    }

    @Test
    void evidenceReadRunsInlineWithoutCreatingAnEngineWorker() {
        Thread caller = Thread.currentThread();
        AtomicInteger reads = new AtomicInteger();
        AtomicReference<Thread> readerThread = new AtomicReference<>();
        GraphRiskEvidenceAccess owner = current -> {
            reads.incrementAndGet();
            readerThread.set(Thread.currentThread());
            return GraphRiskEvidenceRead.unavailable(Reason.OWNER_UNAVAILABLE);
        };

        FraudSignalEvaluation result = candidate(owner).evaluate(context());

        assertUnavailable(result, ReasonCode.GRAPH_AUTHORITY_UNAVAILABLE);
        assertThat(reads).hasValue(1);
        assertThat(readerThread).hasValue(caller);
    }

    @Test
    void engineDoesNotOwnAnExecutorOrResetTheOuterExecutionDeadline() {
        assertThat(GraphRiskSignalEngine.class.getDeclaredFields())
                .extracting(field -> field.getType().getSimpleName())
                .doesNotContain("BoundedFraudEngineExecutor", "ExecutorService", "ThreadPoolExecutor");
        assertThat(GraphRiskSignalEngine.class.getDeclaredConstructors())
                .allSatisfy(constructor -> assertThat(constructor.getParameterTypes())
                        .noneMatch(type -> type.getSimpleName().contains("Executor")));
    }

    @Test
    void directOwnerDeadlineOutcomeRemainsUnavailable() {
        GraphRiskEvidenceAccess expired = current -> GraphRiskEvidenceRead.unavailable(Reason.DEADLINE_EXCEEDED);
        assertUnavailable(candidate(expired).evaluate(context()), ReasonCode.GRAPH_READ_DEADLINE_EXCEEDED);
    }

    @Test
    void normalComponentScanCannotDiscoverThePackagePrivateCandidate() {
        new ApplicationContextRunner().withUserConfiguration(GraphCandidateComponentScan.class)
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).doesNotHaveBean(GraphRiskSignalEngine.class);
                });
    }

    private static void assertReadUnavailable(GraphRiskEvidenceRead read, ReasonCode reason) {
        assertUnavailable(candidate(current -> read).evaluate(context()), reason);
    }

    private static void assertUnavailable(FraudSignalEvaluation result, ReasonCode reason) {
        assertThat(result.status()).isEqualTo(FraudEngineStatus.UNAVAILABLE);
        assertEnvelope(result);
        assertThat(result.reasonCodes()).containsExactly(reason.wireValue());
        assertThat(result.statusReason()).isEqualTo(reason.wireValue());
        assertThat(result.evidence()).singleElement().satisfies(evidence -> {
            assertThat(evidence.evidenceType()).isEqualTo(FraudEngineEvidenceType.GRAPH_SIGNAL);
            assertThat(evidence.status()).isEqualTo(FraudEngineEvidenceStatus.UNAVAILABLE);
            assertThat(evidence.reasonCode()).isEqualTo(reason.wireValue());
        });
    }

    private static void assertEnvelope(FraudSignalEvaluation result) {
        assertThat(result.score()).isNull();
        assertThat(result.riskLevel()).isNull();
        assertThat(result.confidence()).isEqualTo(FraudEngineConfidence.UNKNOWN);
        assertThat(result.contributions()).isEmpty();
    }

    private static GraphRiskSignalEngine candidate(GraphRiskEvidenceAccess access) {
        return new GraphRiskSignalEngine(access);
    }

    private static ScoringContext context() {
        TransactionEnrichedEvent transaction = TransactionFixtures.enrichedTransaction().build();
        return new ScoringContext(transaction, Map.of(), ScoringMode.RULE_BASED,
                transaction.correlationId(), READ_AT);
    }

    private static GraphRiskEvidenceRead.WitnessDescription witness() {
        return new GraphRiskEvidenceRead.WitnessDescription(ROOT, PRIOR, GRAPH_ADMITTED, READ_AT,
                "a".repeat(64));
    }

    private static GraphRiskEvidenceRead boundPositive(ScoringContext context) {
        String exactOccurrence = String.join("\u001f", "a".repeat(64), "b".repeat(64), "c".repeat(64),
                "d".repeat(64), "1", "e".repeat(64), "2026-10-02T10:00:00Z");
        return GraphRiskEvidenceRead.verifiedPositive(witness(), context, exactOccurrence);
    }

    @Configuration(proxyBeanMethods = false)
    @ComponentScan(basePackages = "com.frauddetection.scoring.graph")
    static class GraphCandidateComponentScan { }
}
