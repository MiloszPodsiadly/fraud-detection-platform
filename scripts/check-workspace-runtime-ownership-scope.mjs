import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  containsAnalystWorkflowClaim,
  isOwnedApiClientContractTest,
  isReviewedSecurityInfrastructureFile
} from "./scope-guards/scopeGuardHelpers.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const safeRepoRoot = repoRoot.replaceAll("\\", "/");
const usingExplicitChangedFiles = Boolean(process.env.WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES);
const changedFiles = resolveChangedFiles();
const violations = [];
const enforceBackendScope = usingExplicitChangedFiles;

const backendProductionPrefixes = [
  "alert-service/src/main/java/",
  "alert-service/src/main/resources/",
  "transaction-ingest-service/src/main/java/",
  "feature-enricher-service/src/main/java/",
  "fraud-scoring-service/src/main/java/",
  "audit-trust-authority/src/main/java/",
  "ml-inference-service/"
];
// Reviewed corrections for transaction feedback, scored search, and response contracts.
// Keep this exact-file exception narrow; other backend production paths remain blocked.
const allowedBackendFiles = new Set([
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
]);
const allowedEndpointFiles = new Set([
  "analyst-console-ui/src/api/alertsApi.js",
  "analyst-console-ui/src/api/alertsApi.ts"
]);
const workspaceRuntimePrefixes = [
  "analyst-console-ui/src/workspace/"
];
const existingIdempotencyKeyHelper = "analyst-console-ui/src/utils/idempotencyKey.ts";
// This guard must contain literal route fragments so it can detect endpoint additions in UI code.
const apiClientEndpointGuard = "scripts/check-api-client-scope.mjs";
const scriptPath = "scripts/check-workspace-runtime-ownership-scope.mjs";
const forbiddenWorkflowPattern = /\b(assign(?:ment)?|bulk|mass[ -]?action|optimistic|Kafka|outbox|finality|idempotency)\b/i;
const forbiddenExportWorkflowPattern = /\bexport\s+(workflow|button|action|csv|download|file|report|data|results)\b/i;
const prefetchPattern = /\b(prefetch|pre-load|preload|warm[ -]?up)\b/i;
const newAuthModePattern = /\b(new auth mode|auth mode|oidc mode|bearer mode|session mode)\b/i;
const defaultWrapperPattern = /from\s+["'](?:[^"']*\/)?api\/alertsApi(?:\.[jt]sx?)?["']/;
const governanceFiles = new Set([
  "scripts/check-doc-overclaims.mjs",
  "scripts/check-scope-guard-helpers-smoke.mjs",
  "scripts/compare-ci-jobs.mjs",
  "scripts/scope-guards/scopeGuardHelpers.mjs"
]);

for (const file of changedFiles) {
  const normalized = file.replaceAll("\\", "/");
  if (enforceBackendScope
      && backendProductionPrefixes.some((prefix) => normalized.startsWith(prefix))
      && !allowedBackendFiles.has(normalized)) {
    violations.push(`${normalized}: workspace runtime ownership is frontend-only; backend production code/resources must not change.`);
  }
  if (!isCheckedTextFile(normalized) || isOutOfScopeFrontendInfrastructure(normalized)) {
    continue;
  }

  const diff = usingExplicitChangedFiles ? fileContentAsAddedLines(normalized) : git(["diff", "--unified=0", `${diffBase()}...HEAD`, "--", normalized]);
  for (const line of diff.split(/\r?\n/).filter((entry) => entry.startsWith("+") && !entry.startsWith("+++"))) {
    const sourceLine = line.replace(/^\+\s*/, "");
    if (!allowedEndpointFiles.has(normalized)
        && normalized !== apiClientEndpointGuard
        && !isOwnedApiClientContractTest(normalized)
        && !isWorkspaceDetailScopeGuardTest(normalized)
        && !isReviewedSecurityInfrastructureFile(normalized)
        && !normalized.startsWith("scripts/ci/")
        && !normalized.startsWith(".github/workflows/")
        && /["']\/(?:api|governance|system|bff)\//.test(sourceLine)) {
      violations.push(`${normalized}: endpoint strings must stay behind the API client boundary.`);
    }
    if (normalized.startsWith("analyst-console-ui/src/")
        && !isAllowedNarrativeFile(normalized)
        && !isOwnedApiClientContractTest(normalized)
        && introducesForbiddenScope(sourceLine, normalized)
        && !isAllowedFeedbackApiClientScope(normalized, sourceLine)) {
      violations.push(`${normalized}: workspace runtime ownership must not introduce product workflow, idempotency, Kafka/outbox/finality, auth mode, or speculative prefetch semantics.`);
    }
    if (isWorkspaceRuntimeFile(normalized)
        && defaultWrapperPattern.test(sourceLine)
        && !isRuntimeClientFactoryImport(normalized, sourceLine)) {
      violations.push(`${normalized}: workspace/runtime/container code must not import default API wrappers.`);
    }
    if (normalized.startsWith("analyst-console-ui/src/")
        && !isAllowedRawFetchFile(normalized)
        && !isReviewedSecurityInfrastructureFile(normalized)
        && /\bfetch\s*\(/.test(sourceLine)) {
      violations.push(`${normalized}: raw fetch is only allowed inside API/auth layers.`);
    }
  }
}

const changedPaths = changedFiles.map((file) => file.replaceAll("\\", "/"));
for (const shellPath of changedPaths.filter((file) => /^analyst-console-ui\/src\/workspace\/WorkspaceDashboardShell\.[jt]sx$/.test(file))) {
  const shellSource = readFile(shellPath);
  if (/useAnalystWorkspaceRuntime/.test(shellSource)) {
    violations.push(`${shellPath}: WorkspaceDashboardShell must not import workspace-specific runtime hooks.`);
  }
  if (/useFraudCaseWorkQueue|useAlertQueue|useScoredTransactionStream|useGovernanceQueue|useGovernanceAnalytics/.test(shellSource)) {
    violations.push(`${shellPath}: WorkspaceDashboardShell must not own workspace-specific data hooks.`);
  }
}

for (const registryPath of changedPaths.filter((file) => /^analyst-console-ui\/src\/workspace\/WorkspaceRouteRegistry\.[jt]sx?$/.test(file))) {
  const registrySource = readFile(registryPath);
  if (/apiClient|authProvider|authorit/i.test(registrySource) || /\bfetch\s*\(/.test(registrySource)) {
    violations.push(`${registryPath}: WorkspaceRouteRegistry must stay declarative and must not compute auth or call APIs.`);
  }
}

for (const staleRefreshFile of [
  "analyst-console-ui/src/workspace/useWorkspaceRefreshController.js",
  "analyst-console-ui/src/workspace/useWorkspaceRefreshController.ts",
  "analyst-console-ui/src/workspace/useWorkspaceRefreshController.test.ts",
  "analyst-console-ui/src/workspace/useWorkspaceRefreshController.test.ts"
]) {
  if (existsSync(join(repoRoot, staleRefreshFile))) {
    violations.push(`${staleRefreshFile}: workspace refresh semantics must use workspaceRefreshContract, not the stale refresh controller.`);
  }
}

for (const file of changedPaths) {
  if (/^analyst-console-ui\/src\/workspace\/[A-Za-z]+WorkspaceRuntime\.[jt]sx?$/.test(file)) {
    const source = readFile(file);
    if (/useWorkspaceCounters/.test(source)) {
      violations.push(`${file}: shared counters must remain shell-owned; workspace runtimes must not call useWorkspaceCounters.`);
    }
  }
}

if (violations.length > 0) {
  console.error("Workspace runtime ownership scope guard failed:");
  for (const violation of violations) {
    console.error(`- ${violation}`);
  }
  process.exit(1);
}

function introducesForbiddenScope(sourceLine, file) {
  if (/^export\s+(async\s+)?(function|const|let|var|class)\b/.test(sourceLine)) {
    return false;
  }
  if (/^export\s+(default|\{|\*)\b/.test(sourceLine)) {
    return false;
  }
  const isExistingIdempotencyFailureDiagnostic = file === existingIdempotencyKeyHelper
    && sourceLine === 'throw new Error("Web Crypto is required to create an idempotency key.");';
  return (forbiddenWorkflowPattern.test(sourceLine) && !isExistingIdempotencyFailureDiagnostic)
    || containsAnalystWorkflowClaim(sourceLine)
    || forbiddenExportWorkflowPattern.test(sourceLine)
    || /\b(export|download)\s+(csv|file|report|data|results)\b/i.test(sourceLine)
    || /\b(onExport|handleExport|export[A-Z][A-Za-z]*)\b/.test(sourceLine)
    || prefetchPattern.test(sourceLine)
    || newAuthModePattern.test(sourceLine);
}

function isAllowedFeedbackApiClientScope(file, sourceLine) {
  return allowedEndpointFiles.has(file)
    && /submitEngineIntelligenceFeedback|engine-intelligence\/feedback|idempotencyKey|X-Idempotency-Key/.test(sourceLine);
}

function isWorkspaceDetailScopeGuardTest(file) {
  return file === "analyst-console-ui/src/components/EngineIntelligencePanelScopeGuard.test.ts";
}

function isCheckedTextFile(file) {
  return file.startsWith("analyst-console-ui/src/")
    || file.startsWith("analyst-console-ui/package.json")
    || file.startsWith("scripts/")
    || file.startsWith(".github/workflows/")
    || file.startsWith("docs/");
}

function isOutOfScopeFrontendInfrastructure(file) {
  return file.startsWith("analyst-console-ui/src/auth/")
    || /\.(test|spec)\.[jt]sx?$/.test(file)
    || /\/generated[^/]*\.[jt]sx?$/.test(file);
}

function isAllowedNarrativeFile(file) {
  return isScopeGuardScript(file)
    || governanceFiles.has(file)
    || file.startsWith("scripts/ci/")
    || file.startsWith("docs/")
    || file.startsWith(".github/workflows/")
    || /\.(test|spec)\.[jt]sx?$/.test(file);
}

function isScopeGuardScript(file) {
  return file.startsWith("scripts/check-") && file.endsWith("-scope.mjs");
}

function isWorkspaceRuntimeFile(file) {
  return workspaceRuntimePrefixes.some((prefix) => file.startsWith(prefix))
    && !/\.(test|spec)\.[jt]sx?$/.test(file);
}

function isRuntimeClientFactoryImport(file, sourceLine) {
  return /^analyst-console-ui\/src\/workspace\/WorkspaceRuntimeProvider\.[jt]sx$/.test(file)
    && /^import\s*\{\s*createAlertsApiClient\s*\}\s*from\s*["']\.\.\/api\/alertsApi(?:\.[jt]s)?["'];?$/.test(sourceLine);
}

function isAllowedRawFetchFile(file) {
  return file.startsWith("analyst-console-ui/src/api/")
    || file.startsWith("analyst-console-ui/src/auth/")
    || file === scriptPath
    || /\.(test|spec)\.[jt]sx?$/.test(file);
}

function resolveChangedFiles() {
  const explicit = process.env.WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_CHANGED_FILES;
  if (explicit) {
    return explicit.split(/[\r\n,]+/).map((entry) => entry.trim()).filter(Boolean);
  }
  const base = diffBase();
  if (!assertRefExists(base)) {
    if (process.env.WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_ALLOW_HEAD_FALLBACK === "true") {
      return git(["diff", "--name-only", "HEAD~1..HEAD"]).split(/\r?\n/).filter(Boolean);
    }
    console.error(`Cannot resolve workspace runtime ownership scope base ref ${base}`);
    process.exit(1);
  }
  return git(["diff", "--name-only", `${base}...HEAD`]).split(/\r?\n/).filter(Boolean);
}

function diffBase() {
  return process.env.WORKSPACE_RUNTIME_OWNERSHIP_SCOPE_BASE || `origin/${process.env.GITHUB_BASE_REF || "master"}`;
}

function assertRefExists(ref) {
  try {
    git(["rev-parse", "--verify", ref]);
    return true;
  } catch {
    return false;
  }
}

function fileContentAsAddedLines(file) {
  try {
    return readFile(file).split(/\r?\n/).map((line) => `+${line}`).join("\n");
  } catch {
    return "";
  }
}

function readFile(file) {
  const absolute = join(repoRoot, file);
  if (existsSync(absolute)) return readFileSync(absolute, "utf8");

  const extensionless = file.replace(/\.[jt]sx?$/, "");
  for (const extension of [".tsx", ".ts", ".jsx", ".js"]) {
    const candidate = join(repoRoot, extensionless + extension);
    if (existsSync(candidate)) return readFileSync(candidate, "utf8");
  }
  return "";
}

function git(args, { allowFailure = false } = {}) {
  try {
    return execFileSync("git", ["-c", `safe.directory=${safeRepoRoot}`, "-C", repoRoot, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch (error) {
    if (allowFailure) {
      return "";
    }
    throw error;
  }
}
