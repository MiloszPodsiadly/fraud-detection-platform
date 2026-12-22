package com.frauddetection.scoring.source;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.net.URI;
import java.time.Duration;

@ConfigurationProperties("fraud.scoring.post-publication-handoff")
public record PostPublicationOwnerHandoffClientProperties(
        boolean enabled,
        String baseUrl,
        Duration connectTimeout,
        Duration readTimeout,
        String audience,
        String authority
) {
    public PostPublicationOwnerHandoffClientProperties {
        if (enabled) {
            URI uri;
            try { uri = URI.create(baseUrl); }
            catch (RuntimeException invalid) { throw new IllegalArgumentException("POSTPUBLICATION_OWNER_URL_INVALID"); }
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null
                    || !"feature-enricher-service".equals(audience)
                    || authority == null || !authority.matches("[A-Za-z0-9._:-]{1,128}")
                    || connectTimeout == null || connectTimeout.isNegative() || connectTimeout.isZero()
                    || connectTimeout.compareTo(Duration.ofSeconds(5)) > 0
                    || readTimeout == null || readTimeout.isNegative() || readTimeout.isZero()
                    || readTimeout.compareTo(Duration.ofSeconds(5)) > 0) {
                throw new IllegalArgumentException("POSTPUBLICATION_OWNER_CLIENT_CONFIGURATION_INVALID");
            }
        }
    }

    @Override public String toString() { return "PostPublicationOwnerHandoffClientProperties[redacted]"; }
}
