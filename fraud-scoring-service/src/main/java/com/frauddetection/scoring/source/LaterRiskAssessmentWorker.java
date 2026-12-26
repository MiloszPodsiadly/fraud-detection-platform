package com.frauddetection.scoring.source;

import com.frauddetection.common.events.source.LaterRiskAssessment;
import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecord;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecordCodec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Clock;
import java.util.Objects;

/** Durable post-publication assessment consumer; the supplied runner must use the authorized P07 runtime. */
public final class LaterRiskAssessmentWorker {
    private static final Logger log = LoggerFactory.getLogger(LaterRiskAssessmentWorker.class);
    private final MongoSourceOccurrenceStore store;
    private final LaterRiskAssessmentRunner runner;
    private final Clock clock;

    public LaterRiskAssessmentWorker(MongoSourceOccurrenceStore store, LaterRiskAssessmentRunner runner, Clock clock) {
        this.store = Objects.requireNonNull(store);
        this.runner = Objects.requireNonNull(runner);
        this.clock = Objects.requireNonNull(clock);
    }

    /** Claims only exact PUBLISHED initial rows and makes at most one bounded pass per recovery tick. */
    public int recoverPending(int limit) {
        int completed = 0;
        store.expireLaterRiskAssessments(limit);
        for (String id : store.pendingLaterRiskAssessments(limit)) {
            MongoSourceOccurrenceStore.LaterAssessmentClaim claim = store.claimLaterRiskAssessment(id);
            if (claim == null) { continue; }
            try {
                PrivateBaselineEvaluationRecord baseline = PrivateBaselineEvaluationRecordCodec.decode(
                        new com.frauddetection.common.events.source.SourceBaselineEvaluationAccess.Snapshot(
                                PrivateBaselineEvaluationRecordCodec.commitment(claim.baselinePayload()), claim.baselinePayload()),
                        claim.input(), claim.authorization(), claim.event());
                Result result = runner.evaluate(claim, baseline);
                if (result == null) {
                    store.retryLaterRiskAssessment(id, claim.leaseId(), "ASSESSMENT_RUNTIME_UNAVAILABLE");
                    continue;
                }
                switch (result.status()) {
                    case RETRYABLE -> store.retryLaterRiskAssessment(id, claim.leaseId(), result.safeCode());
                    case DENIED -> store.terminalizeLaterRiskAssessment(id, claim.leaseId(),
                            MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.DENIED);
                    case CONFLICT -> store.terminalizeLaterRiskAssessment(id, claim.leaseId(),
                            MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.CONFLICT);
                    case EXPIRED -> store.terminalizeLaterRiskAssessment(id, claim.leaseId(),
                            MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.EXPIRED);
                    case FINAL -> {
                        LaterRiskAssessment assessment = result.assessment();
                        if (!claim.deadline().isAfter(clock.instant()) || assessment == null
                                || assessment.assessedAt().isAfter(clock.instant())) {
                            store.terminalizeLaterRiskAssessment(id, claim.leaseId(),
                                    MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.EXPIRED);
                            continue;
                        }
                        var written = store.recordLaterRiskAssessment(claim, assessment);
                        switch (written.status()) {
                            case STORED, REPLAY -> completed++;
                            case UNAVAILABLE -> store.retryLaterRiskAssessment(id, claim.leaseId(), "ASSESSMENT_EXECUTION_FAILED");
                            case DENIED -> store.terminalizeLaterRiskAssessment(id, claim.leaseId(), written.status());
                            case CONFLICT -> store.terminalizeLaterRiskAssessment(id, claim.leaseId(), written.status());
                            case EXPIRED -> store.terminalizeLaterRiskAssessment(id, claim.leaseId(), written.status());
                        }
                    }
                }
            } catch (IllegalArgumentException invalidDurableInput) {
                store.terminalizeLaterRiskAssessment(id, claim.leaseId(),
                        MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.CONFLICT);
            } catch (RuntimeException unavailable) {
                try { store.retryLaterRiskAssessment(id, claim.leaseId(), "ASSESSMENT_RUNTIME_UNAVAILABLE"); }
                catch (RuntimeException unresolved) { log.warn("Later risk assessment remains unresolved."); }
            }
        }
        return completed;
    }

    public interface LaterRiskAssessmentRunner {
        Result evaluate(MongoSourceOccurrenceStore.LaterAssessmentClaim claim, PrivateBaselineEvaluationRecord baseline);
    }

    public enum Status { FINAL, RETRYABLE, DENIED, CONFLICT, EXPIRED }

    public record Result(Status status, LaterRiskAssessment assessment, String safeCode) {
        public Result {
            Objects.requireNonNull(status);
            if ((status == Status.FINAL) != (assessment != null)
                    || (status == Status.RETRYABLE) != (safeCode != null)
                    || safeCode != null && !java.util.Set.of("ASSESSMENT_RUNTIME_UNAVAILABLE", "ASSESSMENT_EVIDENCE_PENDING",
                            "ASSESSMENT_EXECUTION_FAILED").contains(safeCode)) {
                throw new IllegalArgumentException("LATER_RISK_WORKER_RESULT_INVALID");
            }
        }

        public static Result finalAssessment(LaterRiskAssessment assessment) {
            return new Result(Status.FINAL, Objects.requireNonNull(assessment), null);
        }
        public static Result retryable(String safeCode) { return new Result(Status.RETRYABLE, null, safeCode); }
        public static Result terminal(Status status) {
            if (status == Status.FINAL || status == Status.RETRYABLE) { throw new IllegalArgumentException("LATER_RISK_TERMINAL_STATUS_INVALID"); }
            return new Result(status, null, null);
        }
    }
}
