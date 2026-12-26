package com.frauddetection.enricher.ownerhandoff;

import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.SourceLineageAccess;
import com.frauddetection.common.events.source.SourceOccurrenceAccess;
import com.frauddetection.common.events.source.SourceOccurrenceCipher;
import com.frauddetection.common.events.source.SourceSignatureVerifier;
import com.frauddetection.common.events.source.SourceVerificationProperties;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.ObjectMapper;

import java.time.Clock;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({OwnerHandoffTrustProperties.class, SourceOccurrenceReaderProperties.class})
class PostPublicationOwnerHandoffConfiguration {
    @Bean
    OwnerHandoffTrustFileProvider ownerHandoffTrustFileProvider(ObjectMapper objectMapper, OwnerHandoffTrustProperties properties) {
        return new OwnerHandoffTrustFileProvider(objectMapper, properties);
    }

    @Bean
    OwnerHandoffJwtVerifier ownerHandoffJwtVerifier(OwnerHandoffTrustFileProvider provider, OwnerHandoffTrustProperties properties) {
        return new OwnerHandoffJwtVerifier(provider, properties);
    }

    @Bean(destroyMethod = "close")
    @ConditionalOnProperty(name = "fraud.post-publication-handoff.source-occurrence-reader.enabled", havingValue = "true")
    MongoClient postPublicationOccurrenceReaderMongoClient(SourceOccurrenceReaderProperties properties) {
        return MongoClients.create(properties.uri());
    }

    @Bean
    @ConditionalOnProperty(name = "fraud.post-publication-handoff.source-occurrence-reader.enabled", havingValue = "true")
    SourceOccurrenceAccess postPublicationSourceOccurrenceAccess(
            @Qualifier("postPublicationOccurrenceReaderMongoClient") MongoClient client,
            SourceOccurrenceReaderProperties properties,
            SourceVerificationProperties sourceVerification
    ) {
        return MongoSourceOccurrenceStore.readOnly(client, properties.database(), properties.expectedMongoUser(),
                new SourceSignatureVerifier(sourceVerification, Clock.systemUTC()), Clock.systemUTC(),
                new SourceOccurrenceCipher(properties.activeEncryptionKeyId(), properties.encryptionKeys()),
                new SourceSignatureVerifier.Context(properties.sourcePurpose(), properties.sourceAudience()));
    }

    @Bean
    @ConditionalOnProperty(name = "fraud.post-publication-handoff.source-occurrence-reader.enabled", havingValue = "false", matchIfMissing = true)
    SourceOccurrenceAccess disabledPostPublicationSourceOccurrenceAccess() { return SourceOccurrenceAccess.disabled(); }

    @Bean
    PostPublicationEngineEvidenceRouter postPublicationEngineEvidenceRouter(
            ObjectProvider<PostPublicationEngineEvidenceReader> readers
    ) {
        return new PostPublicationEngineEvidenceRouter(readers.orderedStream().toList());
    }

    @Bean
    PostPublicationOwnerHandoffService postPublicationOwnerHandoffService(
            SourceLineageAccess sourceLineage, SourceOccurrenceAccess occurrences,
            PostPublicationEngineEvidenceRouter evidenceRouter, Clock clock
    ) {
        return new PostPublicationOwnerHandoffService(sourceLineage, occurrences, evidenceRouter, clock);
    }

    @Bean
    Clock postPublicationOwnerHandoffClock() { return Clock.systemUTC(); }
}
