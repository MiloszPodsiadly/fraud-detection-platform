package com.frauddetection.enricher.ownerhandoff;

import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jwt.SignedJWT;

import java.security.KeyFactory;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.Objects;

final class OwnerHandoffJwtVerifier {
    private final OwnerHandoffTrustFileProvider trustProvider;
    private final OwnerHandoffTrustProperties properties;

    OwnerHandoffJwtVerifier(OwnerHandoffTrustFileProvider trustProvider, OwnerHandoffTrustProperties properties) {
        this.trustProvider = Objects.requireNonNull(trustProvider);
        this.properties = Objects.requireNonNull(properties);
    }

    boolean verifies(String authorizationHeader, PostPublicationOwnerHandoffRequest request, Instant now) {
        if (authorizationHeader == null || !authorizationHeader.startsWith("Bearer ") || request == null || now == null) { return false; }
        try {
            String compact = authorizationHeader.substring("Bearer ".length());
            if (compact.length() > 8192) { return false; }
            SignedJWT token = SignedJWT.parse(compact);
            if (!JWSAlgorithm.RS256.equals(token.getHeader().getAlgorithm()) || !"JWT".equals(token.getHeader().getType().toString())
                    || token.getHeader().getKeyID() == null) { return false; }
            var claims = token.getJWTClaimsSet();
            OwnerHandoffTrustMaterial.TrustedKey key = trustProvider.current().keys().stream()
                    .filter(candidate -> candidate.issuer().equals(claims.getIssuer())
                            && candidate.keyId().equals(token.getHeader().getKeyID()))
                    .findFirst().orElse(null);
            if (key == null || key.revoked() || !key.serviceName().equals(properties.expectedCaller())
                    || !key.audience().equals(properties.audience()) || !key.authority().equals(properties.authority())
                    || !properties.expectedIssuer().isEmpty() && !properties.expectedIssuer().equals(key.issuer())
                    || now.isBefore(key.validFrom()) || !now.isBefore(key.validUntil())) { return false; }
            byte[] encodedKey = Base64.getDecoder().decode(key.publicKeyBase64());
            RSAPublicKey publicKey = (RSAPublicKey) KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(encodedKey));
            if (!token.verify(new RSASSAVerifier(publicKey))) { return false; }
            Date issuedAt = claims.getIssueTime();
            Date expiresAt = claims.getExpirationTime();
            List<String> audiences = claims.getAudience();
            List<String> authorities = claims.getStringListClaim("authorities");
            return properties.audience().equals(request.audience())
                    && PostPublicationOwnerHandoffRequest.PURPOSE.equals(request.purpose())
                    && key.audience().equals(audiences.size() == 1 ? audiences.getFirst() : null)
                    && key.serviceName().equals(claims.getStringClaim("service_name"))
                    && authorities != null && authorities.size() == 1 && key.authority().equals(authorities.getFirst())
                    && PostPublicationOwnerHandoffRequest.PURPOSE.equals(claims.getStringClaim("purpose"))
                    && request.digest().equals(claims.getStringClaim("request_digest"))
                    && issuedAt != null && !issuedAt.toInstant().isAfter(now.plusSeconds(5))
                    && !issuedAt.toInstant().isBefore(now.minusSeconds(60))
                    && expiresAt != null && expiresAt.toInstant().isAfter(now)
                    && expiresAt.toInstant().isBefore(now.plus(Duration.ofSeconds(61)))
                    && !expiresAt.toInstant().isAfter(key.validUntil());
        } catch (Exception invalid) {
            return false;
        }
    }
}
