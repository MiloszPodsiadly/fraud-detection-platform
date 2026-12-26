package com.frauddetection.scoring.source;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class LaterRiskAssessmentWorkerTest {
    @Test
    void quarantinesCorruptPersistedBaselineWithoutCallingAssessmentRunner() {
        MongoSourceOccurrenceStore store = mock(MongoSourceOccurrenceStore.class);
        MongoSourceOccurrenceStore.LaterAssessmentClaim claim = mock(MongoSourceOccurrenceStore.LaterAssessmentClaim.class);
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        TransactionScoredEvent event = TransactionFixtures.scoredTransaction()
                .withFeatureSnapshot(input.featureSnapshot()).build();
        SourceLineage authorization = mock(SourceLineage.class);
        when(store.pendingLaterRiskAssessments(25)).thenReturn(List.of("occurrence"));
        when(store.claimLaterRiskAssessment("occurrence")).thenReturn(claim);
        when(claim.occurrenceId()).thenReturn("occurrence");
        when(claim.leaseId()).thenReturn("lease");
        when(claim.input()).thenReturn(input);
        when(claim.authorization()).thenReturn(authorization);
        when(claim.event()).thenReturn(event);
        when(claim.baselinePayload()).thenReturn("{}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        LaterRiskAssessmentWorker.LaterRiskAssessmentRunner runner = mock(LaterRiskAssessmentWorker.LaterRiskAssessmentRunner.class);

        LaterRiskAssessmentWorker worker = new LaterRiskAssessmentWorker(store, runner, Clock.systemUTC());
        worker.recoverPending(25);

        verify(store).expireLaterRiskAssessments(25);
        verify(store).terminalizeLaterRiskAssessment("occurrence", "lease",
                MongoSourceOccurrenceStore.LaterAssessmentWriteStatus.CONFLICT);
        verify(runner, never()).evaluate(claim, null);
    }
}
