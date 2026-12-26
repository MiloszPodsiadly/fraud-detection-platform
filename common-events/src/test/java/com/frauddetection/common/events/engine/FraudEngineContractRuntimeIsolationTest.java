package com.frauddetection.common.events.engine;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class FraudEngineContractRuntimeIsolationTest {

    @Test
    void currentScoredTransactionEventDoesNotExposeEngineResults() {
        assertThat(Arrays.stream(TransactionScoredEvent.class.getRecordComponents())
                .map(RecordComponent::getName))
                .doesNotContain("engineResults");
    }

    @Test
    void currentScoredTransactionEventDoesNotExposeFutureFraudIntelligenceFields() {
        assertThat(Arrays.stream(TransactionScoredEvent.class.getRecordComponents())
                .map(RecordComponent::getName))
                .withFailMessage("FDP-101 is contract-only. Event integration belongs to a later branch with explicit compatibility tests.")
                .doesNotContain(
                        "scoringContext",
                        "engineResults",
                        "featureSnapshotReader",
                        "platformRiskScore",
                        "platformRiskLevel",
                        "primarySource",
                        "finalDecisionSource",
                        "engineAgreement",
                        "engineDisagreementReason",
                        "recommendedAnalystAction",
                        "recommendedQueue",
                        "strongestSignals"
                );
    }

    @Test
    void scoringRuntimeDoesNotContainFutureImplementationsOrOrchestration() throws Exception {
        Path scoringRoot = repositoryRoot().resolve("fraud-scoring-service/src/main/java/com/frauddetection/scoring");
        String scoringRuntime = javaSourcesExcept(
                scoringRoot,
                scoringRoot.resolve("engine/rules"),
                scoringRoot.resolve("engine/ml"),
                scoringRoot.resolve("engine/velocity"),
                scoringRoot.resolve("orchestration")
        );

        assertThat(scoringRuntime)
                .doesNotContain("DeviceSignalEngine")
                .doesNotContain("MerchantSignalEngine")
                .doesNotContain("GraphSignalEngine")
                .doesNotContain("ExperimentalSignalEngine")
                .doesNotContain("FraudIntelligenceResult")
                .doesNotContain("engineResults");
    }

    @Test
    void scoringEnginePackageContainsOnlyApprovedMultiEngineContractTypes() throws Exception {
        Path engineRoot = repositoryRoot().resolve(
                "fraud-scoring-service/src/main/java/com/frauddetection/scoring/engine"
        );

        try (Stream<Path> files = Files.walk(engineRoot)) {
            assertThat(files.filter(Files::isRegularFile)
                    .filter(path -> path.toString().endsWith(".java"))
                    .map(path -> engineRoot.relativize(path).toString().replace('\\', '/'))
                    .toList())
                    .containsExactlyInAnyOrder(
                            "FraudSignalEngine.java",
                            "FraudSignalEvaluation.java",
                            "FraudEngineDescriptor.java",
                            "FraudEngineDescriptorValuePolicy.java",
                            "ml/PythonMlSignalEngine.java",
                            "ml/PythonMlSignalReasonCode.java",
                            "rules/RuleBasedSignalEngine.java",
                            "rules/RuleBasedSignalReasonCode.java",
                            "velocity/ValidatedVelocityInputs.java",
                            "velocity/VelocityFeatureReader.java",
                            "velocity/VelocityInputReadiness.java",
                            "velocity/VelocityInputs.java",
                            "velocity/VelocityInputValidation.java",
                            "velocity/VelocityInputValidator.java",
                            "velocity/VelocityResultFactory.java",
                            "velocity/VelocitySignalEngine.java",
                            "velocity/VelocitySignalPolicy.java",
                            "velocity/VelocitySignalReasonCode.java"
                    );
        }
    }

    @Test
    void currentVelocityContractHasOneApprovedExecutablePath() throws Exception {
        Path engineRoot = repositoryRoot().resolve(
                "fraud-scoring-service/src/main/java/com/frauddetection/scoring/engine"
        );

        try (Stream<Path> files = Files.walk(engineRoot)) {
            assertThat(files.filter(Files::isRegularFile)
                    .filter(path -> path.toString().endsWith(".java"))
                    .map(path -> engineRoot.relativize(path).toString().replace('\\', '/'))
                    .filter(path -> path.toLowerCase().contains("velocity"))
                    .toList())
                    .containsExactlyInAnyOrder(
                            "velocity/ValidatedVelocityInputs.java",
                            "velocity/VelocityFeatureReader.java",
                            "velocity/VelocityInputReadiness.java",
                            "velocity/VelocityInputs.java",
                            "velocity/VelocityInputValidation.java",
                            "velocity/VelocityInputValidator.java",
                            "velocity/VelocityResultFactory.java",
                            "velocity/VelocitySignalEngine.java",
                            "velocity/VelocitySignalPolicy.java",
                            "velocity/VelocitySignalReasonCode.java"
                    );
        }
    }

    @Test
    void currentVelocityContractIsIndependentFromRulesV1ProductionRuntime() throws Exception {
        Path velocityRoot = repositoryRoot().resolve(
                "fraud-scoring-service/src/main/java/com/frauddetection/scoring/engine/velocity"
        );
        String velocitySources = javaSources(velocityRoot);

        assertThat(velocitySources)
                .contains("velocity-v1")
                .doesNotContain("RulesScoringPolicyV1")
                .doesNotContain("RulesV1CompatibilityResolver")
                .doesNotContain("RulesV1ShadowScoringEngine")
                .doesNotContain("RulesV1Contribution");
    }

    @Test
    void velocityImplementationVersionIsNotUsedAsPublicDocsEngineId() throws Exception {
        String docsExample = Files.readString(repositoryRoot().resolve(
                "docs/examples/fraud-engine-result/degraded-engine-result.json"
        ));

        assertThat(docsExample)
                .contains("\"engineId\": \"velocity.primary\"")
                .doesNotContain("\"engineId\": \"velocity-v1\"");
    }

    @Test
    void existingScoringRuntimeDoesNotWireSignalEngineFoundation() throws Exception {
        Path scoringRoot = repositoryRoot().resolve("fraud-scoring-service/src/main/java/com/frauddetection/scoring");
        Path reviewedProducerWiring = scoringRoot.resolve("config/EngineIntelligenceRuntimeConfig.java");
        Path reviewedGraphCandidate = scoringRoot.resolve("graph/GraphRiskSignalEngine.java");
        String existingScoringRuntime = javaSourcesExcept(
                scoringRoot,
                scoringRoot.resolve("engine"),
                scoringRoot.resolve("device"),
                scoringRoot.resolve("merchant/MerchantRiskSignalEngine.java"),
                reviewedGraphCandidate,
                scoringRoot.resolve("orchestration"),
                reviewedProducerWiring
        );
        String runtimeConfiguration = Files.readString(reviewedProducerWiring);
        String graphCandidate = Files.readString(reviewedGraphCandidate);
        String deviceProperties = Files.readString(scoringRoot.resolve("config/DeviceRiskEngineProperties.java"));
        String runtimeValidator = Files.readString(
                scoringRoot.resolve("config/EngineIntelligenceRuntimeConfigurationValidator.java")
        );
        String compositeRuntime = Files.readString(scoringRoot.resolve("service/CompositeFraudScoringEngine.java"));
        String registry = Files.readString(scoringRoot.resolve("orchestration/FraudSignalEngineRegistry.java"));
        String orchestrator = Files.readString(scoringRoot.resolve("orchestration/FraudScoringOrchestrator.java"));

        assertThat(existingScoringRuntime)
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("GraphRiskSignalEngine")
                .doesNotContain("MerchantRiskSignalEngine")
                .doesNotContain("FraudEngineDescriptor")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults");
        assertThat(runtimeConfiguration)
                .contains("@ConditionalOnProperty(name = EngineIntelligenceEmissionProperties.PROPERTY_NAME, havingValue = \"true\")")
                .contains("@ConditionalOnBean({RuleBasedFraudScoringEngine.class, MlFraudScoringEngine.class})")
                .contains("static class SharedScoringRuntimeConfig")
                .contains("FraudSignalEngineRegistry fraudSignalEngineRegistry(")
                .contains("List.of(")
                .contains("ruleBasedSignalEngine, pythonMlSignalEngine, velocitySignalEngine")
                .doesNotContain("DeviceRiskSignalEngine")
                .doesNotContain("MerchantRiskSignalEngine")
                .doesNotContain("GraphRiskSignalEngine")
                .doesNotContain("graph.primary");
        assertThat(registry)
                .contains("enginesForPhase(ExecutionPhase phase)")
                .contains("FraudEngineIdentityContract.engineDefinitionFor")
                .contains("definition.executionPhase() == phase");
        assertThat(orchestrator)
                .contains("return evaluate(context, ExecutionPhase.PRE_SCORE);")
                .contains("evaluate(ScoringContext context, ExecutionPhase phase)")
                .contains("registeredEnginesForPhase(phase)")
                .doesNotContain("registeredEnginesForPhase(ExecutionPhase.POST_PUBLICATION)");
        assertThat(graphCandidate)
                .contains("final class GraphRiskSignalEngine")
                .doesNotContain("public class GraphRiskSignalEngine", "@Component", "@Service", "@Configuration");
        assertThat(deviceProperties).contains("@DefaultValue(\"false\") boolean enabled");
        assertThat(runtimeValidator)
                .contains("if (deviceRiskEngineProperties.enabled())")
                .contains("throw new IllegalStateException(DeviceRiskEngineProperties.PROPERTY_NAME");
        assertThat(compositeRuntime)
                .doesNotContain("FeatureSnapshotReader")
                .doesNotContain("FeatureSnapshotReaderFactory")
                .doesNotContain("FeatureSnapshotValue")
                .doesNotContain("FeatureSnapshotScalarType")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudEngineDescriptor")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("engineResults");
    }

    @Test
    void featureSnapshotConsumptionPolicyRemainsInternalAndUnwired() throws Exception {
        Path scoringRoot = repositoryRoot().resolve("fraud-scoring-service/src/main/java/com/frauddetection/scoring");
        Path featuresRoot = scoringRoot.resolve("features");
        Path engineRoot = scoringRoot.resolve("engine");
        Path orchestrationRoot = scoringRoot.resolve("orchestration");
        Path reviewedProducerWiring = scoringRoot.resolve("config/EngineIntelligenceRuntimeConfig.java");
        Path rulesV2InputValidator = scoringRoot.resolve("service/RulesV2InputValidator.java");
        Path rulesV2FeatureValues = scoringRoot.resolve("service/RulesV2FeatureValues.java");
        String features = javaSources(featuresRoot);
        String rulesV2Validator = Files.readString(rulesV2InputValidator);
        String rulesV2Values = Files.readString(rulesV2FeatureValues);
        String runtimeOutsidePolicy = javaSourcesExcept(
                scoringRoot,
                featuresRoot,
                engineRoot,
                orchestrationRoot,
                reviewedProducerWiring,
                rulesV2InputValidator,
                rulesV2FeatureValues
        );
        String adapterFoundation = javaSources(engineRoot);

        assertThat(features)
                .contains("enum FeatureSnapshotValueStatus")
                .contains("record FeatureSnapshotValue")
                .contains("enum FeatureSnapshotScalarType")
                .contains("class FeatureSnapshotKeyPolicy")
                .contains("class FeatureSnapshotReader")
                .contains("class FeatureSnapshotReaderFactory");
        assertThat(rulesV2Validator)
                .contains("FeatureSnapshotReader")
                .contains("RulesFeatureInputValidationException")
                .doesNotContain("VelocityFeatureContract")
                .doesNotContain("context.featureSnapshot().get(")
                .doesNotContain("exception.getMessage()");
        assertThat(rulesV2Values)
                .contains("FeatureSnapshotValue")
                .doesNotContain("VelocityFeatureContract")
                .doesNotContain("context.featureSnapshot().get(")
                .doesNotContain("exception.getMessage()");
        assertThat(runtimeOutsidePolicy)
                .doesNotContain("FeatureSnapshotReader")
                .doesNotContain("FeatureSnapshotValue")
                .doesNotContain("FeatureSnapshotValueStatus")
                .doesNotContain("FeatureSnapshotScalarType")
                .doesNotContain("FeatureSnapshotKeyPolicy")
                .doesNotContain("FeatureSnapshotReaderFactory");
        assertThat(adapterFoundation)
                .doesNotContain("FeatureSnapshotScalarType")
                .doesNotContain("context.featureSnapshot().get(")
                .doesNotContain("featureSnapshot().get(");
    }

    @Test
    void rulesV1ProductionCompatibilityPathIsRemoved() throws Exception {
        Path scoringRoot = repositoryRoot().resolve("fraud-scoring-service/src/main/java/com/frauddetection/scoring");
        String productionSource = javaSources(scoringRoot);

        assertThat(scoringRoot.resolve("service/RulesScoringPolicyV1.java")).doesNotExist();
        assertThat(scoringRoot.resolve("service/RulesV1CompatibilityResolver.java")).doesNotExist();
        assertThat(scoringRoot.resolve("service/RulesFeatureInputValidator.java")).doesNotExist();
        assertThat(scoringRoot.resolve("service/ValidatedRulesInput.java")).doesNotExist();
        assertThat(productionSource)
                .doesNotContain("RulesScoringPolicyV1")
                .doesNotContain("RulesV1CompatibilityResolver")
                .doesNotContain("RulesFeatureInputValidator")
                .doesNotContain("ValidatedRulesInput")
                .doesNotContain("RulesV1ShadowScoringEngine")
                .doesNotContain("RulesV2ShadowComparator");
    }

    @Test
    void ruleBasedSignalEngineRemainsInternalAdapterOnly() throws Exception {
        Path repositoryRoot = repositoryRoot();
        Path scoringRoot = repositoryRoot.resolve("fraud-scoring-service/src/main/java/com/frauddetection/scoring");
        Path adapterPath = scoringRoot.resolve("engine/rules/RuleBasedSignalEngine.java");
        Path reviewedProducerWiring = scoringRoot.resolve("config/EngineIntelligenceRuntimeConfig.java");
        String adapter = Files.readString(adapterPath);
        String runtimeOutsideAdapterPackage = javaSourcesExcept(
                scoringRoot,
                scoringRoot.resolve("engine/rules"),
                scoringRoot.resolve("engine/ml"),
                scoringRoot.resolve("orchestration"),
                reviewedProducerWiring,
                scoringRoot.resolve("domain/OccurrenceScoringResultReuse.java")
        );
        String compositeRuntime = Files.readString(scoringRoot.resolve("service/CompositeFraudScoringEngine.java"));
        String ruleRuntime = Files.readString(scoringRoot.resolve("service/RuleBasedFraudScoringEngine.java"));
        String mlRuntime = Files.readString(scoringRoot.resolve("service/MlFraudScoringEngine.java"));
        String resultReuse = Files.readString(scoringRoot.resolve("domain/OccurrenceScoringResultReuse.java"));
        String alertRuntime = javaSources(repositoryRoot.resolve("alert-service/src/main/java"));
        String uiRuntime = analystConsoleUiSourcesExceptTransactionRiskIntelligence(repositoryRoot);

        assertThat(adapterPath).exists();
        assertThat(adapter)
                .contains("public final class RuleBasedSignalEngine implements FraudSignalEngine")
                .contains("FeatureSnapshotReaderFactory")
                .doesNotContain("@Component")
                .doesNotContain("@Service")
                .doesNotContain("@Bean")
                .doesNotContain("@Configuration")
                .doesNotContain("context.featureSnapshot().get(")
                .doesNotContain("featureSnapshot().get(")
                .doesNotContain("Map<String, Object>")
                .doesNotContain("FeatureSnapshotKeyPolicy.isAllowedFeatureKey");

        assertThat(runtimeOutsideAdapterPackage)
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("PythonMlSignalEngine")
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudIntelligenceResult")
                .doesNotContain("engineResults[]");
        assertThat(resultReuse)
                .contains("evaluateDiagnosticRules(ScoringContext context, RuleBasedSignalEngine engine)")
                .contains("evaluateDiagnosticMl(ScoringContext context, PythonMlSignalEngine engine)");
        assertThat(compositeRuntime)
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudIntelligenceResult")
                .doesNotContain("engineResults");
        assertThat(ruleRuntime).doesNotContain("RuleBasedSignalEngine");
        assertThat(mlRuntime).doesNotContain("RuleBasedSignalEngine");
        assertThat(alertRuntime)
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults");
        assertThat(uiRuntime)
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults")
                .doesNotContain("TransactionRiskIntelligence");
    }

    @Test
    void pythonMlSignalEngineRemainsInternalAdapterOnly() throws Exception {
        Path repositoryRoot = repositoryRoot();
        Path scoringRoot = repositoryRoot.resolve("fraud-scoring-service/src/main/java/com/frauddetection/scoring");
        Path adapterPath = scoringRoot.resolve("engine/ml/PythonMlSignalEngine.java");
        Path reviewedProducerWiring = scoringRoot.resolve("config/EngineIntelligenceRuntimeConfig.java");
        String adapter = Files.readString(adapterPath);
        String runtimeOutsideAdapterPackage = javaSourcesExcept(
                scoringRoot,
                scoringRoot.resolve("engine/rules"),
                scoringRoot.resolve("engine/ml"),
                scoringRoot.resolve("orchestration"),
                reviewedProducerWiring,
                scoringRoot.resolve("domain/OccurrenceScoringResultReuse.java")
        );
        String compositeRuntime = Files.readString(scoringRoot.resolve("service/CompositeFraudScoringEngine.java"));
        String ruleRuntime = Files.readString(scoringRoot.resolve("service/RuleBasedFraudScoringEngine.java"));
        String mlRuntime = Files.readString(scoringRoot.resolve("service/MlFraudScoringEngine.java"));
        String resultReuse = Files.readString(scoringRoot.resolve("domain/OccurrenceScoringResultReuse.java"));
        String alertRuntime = javaSources(repositoryRoot.resolve("alert-service/src/main/java"));
        String uiRuntime = analystConsoleUiSourcesExceptTransactionRiskIntelligence(repositoryRoot);

        assertThat(adapterPath).exists();
        assertThat(adapter)
                .contains("public final class PythonMlSignalEngine implements FraudSignalEngine")
                .contains("MlFraudScoringEngine")
                .doesNotContain("@Component")
                .doesNotContain("@Service")
                .doesNotContain("@Bean")
                .doesNotContain("@Configuration")
                .doesNotContain("context.featureSnapshot().get(")
                .doesNotContain("featureSnapshot().get(")
                .doesNotContain("Map<String, Object>")
                .doesNotContain("FeatureSnapshotKeyPolicy.isAllowedFeatureKey")
                .doesNotContain("exception.getMessage()")
                .doesNotContain("raw response body");

        assertThat(runtimeOutsideAdapterPackage)
                .doesNotContain("PythonMlSignalEngine")
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudIntelligenceResult")
                .doesNotContain("engineResults[]");
        assertThat(resultReuse)
                .contains("evaluateDiagnosticRules(ScoringContext context, RuleBasedSignalEngine engine)")
                .contains("evaluateDiagnosticMl(ScoringContext context, PythonMlSignalEngine engine)");
        assertThat(compositeRuntime)
                .doesNotContain("PythonMlSignalEngine")
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudIntelligenceResult")
                .doesNotContain("engineResults");
        assertThat(ruleRuntime)
                .doesNotContain("PythonMlSignalEngine")
                .doesNotContain("RuleBasedSignalEngine");
        assertThat(mlRuntime)
                .doesNotContain("PythonMlSignalEngine")
                .doesNotContain("RuleBasedSignalEngine");
        assertThat(alertRuntime)
                .doesNotContain("PythonMlSignalEngine")
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults");
        assertThat(uiRuntime)
                .doesNotContain("PythonMlSignalEngine")
                .doesNotContain("RuleBasedSignalEngine")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults")
                .doesNotContain("TransactionRiskIntelligence");
    }

    @Test
    void interfaceAndContextFoundationsRemainInternalToFraudScoringService() throws Exception {
        String scoringRuntime = javaSources(repositoryRoot().resolve("fraud-scoring-service/src/main/java"));
        String commonEventsRuntime = javaSources(repositoryRoot().resolve("common-events/src/main/java"));
        String alertRuntime = javaSources(repositoryRoot().resolve("alert-service/src/main/java"));
        String uiRuntime = analystConsoleUiSourcesExceptTransactionRiskIntelligence(repositoryRoot());

        assertThat(scoringRuntime)
                .contains("record ScoringContext")
                .contains("interface FraudSignalEngine")
                .contains("record FraudEngineDescriptor");
        assertThat(commonEventsRuntime)
                .doesNotContain("ScoringContext")
                .doesNotContain("ScoringContextFactory")
                .doesNotContain("ScoringContextValuePolicy")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudEngineDescriptor")
                .doesNotContain("FraudEngineDescriptorValuePolicy")
                .doesNotContain("FeatureSnapshotReader")
                .doesNotContain("FeatureSnapshotValue")
                .doesNotContain("FeatureSnapshotValueStatus")
                .doesNotContain("FeatureSnapshotScalarType")
                .doesNotContain("FeatureSnapshotKeyPolicy")
                .doesNotContain("FeatureSnapshotReaderFactory");
        assertThat(alertRuntime)
                .doesNotContain("ScoringContext")
                .doesNotContain("FeatureSnapshotReader")
                .doesNotContain("FeatureSnapshotValue")
                .doesNotContain("FeatureSnapshotScalarType")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudEngineDescriptor")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults");
        assertThat(uiRuntime)
                .doesNotContain("ScoringContext")
                .doesNotContain("FeatureSnapshotReader")
                .doesNotContain("FeatureSnapshotValue")
                .doesNotContain("FeatureSnapshotScalarType")
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudEngineDescriptor")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("TransactionRiskIntelligence")
                .doesNotContain("engineResults");
    }

    @Test
    void transactionRiskIntelligencePanelIntegrationTestDoesNotReferencePrivateScoringTypes() throws Exception {
        String integrationTest = Files.readString(repositoryRoot().resolve(
                "analyst-console-ui/src/components/TransactionRiskIntelligencePanel.integration.test.tsx"
        ));

        assertThat(integrationTest)
                .doesNotContain("FraudSignalEngine")
                .doesNotContain("FraudEngineDescriptor")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("ScoringContext")
                .doesNotContain("FeatureSnapshotReader")
                .doesNotContain("FeatureSnapshotValue")
                .doesNotContain("FeatureSnapshotScalarType")
                .doesNotContain("FeatureSnapshotKeyPolicy")
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudIntelligenceResult")
                .doesNotContain("engineResults");
    }

    private String javaSources(Path root) throws IOException {
        return sourceFiles(root, ".java");
    }

    private String javaSourcesExcept(Path root, Path... excludedRoots) throws IOException {
        try (Stream<Path> files = Files.walk(root)) {
            StringBuilder content = new StringBuilder();
            for (Path file : files.filter(Files::isRegularFile)
                    .filter(path -> path.toString().endsWith(".java"))
                    .filter(path -> Arrays.stream(excludedRoots).noneMatch(path::startsWith))
                    .toList()) {
                content.append(Files.readString(file)).append('\n');
            }
            return content.toString();
        }
    }

    private String sourceFiles(Path root, String... suffixes) throws IOException {
        try (Stream<Path> files = Files.walk(root)) {
            StringBuilder content = new StringBuilder();
            for (Path file : files.filter(Files::isRegularFile)
                    .filter(path -> endsWithAny(path, suffixes))
                    .toList()) {
                content.append(Files.readString(file)).append('\n');
            }
            return content.toString();
        }
    }

    private String analystConsoleUiSourcesExceptTransactionRiskIntelligence(Path repositoryRoot) throws IOException {
        Path uiRoot = repositoryRoot.resolve("analyst-console-ui/src");
        return sourceFilesExcept(uiRoot,
                uiRoot.resolve("components/TransactionRiskIntelligencePanel.tsx"),
                uiRoot.resolve("components/TransactionRiskIntelligencePanel.test.tsx"),
                uiRoot.resolve("components/TransactionRiskIntelligencePanel.integration.test.tsx"),
                uiRoot.resolve("components/TransactionRiskIntelligenceOwnership.test.tsx"),
                uiRoot.resolve("pages/TransactionScoringWorkspacePage.jsx"),
                uiRoot.resolve("pages/TransactionScoringWorkspacePage.test.tsx"),
                uiRoot.resolve("transactions")
        );
    }

    private String sourceFilesExcept(Path root, Path... excludedRoots) throws IOException {
        try (Stream<Path> files = Files.walk(root)) {
            StringBuilder content = new StringBuilder();
            for (Path file : files.filter(Files::isRegularFile)
                    .filter(path -> endsWithAny(path))
                    .filter(path -> Arrays.stream(excludedRoots).noneMatch(path::startsWith))
                    .toList()) {
                content.append(Files.readString(file)).append('\n');
            }
            return content.toString();
        }
    }

    private boolean endsWithAny(Path path, String... suffixes) {
        String filename = path.toString();
        if (suffixes.length == 0) {
            return filename.endsWith(".js") || filename.endsWith(".jsx");
        }
        return Arrays.stream(suffixes).anyMatch(filename::endsWith);
    }

    private Path repositoryRoot() {
        Path current = Path.of(".").toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            if (Files.exists(candidate.resolve("common-events"))
                    && Files.exists(candidate.resolve("fraud-scoring-service"))
                    && Files.exists(candidate.resolve("alert-service"))) {
                return candidate;
            }
        }
        throw new IllegalStateException("Could not resolve repository root from " + current);
    }
}
