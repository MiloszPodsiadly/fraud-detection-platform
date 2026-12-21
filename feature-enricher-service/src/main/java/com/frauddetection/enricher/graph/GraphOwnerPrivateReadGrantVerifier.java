package com.frauddetection.enricher.graph;

import java.time.Instant;
import java.util.Objects;

/** Verifies read policy for an opaque grant derived from owner-admitted evidence. */
final class GraphOwnerPrivateReadGrantVerifier implements GraphPrivateReadGrantVerifier {
    private final GraphEvidenceAdmission admission;
    private final GraphPolicyAuthorizer readPolicy;
    private final GraphQueryLimits limits;

    GraphOwnerPrivateReadGrantVerifier(GraphEvidenceAdmission admission, GraphPolicyAuthorizer readPolicy,
                                       GraphQueryLimits limits) {
        this.admission = Objects.requireNonNull(admission, "GRAPH_ADMISSION_REQUIRED");
        this.readPolicy = Objects.requireNonNull(readPolicy, "GRAPH_READ_POLICY_REQUIRED");
        this.limits = Objects.requireNonNull(limits, "GRAPH_QUERY_LIMITS_REQUIRED");
    }

    @Override
    public GraphPolicyDecision verify(GraphPrivateReadGrant grant, String requestingPrincipal,
                                      GraphIdentityScope exactScope, Instant now) {
        if (grant == null || requestingPrincipal == null || exactScope == null || now == null
                || !grant.ownerAdmitted() || !grant.issuedBy(admission)
                || !grant.matches(requestingPrincipal, exactScope, now)) {
            return GraphPolicyDecision.DENIED;
        }
        try {
            Instant deadline = now.plus(limits.maxQueryTime());
            return readPolicy.authorize(requestingPrincipal, grant.purpose(), exactScope,
                    deadline, now);
        } catch (RuntimeException unavailable) {
            return GraphPolicyDecision.UNAVAILABLE;
        }
    }
}
