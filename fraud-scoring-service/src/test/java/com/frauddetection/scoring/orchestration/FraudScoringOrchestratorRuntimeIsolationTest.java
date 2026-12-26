package com.frauddetection.scoring.orchestration;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class FraudScoringOrchestratorRuntimeIsolationTest {

    @Test
    void fraudScoringOrchestratorExistsOnlyAsInternalUnwiredFoundation() throws Exception {
        Path repositoryRoot = repositoryRoot();
        String commonEvents = javaSources(repositoryRoot.resolve("common-events/src/main/java"));
        String alertService = javaSources(repositoryRoot.resolve("alert-service/src/main/java"));
        String ui = sourceFiles(repositoryRoot.resolve("analyst-console-ui/src"));
        Path orchestrationRoot = repositoryRoot.resolve(
                "fraud-scoring-service/src/main/java/com/frauddetection/scoring/orchestration"
        );

        assertOnlyProductionSourceNamed(
                repositoryRoot,
                "FraudScoringOrchestrator.java",
                orchestrationRoot.resolve("FraudScoringOrchestrator.java")
        );
        assertOnlyProductionSourceNamed(
                repositoryRoot,
                "FraudScoringOrchestrationResult.java",
                orchestrationRoot.resolve("FraudScoringOrchestrationResult.java")
        );
        assertOnlyProductionSourceNamed(
                repositoryRoot,
                "FraudScoringExecutionWarning.java",
                orchestrationRoot.resolve("FraudScoringExecutionWarning.java")
        );
        assertThat(commonEvents)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult")
                .doesNotContain("FraudScoringExecutionWarning")
                .doesNotContain("FraudEngineExecutionPolicy")
                .doesNotContain("FraudScoringOrchestratorExecutionPolicy")
                .doesNotContain("BoundedFraudEngineExecutor")
                .doesNotContain("engineResults")
                .doesNotContain("orchestrationStatus");
        assertThat(alertService)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult")
                .doesNotContain("FraudScoringExecutionWarning")
                .doesNotContain("FraudEngineExecutionPolicy")
                .doesNotContain("FraudScoringOrchestratorExecutionPolicy")
                .doesNotContain("BoundedFraudEngineExecutor")
                .doesNotContain("orchestration.runtime")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults")
                .doesNotContain("orchestrationStatus");
        assertThat(ui)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult")
                .doesNotContain("FraudScoringExecutionWarning")
                .doesNotContain("FraudEngineExecutionPolicy")
                .doesNotContain("FraudScoringOrchestratorExecutionPolicy")
                .doesNotContain("BoundedFraudEngineExecutor")
                .doesNotContain("orchestration.runtime")
                .doesNotContain("FraudEngineResult")
                .doesNotContain("engineResults")
                .doesNotContain("orchestrationStatus");
    }

    @Test
    void transactionScoredEventDoesNotContainOrchestrationFields() {
        assertThat(Arrays.stream(TransactionScoredEvent.class.getRecordComponents())
                .map(RecordComponent::getName))
                .doesNotContain(
                        "engineResults",
                        "orchestrationResult",
                        "finalDecisionSource",
                        "platformRiskScore",
                        "platformRiskLevel",
                        "engineAgreement",
                        "recommendedAnalystAction",
                        "strongestSignals"
                );
    }

    @Test
    void compositeRuntimeDoesNotReferenceOrchestrator() throws Exception {
        Path scoringRoot = repositoryRoot().resolve("fraud-scoring-service/src/main/java/com/frauddetection/scoring");
        String composite = Files.readString(scoringRoot.resolve("service/CompositeFraudScoringEngine.java"));
        String ruleRuntime = Files.readString(scoringRoot.resolve("service/RuleBasedFraudScoringEngine.java"));
        String mlRuntime = Files.readString(scoringRoot.resolve("service/MlFraudScoringEngine.java"));
        String controllers = javaSources(scoringRoot.resolve("controller"));
        String kafkaRuntime = javaSources(scoringRoot.resolve("messaging"));

        assertThat(composite)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult");
        assertThat(ruleRuntime)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult");
        assertThat(mlRuntime)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult");
        assertThat(controllers)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult");
        assertThat(kafkaRuntime)
                .doesNotContain("FraudScoringOrchestrator")
                .doesNotContain("FraudScoringOrchestrationResult");
    }

    @Test
    void orchestratorDoesNotUseExternalRuntimeChannels() throws Exception {
        Path orchestrationRoot = repositoryRoot().resolve(
                "fraud-scoring-service/src/main/java/com/frauddetection/scoring/orchestration"
        );
        Path authorityConfigurationPath = orchestrationRoot.resolve("runtime/ActivationAuthorityRuntimeConfiguration.java");
        Path authorityPropertiesPath = orchestrationRoot.resolve("runtime/ActivationAuthorityProperties.java");
        Path assessmentPolicyPath = orchestrationRoot.resolve("runtime/MultiEngineRiskAssessmentPolicy.java");
        String orchestrationRuntime = javaSourcesExcept(
                orchestrationRoot, authorityConfigurationPath, authorityPropertiesPath, assessmentPolicyPath);
        String authorityConfiguration = Files.readString(authorityConfigurationPath);
        String authorityProperties = Files.readString(authorityPropertiesPath);
        String assessmentPolicy = Files.readString(assessmentPolicyPath);

        assertThat(orchestrationRuntime)
                .doesNotContain("@Component")
                .doesNotContain("@Service")
                .doesNotContain("@Bean")
                .doesNotContain("@Configuration")
                .doesNotContain("KafkaTemplate")
                .doesNotContain("RestTemplate")
                .doesNotContain("WebClient")
                .doesNotContain("alert-service")
                .doesNotContain("Controller")
                .doesNotContain("Repository")
                .doesNotContain("TransactionScoredEvent")
                .doesNotContain("ApiDto")
                .doesNotContain("RuleBasedFraudScoringEngine")
                .doesNotContain("MlFraudScoringEngine");
        assertThat(assessmentPolicy)
                .contains("TransactionScoredEvent")
                .doesNotContain("@Component", "@Service", "@Bean", "@Configuration", "KafkaTemplate", "RestTemplate",
                        "WebClient", "alert-service", "Controller", "Repository", "ApiDto");
        assertThat(authorityConfiguration)
                .contains("@Configuration", "@Bean", "activationAuthorityTrustProvider", "activationAuthorityVerifier")
                .doesNotContain("FraudScoringOrchestrator", "FraudSignalEngineRegistry", "FraudScoringOrchestratorExecutionPolicy");
        assertThat(authorityProperties)
                .contains("@ConfigurationProperties(\"fraud.scoring.activation\")")
                .doesNotContain("FraudScoringOrchestrator", "FraudSignalEngineRegistry");
    }

    private String javaSources(Path root) throws IOException {
        if (!Files.exists(root)) {
            return "";
        }
        return sourceFiles(root, ".java");
    }

    private String javaSourcesExcept(Path root, Path... excluded) throws IOException {
        List<Path> excludedPaths = Arrays.stream(excluded)
                .map(path -> path.toAbsolutePath().normalize())
                .toList();
        try (Stream<Path> files = Files.walk(root)) {
            StringBuilder content = new StringBuilder();
            for (Path file : files.filter(Files::isRegularFile)
                    .filter(path -> path.toString().endsWith(".java"))
                    .filter(path -> !excludedPaths.contains(path.toAbsolutePath().normalize()))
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

    private boolean endsWithAny(Path path, String... suffixes) {
        String filename = path.toString();
        if (suffixes.length == 0) {
            return filename.endsWith(".js") || filename.endsWith(".jsx");
        }
        return Arrays.stream(suffixes).anyMatch(filename::endsWith);
    }

    private void assertOnlyProductionSourceNamed(Path repositoryRoot, String filename, Path expectedPath) throws IOException {
        List<Path> productionMatches = new ArrayList<>();
        try (Stream<Path> modules = Files.list(repositoryRoot)) {
            for (Path module : modules.filter(Files::isDirectory).toList()) {
                Path javaRoot = module.resolve("src/main/java");
                if (!Files.isDirectory(javaRoot)) {
                    continue;
                }
                try (Stream<Path> files = Files.walk(javaRoot)) {
                    productionMatches.addAll(files.filter(Files::isRegularFile)
                            .filter(path -> path.getFileName().toString().equals(filename))
                            .map(path -> path.toAbsolutePath().normalize())
                            .toList());
                }
            }
        }
        assertThat(productionMatches).containsExactly(expectedPath.toAbsolutePath().normalize());
    }

    private Path repositoryRoot() {
        Path current = Path.of(".").toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            if (Files.exists(candidate.resolve("fraud-scoring-service"))
                    && Files.exists(candidate.resolve("common-events"))
                    && Files.exists(candidate.resolve("alert-service"))) {
                return candidate;
            }
        }
        throw new IllegalStateException("Could not resolve repository root from " + current);
    }
}
