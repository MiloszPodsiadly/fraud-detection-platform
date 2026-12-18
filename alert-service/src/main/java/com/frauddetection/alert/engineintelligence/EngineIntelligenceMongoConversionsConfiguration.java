package com.frauddetection.alert.engineintelligence;

import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.bson.Document;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.convert.ReadingConverter;
import org.springframework.data.convert.WritingConverter;
import org.springframework.core.convert.converter.Converter;
import org.springframework.data.mongodb.core.convert.MongoCustomConversions;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.Date;
import java.util.Set;

@Configuration(proxyBeanMethods = false)
public class EngineIntelligenceMongoConversionsConfiguration {

    @Bean
    MongoCustomConversions engineIntelligenceMongoCustomConversions() {
        return MongoCustomConversions.create(conversions -> {
            conversions.registerConverter(new EngineIntelligenceSummaryReadConverter());
            conversions.registerConverter(new EngineIntelligenceSummaryWriteConverter());
        });
    }

    @ReadingConverter
    static final class EngineIntelligenceSummaryReadConverter implements Converter<Document, EngineIntelligenceSummary> {

        private static final Set<String> SUMMARY_FIELDS = Set.of(
                "generatedAt", "engines", "comparison", "diagnosticSignals", "warnings"
        );

        @Override
        public EngineIntelligenceSummary convert(Document source) {
            if (source == null) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_MONGO_SUMMARY_INVALID");
            }
            if (source.containsKey("contractVersion")) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_MONGO_LEGACY_VERSION_FIELD_UNSUPPORTED");
            }
            if (source.keySet().stream().anyMatch(field -> !SUMMARY_FIELDS.contains(field))) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
            }
            if (!source.keySet().containsAll(SUMMARY_FIELDS)) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_REQUIRED_FIELD_MISSING");
            }
            Object generatedAt = source.get("generatedAt");
            if (generatedAt == null) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
            }
            String generatedAtText = switch (generatedAt) {
                case String text -> text;
                case Date date -> date.toInstant().toString();
                case Instant instant -> instant.toString();
                default -> throw new IllegalArgumentException("ENGINE_INTELLIGENCE_GENERATED_AT_INVALID");
            };
            return EngineIntelligenceSummary.fromJson(
                    generatedAtText,
                    source.get("engines"),
                    source.get("comparison"),
                    source.get("diagnosticSignals"),
                    source.get("warnings")
            );
        }
    }

    @WritingConverter
    static final class EngineIntelligenceSummaryWriteConverter implements Converter<EngineIntelligenceSummary, Document> {

        private static final ObjectMapper OBJECT_MAPPER = JsonMapper.builder().findAndAddModules().build();

        @Override
        public Document convert(EngineIntelligenceSummary source) {
            try {
                return Document.parse(OBJECT_MAPPER.writeValueAsString(source));
            } catch (JacksonException exception) {
                throw new IllegalArgumentException("ENGINE_INTELLIGENCE_MONGO_ENCODING_FAILED", exception);
            }
        }
    }
}
