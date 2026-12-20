package com.frauddetection.enricher.graph;

import java.time.DateTimeException;
import java.time.Instant;
import java.util.Objects;

/** Opaque Graph diagnostic grant reference. No production issuer is registered in this phase. */
public final class GraphPrivateReadGrant {
    static final String PURPOSE = "GRAPH_PRIVATE_DIAGNOSTIC_READ";
    static final String AUDIENCE = "graph-diagnostics-private";
    private static final int OWNER_GRANT_POLICY_VERSION = 1;

    private final String principal;
    private final String purpose;
    private final String audience;
    private final GraphIdentityScope scope;
    private final int policyVersion;
    private final Instant expiresAt;
    private final boolean testOnly;
    private final GraphEvidenceAdmission.AdmittedRelation ownerAdmission;

    private GraphPrivateReadGrant(String principal, GraphIdentityScope scope, int policyVersion,
                                  Instant expiresAt, boolean testOnly,
                                  GraphEvidenceAdmission.AdmittedRelation ownerAdmission) {
        if (principal == null || principal.isBlank() || principal.length() > 128
                || principal.chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("GRAPH_READ_GRANT_INVALID");
        }
        this.principal = principal;
        this.scope = Objects.requireNonNull(scope, "GRAPH_SCOPE_REQUIRED");
        GraphValidation.version(policyVersion);
        GraphValidation.millisecondInstant(expiresAt);
        if (!testOnly || ownerAdmission != null
                && (!principal.equals(ownerAdmission.requestingPrincipal())
                || !scope.equals(ownerAdmission.edge().evidence().scope())
                || expiresAt.isAfter(ownerAdmission.validUntil()))) {
            throw new IllegalArgumentException("GRAPH_READ_GRANT_INVALID");
        }
        this.policyVersion = policyVersion;
        this.expiresAt = expiresAt;
        this.purpose = PURPOSE;
        this.audience = AUDIENCE;
        this.testOnly = true;
        this.ownerAdmission = ownerAdmission;
    }

    static GraphPrivateReadGrant testOnly(String principal, GraphIdentityScope scope, int policyVersion,
                                          Instant expiresAt) {
        return new GraphPrivateReadGrant(principal, scope, policyVersion, expiresAt, true, null);
    }

    static GraphPrivateReadGrant ownerAdmitted(GraphEvidenceAdmission.AdmittedRelation admission) {
        Objects.requireNonNull(admission, "GRAPH_OWNER_ADMISSION_REQUIRED");
        GraphEvidenceRef evidence = admission.edge().evidence();
        return new GraphPrivateReadGrant(admission.requestingPrincipal(), evidence.scope(),
                OWNER_GRANT_POLICY_VERSION, admission.validUntil(), true, admission);
    }

    boolean matches(String requestingPrincipal, GraphIdentityScope requestedScope, Instant now) {
        return testOnly && PURPOSE.equals(purpose) && AUDIENCE.equals(audience)
                && principal.equals(requestingPrincipal) && scope.equals(requestedScope)
                && expiresAt.isAfter(now);
    }

    boolean matchesOccurrence(GraphOccurrenceRef requestedRoot) {
        return ownerAdmission == null || ownerAdmission.edge().evidence().occurrence().equals(requestedRoot);
    }

    boolean allowsWindow(Instant fromInclusive, Instant untilExclusive) {
        if (ownerAdmission == null) { return true; }
        GraphEvidenceRef evidence = ownerAdmission.edge().evidence();
        if (fromInclusive == null || untilExclusive == null || !fromInclusive.isBefore(untilExclusive)
                || fromInclusive.isBefore(evidence.coverageFrom())) {
            return false;
        }
        try {
            return !untilExclusive.isAfter(evidence.asOf().plusMillis(1));
        } catch (DateTimeException overflow) {
            return false;
        }
    }

    boolean ownerAdmitted() { return ownerAdmission != null; }
    boolean issuedBy(GraphEvidenceAdmission admission) {
        return ownerAdmission != null && ownerAdmission.issuedBy(admission);
    }
    GraphEvidenceAdmission.AdmittedRelation ownerAdmission() { return ownerAdmission; }
    String purpose() { return purpose; }

    int policyVersion() { return policyVersion; }
    Instant expiresAt() { return expiresAt; }

    @Override public String toString() { return "GraphPrivateReadGrant[redacted]"; }
}
