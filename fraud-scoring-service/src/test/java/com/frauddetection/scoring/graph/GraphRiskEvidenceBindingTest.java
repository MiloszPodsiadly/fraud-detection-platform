package com.frauddetection.scoring.graph;

import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.context.ScoringContext;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.assertThat;

class GraphRiskEvidenceBindingTest {
    private static final Instant PRIOR = Instant.parse("2026-10-01T10:00:00Z");
    private static final Instant ROOT = Instant.parse("2026-10-02T10:00:00Z");
    private static final Instant READ_AT = Instant.parse("2026-10-03T10:00:00Z");

    @Test
    void boundPositiveRequiresVerifiedSourceLineageAndAWellFormedExactOccurrence() {
        ScoringContext context = context();
        GraphRiskEvidenceRead.WitnessDescription witness = new GraphRiskEvidenceRead.WitnessDescription(
                ROOT, PRIOR, ROOT.plusSeconds(1), READ_AT, "a".repeat(64));
        String validOccurrence = String.join("\u001f", "a".repeat(64), "b".repeat(64), "c".repeat(64),
                "d".repeat(64), "1", "e".repeat(64), "2026-10-02T10:00:00Z");

        assertThatThrownBy(() -> GraphRiskEvidenceRead.verifiedPositive(witness, context, validOccurrence))
                .hasMessage("GRAPH_EVIDENCE_BINDING_SOURCE_INVALID");
        for (String malformed : new String[]{"", " ", "too-short", "a".repeat(513),
                "a".repeat(64) + "\u001fmissing-fields"}) {
            assertThatThrownBy(() -> GraphRiskEvidenceRead.verifiedPositive(witness, context, malformed))
                    .hasMessage("GRAPH_EXACT_OCCURRENCE_INVALID");
        }
    }

    @Test
    void boundPositiveRequiresAnOpaqueCanonicalWitnessCommitment() {
        GraphRiskEvidenceRead.WitnessDescription missing = new GraphRiskEvidenceRead.WitnessDescription(
                ROOT, PRIOR, ROOT.plusSeconds(1), READ_AT);
        var binding = new GraphRiskEvidenceRead.Binding("b".repeat(64), "c".repeat(64));

        assertThatThrownBy(() -> new GraphRiskEvidenceRead(GraphRiskEvidenceRead.Status.VERIFIED_POSITIVE,
                GraphRiskEvidenceRead.Reason.PRIOR_ASSOCIATION_OBSERVED, List.of(missing), binding))
                .hasMessage("GRAPH_WITNESS_COMMITMENT_REQUIRED");
        assertThatThrownBy(() -> new GraphRiskEvidenceRead.WitnessDescription(
                ROOT, PRIOR, ROOT.plusSeconds(1), READ_AT, "not-a-digest"))
                .hasMessage("GRAPH_WITNESS_COMMITMENT_INVALID");
    }

    @Test
    void freshComparisonKeepsStableIdentityAndImmutableTimesButAllowsEqualOrLaterReadTime() {
        GraphRiskEvidenceRead previous = bound(witness(READ_AT, "d".repeat(64)));
        GraphRiskEvidenceRead sameTime = bound(witness(READ_AT, "d".repeat(64)));
        GraphRiskEvidenceRead laterTime = bound(witness(READ_AT.plusMillis(1), "d".repeat(64)));
        GraphRiskEvidenceRead earlierTime = bound(witness(READ_AT.minusMillis(1), "d".repeat(64)));
        GraphRiskEvidenceRead changedRootTime = bound(new GraphRiskEvidenceRead.WitnessDescription(
                ROOT.plusSeconds(1), PRIOR, ROOT.plusSeconds(1), READ_AT, "d".repeat(64)));
        GraphRiskEvidenceRead changedPrior = bound(new GraphRiskEvidenceRead.WitnessDescription(
                ROOT, PRIOR.minusSeconds(1), ROOT.plusSeconds(1), READ_AT, "d".repeat(64)));
        GraphRiskEvidenceRead changedAdmission = bound(new GraphRiskEvidenceRead.WitnessDescription(
                ROOT, PRIOR, ROOT.plusSeconds(2), READ_AT, "d".repeat(64)));
        GraphRiskEvidenceRead changedIdentity = bound(witness(READ_AT, "e".repeat(64)));

        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(sameTime)).isTrue();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(laterTime)).isTrue();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(earlierTime)).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(changedRootTime)).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(changedPrior)).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(changedAdmission)).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(changedIdentity)).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(bound(witness(READ_AT, "d".repeat(64)),
                "f".repeat(64)))).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(bound(witness(READ_AT, "d".repeat(64)),
                "b".repeat(64), "e".repeat(64)))).isFalse();
    }

    @Test
    void corroboratedRiskRequiresMatureIndependentOutcomeForTheExactPriorWitnessBeforeTheRoot() {
        String priorCommitment = "f".repeat(64);
        String witnessCommitment = "d".repeat(64);
        GraphRiskEvidenceRead.WitnessDescription witness = new GraphRiskEvidenceRead.WitnessDescription(
                ROOT, PRIOR, ROOT.plusSeconds(1), READ_AT, witnessCommitment, priorCommitment);
        GraphRiskEvidenceRead.Corroboration corroboration = corroboration(priorCommitment,
                PRIOR.plusSeconds(60), ROOT.minusSeconds(1));
        var binding = new GraphRiskEvidenceRead.Binding("b".repeat(64), "c".repeat(64));

        GraphRiskEvidenceRead result = new GraphRiskEvidenceRead(
                GraphRiskEvidenceRead.Status.VERIFIED_CORROBORATED_RISK_PATTERN,
                GraphRiskEvidenceRead.Reason.INDEPENDENTLY_CORROBORATED_PRIOR_RISK_PATTERN,
                List.of(witness), binding, corroboration);
        assertThat(result.positive()).isTrue();
        assertThat(result.correlationGroupCommitment()).isEqualTo(witnessCommitment);
        assertThat(result.toString()).doesNotContain(priorCommitment, corroboration.outcomeEvidenceCommitment(),
                corroboration.independentAuthorityReference());

        assertThatThrownBy(() -> new GraphRiskEvidenceRead(
                GraphRiskEvidenceRead.Status.VERIFIED_CORROBORATED_RISK_PATTERN,
                GraphRiskEvidenceRead.Reason.INDEPENDENTLY_CORROBORATED_PRIOR_RISK_PATTERN,
                List.of(witness), binding, corroboration("e".repeat(64), ROOT.minusSeconds(1), READ_AT.minusSeconds(1))))
                .hasMessage("GRAPH_CORROBORATION_BINDING_REQUIRED");
        assertThatThrownBy(() -> new GraphRiskEvidenceRead(
                GraphRiskEvidenceRead.Status.VERIFIED_CORROBORATED_RISK_PATTERN,
                GraphRiskEvidenceRead.Reason.INDEPENDENTLY_CORROBORATED_PRIOR_RISK_PATTERN,
                List.of(witness), binding, corroboration(priorCommitment, ROOT.plusMillis(1), ROOT.plusSeconds(1))))
                .hasMessage("GRAPH_CORROBORATION_BINDING_REQUIRED");
        assertThatThrownBy(() -> new GraphRiskEvidenceRead(
                GraphRiskEvidenceRead.Status.VERIFIED_CORROBORATED_RISK_PATTERN,
                GraphRiskEvidenceRead.Reason.INDEPENDENTLY_CORROBORATED_PRIOR_RISK_PATTERN,
                List.of(witness), null, corroboration))
                .hasMessage("GRAPH_CORROBORATION_BINDING_REQUIRED");
    }

    @Test
    void freshCorroboratedReadMustPreserveOutcomeAuthorityAndNonRegressingReadTime() {
        String priorCommitment = "f".repeat(64);
        GraphRiskEvidenceRead.Corroboration corroboration = corroboration(priorCommitment,
                PRIOR.plusSeconds(60), ROOT.minusSeconds(1));
        GraphRiskEvidenceRead previous = corroborated(witness(READ_AT, "d".repeat(64), priorCommitment),
                corroboration);
        GraphRiskEvidenceRead later = corroborated(witness(READ_AT.plusMillis(1), "d".repeat(64), priorCommitment),
                corroboration);
        GraphRiskEvidenceRead earlier = corroborated(witness(READ_AT.minusMillis(1), "d".repeat(64), priorCommitment),
                corroboration);
        GraphRiskEvidenceRead changedOutcome = corroborated(witness(READ_AT.plusMillis(1), "d".repeat(64),
                priorCommitment), new GraphRiskEvidenceRead.Corroboration(priorCommitment, "b".repeat(64),
                corroboration.independentAuthorityReference(), GraphRiskEvidenceRead.Outcome.CONFIRMED_FRAUD,
                corroboration.outcomeMatureAt(), corroboration.outcomeAvailableAt(), corroboration.validUntil()));
        GraphRiskEvidenceRead changedAuthority = corroborated(witness(READ_AT.plusMillis(1), "d".repeat(64),
                priorCommitment), new GraphRiskEvidenceRead.Corroboration(priorCommitment,
                corroboration.outcomeEvidenceCommitment(), "other-outcome-owner-v1",
                GraphRiskEvidenceRead.Outcome.CONFIRMED_FRAUD, corroboration.outcomeMatureAt(),
                corroboration.outcomeAvailableAt(), corroboration.validUntil()));

        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(later)).isTrue();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(earlier)).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(changedOutcome)).isFalse();
        assertThat(previous.sameBoundWitnessAtNonRegressingReadTime(changedAuthority)).isFalse();
        assertThatThrownBy(() -> corroborated(witness(READ_AT.plusSeconds(1), "d".repeat(64), priorCommitment),
                new GraphRiskEvidenceRead.Corroboration(priorCommitment,
                        corroboration.outcomeEvidenceCommitment(), corroboration.independentAuthorityReference(),
                        GraphRiskEvidenceRead.Outcome.CONFIRMED_FRAUD, corroboration.outcomeMatureAt(),
                        corroboration.outcomeAvailableAt(), READ_AT.plusMillis(500))))
                .hasMessage("GRAPH_CORROBORATION_BINDING_REQUIRED");
    }

    private static GraphRiskEvidenceRead bound(GraphRiskEvidenceRead.WitnessDescription witness) {
        return bound(witness, "b".repeat(64));
    }

    private static GraphRiskEvidenceRead bound(GraphRiskEvidenceRead.WitnessDescription witness,
                                                String contextCommitment) {
        return bound(witness, contextCommitment, "c".repeat(64));
    }

    private static GraphRiskEvidenceRead bound(GraphRiskEvidenceRead.WitnessDescription witness,
                                                String contextCommitment, String occurrenceCommitment) {
        return new GraphRiskEvidenceRead(GraphRiskEvidenceRead.Status.VERIFIED_POSITIVE,
                GraphRiskEvidenceRead.Reason.PRIOR_ASSOCIATION_OBSERVED, List.of(witness),
                new GraphRiskEvidenceRead.Binding(contextCommitment, occurrenceCommitment));
    }

    private static GraphRiskEvidenceRead.WitnessDescription witness(Instant diagnosticReadAt,
                                                                     String stableCommitment) {
        return new GraphRiskEvidenceRead.WitnessDescription(ROOT, PRIOR, ROOT.plusSeconds(1),
                diagnosticReadAt, stableCommitment);
    }

    private static GraphRiskEvidenceRead.WitnessDescription witness(Instant diagnosticReadAt,
                                                                     String stableCommitment,
                                                                     String priorCommitment) {
        return new GraphRiskEvidenceRead.WitnessDescription(ROOT, PRIOR, ROOT.plusSeconds(1),
                diagnosticReadAt, stableCommitment, priorCommitment);
    }

    private static GraphRiskEvidenceRead corroborated(GraphRiskEvidenceRead.WitnessDescription witness,
                                                       GraphRiskEvidenceRead.Corroboration corroboration) {
        return new GraphRiskEvidenceRead(GraphRiskEvidenceRead.Status.VERIFIED_CORROBORATED_RISK_PATTERN,
                GraphRiskEvidenceRead.Reason.INDEPENDENTLY_CORROBORATED_PRIOR_RISK_PATTERN, List.of(witness),
                new GraphRiskEvidenceRead.Binding("b".repeat(64), "c".repeat(64)), corroboration);
    }

    private static GraphRiskEvidenceRead.Corroboration corroboration(String priorCommitment,
                                                                       Instant matureAt, Instant availableAt) {
        return new GraphRiskEvidenceRead.Corroboration(priorCommitment, "a".repeat(64), "local-outcome-owner-v1",
                GraphRiskEvidenceRead.Outcome.CONFIRMED_FRAUD, matureAt, availableAt,
                Instant.parse("2026-10-04T10:00:00Z"));
    }

    private static ScoringContext context() {
        var transaction = TransactionFixtures.enrichedTransaction().build();
        return new ScoringContext(transaction, Map.of(), ScoringMode.RULE_BASED,
                transaction.correlationId(), READ_AT);
    }
}
