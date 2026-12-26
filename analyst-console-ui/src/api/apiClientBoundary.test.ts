import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REVIEWED_BACKEND_FILES = [
  "alert-service/src/main/java/com/frauddetection/alert/security/auth/BffLogoutSuccessHandler.java",
  "alert-service/src/main/java/com/frauddetection/alert/api/ScoredMerchantInfoResponse.java",
  "alert-service/src/main/java/com/frauddetection/alert/api/ScoredTransactionDetailResponse.java",
  "alert-service/src/main/java/com/frauddetection/alert/api/ScoredTransactionPageResponse.java",
  "alert-service/src/main/java/com/frauddetection/alert/api/ScoredTransactionResponse.java",
  "alert-service/src/main/java/com/frauddetection/alert/controller/AlertController.java",
  "alert-service/src/main/java/com/frauddetection/alert/controller/ScoredTransactionController.java",
  "alert-service/src/main/java/com/frauddetection/alert/domain/ScoringOccurrenceToken.java",
  "alert-service/src/main/java/com/frauddetection/alert/feedback/CreateFraudFeedbackRequest.java",
  "alert-service/src/main/java/com/frauddetection/alert/feedback/FraudFeedbackMapper.java",
  "alert-service/src/main/java/com/frauddetection/alert/feedback/FraudFeedbackOccurrenceRelation.java",
  "alert-service/src/main/java/com/frauddetection/alert/feedback/FraudFeedbackResponse.java",
  "alert-service/src/main/java/com/frauddetection/alert/feedback/FraudFeedbackService.java",
  "alert-service/src/main/java/com/frauddetection/alert/exception/AlertServiceExceptionHandler.java",
  "alert-service/src/main/java/com/frauddetection/alert/feedback/validation/FraudFeedbackRequestValidator.java",
  "alert-service/src/main/java/com/frauddetection/alert/feedback/validation/ValidatedFraudFeedback.java",
  "alert-service/src/main/java/com/frauddetection/alert/mapper/ScoredTransactionResponseMapper.java",
  "alert-service/src/main/java/com/frauddetection/alert/persistence/AlertDocument.java",
  "alert-service/src/main/java/com/frauddetection/alert/persistence/ScoredTransactionDocument.java",
  "alert-service/src/main/java/com/frauddetection/alert/persistence/ScoredTransactionProjectionWriter.java",
  "alert-service/src/main/java/com/frauddetection/alert/persistence/FeedbackOccurrenceFenceException.java",
  "alert-service/src/main/java/com/frauddetection/alert/regulated/RegulatedMutationTransactionRunner.java",
  "alert-service/src/main/java/com/frauddetection/alert/service/ScoredTransactionSearchResult.java",
  "alert-service/src/main/java/com/frauddetection/alert/service/TransactionMonitoringService.java",
  "alert-service/src/main/java/com/frauddetection/alert/service/TransactionMonitoringUseCase.java"
];

describe("api client boundary", () => {
  it("does not export legacy default wrappers from alertsApi", () => {
    const source = readFileSync(join(process.cwd(), "src/api/alertsApi.ts"), "utf8");

    expect(source).not.toContain("defaultApiClient");
    expect(source).not.toMatch(/^export function (listAlerts|listFraudCaseWorkQueue|getFraudCaseWorkQueueSummary|listScoredTransactions|listGovernanceAdvisories|getGovernanceAdvisoryAnalytics|getGovernanceAdvisoryAudit|recordGovernanceAdvisoryAudit|getAlert|getAssistantSummary|getFraudCase|updateFraudCase|submitAnalystDecision)\(/m);
  });

  it("runs the API boundary script that blocks wrappers, re-exports, dynamic imports and raw fetch", () => {
    expect(() => execFileSync("node", ["../scripts/check-auth-sensitive-api-boundary.mjs"], {
      cwd: process.cwd(),
      stdio: "pipe"
    })).not.toThrow();
  });

  it("runs the AST boundary script for workspace-scoped API clients", () => {
    expect(() => execFileSync("node", ["../scripts/check-api-client-boundary.mjs"], {
      cwd: process.cwd(),
      stdio: "pipe"
    })).not.toThrow();
  });

  it("allows raw fetch only in API and auth bootstrap fixtures", () => {
    const fixture = createBoundaryFixture({
      "analyst-console-ui/src/api/bootstrap.ts": "export const api = () => fetch('/api/v1/session');",
      "analyst-console-ui/src/auth/authProvider.ts": "export const auth = () => window.fetch('/api/v1/session');",
      "analyst-console-ui/src/workspace/panel.ts": "export const panel = () => 'ok';"
    });

    try {
      expect(() => runBoundaryScript(fixture, "authSensitive")).not.toThrow();
      expect(() => runBoundaryScript(fixture, "apiClient")).not.toThrow();
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it.each([
    ["raw fetch in components", "analyst-console-ui/src/components/FraudPanel.tsx", "export const load = () => fetch('/api/v1/alerts');"],
    ["raw fetch in workspace", "analyst-console-ui/src/workspace/load.ts", "export const load = () => window['fetch']('/api/v1/alerts');"],
    ["global fetch string access", "analyst-console-ui/src/workspace/global.ts", "export const load = () => globalThis['fetch']('/api/v1/alerts');"],
    ["fetch alias", "analyst-console-ui/src/workspace/alias.ts", "const f = fetch; export const load = () => f('/api/v1/alerts');"],
    ["dynamic alerts api import", "analyst-console-ui/src/workspace/dynamic.ts", "export const load = () => import('../api/alertsApi.js');"],
    ["alerts api barrel re-export", "analyst-console-ui/src/workspace/index.ts", "export * from '../api/alertsApi.js';"],
    ["default wrapper re-export", "analyst-console-ui/src/workspace/defaultClient.ts", "export { default as alertsApi } from '../api/alertsApi.js';"],
    ["namespace wrapper usage", "analyst-console-ui/src/workspace/ns.ts", "import * as alertsApi from '../api/alertsApi.js'; export const load = () => alertsApi.listAlerts();"],
    ["transport outside the API layer", "analyst-console-ui/src/workspace/transport.ts", "import { createApiTransport } from '../api/apiTransport.js'; export const transport = createApiTransport;"]
  ])("rejects fixture violation: %s", (_name, path, source) => {
    const fixture = createBoundaryFixture({ [path]: source });

    try {
      expect(captureBoundaryFailure(fixture, "authSensitive")).toContain("Auth-sensitive UI code must use createAlertsApiClient");
      expect(captureBoundaryFailure(fixture, "apiClient")).toContain("API client boundary requires auth-sensitive UI code");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("allows only explicit createAlertsApiClient and safe helpers from alertsApi in auth-sensitive code", () => {
    const fixture = createBoundaryFixture({
      "analyst-console-ui/src/App.tsx": "import { createAlertsApiClient } from './api/alertsApi.js'; export const client = createAlertsApiClient({});",
      "analyst-console-ui/src/workspace/hook.ts": "import { isAbortError } from '../api/alertsApi.js'; export const ok = isAbortError;",
      "analyst-console-ui/src/workspace/format.ts": "export const format = (count: number): string => String(count);",
      "analyst-console-ui/src/components/Label.tsx": "export function Label({ text }: { text: string }) { return <span>{text}</span>; }"
    });

    try {
      expect(() => runBoundaryScript(fixture, "apiClient")).not.toThrow();
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("rejects default wrapper named imports through the workspace API guard", () => {
    const fixture = createBoundaryFixture({
      "analyst-console-ui/src/workspace/hook.ts": "import { listAlerts } from '../api/alertsApi.js'; export const load = () => listAlerts();"
    });

    try {
      expect(captureBoundaryFailure(fixture, "apiClient")).toContain("imports compatibility wrapper listAlerts");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("rejects future auth-sensitive folders through the workspace API guard", () => {
    const fixture = createBoundaryFixture({
      "analyst-console-ui/src/hooks/useCases.ts": "import { listAlerts } from '../api/alertsApi.js'; export const load = () => listAlerts();",
      "analyst-console-ui/src/features/rawFetch.ts": "export const load = () => fetch('/api/v1/alerts');"
    });

    try {
      const failure = captureBoundaryFailure(fixture, "apiClient");
      expect(failure).toContain("src/hooks/useCases.ts");
      expect(failure).toContain("src/features/rawFetch.ts");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("allows raw fetch only inside API and auth bootstrap folders", () => {
    const fixture = createBoundaryFixture({
      "analyst-console-ui/src/api/bootstrap.ts": "export const api = () => fetch('/api/v1/session');",
      "analyst-console-ui/src/auth/authProvider.ts": "export const auth = () => window.fetch('/api/v1/session');",
      "analyst-console-ui/src/hooks/useClient.ts": "import { createAlertsApiClient } from '../api/alertsApi.js'; export const client = createAlertsApiClient({});"
    });

    try {
      expect(() => runBoundaryScript(fixture, "apiClient")).not.toThrow();
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("keeps removed wrapper names blocked by the workspace API guard", () => {
    const script = readFileSync(join(process.cwd(), "../scripts/check-api-client-boundary.mjs"), "utf8");
    const removedWrappers = [
      "listAlerts",
      "listFraudCaseWorkQueue",
      "getFraudCaseWorkQueueSummary",
      "listScoredTransactions",
      "listGovernanceAdvisories",
      "getGovernanceAdvisoryAnalytics",
      "getGovernanceAdvisoryAudit",
      "recordGovernanceAdvisoryAudit",
      "getAlert",
      "getAssistantSummary",
      "getFraudCase",
      "updateFraudCase",
      "submitAnalystDecision"
    ];

    for (const wrapperName of removedWrappers) {
      expect(script).toContain(`"${wrapperName}"`);
    }
  });

  it("fails closed when the API client scope base ref is missing", () => {
    const failure = captureScopeFailure({
      API_CLIENT_SCOPE_BASE: "refs/heads/does-not-exist-api-client"
    });

    expect(failure).toContain("Cannot resolve API client scope base ref refs/heads/does-not-exist-api-client");
  });

  it("honors an explicit API client scope base ref", () => {
    expect(() => runScopeGuard({
      API_CLIENT_SCOPE_BASE: "HEAD"
    })).not.toThrow();
  });

  it("lets explicit changed files bypass git base resolution for API client scope fixtures", () => {
    expect(() => runScopeGuard({
      API_CLIENT_SCOPE_BASE: "refs/heads/does-not-exist-api-client",
      API_CLIENT_SCOPE_CHANGED_FILES: "docs/frontend/api_client_boundary.md"
    })).not.toThrow();
  });

  it("keeps BFF session endpoints inside auth bootstrap while rejecting other frontend routes", () => {
    expect(() => runScopeGuard({
      API_CLIENT_SCOPE_BASE: "refs/heads/does-not-exist-api-client",
      API_CLIENT_SCOPE_CHANGED_FILES: "analyst-console-ui/src/auth/authProvider.ts"
    })).not.toThrow();

    const fixtureDirectory = mkdtempSync(join(process.cwd(), "src/auth/auth-scope-fixture-"));
    const fixtureFile = join(fixtureDirectory, "unexpected-endpoint.ts");
    const changedFile = relative(join(process.cwd(), ".."), fixtureFile).replaceAll("\\", "/");
    writeFileSync(fixtureFile, "export const endpoint = fetch('/api/v1/admin/export');\n");
    try {
      const failure = captureScopeFailure({
        API_CLIENT_SCOPE_BASE: "refs/heads/does-not-exist-api-client",
        API_CLIENT_SCOPE_CHANGED_FILES: changedFile
      });
      expect(failure).toContain(`${changedFile}: endpoint URL strings must stay inside the API client boundary`);
    } finally {
      rmSync(fixtureDirectory, { recursive: true, force: true });
    }
  });

  it("allows ES module exports while blocking product export workflows in the runtime scope guard", () => {
    const script = readFileSync(join(process.cwd(), "../scripts/check-workspace-runtime-scope.mjs"), "utf8");

    expect(script).toContain("introducesForbiddenWorkflow");
    expect(script).toContain("^export\\s+(async\\s+)?(function|const|let|var|class)\\b");
    expect(script).toContain("route calls must go through API client boundary.");
    expect(script).toContain("workspace runtime scope is frontend-only; backend production code must not change.");
    expect(script).toContain("outside workspace runtime scope");
    expect(script).toContain("blockedDefaultApiWrappers");
    expect(script).toContain("runtime-provided API clients");
    expect(script).toContain("const enforceBackendScope = usingExplicitChangedFiles");
    expect(() => runScopeGuard({
      WORKSPACE_RUNTIME_SCOPE_BASE: "refs/heads/does-not-exist-workspace-runtime",
      WORKSPACE_RUNTIME_SCOPE_CHANGED_FILES: "analyst-console-ui/src/workspace/useRuntime.ts"
    }, "workspaceRuntime")).not.toThrow();
  });

  it("still rejects explicit backend production files in the runtime scope guard", () => {
    const failure = captureScopeFailure({
      WORKSPACE_RUNTIME_SCOPE_BASE: "refs/heads/does-not-exist-workspace-runtime",
      WORKSPACE_RUNTIME_SCOPE_CHANGED_FILES: "fraud-scoring-service/src/main/java/com/frauddetection/scoring/service/MlFraudScoringEngine.java"
    }, "workspaceRuntime");

    expect(failure).toContain("workspace runtime scope is frontend-only; backend production code must not change.");
  });

  it("allows only reviewed backend correction paths in workspace guards", () => {
    const fixtures = [
      ["workspaceRuntime", "WORKSPACE_RUNTIME_SCOPE_CHANGED_FILES",
        "workspace runtime scope is frontend-only; backend production code must not change."],
      ["workspaceDetail", "WORKSPACE_DETAIL_SCOPE_CHANGED_FILES",
        "workspace detail UX is frontend-only; backend production code/resources must not change."],
      ["runtimeOwnership", "WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES",
        "workspace runtime ownership is frontend-only; backend production code/resources must not change."]
    ];
    const unrelatedBackendFile = "alert-service/src/main/java/com/frauddetection/alert/service/FraudCaseManagementService.java";

    for (const [version, changedFilesVariable, violation] of fixtures) {
      expect(() => runScopeGuard({
        [changedFilesVariable]: REVIEWED_BACKEND_FILES.join(",")
      }, version)).not.toThrow();
      const failure = captureScopeFailure({
        [changedFilesVariable]: [...REVIEWED_BACKEND_FILES, unrelatedBackendFile].join(",")
      }, version);
      expect(failure).toContain(violation);
      expect(failure).toContain(unrelatedBackendFile);
    }
  });

  it("keeps the runtime ownership backend guard explicit-fixture scoped", () => {
    const script = readFileSync(join(process.cwd(), "../scripts/check-workspace-runtime-ownership-scope.mjs"), "utf8");

    expect(script).toContain("const enforceBackendScope = usingExplicitChangedFiles");
    const failure = captureScopeFailure({
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_BASE: "refs/heads/does-not-exist-runtime-ownership",
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: "fraud-scoring-service/src/main/java/com/frauddetection/scoring/service/MlFraudScoringEngine.java"
    }, "runtimeOwnership");

    expect(failure).toContain("workspace runtime ownership is frontend-only; backend production code/resources must not change.");
  });

  it("keeps browser raw fetch blocked while excluding the local Node simulator from the browser transport rule", () => {
    const fixtureDirectory = mkdtempSync(join(process.cwd(), "src/workspace/runtime-ownership-fetch-fixture-"));
    const fixtureFile = join(fixtureDirectory, "unexpected-fetch.ts");
    const changedFile = relative(join(process.cwd(), ".."), fixtureFile).replaceAll("\\", "/");
    writeFileSync(fixtureFile, "export const load = () => fetch('/api/v1/alerts');\n");
    try {
      const failure = captureScopeFailure({
        WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_BASE: "refs/heads/does-not-exist-runtime-ownership",
        WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: changedFile
      }, "runtimeOwnership");
      expect(failure).toContain(`${changedFile}: raw fetch is only allowed inside API/auth layers.`);
    } finally {
      rmSync(fixtureDirectory, { recursive: true, force: true });
    }

    expect(() => runScopeGuard({
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_BASE: "refs/heads/does-not-exist-runtime-ownership",
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: "scripts/run-local-signed-source-simulation.mjs"
    }, "runtimeOwnership")).not.toThrow();
  });

  it("resolves legacy JSX paths to their migrated TSX runtime sources", () => {
    expect(() => runScopeGuard({
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_BASE: "refs/heads/does-not-exist-runtime-ownership",
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: [
        "analyst-console-ui/src/workspace/WorkspaceDashboardShell.jsx",
        "analyst-console-ui/src/workspace/PolicySecurityWorkspaceRuntime.jsx"
      ].join(",")
    }, "runtimeOwnership")).not.toThrow();
  });

  it("keeps the existing pure idempotency key helper while rejecting new workspace workflow semantics", () => {
    expect(() => runScopeGuard({
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_BASE: "refs/heads/does-not-exist-runtime-ownership",
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: "analyst-console-ui/src/utils/idempotencyKey.ts"
    }, "runtimeOwnership")).not.toThrow();

    const fixtureDirectory = mkdtempSync(join(process.cwd(), "src/workspace/runtime-ownership-scope-fixture-"));
    const fixtureFile = join(fixtureDirectory, "NewWorkflow.tsx");
    const changedFile = relative(join(process.cwd(), ".."), fixtureFile).replaceAll("\\", "/");
    writeFileSync(fixtureFile, "export function NewWorkflow() {\n  const semantics = 'idempotency key workflow';\n  return semantics;\n}\n");
    try {
      const failure = captureScopeFailure({
        WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_BASE: "refs/heads/does-not-exist-runtime-ownership",
        WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: changedFile
      }, "runtimeOwnership");
      expect(failure).toContain(`${changedFile}: workspace runtime ownership must not introduce`);
    } finally {
      rmSync(fixtureDirectory, { recursive: true, force: true });
    }
  });

  it("keeps workspace domain checks on UI code while reviewing security tooling by path", () => {
    const securityFiles = [
      "scripts/security/evidence/resolve-workflow-artifacts.mjs",
      "scripts/security/evidence/verify-audit-trust-runtime.mjs",
      "scripts/security/evidence/acquire-pinned-syft.test.mjs"
    ];
    const apiClientBoundaryTest = "analyst-console-ui/src/api/apiClientBoundary.test.ts";

    expect(() => runScopeGuard({
      WORKSPACE_DETAIL_SCOPE_CHANGED_FILES: securityFiles.join(",")
    }, "workspaceDetail")).not.toThrow();
    expect(() => runScopeGuard({
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: securityFiles.join(",")
    }, "runtimeOwnership")).not.toThrow();
    expect(() => runScopeGuard({
      WORKSPACE_DETAIL_SCOPE_CHANGED_FILES: apiClientBoundaryTest
    }, "workspaceDetail")).not.toThrow();
    expect(() => runScopeGuard({
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: apiClientBoundaryTest
    }, "runtimeOwnership")).not.toThrow();
    expect(() => runScopeGuard({
      WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES: "scripts/check-api-client-scope.mjs"
    }, "runtimeOwnership")).not.toThrow();
    for (const [changedFilesVariable, version] of [
      ["WORKSPACE_RUNTIME_SCOPE_CHANGED_FILES", "workspaceRuntime"],
      ["WORKSPACE_DETAIL_SCOPE_CHANGED_FILES", "workspaceDetail"],
      ["WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES", "runtimeOwnership"]
    ]) {
      expect(() => runScopeGuard({
        [changedFilesVariable]: "analyst-console-ui/src/auth/authProvider.ts"
      }, version)).not.toThrow();
    }

    const fixtureDirectory = mkdtempSync(join(process.cwd(), "../scripts/workspace-scope-fixture-"));
    const fixtureFile = join(fixtureDirectory, "unknown-feature-script.mjs");
    const changedFile = relative(join(process.cwd(), ".."), fixtureFile).replaceAll("\\", "/");
    writeFileSync(fixtureFile, "const policy = 'export workflow';\n");
    try {
      const failure = captureScopeFailure({
        WORKSPACE_DETAIL_SCOPE_CHANGED_FILES: changedFile
      }, "workspaceDetail");
      expect(failure).toContain(`${changedFile}: workspace detail UX must not introduce`);
    } finally {
      rmSync(fixtureDirectory, { recursive: true, force: true });
    }
  });

  it("still rejects forbidden workspace detail UI changes and direct routes", () => {
    const fixtureDirectory = mkdtempSync(join(process.cwd(), "src/components/workspace-scope-fixture-"));
    const fixtureFile = join(fixtureDirectory, "WorkspaceDetailFixture.tsx");
    const changedFile = relative(join(process.cwd(), ".."), fixtureFile).replaceAll("\\", "/");
    writeFileSync(fixtureFile, "export function WorkspaceDetailFixture() {\n  return 'export button';\n  return fetch('/api/v1/alerts');\n}\n");
    try {
      const failure = captureScopeFailure({
        WORKSPACE_DETAIL_SCOPE_CHANGED_FILES: changedFile
      }, "workspaceDetail");
      expect(failure).toContain(`${changedFile}: new endpoint strings must stay behind the API client boundary.`);
      expect(failure).toContain(`${changedFile}: workspace detail UX must not introduce`);
    } finally {
      rmSync(fixtureDirectory, { recursive: true, force: true });
    }
  });

  it("allows only approved backend production files in the API client scope guard", () => {
    expect(() => runScopeGuard({
      API_CLIENT_SCOPE_BASE: "refs/heads/does-not-exist-api-client",
      API_CLIENT_SCOPE_CHANGED_FILES: [
        "alert-service/src/main/java/com/frauddetection/alert/controller/FraudCaseController.java",
        "alert-service/src/main/java/com/frauddetection/alert/security/config/FraudCaseAuthorizationRules.java",
        "alert-service/src/main/java/com/frauddetection/alert/security/config/BffSessionSecurityConfigurer.java",
        "alert-service/src/main/java/com/frauddetection/alert/security/auth/BffLogoutSuccessHandler.java",
        "alert-service/src/main/java/com/frauddetection/alert/exception/AlertServiceExceptionHandler.java",
        "alert-service/src/main/java/com/frauddetection/alert/feedback/FraudFeedbackService.java",
        "alert-service/src/main/java/com/frauddetection/alert/persistence/ScoredTransactionDocument.java",
        "alert-service/src/main/java/com/frauddetection/alert/persistence/ScoredTransactionProjectionWriter.java",
        "alert-service/src/main/java/com/frauddetection/alert/persistence/FeedbackOccurrenceFenceException.java",
        "alert-service/src/main/java/com/frauddetection/alert/regulated/RegulatedMutationTransactionRunner.java",
        "alert-service/src/test/java/com/frauddetection/alert/controller/RetiredFraudCaseRouteTest.java",
        "docs/release/fraud_case_api_cleanup.md",
        "scripts/check-api-client-scope.mjs"
      ].join(",")
    })).not.toThrow();
  });

  it("rejects unapproved backend production files in the API client scope guard", () => {
    const failure = captureScopeFailure({
      API_CLIENT_SCOPE_BASE: "refs/heads/does-not-exist-api-client",
      API_CLIENT_SCOPE_CHANGED_FILES: "alert-service/src/main/java/com/frauddetection/alert/service/FraudCaseManagementService.java"
    });

    expect(failure).toContain("API client scope backend changes are restricted to the reviewed alert-service correction and BFF logout allowlist.");
  });

  it("documents the frontend API client boundary", () => {
    const howTo = readFileSync(join(process.cwd(), "../docs/frontend/api_client_boundary.md"), "utf8");

    expect(howTo).toContain("createAlertsApiClient");
    expect(howTo).toContain("BFF");
    expect(howTo).toContain("JWT");
    expect(howTo).toContain("demo");
    expect(howTo).toContain("Raw `fetch`");
    expect(howTo).toContain("Default wrappers");
  });
});

function createBoundaryFixture(files) {
  const root = mkdtempSync(join(tmpdir(), "auth-sensitive-api-boundary-"));
  for (const [relativePath, source] of Object.entries(files)) {
    const absolutePath = join(root, relativePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, source);
  }
  return root;
}

function runBoundaryScript(root, version = "authSensitive") {
  const script = version === "apiClient"
    ? "../scripts/check-api-client-boundary.mjs"
    : "../scripts/check-auth-sensitive-api-boundary.mjs";
  const rootEnv = version === "apiClient" ? "API_CLIENT_BOUNDARY_ROOT" : "AUTH_SENSITIVE_API_BOUNDARY_ROOT";
  execFileSync("node", [script], {
    cwd: process.cwd(),
    env: { ...process.env, [rootEnv]: root },
    encoding: "utf8",
    stdio: "pipe"
  });
}

function captureBoundaryFailure(root, version = "authSensitive") {
  try {
    runBoundaryScript(root, version);
    throw new Error("Expected auth-sensitive API boundary fixture to fail");
  } catch (error) {
    return String(error.stderr ?? error.message);
  }
}

function runScopeGuard(env = {}, version = "apiClient") {
  const scripts = {
    apiClient: "../scripts/check-api-client-scope.mjs",
    workspaceRuntime: "../scripts/check-workspace-runtime-scope.mjs",
    workspaceDetail: "../scripts/check-workspace-detail-scope.mjs",
    runtimeOwnership: "../scripts/check-workspace-runtime-ownership-scope.mjs"
  };
  const script = scripts[version] ?? scripts.apiClient;
  execFileSync("node", [script], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    encoding: "utf8",
    stdio: "pipe"
  });
}

function captureScopeFailure(env = {}, version = "apiClient") {
  try {
    runScopeGuard(env, version);
    throw new Error("Expected API client scope guard fixture to fail");
  } catch (error) {
    return String(error.stderr ?? error.message);
  }
}
