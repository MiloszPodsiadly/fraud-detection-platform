package com.frauddetection.scoring.domain;

import com.fasterxml.jackson.annotation.JsonIgnoreType;
import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.features.FeatureSnapshotWireValueNormalizer;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceOccurrenceRunId;
import com.frauddetection.common.events.source.SourceScoredOccurrence;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.context.ScoringContext;
import com.frauddetection.scoring.engine.FraudSignalEvaluation;
import com.frauddetection.scoring.engine.ml.PythonMlSignalEngine;
import com.frauddetection.scoring.engine.rules.RuleBasedSignalEngine;
import com.frauddetection.scoring.service.MlFraudScoringEngine;
import com.frauddetection.scoring.service.RuleBasedFraudScoringEngine;
import com.frauddetection.scoring.orchestration.runtime.MonotonicTicker;

import java.util.ArrayList;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/** Bounded, occurrence-local memoization of actual engine invocations. */
@JsonIgnoreType
public final class OccurrenceScoringResultReuse {
    private static final int MAX_PRIMARY_INVOCATIONS = 5;
    private static final int MAX_DIAGNOSTIC_INVOCATIONS = 2;

    public enum Purpose {
        RULES_PRIMARY,
        RULES_FALLBACK,
        RULES_SHADOW,
        RULES_COMPARISON,
        ML_BASELINE_EVALUATION,
        ML_PRIMARY,
        ML_SHADOW,
        ML_COMPARISON
    }

    private final TransactionEnrichedEvent event;
    private final Map<String, Object> featureSnapshot;
    private final SourceLineage sourceLineage;
    private final String runId;
    private final Clock clock;
    private final MonotonicTicker ticker;
    private final Instant inputAvailableAt;
    private final ConcurrentHashMap<PrimaryKey, CompletableFuture<FraudScoreResult>> primaryResults =
            new ConcurrentHashMap<>();
    private final ConcurrentHashMap<PrimaryKey, EvaluationTimes> primaryEvaluationTimes = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<DiagnosticKey, CompletableFuture<FraudSignalEvaluation>> diagnosticResults =
            new ConcurrentHashMap<>();

    public OccurrenceScoringResultReuse(
            TransactionEnrichedEvent event,
            Map<String, Object> featureSnapshot,
            SourceLineage sourceLineage,
            String runId
    ) {
        this(event, featureSnapshot, sourceLineage, runId, Clock.systemUTC(), MonotonicTicker.system());
    }

    public OccurrenceScoringResultReuse(
            TransactionEnrichedEvent event,
            Map<String, Object> featureSnapshot,
            SourceLineage sourceLineage,
            String runId,
            Clock clock,
            MonotonicTicker ticker
    ) {
        this.event = Objects.requireNonNull(event, "event is required");
        this.featureSnapshot = FeatureSnapshotWireValueNormalizer.normalize(
                Objects.requireNonNull(featureSnapshot, "featureSnapshot is required")
        );
        this.sourceLineage = Objects.requireNonNull(sourceLineage, "sourceLineage is required")
                .forEnriched(event, this.featureSnapshot);
        this.runId = SourceOccurrenceRunId.require(runId);
        this.clock = Objects.requireNonNull(clock, "clock is required");
        this.ticker = Objects.requireNonNull(ticker, "ticker is required");
        this.inputAvailableAt = clock.instant();
    }

    public FraudScoreResult evaluateRules(
            FraudScoringRequest request,
            RuleBasedFraudScoringEngine engine,
            ScoringMode mode,
            Purpose purpose
    ) {
        requireRequest(request);
        Objects.requireNonNull(engine, "rules engine is required");
        Objects.requireNonNull(mode, "mode is required");
        if (!isRulesPurpose(mode, purpose)) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_RULES_PURPOSE_MISMATCH");
        }
        PrimaryKey key = new PrimaryKey(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                mode,
                purpose,
                new EngineIdentity(engine)
        );
        return evaluatePrimaryOnce(key, () -> engine.score(request),
                "SCORING_RESULT_REUSE_PRIMARY_CAPACITY_EXCEEDED");
    }

    public FraudScoreResult evaluateMl(
            FraudScoringRequest request,
            MlFraudScoringEngine engine,
            ScoringMode mode,
            Purpose purpose
    ) {
        requireRequest(request);
        Objects.requireNonNull(engine, "ML engine is required");
        Objects.requireNonNull(mode, "mode is required");
        if (!isMlPurpose(mode, purpose)) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_ML_PURPOSE_MISMATCH");
        }
        PrimaryKey key = new PrimaryKey(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                mode,
                purpose,
                new EngineIdentity(engine)
        );
        return evaluatePrimaryOnce(key, () -> engine.score(request),
                "SCORING_RESULT_REUSE_PRIMARY_CAPACITY_EXCEEDED");
    }

    /** Captures only actual primary invocations from this exact request; missing engines remain explicit. */
    public PrivateBaselineEvaluationRecord captureBaseline(
            ScoringMode mode,
            FraudScoreResult selectedBaseline,
            TransactionScoredEvent scoredEvent,
            Instant capturedAt
    ) {
        requireInitialVerifiedOccurrence(scoredEvent);
        Objects.requireNonNull(mode, "SCORING_MODE_REQUIRED");
        Objects.requireNonNull(selectedBaseline, "SCORING_SELECTED_BASELINE_REQUIRED");
        Objects.requireNonNull(capturedAt, "SCORING_BASELINE_CAPTURE_TIME_REQUIRED");
        String inputCommitment = PrivateBaselineEvaluationRecordCodec.featureSnapshotCommitment(event);
        String selectedEngineId = "ML".equals(selectedBaseline.scoringStrategy())
                ? FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID
                : FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID;
        Map<String, PrivateBaselineEvaluationRecord.EngineEvaluation> observed = new java.util.HashMap<>();
        for (var entry : primaryResults.entrySet()) {
            PrimaryKey key = entry.getKey();
            if (key.mode() != mode) { continue; }
            PrivateBaselineEvaluationRecord.EngineEvaluation evaluation = snapshot(key, entry.getValue(), inputCommitment);
            if (observed.putIfAbsent(key.engineId(), evaluation) != null) {
                throw new IllegalStateException("SCORING_BASELINE_ENGINE_DUPLICATE");
            }
        }
        List<PrivateBaselineEvaluationRecord.EngineEvaluation> evaluations = new ArrayList<>(2);
        evaluations.add(observed.getOrDefault(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                notExecuted(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID, mode, inputCommitment)));
        evaluations.add(observed.getOrDefault(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                notExecuted(FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, mode, inputCommitment)));
        Instant baselineCapturedAt = capturedAt;
        for (PrivateBaselineEvaluationRecord.EngineEvaluation evaluation : evaluations) {
            if (evaluation.evaluatedAt() != null && evaluation.evaluatedAt().isAfter(baselineCapturedAt)) {
                // System clock resolution can lag the monotonic completion timestamp for a short evaluation.
                baselineCapturedAt = evaluation.evaluatedAt();
            }
        }
        return PrivateBaselineEvaluationRecord.capture(runId, sourceLineage, scoredEvent, inputCommitment,
                inputAvailableAt, baselineCapturedAt, mode, selectedEngineId,
                PrivateBaselineEvaluationRecord.BaselineOutput.from(selectedBaseline), evaluations);
    }

    public Optional<FraudScoreResult> reusableRulesForDiagnostic(
            ScoringContext context,
            RuleBasedFraudScoringEngine engine
    ) {
        if (context == null || engine == null || !matches(
                context.transaction(), context.featureSnapshot(), context.sourceLineage(), context.runId())) {
            return Optional.empty();
        }
        Purpose purpose = switch (context.mode()) {
            case RULE_BASED -> Purpose.RULES_PRIMARY;
            case ML -> Purpose.RULES_FALLBACK;
            case SHADOW -> Purpose.RULES_SHADOW;
            case COMPARE -> Purpose.RULES_COMPARISON;
        };
        return awaitExisting(primaryResults.get(new PrimaryKey(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                context.mode(), purpose, new EngineIdentity(engine))
        ));
    }

    public Optional<FraudScoreResult> reusableMlForDiagnostic(
            ScoringContext context,
            MlFraudScoringEngine engine
    ) {
        if (context == null || engine == null || !matches(
                context.transaction(), context.featureSnapshot(), context.sourceLineage(), context.runId())) {
            return Optional.empty();
        }
        Purpose purpose = switch (context.mode()) {
            case RULE_BASED -> Purpose.ML_BASELINE_EVALUATION;
            case ML -> Purpose.ML_PRIMARY;
            case SHADOW -> Purpose.ML_SHADOW;
            case COMPARE -> Purpose.ML_COMPARISON;
        };
        return awaitExisting(primaryResults.get(new PrimaryKey(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                context.mode(), purpose, new EngineIdentity(engine))
        ));
    }

    public FraudSignalEvaluation evaluateDiagnosticRules(ScoringContext context, RuleBasedSignalEngine engine) {
        requireContext(context);
        Objects.requireNonNull(engine, "rules diagnostic engine is required");
        DiagnosticKey key = new DiagnosticKey(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID, context.mode(), new EngineIdentity(engine));
        return evaluateOnce(diagnosticResults, key, () -> engine.evaluateWithoutReuse(context),
                MAX_DIAGNOSTIC_INVOCATIONS, "SCORING_RESULT_REUSE_DIAGNOSTIC_CAPACITY_EXCEEDED");
    }

    public FraudSignalEvaluation evaluateDiagnosticMl(ScoringContext context, PythonMlSignalEngine engine) {
        requireContext(context);
        Objects.requireNonNull(engine, "ML diagnostic engine is required");
        DiagnosticKey key = new DiagnosticKey(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, context.mode(), new EngineIdentity(engine));
        return evaluateOnce(diagnosticResults, key, () -> engine.evaluateWithoutReuse(context),
                MAX_DIAGNOSTIC_INVOCATIONS, "SCORING_RESULT_REUSE_DIAGNOSTIC_CAPACITY_EXCEEDED");
    }

    public boolean isBoundTo(
            TransactionEnrichedEvent candidateEvent,
            Map<String, Object> candidateFeatureSnapshot,
            SourceLineage candidateSourceLineage,
            String candidateRunId
    ) {
        return matches(candidateEvent, candidateFeatureSnapshot, candidateSourceLineage, candidateRunId);
    }

    public Instant inputAvailableAt() {
        return inputAvailableAt;
    }

    public Instant now() {
        return clock.instant();
    }

    @Override
    public String toString() {
        return "OccurrenceScoringResultReuse[redacted]";
    }

    private void requireRequest(FraudScoringRequest request) {
        Objects.requireNonNull(request, "request is required");
        if (request.occurrenceResults() != this
                || !matches(request.event(), request.featureSnapshot(), request.sourceLineage(), request.runId())) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_BINDING_MISMATCH");
        }
    }

    private void requireContext(ScoringContext context) {
        Objects.requireNonNull(context, "context is required");
        if (context.occurrenceResults() != this
                || !matches(context.transaction(), context.featureSnapshot(), context.sourceLineage(), context.runId())) {
            throw new IllegalArgumentException("SCORING_RESULT_REUSE_BINDING_MISMATCH");
        }
    }

    private FraudScoreResult evaluatePrimaryOnce(PrimaryKey key, Supplier<FraudScoreResult> invocation, String capacityError) {
        return evaluateOnce(primaryResults, key, () -> {
            Instant startedAt = clock.instant();
            long startedTick = ticker.readNanos();
            try {
                return invocation.get();
            } finally {
                long elapsedNanos = Math.max(0L, ticker.readNanos() - startedTick);
                primaryEvaluationTimes.put(key, new EvaluationTimes(startedAt, startedAt.plusNanos(elapsedNanos)));
            }
        }, MAX_PRIMARY_INVOCATIONS, capacityError);
    }

    private PrivateBaselineEvaluationRecord.EngineEvaluation snapshot(
            PrimaryKey key,
            CompletableFuture<FraudScoreResult> future,
            String inputCommitment
    ) {
        EvaluationTimes times = primaryEvaluationTimes.get(key);
        if (times == null) {
            throw new IllegalStateException("SCORING_BASELINE_EVALUATION_TIME_MISSING");
        }
        Object engine = key.engine().engine;
        String implementation = engine.getClass().getName();
        FraudEngineType type = FraudEngineIdentityContract.expectedTypeFor(key.engineId()).orElseThrow();
        try {
            FraudScoreResult value = await(future);
            if (!isUsableEvaluation(key.engineId(), value)) {
                return new PrivateBaselineEvaluationRecord.EngineEvaluation(key.engineId(), type, key.mode(), key.purpose(),
                        implementation, inputCommitment, PrivateBaselineEvaluationRecord.EvaluationStatus.UNAVAILABLE,
                        times.startedAt(), times.completedAt(), null);
            }
            return new PrivateBaselineEvaluationRecord.EngineEvaluation(key.engineId(), type, key.mode(), key.purpose(),
                    implementation, inputCommitment, PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED,
                    times.startedAt(), times.completedAt(), PrivateBaselineEvaluationRecord.BaselineOutput.from(value));
        } catch (RuntimeException failed) {
            return new PrivateBaselineEvaluationRecord.EngineEvaluation(key.engineId(), type, key.mode(), key.purpose(),
                    implementation, inputCommitment, PrivateBaselineEvaluationRecord.EvaluationStatus.FAILED,
                    times.startedAt(), times.completedAt(), null);
        }
    }

    private static PrivateBaselineEvaluationRecord.EngineEvaluation notExecuted(String engineId, ScoringMode mode,
                                                                                String inputCommitment) {
        FraudEngineType type = FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow();
        return new PrivateBaselineEvaluationRecord.EngineEvaluation(engineId, type, mode, null, null, inputCommitment,
                PrivateBaselineEvaluationRecord.EvaluationStatus.NOT_EXECUTED, null, null, null);
    }

    private static boolean isUsableEvaluation(String engineId, FraudScoreResult result) {
        if (!FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID.equals(engineId)) {
            return true;
        }
        if (!"ML".equals(result.scoringStrategy()) || result.fraudScore() == null || result.riskLevel() == null
                || Boolean.FALSE.equals(result.explanationMetadata().get("modelAvailable"))) {
            return false;
        }
        Object diagnosticsValue = result.explanationMetadata().get("mlDiagnostics");
        return !(diagnosticsValue instanceof Map<?, ?> diagnostics && Boolean.TRUE.equals(diagnostics.get("fallbackUsed")));
    }

    private void requireInitialVerifiedOccurrence(TransactionScoredEvent scoredEvent) {
        if (!SourceOccurrenceRunId.isInitial(runId) || sourceLineage.state() != SourceLineage.State.VERIFIED
                || scoredEvent == null || !Objects.equals(event.transactionId(), scoredEvent.transactionId())
                || !Objects.equals(event.correlationId(), scoredEvent.correlationId())
                || !Objects.equals(featureSnapshot, scoredEvent.featureSnapshot())) {
            throw new IllegalArgumentException("SCORING_BASELINE_OCCURRENCE_BINDING_REQUIRED");
        }
    }

    private boolean matches(
            TransactionEnrichedEvent candidateEvent,
            Map<String, Object> candidateFeatureSnapshot,
            SourceLineage candidateSourceLineage,
            String candidateRunId
    ) {
        if (candidateEvent != event || candidateFeatureSnapshot == null || candidateSourceLineage == null
                || !Objects.equals(runId, candidateRunId)) {
            return false;
        }
        Map<String, Object> normalized;
        try {
            normalized = FeatureSnapshotWireValueNormalizer.normalize(candidateFeatureSnapshot);
        } catch (IllegalArgumentException invalidSnapshot) {
            return false;
        }
        SourceLineage narrowed = candidateSourceLineage.forEnriched(candidateEvent, normalized);
        if (candidateSourceLineage.state() == SourceLineage.State.VERIFIED
                && narrowed.state() != SourceLineage.State.VERIFIED) {
            return false;
        }
        return Objects.equals(featureSnapshot, normalized) && sameLineage(sourceLineage, narrowed);
    }

    private boolean sameLineage(SourceLineage left, SourceLineage right) {
        return left == right || left != null && right != null
                && left.state() == right.state()
                && Objects.equals(left.receiptId(), right.receiptId())
                && Objects.equals(left.source(), right.source())
                && Objects.equals(left.eventCommitment(), right.eventCommitment());
    }

    private static boolean isRulesPurpose(ScoringMode mode, Purpose purpose) {
        return purpose != null && purpose == switch (mode) {
            case RULE_BASED -> Purpose.RULES_PRIMARY;
            case ML -> Purpose.RULES_FALLBACK;
            case SHADOW -> Purpose.RULES_SHADOW;
            case COMPARE -> Purpose.RULES_COMPARISON;
        };
    }

    private static boolean isMlPurpose(ScoringMode mode, Purpose purpose) {
        return purpose != null && switch (mode) {
            case RULE_BASED -> purpose == Purpose.ML_BASELINE_EVALUATION;
            case ML -> purpose == Purpose.ML_PRIMARY;
            case SHADOW -> purpose == Purpose.ML_SHADOW;
            case COMPARE -> purpose == Purpose.ML_COMPARISON;
        };
    }

    private static <K, V> V evaluateOnce(
            ConcurrentHashMap<K, CompletableFuture<V>> outcomes,
            K key,
            Supplier<V> invocation,
            int capacity,
            String capacityError
    ) {
        CompletableFuture<V> created = new CompletableFuture<>();
        CompletableFuture<V> existing;
        boolean owner = false;
        synchronized (outcomes) {
            existing = outcomes.get(key);
            if (existing == null) {
                if (outcomes.size() >= capacity) {
                    throw new IllegalStateException(capacityError);
                }
                outcomes.put(key, created);
                existing = created;
                owner = true;
            }
        }
        if (owner) {
            try {
                V value = invocation.get();
                if (Thread.currentThread().isInterrupted()) {
                    throw new CancellationException("SCORING_RESULT_REUSE_LATE_RESULT_DISCARDED");
                }
                created.complete(value);
            } catch (RuntimeException | Error failure) {
                created.completeExceptionally(failure);
            }
        }
        return await(existing);
    }

    private static <K> Optional<FraudScoreResult> awaitExisting(CompletableFuture<FraudScoreResult> future) {
        return future == null ? Optional.empty() : Optional.ofNullable(await(future));
    }

    private static <T> T await(CompletableFuture<T> future) {
        try {
            return future.join();
        } catch (CompletionException failure) {
            Throwable cause = failure.getCause();
            if (cause instanceof RuntimeException runtimeException) {
                throw runtimeException;
            }
            if (cause instanceof Error error) {
                throw error;
            }
            throw new IllegalStateException("SCORING_RESULT_REUSE_INVOCATION_FAILED", cause);
        }
    }

    private record PrimaryKey(String engineId, ScoringMode mode, Purpose purpose, EngineIdentity engine) {
    }

    private record DiagnosticKey(String engineId, ScoringMode mode, EngineIdentity adapter) {
    }

    private record EvaluationTimes(Instant startedAt, Instant completedAt) {
        private EvaluationTimes {
            Objects.requireNonNull(startedAt);
            Objects.requireNonNull(completedAt);
            if (completedAt.isBefore(startedAt)) {
                throw new IllegalArgumentException("SCORING_BASELINE_EVALUATION_TIME_INVALID");
            }
        }
    }

    private static final class EngineIdentity {
        private final Object engine;

        private EngineIdentity(Object engine) {
            this.engine = engine;
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof EngineIdentity candidate && candidate.engine == engine;
        }

        @Override
        public int hashCode() {
            return System.identityHashCode(engine);
        }
    }
}
