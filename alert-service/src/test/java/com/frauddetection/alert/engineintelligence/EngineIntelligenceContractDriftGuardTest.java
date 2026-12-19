package com.frauddetection.alert.engineintelligence;

import com.frauddetection.alert.api.EngineIntelligenceComparisonResponse;
import com.frauddetection.alert.api.EngineIntelligenceDiagnosticSignalResponse;
import com.frauddetection.alert.api.EngineIntelligenceEngineResponse;
import com.frauddetection.alert.api.EngineIntelligenceResponse;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import org.junit.jupiter.api.Test;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class EngineIntelligenceContractDriftGuardTest {
    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();

    @Test
    void publicEngineIdentityRegistryDefinesExactlySixRequiredCanonicalSlots() throws Exception {
        Map<String, Object> registry = readJson("common-events/src/test/resources/fixtures/engine-intelligence/engine_registry_contract.json");

        assertThat(registry.get("maxEngineCount")).isEqualTo(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES);
        assertThat(registry.get("order")).isEqualTo(FraudEngineIdentityContract.engineOrder());
        assertThat(((Map<?, ?>) registry.get("comparison")).get("comparedEngineIds"))
                .isEqualTo(FraudEngineIdentityContract.rulesVsMlComparisonEngineIds());
        List<Map<String, Object>> engines = (List<Map<String, Object>>) registry.get("engines");
        assertThat(engines)
                .extracting(engine -> engine.get("engineId"))
                .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
        assertThat(engines)
                .extracting(engine -> engine.get("engineType"))
                .containsExactly("RULES", "ML_MODEL", "VELOCITY", "DEVICE_RISK", "MERCHANT_RISK", "GRAPH_RISK");
        assertThat(engines).extracting(engine -> engine.get("required")).containsExactly(true, true, true, true, true, true);
    }

    @Test
    void publicAndGovernanceTimestampMatricesStayUnified() throws Exception {
        Map<String, Object> publicApi = readJson("contract-fixtures/public-api/canonical-utc-timestamp-cases.json");
        Map<String, Object> governance = readJson("contract-fixtures/governance/canonical-utc-timestamp-cases.json");

        List<Map<String, Object>> publicCases = (List<Map<String, Object>>) publicApi.get("cases");
        List<Object> governanceValid = (List<Object>) governance.get("valid");
        List<Object> governanceInvalid = (List<Object>) governance.get("invalid");

        for (Map<String, Object> timestampCase : publicCases) {
            Object value = timestampCase.get("value");
            if (Boolean.TRUE.equals(timestampCase.get("valid"))) {
                assertThat(governanceValid).contains(value);
            } else {
                assertThat(governanceInvalid).contains(value);
            }
        }
        assertThat(publicApi.get("pattern").toString()).contains("fraction-1-to-9");
        assertThat(governanceValid).contains("2026-06-11T10:15:30.123456789Z");
        assertThat(governanceInvalid).contains("2026-06-11T10:15:30.1234567890Z");
    }

    @Test
    void engineIntelligenceUsesInstantCanonicalPrecisionWithoutChangingIndependentUtcContracts() throws Exception {
        Map<String, Object> publicApi = readJson("contract-fixtures/public-api/canonical-utc-timestamp-cases.json");
        Map<String, Object> engineIntelligence = readJson(
                "contract-fixtures/public-api/engine-intelligence-generated-at-cases.json");
        List<Map<String, Object>> generalCases = (List<Map<String, Object>>) publicApi.get("cases");
        List<Map<String, Object>> engineIntelligenceCases = (List<Map<String, Object>>) engineIntelligence.get("cases");

        assertThat(generalCases).anySatisfy(timestampCase -> {
            assertThat(timestampCase.get("value")).isEqualTo("2026-06-11T10:15:30.1234567Z");
            assertThat(timestampCase.get("valid")).isEqualTo(true);
        });
        assertThat(engineIntelligenceCases).anySatisfy(timestampCase -> {
            assertThat(timestampCase.get("value")).isEqualTo("2026-06-11T10:15:30.1234567Z");
            assertThat(timestampCase.get("valid")).isEqualTo(false);
        });
        assertThat(engineIntelligence.get("expectedValidCaseCount")).isEqualTo(10);
        assertThat(engineIntelligence.get("expectedInvalidCaseCount")).isEqualTo(17);
    }

    @Test
    void publicEventProjectionAndApiDoNotAddDedicatedVelocityScoreFields() throws Exception {
        List<Class<?>> publicTypes = List.of(
                TransactionScoredEvent.class,
                EngineIntelligenceSummary.class,
                EngineIntelligenceEngineResult.class,
                EngineIntelligenceComparison.class,
                EngineIntelligenceDiagnosticSignal.class,
                EngineIntelligenceProjection.class,
                EngineIntelligenceEngineProjection.class,
                EngineIntelligenceDiagnosticSignalProjection.class,
                EngineIntelligenceResponse.class,
                EngineIntelligenceEngineResponse.class,
                EngineIntelligenceComparisonResponse.class,
                EngineIntelligenceDiagnosticSignalResponse.class
        );

        assertThat(publicTypes.stream()
                .flatMap(type -> fieldNames(type).stream()))
                .doesNotContain("velocityScore", "velocityProbability", "velocityConfidence");
        assertThat(sources(
                "docs/openapi/alert_service.openapi.yaml",
                "analyst-console-ui/src/engineIntelligence/engineIntelligenceContractValidation.ts",
                "analyst-console-ui/src/transactions/transactionRiskIntelligenceValidation.ts"
        )).doesNotContain("velocityScore", "velocityProbability", "velocityConfidence");
    }

    @Test
    void openApiAndFixtureKeepVelocityOutOfRulesVsMlComparison() throws Exception {
        Map<String, Object> fixture = readJson("contract-fixtures/public-api/engine-intelligence-full-path-composition-response.json");
        Map<String, Object> comparison = (Map<String, Object>) fixture.get("comparison");
        String openApi = sources("docs/openapi/alert_service.openapi.yaml");

        assertThat(comparison.get("comparisonType")).isEqualTo("RULES_VS_ML");
        assertThat(comparison.get("comparedEngineIds")).isEqualTo(List.of("rules.primary", "ml.python.primary"));
        assertThat(comparison.toString()).doesNotContain("velocity.primary");
        assertThat(openApi)
                .contains("Velocity is not included in score delta semantics")
                .contains("Rules and ML")
                .contains("Exactly the six canonical engines in canonical order");
    }

    @Test
    void singleContractDecisionDocumentsScopedR2AmendmentAndConsumerBoundaries() throws Exception {
        String adr = sources("docs/architecture/engine_intelligence_contract_version_adr.md");
        String consumerReadiness = sources("docs/architecture/engine_intelligence_consumer_readiness.md");
        List<String> summaryFields = fieldNames(EngineIntelligenceSummary.class);

        assertThat(adr)
                .contains("originally approved R2 A5 requirement called for an explicitly")
                .contains("one canonical, versionless nested schema")
                .contains("separately reviewed decision")
                .contains("16,384 UTF-8 bytes")
                .contains("external consumers remain a deployment blocker")
                .contains("fail closed");
        assertThat(summaryFields).doesNotContain("contractVersion", "engineIntelligenceContractVersion");
        assertThat(adr).doesNotContain("immutable v2 definition", "expanded v3 definition", "two/four engine format");
        assertThat(consumerReadiness)
                .contains("EngineIntelligenceProjectionEventListener")
                .contains("EngineIntelligencePendingProjectionService")
                .contains("EngineIntelligenceRedriveListener")
                .contains("EngineIntelligenceReadModelMapper")
                .contains("alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligenceMongoConversionsConfiguration.java")
                .contains("alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligencePendingProjectionWorker.java")
                .contains("no direct `TransactionScoredEvent` deserializer in API or analyst console UI")
                .contains("Compatibility is unknown until every external consumer is identified and verified.");
    }

    private Map<String, Object> readJson(String relativePath) throws IOException {
        return objectMapper.readValue(repositoryRoot().resolve(relativePath).toFile(), new TypeReference<>() {
        });
    }

    private String sources(String... relativePaths) throws IOException {
        StringBuilder sources = new StringBuilder();
        for (String relativePath : relativePaths) {
            sources.append(Files.readString(repositoryRoot().resolve(relativePath))).append('\n');
        }
        return sources.toString();
    }

    private List<String> fieldNames(Class<?> type) {
        if (type.isRecord()) {
            return Stream.of(type.getRecordComponents())
                    .map(RecordComponent::getName)
                    .toList();
        }
        return Stream.of(type.getDeclaredFields())
                .map(Field::getName)
                .toList();
    }

    private Path repositoryRoot() {
        Path current = Path.of(".").toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            if (Files.isDirectory(candidate.resolve("alert-service"))
                    && Files.isDirectory(candidate.resolve("common-events"))) {
                return candidate;
            }
        }
        throw new IllegalStateException("REPOSITORY_ROOT_MISSING");
    }
}
