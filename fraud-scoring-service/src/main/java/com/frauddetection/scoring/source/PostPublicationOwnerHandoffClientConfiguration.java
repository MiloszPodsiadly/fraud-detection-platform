package com.frauddetection.scoring.source;

import com.frauddetection.scoring.config.InternalServiceAuthHeaders;
import com.frauddetection.scoring.config.InternalServiceClientProperties;
import com.frauddetection.scoring.config.InternalServiceClientRequestFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;

import java.net.URI;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(PostPublicationOwnerHandoffClientProperties.class)
class PostPublicationOwnerHandoffClientConfiguration {
    @Bean
    @ConditionalOnProperty(name = "fraud.scoring.post-publication-handoff.enabled", havingValue = "true")
    PostPublicationOwnerHandoffClient postPublicationOwnerHandoffClient(
            PostPublicationOwnerHandoffClientProperties properties,
            InternalServiceAuthHeaders authHeaders,
            InternalServiceClientProperties internalAuth
    ) {
        if (!internalAuth.enabled() || !"JWT_SERVICE_IDENTITY".equals(internalAuth.normalizedMode())
                || !internalAuth.jwtAuthorities().contains(properties.authority())) {
            throw new IllegalStateException("POSTPUBLICATION_OWNER_JWT_AUTHORITY_REQUIRED");
        }
        RestClient restClient = RestClient.builder()
                .baseUrl(properties.baseUrl())
                .requestFactory(InternalServiceClientRequestFactory.create(URI.create(properties.baseUrl()),
                        properties.connectTimeout(), properties.readTimeout(), internalAuth))
                .build();
        return new HttpPostPublicationOwnerHandoffClient(restClient, authHeaders, properties);
    }
}
