package com.frauddetection.scoring.orchestration.runtime;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.ObjectMapper;


@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(ActivationAuthorityProperties.class)
class ActivationAuthorityRuntimeConfiguration {
    @Bean
    ActivationAuthorityTrustProvider activationAuthorityTrustProvider(
            ObjectMapper objectMapper,
            ActivationAuthorityProperties properties
    ) {
        return new ActivationAuthorityTrustFileProvider(
                objectMapper, properties.trustFilePath(), properties.minimumTrustGeneration());
    }

    @Bean
    ActivationAuthorityVerifier activationAuthorityVerifier(ActivationAuthorityTrustProvider trustProvider) {
        return new ActivationAuthorityVerifier(trustProvider);
    }
}
