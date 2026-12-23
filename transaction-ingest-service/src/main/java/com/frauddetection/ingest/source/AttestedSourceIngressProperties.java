package com.frauddetection.ingest.source;

import com.frauddetection.common.events.source.SourcePurpose;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("fraud.source-ingress")
public record AttestedSourceIngressProperties(String purpose) {
    public AttestedSourceIngressProperties {
        purpose = purpose == null || purpose.isBlank() ? SourcePurpose.TRANSACTION_SOURCE_ATTESTATION : purpose;
        if (!SourcePurpose.isTransactionAttestation(purpose)) {
            throw new IllegalArgumentException("SOURCE_INGRESS_PURPOSE_INVALID");
        }
    }

    @Override public String toString() { return "AttestedSourceIngressProperties[redacted]"; }
}
