package com.frauddetection.alert.security.config;

import com.frauddetection.alert.security.authorization.AnalystAuthority;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

class AuthorizationRulesCoverageTest extends AbstractSecurityRouteBoundaryWebMvcTest {

    private static final Map<String, String> BROAD_ROUTE_MATCHER_ALLOWLIST = Map.of(
            "PublicTechnicalAuthorizationRules:\"/actuator/health/**\"",
            "Health subpaths are public for platform health probes only.",
            "PublicTechnicalAuthorizationRules:\"/assets/**\"",
            "Static SPA asset subtree is public read-only content.",
            "PublicTechnicalAuthorizationRules:\"/static/**\"",
            "Static SPA fallback asset subtree is public read-only content.",
            "SessionAuthorizationRules:\"/oauth2/**\"",
            "OAuth framework bootstrap routes are public GET-only and not business APIs.",
            "SessionAuthorizationRules:\"/login/oauth2/**\"",
            "OAuth framework callback routes are public GET-only and not business APIs."
    );

    @Test
    void fraudCaseRoutesRequireExplicitFraudCaseAuthority() throws Exception {
        expectSecurityLayerDoesNotReject(get("/api/v1/fraud-cases/work-queue")
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/api/v1/fraud-cases/work-queue")
                .with(userWith(AnalystAuthority.ALERT_READ)));
        expectDenied(get("/api/v1/fraud-cases/work-queue"));
        expectDenied(get("/api/v1/fraud-cases/not-real/sibling")
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(post("/api/v1/fraud-cases/work-queue")
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)).with(csrf()));
    }

    @Test
    void alertRoutesRequireExplicitAlertAuthority() throws Exception {
        expectSecurityLayerDoesNotReject(get("/api/v1/alerts").with(userWith(AnalystAuthority.ALERT_READ)));
        expectDenied(get("/api/v1/alerts").with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/api/v1/alerts"));
        expectDenied(get("/api/v1/alerts/not-real/sibling").with(userWith(AnalystAuthority.ALERT_READ)));
        expectDenied(post("/api/v1/alerts").with(userWith(AnalystAuthority.ALERT_READ)).with(csrf()));
    }

    @Test
    void transactionRoutesRequireExplicitTransactionAuthority() throws Exception {
        expectSecurityLayerDoesNotReject(get("/api/v1/transactions/scored")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectSecurityLayerDoesNotReject(get("/api/v1/transactions/scored/txn-1")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectSecurityLayerDoesNotReject(get("/api/v1/transactions/scored/txn-1/engine-intelligence")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectSecurityLayerDoesNotReject(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                .with(userWith(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_READ)));
        expectSecurityLayerDoesNotReject(post("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                .with(userWith(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_WRITE)).with(csrf()));
        expectDenied(get("/api/v1/transactions/scored").with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/api/v1/transactions/scored/txn-1").with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/api/v1/transactions/scored/txn-1/engine-intelligence")
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectDenied(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                .with(userWith(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_WRITE)));
        expectDenied(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(post("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)).with(csrf()));
        expectDenied(post("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)).with(csrf()));
        expectDenied(get("/api/v1/transactions/scored"));
        expectDenied(get("/api/v1/transactions/scored/txn-1"));
        expectDenied(get("/api/v1/transactions/scored/txn-1/engine-intelligence"));
        expectDenied(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback"));
        expectDenied(post("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback").with(csrf()));
        expectDenied(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback/not-real")
                .with(userWith(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_READ)));
        expectDenied(get("/api/v1/transactions/not-real")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectDenied(post("/api/v1/transactions/scored")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)).with(csrf()));
    }

    @Test
    void operationsAnalyticsRequireTheAuthorityOfTheirUnderlyingResource() throws Exception {
        String window = "?from=2026-01-01T00:00:00Z&to=2026-01-01T00:10:00Z&bucketSeconds=300";
        expectSecurityLayerDoesNotReject(get("/api/v1/operations/analytics/transactions" + window)
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectSecurityLayerDoesNotReject(get("/api/v1/operations/analytics/alerts" + window)
                .with(userWith(AnalystAuthority.ALERT_READ)));
        expectSecurityLayerDoesNotReject(get("/api/v1/operations/analytics/suspicious-signals" + window)
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ)));
        expectSecurityLayerDoesNotReject(get("/api/v1/operations/analytics/fraud-cases")
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)));

        expectDenied(get("/api/v1/operations/analytics/transactions" + window)
                .with(userWith(AnalystAuthority.ALERT_READ)));
        expectDenied(get("/api/v1/operations/analytics/alerts" + window)
                .with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/api/v1/operations/analytics/suspicious-signals" + window)
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectDenied(get("/api/v1/operations/analytics/fraud-cases")
                .with(userWith(AnalystAuthority.ALERT_READ)));
        expectDenied(get("/api/v1/operations/analytics/transactions" + window));
        expectDenied(post("/api/v1/operations/analytics/transactions" + window)
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)).with(csrf()));
    }

    @Test
    void suspiciousTransactionRoutesRequireExplicitSuspiciousTransactionAuthority() throws Exception {
        expectSecurityLayerDoesNotReject(get("/internal/suspicious-transactions")
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ)));
        expectSecurityLayerDoesNotReject(get("/internal/suspicious-transactions/summary")
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ)));
        expectSecurityLayerDoesNotReject(get("/internal/suspicious-transactions/suspicious-1")
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ)));
        expectSecurityLayerDoesNotReject(get("/internal/suspicious-transactions/suspicious-1/linked-alert")
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ, AnalystAuthority.ALERT_READ)));
        expectDenied(get("/internal/suspicious-transactions/suspicious-1/linked-alert")
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ)));
        expectDenied(get("/internal/suspicious-transactions/suspicious-1/linked-alert")
                .with(userWith(AnalystAuthority.ALERT_READ)));
        expectDenied(get("/internal/suspicious-transactions").with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectDenied(get("/internal/suspicious-transactions/summary")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectDenied(get("/internal/suspicious-transactions"));
        expectDenied(get("/internal/suspicious-transactions/not-real/sibling")
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ)));
        expectDenied(post("/internal/suspicious-transactions")
                .with(userWith(AnalystAuthority.SUSPICIOUS_TRANSACTION_READ)).with(csrf()));
    }

    @Test
    void governanceRoutesRequireExplicitGovernanceAuthorities() throws Exception {
        expectSecurityLayerDoesNotReject(get("/governance/advisories")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectSecurityLayerDoesNotReject(get("/api/v1/governance/promotion-review-readiness/current")
                .with(userWith(AnalystAuthority.PROMOTION_READINESS_READ)));
        expectDenied(get("/api/v1/governance/promotion-review-readiness/current")
                .with(userWith(AnalystAuthority.SHADOW_PERFORMANCE_READ)));
        expectDenied(get("/api/v1/governance/promotion-review-readiness/current"));
        expectSecurityLayerDoesNotReject(get("/api/v1/governance/model-card/current")
                .with(userWith(AnalystAuthority.MODEL_CARD_READ)));
        expectDenied(get("/api/v1/governance/model-card/current")
                .with(userWith(AnalystAuthority.PROMOTION_READINESS_READ)));
        expectDenied(get("/api/v1/governance/model-card/current"));
        expectSecurityLayerDoesNotReject(get("/api/v1/governance/model-shadow-performance")
                .with(userWith(AnalystAuthority.MODEL_SHADOW_PERFORMANCE_READ)));
        expectDenied(get("/api/v1/governance/model-shadow-performance")
                .with(userWith(AnalystAuthority.MODEL_CARD_READ)));
        expectDenied(get("/api/v1/governance/model-shadow-performance"));
        expectSecurityLayerDoesNotReject(get("/api/v1/governance/model-promotion/state")
                .with(userWith(AnalystAuthority.MODEL_PROMOTION_READ)));
        expectDenied(get("/api/v1/governance/model-promotion/state")
                .with(userWith(AnalystAuthority.MODEL_CARD_READ)));
        expectDenied(get("/api/v1/governance/model-promotion/state"));
        expectSecurityLayerDoesNotReject(post("/api/v1/governance/model-promotion/candidates")
                .with(userWith(AnalystAuthority.MODEL_PROMOTION_REGISTER)).with(csrf()));
        expectDenied(post("/api/v1/governance/model-promotion/candidates")
                .with(userWith(AnalystAuthority.MODEL_PROMOTION_READ)).with(csrf()));
        expectSecurityLayerDoesNotReject(post("/api/v1/governance/model-promotion/proposals/proposal-1/reviews")
                .with(userWith(AnalystAuthority.MODEL_PROMOTION_APPROVE)).with(csrf()));
        expectDenied(post("/api/v1/governance/model-promotion/proposals/proposal-1/reviews")
                .with(userWith(AnalystAuthority.MODEL_PROMOTION_PROPOSE)).with(csrf()));
        expectDenied(get("/governance/advisories").with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/governance/advisories"));
        expectDenied(get("/governance/not-real")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)));
        expectDenied(post("/governance/advisories")
                .with(userWith(AnalystAuthority.TRANSACTION_MONITOR_READ)).with(csrf()));
    }

    @Test
    void auditRoutesRequireExplicitAuditAuthorities() throws Exception {
        expectSecurityLayerDoesNotReject(get("/api/v1/audit/integrity/external")
                .with(userWith(AnalystAuthority.AUDIT_VERIFY)));
        expectDenied(get("/api/v1/audit/integrity/external").with(userWith(AnalystAuthority.AUDIT_READ)));
        expectDenied(get("/api/v1/audit/integrity/external"));
        expectDenied(get("/api/v1/audit/not-real").with(userWith(AnalystAuthority.AUDIT_VERIFY)));
        expectDenied(post("/api/v1/audit/integrity/external")
                .with(userWith(AnalystAuthority.AUDIT_VERIFY)).with(csrf()));
    }

    @Test
    void trustRoutesRequireExplicitTrustAuthorities() throws Exception {
        expectSecurityLayerDoesNotReject(get("/system/trust-level")
                .with(userWith(AnalystAuthority.AUDIT_VERIFY)));
        expectDenied(get("/system/trust-level").with(userWith(AnalystAuthority.FRAUD_CASE_READ)));
        expectDenied(get("/system/trust-level"));
        expectDenied(get("/system/not-real").with(userWith(AnalystAuthority.AUDIT_VERIFY)));
        expectDenied(post("/system/trust-level").with(userWith(AnalystAuthority.AUDIT_VERIFY)).with(csrf()));
    }

    @Test
    void bffRoutesKeepLogoutExplicitAndDenyUnknownSiblings() throws Exception {
        expectSecurityLayerDoesNotReject(post("/bff/logout").with(reader()).with(csrf()));
        expectDenied(post("/bff/logout"));
        expectDenied(get("/bff/not-real").with(reader()));
        expectDenied(post("/bff/not-real").with(reader()).with(csrf()));
    }

    @Test
    void spaFallbackIsGetOnlyAndDoesNotCatchBackendLookingRoutes() throws Exception {
        expectSecurityLayerDoesNotReject(get("/analyst-console"));
        expectDenied(post("/analyst-console").with(reader()).with(csrf()));
        expectDenied(get("/api/anything").with(reader()));
        expectDenied(get("/api/v1/anything").with(reader()));
        expectDenied(get("/governance/anything").with(reader()));
        expectDenied(get("/system/anything").with(reader()));
        expectDenied(get("/internal/anything").with(reader()));
        expectDenied(get("/bff/anything").with(reader()));
    }

    @Test
    void routeGroupClassesDoNotUseFinalDenyOrBroadPermitAll() {
        assertThat(SecurityRuleSource.routeGroupSourcesExceptDenyByDefault())
                .allSatisfy((name, source) -> {
                    assertThat(source).doesNotContain("anyRequest()");
                    assertThat(source).doesNotContain("\"/api/**\").permitAll()");
                    assertThat(source).doesNotContain("\"/api/v1/**\").permitAll()");
                    assertThat(source).doesNotContain("\"/governance/**\").permitAll()");
                    assertThat(source).doesNotContain("\"/system/**\").permitAll()");
                    assertThat(source).doesNotContain("\"/bff/**\").permitAll()");
                });
    }

    @Test
    void broadRouteMatchersRequireExplicitSecurityReviewAllowlist() {
        assertThat(SecurityRuleSource.discoveredAuthorizationRuleGroups()
                .stream()
                .filter(group -> !"DenyByDefaultAuthorizationRules".equals(group))
                .filter(group -> !"SpaFallbackAuthorizationRules".equals(group))
                .flatMap(group -> broadRouteMatchers(group).stream()
                        .map(matcher -> new BroadRouteMatcher(group, matcher)))
                .filter(matcher -> !BROAD_ROUTE_MATCHER_ALLOWLIST.containsKey(matcher.group() + ":" + matcher.matcher()))
                .map(matcher -> "Broad route matcher " + matcher.matcher() + " in " + matcher.group()
                        + " requires explicit security review and allowlist justification.")
                .toList())
                .isEmpty();
    }

    private java.util.List<String> broadRouteMatchers(String group) {
        String source = SecurityRuleSource.source(
                "src/main/java/com/frauddetection/alert/security/config/" + group + ".java");
        var matchers = new java.util.ArrayList<String>();
        var matcher = Pattern.compile("\"[^\"]+/\\*\\*\"").matcher(source);
        while (matcher.find()) {
            matchers.add(matcher.group());
        }
        return matchers;
    }

    private record BroadRouteMatcher(String group, String matcher) {
    }
}
