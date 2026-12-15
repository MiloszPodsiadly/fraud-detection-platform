export const ciSuites = {
  fdp42: {
    label: "FDP-42",
    reports: "alert-service/target/surefire-reports",
    junitRequired: [
      "FraudCaseControllerTest",
      "FraudCaseManagementServiceTest",
      "FraudCaseMutationInvariantTest",
      "FraudCasePatchRegulatedMutationProofTest",
      "FraudCaseRemovedRouteRuntimeTest",
      "FraudCaseRemovedApiSurfaceTest",
      "FraudCaseCurrentApiSurfaceTest",
      "FraudCaseSecurityIntegrationTest",
      "AlertSecurityConfigTest",
      "AlertSecurityConfigJwtEnabledTest",
      "DemoAuthSecurityConfigTest",
      "AnalystRoleTest"
    ]
  },
  fdp45: {
    label: "FDP-45",
    reports: "alert-service/target/surefire-reports",
    junitRequired: [
      "FraudCaseReadModelSingleSourceOfTruthTest",
      "FraudCaseWorkQueuePaginationTest",
      "FraudCaseWorkQueueSortingTest",
      "FraudCaseWorkQueueFilterTest",
      "FraudCaseWorkQueueDuplicateParamTest",
      "FraudCaseWorkQueueSlaConfigTest",
      "FraudCaseProdSlaConfigTest",
      "FraudCaseWorkQueueSlaAgeTest",
      "FraudCaseWorkQueueReadOnlySafetyTest",
      "FraudCaseWorkQueueSecurityTest",
      "FraudCaseWorkQueueObservabilityTest",
      "FraudCaseWorkQueueFailureMetricsTest",
      "FraudCaseWorkQueueReadAccessAuditTest",
      "FraudCaseWorkQueueMongoIntegrationTest",
      "FraudCaseWorkQueueDocsNoOverclaimTest",
      "FraudCaseWorkQueueDeepPaginationTest",
      "FraudCaseWorkQueueIndexReadinessTest",
      "FraudCaseWorkQueueOpenApiContractTest",
      "FraudCaseWorkQueueFailedReadAuditTest",
      "FraudCaseWorkQueueFilterLengthTest",
      "FraudCaseWorkQueueNoDuplicateAuditAdviceTest",
      "ReadAccessAuditResponseAdviceMarkerTest",
      "FraudCaseWorkQueueAuditPrecedenceTest",
      "SensitiveReadAuditUnavailableRunbookTest",
      "FraudCaseReadPolicyNamingBoundaryTest",
      "FraudCaseRemovedListExactCountGuardTest",
      "FraudCaseReadQueryPolicyContractTest",
      "FraudCaseWorkQueueCursorArchitectureTest",
      "FraudCaseWorkQueueCursorCodecTest",
      "FraudCaseWorkQueueCursorPaginationTest",
      "FraudCaseWorkQueueCursorQueryFingerprintTest",
      "FraudCaseWorkQueueCursorFilterBindingTest",
      "FraudCaseWorkQueueCursorPageCombinationTest",
      "FraudCaseWorkQueueCursorSecretProfileTest",
      "FraudCaseWorkQueueCursorObservabilityTest",
      "FraudCaseWorkQueueSortFieldCoverageTest",
      "FraudCaseWorkQueueCursorSizeChangeTest",
      "SensitiveReadAuditServiceTest"
    ]
  },
  fdp46: {
    label: "FDP-46",
    reports: "alert-service/target/surefire-reports",
    junitRequired: [
      "ScoredTransactionControllerValidationTest",
      "ScoredTransactionSearchPolicyTest",
      "TransactionMonitoringServiceSearchTest",
      "ScoredTransactionDocumentMapperTest",
      "ScoredTransactionSearchIndexReadinessTest",
      "ReadAccessAuditClassifierTest",
      "ReadAccessAuditEndpointTest",
      "ReadAccessAuditServiceTest",
      "ReadAccessAuditResponseAdviceTest",
      "ReadAccessAuditResponseAdviceMarkerTest",
      "AlertServiceMetricsTest",
      "AlertSecurityConfigTest"
    ]
  },
  fdp47: {
    label: "FDP-47",
    reports: "alert-service/target/surefire-reports",
    junitRequired: [
      "FraudCaseWorkQueueSummaryControllerTest",
      "ReadAccessAuditClassifierTest",
      "ReadAccessResultCountExtractorTest",
      "FraudCaseReadModelSingleSourceOfTruthTest",
      "FraudCaseWorkQueueReadOnlySafetyTest",
      "FraudCaseWorkQueueOpenApiContractTest",
      "FraudCaseWorkQueueSummaryContractTest",
      "FraudCaseWorkQueueObservabilityTest",
      "FraudCaseSecurityIntegrationTest"
    ],
    activationGroups: [
      {
        label: "FDP-46 backend tests",
        pattern: "java-no-disabled",
        files: [
          "alert-service/src/test/java/com/frauddetection/alert/controller/ScoredTransactionControllerValidationTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/service/ScoredTransactionSearchPolicyTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/service/TransactionMonitoringServiceSearchTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/mapper/ScoredTransactionDocumentMapperTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/service/ScoredTransactionSearchIndexReadinessTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/audit/read/ReadAccessAuditEndpointTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/observability/AlertServiceMetricsTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/AlertSecurityConfigTest.java"
        ]
      },
      {
        label: "FDP-47 backend tests",
        pattern: "java-no-disabled",
        files: [
          "alert-service/src/test/java/com/frauddetection/alert/controller/FraudCaseWorkQueueSummaryControllerTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/audit/read/ReadAccessResultCountExtractorTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/fraudcase/FraudCaseWorkQueueSummaryContractTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/observability/FraudCaseWorkQueueObservabilityTest.java"
        ]
      },
      {
        label: "FDP-46/FDP-47 frontend tests",
        pattern: "vitest-no-skip",
        files: [
          "analyst-console-ui/src/App.test.tsx",
          "analyst-console-ui/src/pages/AlertsListPage.test.tsx",
          "analyst-console-ui/src/components/FraudCaseWorkQueuePanel.test.tsx",
          "analyst-console-ui/src/fraudCases/workQueueState.test.ts",
          "analyst-console-ui/src/api/alertsApi.test.ts"
        ]
      }
    ]
  },
  fdp48: {
    label: "FDP-48",
    reports: "alert-service/target/surefire-reports",
    junitRequired: [
      "com.frauddetection.alert.security.config.BffSessionSecurityIntegrationTest",
      "com.frauddetection.alert.security.auth.BffSecurityPropertiesTest",
      "com.frauddetection.alert.security.auth.BffLogoutSuccessHandlerTest",
      "com.frauddetection.alert.security.auth.OidcAnalystAuthoritiesMapperTest",
      "com.frauddetection.alert.security.config.AlertSecurityConfigJwtEnabledTest",
      "com.frauddetection.alert.observability.AlertServiceMetricsTest"
    ],
    activationGroups: [
      {
        label: "FDP-48 backend tests",
        pattern: "java-no-disabled",
        files: [
          "alert-service/src/test/java/com/frauddetection/alert/security/config/BffSessionSecurityIntegrationTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/auth/BffSecurityPropertiesTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/auth/BffLogoutSuccessHandlerTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/auth/OidcAnalystAuthoritiesMapperTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/AlertSecurityConfigJwtEnabledTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/observability/AlertServiceMetricsTest.java"
        ]
      },
      {
        label: "FDP-48 frontend tests",
        pattern: "vitest-no-skip-or-only",
        files: [
          "analyst-console-ui/src/auth/authProvider.test.ts",
          "analyst-console-ui/src/api/alertsApi.test.ts",
          "analyst-console-ui/src/fraudCases/useFraudCaseWorkQueue.test.ts",
          "analyst-console-ui/src/fraudCases/useFraudCaseWorkQueueSummary.test.ts",
          "analyst-console-ui/src/workspace/workspaceDataHooks.test.ts",
          "analyst-console-ui/src/workspace/useWorkspaceRoute.test.ts"
        ]
      }
    ],
    vitestReports: [
      {
        path: "analyst-console-ui/test-results/fdp48-vitest.xml",
        required: [
          "authProvider.test.ts",
          "alertsApi.test.ts",
          "workspaceDataHooks.test.ts",
          "useWorkspaceRoute.test.ts"
        ],
        forbidSkipped: true
      }
    ]
  },
  securityRouteBoundary: {
    label: "Security route boundary",
    reports: "alert-service/target/surefire-reports",
    junitRequired: [
      "com.frauddetection.alert.security.config.AuthorizationRulesCoverageTest",
      "com.frauddetection.alert.security.config.AuthorizationRuleGroupRegistrationTest",
      "com.frauddetection.alert.security.config.RouteCoverageAgainstMvcMappingsTest",
      "com.frauddetection.alert.security.config.SecurityMatcherOrderRegressionTest",
      "com.frauddetection.alert.security.config.DenyByDefaultSecurityTest",
      "com.frauddetection.alert.security.config.SpaFallbackSecurityTest",
      "com.frauddetection.alert.security.config.BffCsrfBoundaryRegressionTest",
      "com.frauddetection.alert.security.config.BearerVsSessionCsrfRegressionTest",
      "com.frauddetection.alert.security.config.BffSessionSecurityIntegrationTest",
      "com.frauddetection.alert.security.config.SecurityRouteOwnershipRegistryTest",
      "com.frauddetection.alert.security.config.SingleSecurityFilterChainGuardTest",
      "com.frauddetection.alert.observability.AlertServiceMetricsTest"
    ],
    activationGroups: [
      {
        label: "Security route boundary backend tests",
        pattern: "java-no-disabled",
        files: [
          "alert-service/src/test/java/com/frauddetection/alert/security/config/AuthorizationRulesCoverageTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/AuthorizationRuleGroupRegistrationTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/RouteCoverageAgainstMvcMappingsTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/SecurityMatcherOrderRegressionTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/DenyByDefaultSecurityTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/SpaFallbackSecurityTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/BffCsrfBoundaryRegressionTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/BearerVsSessionCsrfRegressionTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/BffSessionSecurityIntegrationTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/SecurityRouteOwnershipRegistryTest.java",
          "alert-service/src/test/java/com/frauddetection/alert/security/config/SingleSecurityFilterChainGuardTest.java"
        ]
      },
      {
        label: "Security route boundary frontend tests",
        pattern: "vitest-no-skip-or-only",
        files: [
          "analyst-console-ui/src/api/apiClientBoundary.test.ts",
          "analyst-console-ui/src/auth/authProvider.test.ts",
          "analyst-console-ui/src/api/alertsApi.test.ts",
          "analyst-console-ui/src/workspace/workspaceDataHooks.test.ts",
          "analyst-console-ui/src/fraudCases/useFraudCaseWorkQueue.test.ts",
          "analyst-console-ui/src/fraudCases/useFraudCaseWorkQueueSummary.test.ts"
        ]
      }
    ],
    vitestReports: [
      {
        path: "analyst-console-ui/test-results/security-route-boundary-vitest.xml",
        required: [
          "apiClientBoundary.test.ts",
          "authProvider.test.ts",
          "alertsApi.test.ts",
          "workspaceDataHooks.test.ts",
          "useFraudCaseWorkQueue.test.ts",
          "useFraudCaseWorkQueueSummary.test.ts"
        ],
        forbidSkipped: true
      }
    ],
    markerFiles: [
      {
        path: "analyst-console-ui/test-results/auth-sensitive-api-boundary-guard.txt",
        contains: "auth_sensitive_api_boundary_guard_ran=true"
      }
    ]
  },
  institutionalReliability: {
    label: "Institutional reliability",
    reports: "alert-service/target/surefire-reports",
    junitRequired: [
      "EngineIntelligencePendingProjectionReliabilityIntegrationTest",
      "ScoringOccurrenceProcessingMongoIntegrationTest",
      "FraudFeedbackOccurrenceSnapshotMongoIntegrationTest",
      "FraudAlertOutboxKafkaReliabilityIntegrationTest",
      "EngineIntelligenceApiArchitectureGuardTest",
      "EngineIntelligenceReadControllerSerializationTest",
      "EngineIntelligenceOperationalMetricsCardinalityTest"
    ]
  },
  "frontend-architecture": {
    label: "Frontend architecture",
    activationGroups: [
      {
        label: "Frontend architecture tests",
        pattern: "vitest-no-skip-or-only",
        files: [
          "analyst-console-ui/src/api/apiClientBoundary.test.ts",
          "analyst-console-ui/src/auth/authProvider.test.ts",
          "analyst-console-ui/src/api/alertsApi.test.ts",
          "analyst-console-ui/src/workspace/workspaceDataHooks.test.ts",
          "analyst-console-ui/src/workspace/useWorkspaceRoute.test.ts",
          "analyst-console-ui/src/fraudCases/useFraudCaseWorkQueue.test.ts",
          "analyst-console-ui/src/fraudCases/useFraudCaseWorkQueueSummary.test.ts",
          "analyst-console-ui/src/App.test.tsx",
          "analyst-console-ui/src/workspace/WorkspaceRuntimeProvider.test.tsx",
          "analyst-console-ui/src/workspace/useWorkspaceCounters.test.ts",
          "analyst-console-ui/src/workspace/useGovernanceAuditWorkflow.test.ts",
          "analyst-console-ui/src/workspace/workspaceRefreshContract.test.ts",
          "analyst-console-ui/src/components/GovernanceReviewQueue.test.tsx",
          "analyst-console-ui/src/pages/AlertDetailsPage.test.tsx",
          "analyst-console-ui/src/pages/FraudCaseDetailsPage.test.tsx",
          "analyst-console-ui/src/pages/AlertsListPage.test.tsx",
          "analyst-console-ui/src/workspace/WorkspaceDashboardShell.test.tsx",
          "analyst-console-ui/src/workspace/WorkspaceDetailRouter.test.tsx",
          "analyst-console-ui/src/workspace/AnalystWorkspaceContainer.test.tsx",
          "analyst-console-ui/src/workspace/FraudTransactionWorkspaceContainer.test.tsx",
          "analyst-console-ui/src/workspace/TransactionScoringWorkspaceContainer.test.tsx",
          "analyst-console-ui/src/workspace/GovernanceWorkspaceContainer.test.tsx",
          "analyst-console-ui/src/workspace/ReportsWorkspaceContainer.test.tsx",
          "analyst-console-ui/src/workspace/WorkspaceContainerBoundary.test.tsx",
          "analyst-console-ui/src/components/DetailHeader.test.tsx",
          "analyst-console-ui/src/components/DetailStateBanner.test.tsx",
          "analyst-console-ui/src/utils/idempotencyKey.test.ts",
          "analyst-console-ui/src/workspace/WorkspaceRouteRegistry.test.tsx",
          "analyst-console-ui/src/workspace/WorkspaceRuntimes.test.tsx",
          "analyst-console-ui/src/workspace/useWorkspaceRefreshNotice.test.ts",
          "analyst-console-ui/src/workspace/workspaceRuntimeResult.test.ts",
          "analyst-console-ui/src/workspace/ReportsWorkspaceContainer.test.tsx"
        ]
      }
    ],
    vitestReports: [
      {
        path: "analyst-console-ui/test-results/api-client-boundary-vitest.xml",
        required: [
          "apiClientBoundary.test.ts",
          "authProvider.test.ts",
          "alertsApi.test.ts",
          "workspaceDataHooks.test.ts",
          "useWorkspaceRoute.test.ts",
          "useFraudCaseWorkQueue.test.ts",
          "useFraudCaseWorkQueueSummary.test.ts",
          "App.test.tsx"
        ],
        forbidSkipped: true
      },
      {
        path: "analyst-console-ui/test-results/workspace-runtime-vitest.xml",
        required: [
          "WorkspaceRuntimeProvider.test.tsx",
          "useWorkspaceCounters.test.ts",
          "useGovernanceAuditWorkflow.test.ts",
          "workspaceRefreshContract.test.ts",
          "workspaceDataHooks.test.ts",
          "GovernanceReviewQueue.test.tsx",
          "AlertDetailsPage.test.tsx",
          "FraudCaseDetailsPage.test.tsx",
          "AlertsListPage.test.tsx",
          "App.test.tsx",
          "alertsApi.test.ts",
          "apiClientBoundary.test.ts"
        ],
        forbidSkipped: true
      },
      {
        path: "analyst-console-ui/test-results/workspace-detail-vitest.xml",
        required: [
          "WorkspaceDashboardShell.test.tsx",
          "WorkspaceDetailRouter.test.tsx",
          "AnalystWorkspaceContainer.test.tsx",
          "FraudTransactionWorkspaceContainer.test.tsx",
          "TransactionScoringWorkspaceContainer.test.tsx",
          "GovernanceWorkspaceContainer.test.tsx",
          "ReportsWorkspaceContainer.test.tsx",
          "WorkspaceContainerBoundary.test.tsx",
          "DetailHeader.test.tsx",
          "DetailStateBanner.test.tsx",
          "idempotencyKey.test.ts",
          "AlertDetailsPage.test.tsx",
          "FraudCaseDetailsPage.test.tsx"
        ],
        forbidSkipped: true
      },
      {
        path: "analyst-console-ui/test-results/workspace-runtime-ownership-vitest.xml",
        required: [
          "WorkspaceDashboardShell.test.tsx",
          "WorkspaceRouteRegistry.test.tsx",
          "WorkspaceRuntimes.test.tsx",
          "workspaceRefreshContract.test.ts",
          "useWorkspaceRefreshNotice.test.ts",
          "workspaceRuntimeResult.test.ts",
          "useWorkspaceRoute.test.ts",
          "AlertsListPage.test.tsx",
          "ReportsWorkspaceContainer.test.tsx",
          "WorkspaceDetailRouter.test.tsx",
          "WorkspaceContainerBoundary.test.tsx",
          "AlertDetailsPage.test.tsx",
          "FraudCaseDetailsPage.test.tsx",
          "App.test.tsx"
        ],
        forbidSkipped: true
      }
    ],
    markerFiles: [
      {
        path: "analyst-console-ui/test-results/frontend-architecture-guards.txt",
        contains: "api_client_boundary_guard_ran=true"
      },
      {
        path: "analyst-console-ui/test-results/frontend-architecture-guards.txt",
        contains: "api_client_scope_guard_ran=true"
      },
      {
        path: "analyst-console-ui/test-results/frontend-architecture-guards.txt",
        contains: "workspace_runtime_scope_guard_ran=true"
      },
      {
        path: "analyst-console-ui/test-results/frontend-architecture-guards.txt",
        contains: "workspace_detail_scope_guard_ran=true"
      },
      {
        path: "analyst-console-ui/test-results/frontend-architecture-guards.txt",
        contains: "workspace_runtime_ownership_scope_guard_ran=true"
      }
    ]
  }
};

export function getCiSuite(name) {
  const suite = ciSuites[name];
  if (!suite) {
    throw new Error(`Unknown CI suite '${name}'. Known suites: ${Object.keys(ciSuites).sort().join(", ")}`);
  }
  return suite;
}
