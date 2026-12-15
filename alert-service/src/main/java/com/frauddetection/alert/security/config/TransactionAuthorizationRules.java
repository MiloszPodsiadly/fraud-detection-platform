package com.frauddetection.alert.security.config;

import com.frauddetection.alert.security.authorization.AnalystAuthority;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AuthorizeHttpRequestsConfigurer;

class TransactionAuthorizationRules implements EndpointAuthorizationRuleGroup {

    public void configure(AuthorizeHttpRequestsConfigurer<HttpSecurity>.AuthorizationManagerRequestMatcherRegistry authorize) {
        authorize
                .requestMatchers(HttpMethod.GET, "/api/v1/operations/analytics/transactions")
                .hasAuthority(AnalystAuthority.TRANSACTION_MONITOR_READ)
                .requestMatchers(HttpMethod.GET, "/api/v1/transactions/scored").hasAuthority(AnalystAuthority.TRANSACTION_MONITOR_READ)
                .requestMatchers(HttpMethod.GET, "/api/v1/transactions/scored/{transactionId}")
                .hasAuthority(AnalystAuthority.TRANSACTION_MONITOR_READ)
                .requestMatchers(HttpMethod.GET, "/api/v1/transactions/scored/{transactionId}/feedback")
                .hasAuthority(AnalystAuthority.FRAUD_FEEDBACK_READ)
                .requestMatchers(HttpMethod.POST, "/api/v1/transactions/scored/{transactionId}/feedback")
                .hasAuthority(AnalystAuthority.FRAUD_FEEDBACK_WRITE)
                .requestMatchers(HttpMethod.GET, "/api/v1/transactions/scored/{transactionId}/engine-intelligence")
                .hasAuthority(AnalystAuthority.TRANSACTION_MONITOR_READ)
                .requestMatchers(HttpMethod.GET, "/api/v1/transactions/scored/{transactionId}/engine-intelligence/feedback")
                .hasAuthority(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_READ)
                .requestMatchers(HttpMethod.POST, "/api/v1/transactions/scored/{transactionId}/engine-intelligence/feedback")
                .hasAuthority(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_WRITE);
    }
}
