package com.frauddetection.alert.engineintelligence.api;

import com.frauddetection.alert.api.EngineIntelligenceResponse;
import com.frauddetection.alert.api.EngineIntelligenceResponseStatus;
import com.frauddetection.alert.api.ScoredTransactionDetailResponse;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjection;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class EngineIntelligenceApiArchitectureGuardTest {

    private static final List<String> FDP97_ANALYST_CONSOLE_ENGINE_INTELLIGENCE_ALLOWED_FILES = List.of(
            "analyst-console-ui/src/api/alertsApi.ts",
            "analyst-console-ui/src/api/alertsApi.test.ts",
            "analyst-console-ui/src/components/EngineIntelligenceAnalystUiDisplayDocsTest.test.ts",
            "analyst-console-ui/src/components/EngineIntelligenceFeedbackPanel.tsx",
            "analyst-console-ui/src/components/EngineIntelligenceFeedbackPanel.test.tsx",
            "analyst-console-ui/src/components/EngineIntelligenceDiagnosticView.tsx",
            "analyst-console-ui/src/components/EngineIntelligencePanel.tsx",
            "analyst-console-ui/src/components/EngineIntelligencePanel.test.tsx",
            "analyst-console-ui/src/components/EngineIntelligencePanelScopeGuard.test.ts",
            "analyst-console-ui/src/components/AnalystRecommendationPanel.tsx",
            "analyst-console-ui/src/components/AnalystRecommendationPanel.test.tsx",
            "analyst-console-ui/src/components/TransactionRiskIntelligencePanel.tsx",
            "analyst-console-ui/src/components/TransactionRiskIntelligencePanel.test.tsx",
            "analyst-console-ui/src/components/TransactionRiskIntelligencePanel.integration.test.tsx",
            "analyst-console-ui/src/engineIntelligence/engineIntelligenceContractTypes.ts",
            "analyst-console-ui/src/engineIntelligence/engineIntelligenceContractValidation.ts",
            "analyst-console-ui/src/engineIntelligence/engineIntelligenceContractValidation.test.ts",
            "analyst-console-ui/src/pages/FraudCaseDetailsPage.tsx",
            "analyst-console-ui/src/pages/FraudCaseDetailsPage.test.tsx",
            "analyst-console-ui/src/transactions/transactionRiskIntelligenceScopeGuard.test.ts",
            "analyst-console-ui/src/transactions/transactionRiskIntelligenceValidation.ts",
            "analyst-console-ui/src/transactions/transactionDetailContract.ts",
            "analyst-console-ui/src/transactions/transactionRiskIntelligenceValidation.test.ts",
            "analyst-console-ui/src/transactions/useScoredTransactionDetail.test.ts",
            "analyst-console-ui/src/styles.css"
    );

    @Test
    void engineIntelligencePublicApiSurfaceIsExplicitlyBounded() throws Exception {
        String openApi = sources("docs/openapi/alert_service.openapi.yaml");

        assertThat(filesContainingIgnoringCase("alert-service/src/main/java/com/frauddetection/alert/api", "EngineIntelligence"))
                .isSubsetOf(List.of(
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceComparisonResponse.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceDiagnosticSignalResponse.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceEngineResponse.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceEngineStatusResponse.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceResponse.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceResponseStatus.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceResponseStatusPolicy.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceWarningResponse.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/ScoredTransactionDetailResponse.java",
                        "alert-service/src/main/java/com/frauddetection/alert/api/ScoredTransactionResponse.java"
                ));
        assertThat(filesContainingIgnoringCase("alert-service/src/main/java/com/frauddetection/alert/controller", "EngineIntelligence"))
                .isSubsetOf(List.of("alert-service/src/main/java/com/frauddetection/alert/controller/ScoredTransactionController.java"));
        assertThat(filesContainingIgnoringCase("alert-service/src/main/java/com/frauddetection/alert/mapper", "EngineIntelligence"))
                .isSubsetOf(List.of(
                        "alert-service/src/main/java/com/frauddetection/alert/mapper/EngineIntelligenceResponseMapper.java",
                        "alert-service/src/main/java/com/frauddetection/alert/mapper/ScoredTransactionResponseMapper.java"
                ));
        assertThat(openApi)
                .contains("EngineIntelligenceResponse")
                .contains("EngineIntelligenceReadModel")
                .doesNotContain("EngineIntelligenceProjection");
    }

    @Test
    void projectionClassesAreNotUsedAsApiResponses() throws Exception {
        assertThat(EngineIntelligenceReadController.class.getDeclaredMethod("read", String.class).getReturnType())
                .isEqualTo(EngineIntelligenceReadModel.class);
        assertThat(Arrays.stream(EngineIntelligenceReadModel.class.getRecordComponents())
                .map(RecordComponent::getType)
                .toList())
                .doesNotContain(EngineIntelligenceProjection.class);
    }

    @Test
    void uiExposesEngineIntelligenceOnlyThroughBoundedReadAndFeedbackSurfaces() throws Exception {
        assertThat(engineIntelligenceUiSurfaceFiles())
                .contains("analyst-console-ui/src/components/TransactionRiskIntelligencePanel.integration.test.tsx")
                .doesNotContain("analyst-console-ui/src/workspace/PromotionReviewReadinessScopeGuard.test.tsx")
                .isSubsetOf(FDP97_ANALYST_CONSOLE_ENGINE_INTELLIGENCE_ALLOWED_FILES);
        assertThat(FDP97_ANALYST_CONSOLE_ENGINE_INTELLIGENCE_ALLOWED_FILES)
                .doesNotContain("analyst-console-ui/src/components/TransactionRiskIntelligencePanel.other-test.tsx");
    }

    @Test
    void feedbackWorkflowDoesNotImportScoringMlRulesOrPaymentAuthorization() throws Exception {
        String feedbackSources = sources(
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/feedback",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackController.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackReadController.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackService.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackReadService.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackRequest.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackResponse.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackReadModel.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackEntryReadModel.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackPage.java"
        ).toLowerCase(java.util.Locale.ROOT);

        assertThat(feedbackSources).doesNotContain(
                "import com.frauddetection.alert.scoring",
                "import com.frauddetection.alert.ml",
                "import com.frauddetection.alert.rules",
                "orchestratorclient",
                "paymentauthorizationclient",
                "transactionscoredeventpublisher",
                "modeltrainingservice",
                "trainingdatasetexport",
                "transactionaloutbox"
        );
    }

    @Test
    void feedbackModelDoesNotContainDecisioningFields() throws Exception {
        String feedbackSources = sources(
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/feedback",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackRequest.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackResponse.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackReadModel.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackEntryReadModel.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackPage.java"
        );

        assertThat(feedbackSources).doesNotContain(
                "finalDecision",
                "recommendedAction",
                "alertSeverity",
                "fraudCaseStatus",
                "paymentAuthorization",
                "modelTrainingLabel",
                "groundTruth",
                "ruleUpdateRequest"
        );
    }

    @Test
    void decisioningStillDoesNotImportEngineIntelligence() throws Exception {
        String decisioningSources = sources(
                "alert-service/src/main/java/com/frauddetection/alert/fraudcase",
                "alert-service/src/main/java/com/frauddetection/alert/regulated",
                "alert-service/src/main/java/com/frauddetection/alert/suspicious",
                "alert-service/src/main/java/com/frauddetection/alert/service/AlertManagementService.java"
        );

        assertThat(decisioningSources).doesNotContain(
                "EngineIntelligenceProjection",
                "EngineIntelligenceProjectionRepository",
                "EngineIntelligenceReadService",
                "EngineIntelligenceReadModel"
        );
    }

    @Test
    void readServiceDoesNotCallScoringMlRulesOrOrchestratorOrKafka() throws Exception {
        String readService = sources(
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceReadService.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackReadService.java"
        ).toLowerCase(java.util.Locale.ROOT);

        assertThat(readService).doesNotContain(
                "fraudscoring",
                "scoringservice",
                "scoringengine",
                "ml",
                "rules",
                "orchestrator",
                "kafka",
                "transactionscoredevent",
                "outbox",
                "paymentauthorization",
                "training"
        );
    }

    @Test
    void scoredTransactionDetailDoesNotRecomputeEngineIntelligence() throws Exception {
        String detailCompositionSources = sources(
                "alert-service/src/main/java/com/frauddetection/alert/controller/ScoredTransactionController.java",
                "alert-service/src/main/java/com/frauddetection/alert/mapper/EngineIntelligenceResponseMapper.java",
                "alert-service/src/main/java/com/frauddetection/alert/mapper/ScoredTransactionResponseMapper.java",
                "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceComparisonResponse.java",
                "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceDiagnosticSignalResponse.java",
                "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceEngineResponse.java",
                "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceResponse.java",
                "alert-service/src/main/java/com/frauddetection/alert/api/ScoredTransactionDetailResponse.java",
                "alert-service/src/main/java/com/frauddetection/alert/api/EngineIntelligenceWarningResponse.java"
        );
        String normalizedDetailCompositionSources = detailCompositionSources.toLowerCase(Locale.ROOT);

        assertThat(detailCompositionSources).doesNotContain(
                "calculateAgreement",
                "computeAgreement",
                "deriveAgreement",
                "calculateRiskMismatch",
                "computeRiskMismatch",
                "deriveRiskMismatch",
                "calculateScoreDelta",
                "computeScoreDelta",
                "deriveScoreDelta",
                "strongestSignals",
                "rankReasonCodes",
                "normalizeEngineStatus"
        );
        assertThat(normalizedDetailCompositionSources).doesNotContain(
                "calculaterisk",
                "computerisk",
                "deriverisk",
                "calculatescore",
                "computescore",
                "derivescore",
                "scoringservice",
                "fraudscoring",
                "rulesengine",
                "mlclient",
                "modelclient",
                "orchestrator",
                "kafkatemplate",
                "kafkaproducer",
                ".send("
        );
    }

    @Test
    void scoredTransactionDetailPublicDtoDoesNotExposeRawInternalPayloads() throws Exception {
        String publicDtoSources = sources("alert-service/src/main/java/com/frauddetection/alert/api");

        assertThat(publicDtoSources).doesNotContain(
                "FraudEngineResult",
                "NormalizedFraudEngineResult",
                "rawFeatureVector",
                "rawMlRequest",
                "rawMlResponse",
                "rawEvidence",
                "rawPayload",
                "groundTruth",
                "trainingLabel",
                "finalDecision",
                "stackTrace",
                "exceptionMessage",
                "modelPath",
                "secret",
                "token"
        );
    }

    @Test
    void scoredTransactionDetailDoesNotAddDecisioningPaymentPromotionOrRecommendationBehavior() throws Exception {
        String detailSources = sources(
                "alert-service/src/main/java/com/frauddetection/alert/controller/ScoredTransactionController.java",
                "alert-service/src/main/java/com/frauddetection/alert/mapper/EngineIntelligenceResponseMapper.java",
                "alert-service/src/main/java/com/frauddetection/alert/mapper/ScoredTransactionResponseMapper.java",
                "alert-service/src/main/java/com/frauddetection/alert/service/TransactionMonitoringService.java",
                "alert-service/src/main/java/com/frauddetection/alert/service/TransactionMonitoringUseCase.java",
                "alert-service/src/main/java/com/frauddetection/alert/service/ScoredTransactionReadPolicy.java"
        );

        assertThat(detailSources).doesNotContain(
                "paymentAuthorization",
                "authorizePayment",
                "approveTransaction",
                "declineTransaction",
                "blockTransaction",
                "promoteModel",
                "deployModel",
                "thresholdRecommendation",
                "recommendedThreshold",
                "changeThreshold",
                "championActivation",
                "recommendationService"
        );
    }

    @Test
    void scoredTransactionDetailUsesExactBoundedTransactionLookup() throws Exception {
        String transactionMonitoringService = sources(
                "alert-service/src/main/java/com/frauddetection/alert/service/TransactionMonitoringService.java"
        );
        String detailMethod = substringBetween(
                transactionMonitoringService,
                "public ScoredTransaction getScoredTransaction(String transactionId)",
                "\n    @Override",
                transactionMonitoringService.indexOf("public ScoredTransaction getScoredTransaction(String transactionId)")
        );

        assertThat(detailMethod)
                .contains("ScoredTransactionReadPolicy.normalizeTransactionId(transactionId)")
                .contains("repository.findByTransactionId(boundedTransactionId)")
                .doesNotContain("findAll", "MongoTemplate", ".regex(", "Pattern.quote", "contains(");
    }

    @Test
    void feedbackReadResponseAndOpenApiDoNotExposeRawInternalFields() throws Exception {
        String readDtoSources = sources(
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackReadModel.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackEntryReadModel.java",
                "alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceFeedbackPage.java"
        );
        String openApi = sources("docs/openapi/alert_service.openapi.yaml");
        String feedbackReadSchemas = openApi.substring(
                openApi.indexOf("EngineIntelligenceFeedbackReadModel:"),
                openApi.indexOf("EngineIntelligenceReadModel:")
        );
        String combined = readDtoSources + feedbackReadSchemas;

        assertThat(combined).contains("EngineIntelligenceFeedbackReadModel");
        assertThat(combined).doesNotContain(
                "EngineIntelligenceFeedbackDocument",
                "submittedBy:",
                "idempotencyKeyHash",
                "requestPayloadHash",
                "correlationId:",
                "createdAt:",
                "modelTrainingLabel:",
                "groundTruth",
                "ruleUpdateRequest:"
        );
    }

    @Test
    void openApiExposesOnlyTransactionScopedEngineIntelligenceReadAndFeedbackEndpoints() throws Exception {
        String openApi = sources("docs/openapi/alert_service.openapi.yaml");

        assertThat(openApi.split("/engine-intelligence", -1)).hasSize(3);
        assertThat(openApi).contains("/api/v1/transactions/scored/{transactionId}/engine-intelligence:");
        assertThat(openApi).contains("/api/v1/transactions/scored/{transactionId}/engine-intelligence/feedback:");
        assertThat(openApi)
                .contains("EngineIntelligenceFeedbackReadModel")
                .contains("EngineIntelligenceFeedbackEntryReadModel")
                .contains("EngineIntelligenceFeedbackPage")
                .contains("The endpoint returns the first bounded page of latest feedback.")
                .contains("Cursor-based continuation is future scope.")
                .contains("page.hasMore indicates additional feedback exists, not that navigation is currently available.")
                .contains("default: 25")
                .contains("maximum: 50")
                .contains("engine-intelligence:feedback:read");
        assertThat(openApi).doesNotContain(
                "/api/v1/engine-intelligence:",
                "/api/v1/engine-intelligence/search:",
                "/api/v1/fraud-cases/{caseId}/engine-intelligence:"
        );
    }

    @Test
    void feedbackReadArchitectureDocsStateReviewOnlyBoundaries() throws Exception {
        String docs = sources("docs/architecture/engine_intelligence_feedback_read_model.md");

        assertThat(docs)
                .contains("Feedback can be reviewed, not executed.")
                .contains("The API exposes captured feedback through a bounded, authorized, transaction-scoped read model.")
                .contains("The endpoint is governance/review only.")
                .contains("The read model does not add analytics dashboards, global search, case aggregation, training export, model retraining, rule updates, approve/decline/block, alert severity changes, or fraud case status changes.")
                .contains("submittedBy is omitted by default in the current contract.")
                .contains("Any future submittedBy exposure requires stronger explicit permission and separate review.")
                .contains("Feedback is analyst perception/review input, not ground truth, training label, model correction, scoring override, or final decision.")
                .contains("The endpoint returns the first bounded page of latest feedback.")
                .contains("Cursor-based continuation is future scope.")
                .contains("hasMore indicates additional feedback exists, not navigation state.")
                .contains("No unbounded findAll/read-all endpoint is allowed.");
    }

    @Test
    void governanceIndexesDocumentFeedbackReadEndpointAndBoundary() throws Exception {
        String architectureIndex = sources("docs/architecture/index.md");
        String apiSurface = sources("docs/api/api_surface_v1.md");

        assertThat(architectureIndex)
                .contains("engine_intelligence_feedback_read_model.md")
                .contains("Engine intelligence feedback read model")
                .contains("Bounded transaction-scoped feedback read model");
        assertThat(apiSurface)
                .contains("GET /api/v1/transactions/scored/{transactionId}/engine-intelligence/feedback")
                .contains("ENGINE_INTELLIGENCE_FEEDBACK_READ")
                .contains("Bounded first page")
                .contains("default 25")
                .contains("max 50")
                .contains("no submittedBy")
                .contains("No execution, decisioning, retraining, or rule updates");
    }

    @Test
    void governanceIndexesScoredTransactionEngineIntelligenceDetailBoundary() throws Exception {
        String architectureIndex = sources("docs/architecture/index.md");
        String architectureDoc = sources("docs/architecture/engine_intelligence_scored_transaction_api.md");
        String controller = sources("alert-service/src/main/java/com/frauddetection/alert/controller/ScoredTransactionController.java");
        String openApi = sources("docs/openapi/alert_service.openapi.yaml");

        assertThat(architectureIndex)
                .contains("engine_intelligence_scored_transaction_api.md")
                .contains("Engine intelligence on scored transaction detail");
        assertThat(architectureDoc)
                .contains("GET /api/v1/transactions/scored/{transactionId}")
                .contains("ScoredTransactionDetailResponse.engineIntelligence")
                .contains("does not recompute agreement")
                .contains("engineIntelligence.status=ABSENT")
                .contains("engineIntelligence.status=UNAVAILABLE")
                .contains("must not expose")
                .contains("No new scoring or decisioning route is introduced.");
        assertThat(controller)
                .contains("@RequestMapping(\"/api/v1/transactions\")")
                .contains("@GetMapping(\"/scored/{transactionId}\")")
                .contains("public ScoredTransactionDetailResponse getScoredTransaction")
                .doesNotContain("@PostMapping", "@PutMapping", "@PatchMapping", "@DeleteMapping");
        assertThat(Arrays.stream(ScoredTransactionDetailResponse.class.getRecordComponents())
                        .filter(component -> component.getName().equals("engineIntelligence"))
                        .map(RecordComponent::getType)
                        .toList())
                .containsExactly(EngineIntelligenceResponse.class);
        assertThat(Arrays.stream(EngineIntelligenceResponse.class.getRecordComponents())
                        .map(RecordComponent::getName)
                        .toList())
                .containsExactly("status", "generatedAt", "comparison", "engines",
                        "diagnosticSignals", "warnings");
        assertThat(Arrays.stream(EngineIntelligenceResponseStatus.values()).map(Enum::name).toList())
                .contains("ABSENT", "UNAVAILABLE");
        assertThat(openApi)
                .contains("/api/v1/transactions/scored/{transactionId}:")
                .contains("summary: Read one scored transaction with bounded engine intelligence")
                .contains("This is an analyst intelligence read only")
                .contains("does not recompute scoring");
    }

    @Test
    void semanticOwnershipAdrDocumentsCurrentEngineIntelligenceOwnership() throws Exception {
        String architectureIndex = sources("docs/architecture/index.md");
        String adr = sources("docs/architecture/engine_intelligence_semantic_ownership_adr.md");

        assertThat(architectureIndex)
                .contains("engine_intelligence_semantic_ownership_adr.md")
                .contains("Engine Intelligence semantic ownership ADR");
        assertThat(adr)
                .contains("Feature Enricher owns factual observations only.")
                .contains("Rules owns baseline business-rule interpretation and the single Rules contribution")
                .contains("The current public comparison identity is explicitly `RULES_VS_ML`")
                .contains("VelocitySignalPolicy owns current Velocity v1 semantics.")
                .contains("independent from")
                .contains("Velocity requires `recentTransactionCountWindow=PT1M`")
                .contains("Velocity score is deterministic normalized risk severity")
                .contains("not calibrated fraud")
                .contains("The orchestrator owns optional-engine failure isolation and execution metadata.")
                .contains("Published `latencyMs` comes from monotonic elapsed")
                .contains("measurement; `generatedAt` is a wall-clock timestamp")
                .contains("one exact six-engine identity inventory in canonical order")
                .contains("Merchant and Graph remain uncalibrated candidate diagnostics")
                .contains("Current readers reject historical partial engine inventories")
                .contains("This ADR does not change authentication, authorization");
    }

    private String sources(String... relativePaths) throws IOException {
        StringBuilder sources = new StringBuilder();
        for (String relativePath : relativePaths) {
            Path path = repositoryRoot().resolve(relativePath);
            if (Files.isRegularFile(path)) {
                sources.append(Files.readString(path));
            } else if (Files.isDirectory(path)) {
                try (Stream<Path> files = Files.walk(path)) {
                    for (Path file : files.filter(Files::isRegularFile).toList()) {
                        sources.append(Files.readString(file));
                    }
                }
            }
        }
        return sources.toString();
    }

    private List<String> filesContainingIgnoringCase(String relativeRoot, String needle) throws IOException {
        Path repositoryRoot = repositoryRoot();
        Path scanRoot = repositoryRoot.resolve(relativeRoot);
        if (!Files.exists(scanRoot)) {
            return List.of();
        }
        String normalizedNeedle = needle.toLowerCase(Locale.ROOT);
        try (Stream<Path> files = Files.walk(scanRoot)) {
            return files
                    .filter(Files::isRegularFile)
                    .filter(file -> containsIgnoringCase(file, normalizedNeedle))
                    .map(repositoryRoot::relativize)
                    .map(EngineIntelligenceApiArchitectureGuardTest::normalize)
                    .sorted()
                    .toList();
        }
    }

    private List<String> engineIntelligenceUiSurfaceFiles() throws IOException {
        return filesContainingIgnoringCase("analyst-console-ui/src", "engineIntelligence").stream()
                // FDP-114 Promotion Review Readiness owns governance diagnostics scope guards.
                // It must not be treated as an Engine Intelligence UI surface.
                .filter(file -> file.contains("/EngineIntelligence")
                        || file.contains("/engineIntelligence/")
                        || file.contains("/AnalystRecommendationPanel")
                        || file.contains("/TransactionRiskIntelligence")
                        || file.endsWith("/transactionRiskIntelligenceScopeGuard.test.ts")
                        || file.endsWith("/transactionRiskIntelligenceValidation.ts")
                        || file.endsWith("/transactionRiskIntelligenceValidation.test.ts")
                        || file.endsWith("/useScoredTransactionDetail.test.ts")
                        || file.endsWith("/FraudCaseDetailsPage.tsx")
                        || file.endsWith("/FraudCaseDetailsPage.test.tsx")
                        || file.endsWith("/alertsApi.ts")
                        || file.endsWith("/alertsApi.test.ts")
                        || file.endsWith("/styles.css"))
                .toList();
    }

    private String substringBetween(String source, String startNeedle, String endNeedle, int searchFrom) {
        int start = source.indexOf(startNeedle);
        assertThat(start).isGreaterThanOrEqualTo(0);
        int end = source.indexOf(endNeedle, searchFrom + startNeedle.length());
        if (end < 0) {
            end = source.length();
        }
        return source.substring(start, end);
    }

    private static boolean containsIgnoringCase(Path path, String normalizedNeedle) {
        try {
            return Files.readString(path).toLowerCase(Locale.ROOT).contains(normalizedNeedle);
        } catch (IOException exception) {
            throw new IllegalStateException("ENGINE_INTELLIGENCE_UI_SOURCE_SCAN_FAILED", exception);
        }
    }

    private static String normalize(Path path) {
        return path.toString().replace('\\', '/');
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
