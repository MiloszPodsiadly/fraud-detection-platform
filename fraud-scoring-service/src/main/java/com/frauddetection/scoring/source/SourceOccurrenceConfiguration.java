package com.frauddetection.scoring.source;

import com.frauddetection.common.events.source.MongoSourceOccurrenceStore;
import com.frauddetection.common.events.source.SourceLaterRiskAssessmentAccess;
import com.frauddetection.common.events.source.SourceLineageProperties;
import com.frauddetection.common.events.source.SourceOccurrenceCipher;
import com.frauddetection.common.events.source.SourceBaselineEvaluationAccess;
import com.frauddetection.common.events.source.SourcePurpose;
import com.frauddetection.common.events.source.SourceSignatureVerifier;
import com.frauddetection.common.events.source.SourceVerificationProperties;
import com.frauddetection.scoring.messaging.TransactionScoredEventPublisher;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(SourceOccurrenceProperties.class)
public class SourceOccurrenceConfiguration {
    @Bean
    @ConditionalOnProperty(name = "fraud.source-occurrences.enabled", havingValue = "true")
    MongoSourceOccurrenceStore sourceOccurrenceStore(@Qualifier("sourceLineageMongoClient") MongoClient client,
                                                    SourceLineageProperties source, SourceVerificationProperties policies,
                                                    SourceOccurrenceProperties properties) {
        return new MongoSourceOccurrenceStore(client, source.database(), source.expectedMongoUser(),
                new SourceSignatureVerifier(policies, Clock.systemUTC()), Clock.systemUTC(),
                new SourceOccurrenceCipher(properties.activeKeyId(), properties.encryptionKeys()), properties.payloadRetention());
    }

    @Bean(destroyMethod = "close")
    @ConditionalOnProperty(name = {"fraud.source-occurrences.read-only-enabled", "fraud.source-lineage.enabled"},
            havingValue = "true")
    MongoClient sourceOccurrenceReadOnlyMongoClient(SourceOccurrenceProperties properties) {
        return MongoClients.create(properties.readOnlyMongoUri());
    }

    @Bean
    @ConditionalOnProperty(name = {"fraud.source-occurrences.read-only-enabled", "fraud.source-lineage.enabled"},
            havingValue = "true")
    SourceLaterRiskAssessmentAccess sourceLaterRiskAssessmentAccess(
            @Qualifier("sourceOccurrenceReadOnlyMongoClient") MongoClient client,
            SourceLineageProperties source,
            SourceVerificationProperties policies,
            SourceOccurrenceProperties properties
    ) {
        return MongoSourceOccurrenceStore.laterRiskAssessmentReadOnly(client, source.database(),
                properties.expectedReadOnlyMongoUser(), new SourceSignatureVerifier(policies, Clock.systemUTC()),
                Clock.systemUTC(), new SourceOccurrenceCipher(properties.activeKeyId(), properties.encryptionKeys()),
                new SourceSignatureVerifier.Context(SourcePurpose.TRANSACTION_SOURCE_ATTESTATION,
                        SourcePurpose.TRANSACTION_INGRESS_AUDIENCE));
    }
    @Bean
    @ConditionalOnProperty(name = "fraud.source-occurrences.enabled", havingValue = "true")
    SourceBaselineEvaluationAccess sourceBaselineEvaluationAccess(MongoSourceOccurrenceStore store) { return store; }
    @Bean
    @ConditionalOnProperty(name = "fraud.source-occurrences.enabled", havingValue = "true")
    SourceOccurrencePublisher sourceOccurrencePublisher(MongoSourceOccurrenceStore store, TransactionScoredEventPublisher publisher,
                                                        ObjectProvider<PostPublicationOwnerHandoffClient> ownerHandoff,
                                                        ObjectProvider<PostPublicationOwnerReadRequestProvider> ownerReads,
                                                        ObjectProvider<LaterRiskAssessmentWorker> assessmentWorker) {
        return new SourceOccurrencePublisher(store, publisher, ownerHandoff.getIfAvailable(), Clock.systemUTC(),
                ownerReads.getIfAvailable(() -> (authorization, occurrence, event, deadline) -> java.util.List.of()),
                assessmentWorker.getIfAvailable());
    }

    @Bean
    @ConditionalOnProperty(name = "fraud.source-occurrences.enabled", havingValue = "true")
    @ConditionalOnBean(LaterRiskAssessmentWorker.LaterRiskAssessmentRunner.class)
    LaterRiskAssessmentWorker laterRiskAssessmentWorker(
            MongoSourceOccurrenceStore store,
            LaterRiskAssessmentWorker.LaterRiskAssessmentRunner runner
    ) {
        return new LaterRiskAssessmentWorker(store, runner, Clock.systemUTC());
    }
}
