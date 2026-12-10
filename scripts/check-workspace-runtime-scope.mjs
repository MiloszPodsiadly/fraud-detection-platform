import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const safeRepoRoot = repoRoot.replaceAll("\\", "/");
const usingExplicitChangedFiles = Boolean(process.env.WORKSPACE_RUNTIME_SCOPE_CHANGED_FILES);
const changedFiles = resolveChangedFiles();
const violations = [];
const enforceBackendScope = usingExplicitChangedFiles;

const backendProductionPrefixes = [
  "alert-service/src/main/java/",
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
const authSensitiveFrontendPrefixes = [
  "analyst-console-ui/src/workspace/",
  "analyst-console-ui/src/components/",
  "analyst-console-ui/src/pages/",
  "analyst-console-ui/src/fraudCases/"
];
const blockedDefaultApiWrappers = [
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
const blockedWrapperPattern = new RegExp(`\\b(${blockedDefaultApiWrappers.join("|")})\\b`);

for (const file of changedFiles) {
  const normalized = file.replaceAll("\\", "/");
  if (enforceBackendScope
      && backendProductionPrefixes.some((prefix) => normalized.startsWith(prefix))
      && !allowedBackendFiles.has(normalized)) {
    violations.push(`${normalized}: workspace runtime scope is frontend-only; backend production code must not change.`);
  }
  if (!isWorkspaceSourceFile(normalized)) {
    continue;
  }
  const diff = usingExplicitChangedFiles
    ? fileContentAsAddedLines(normalized)
    : git(["diff", "--unified=0", `${diffBase()}...HEAD`, "--", normalized]);
  for (const line of diff.split(/\r?\n/).filter((entry) => entry.startsWith("+") && !entry.startsWith("+++"))) {
    if (!allowedEndpointFiles.has(normalized) && /["']\/(?:api|governance|system|bff)\//.test(line)) {
      violations.push(`${normalized}: route calls must go through API client boundary.`);
    }
    if (introducesForbiddenWorkflow(withoutLocationNavigation(line))) {
      violations.push(`${normalized}: export, bulk, assignment, or mass-action workflows are outside workspace runtime scope.`);
    }
    if (isAuthSensitiveFrontendFile(normalized) && introducesDirectDefaultApiWrapperUsage(line)) {
      violations.push(`${normalized}: workspace code must use runtime-provided API clients, not default API wrapper calls.`);
    }
  }
}

if (violations.length > 0) {
  console.error("Workspace runtime scope guard failed:");
  for (const violation of violations) {
    console.error(`- ${violation}`);
  }
  process.exit(1);
}

function resolveChangedFiles() {
  const explicit = process.env.WORKSPACE_RUNTIME_SCOPE_CHANGED_FILES;
  if (explicit) {
    return explicit.split(/[\r\n,]+/).map((entry) => entry.trim()).filter(Boolean);
  }
  const base = diffBase();
  if (!assertRefExists(base)) {
    if (process.env.WORKSPACE_RUNTIME_SCOPE_ALLOW_HEAD_FALLBACK === "true") {
      return git(["diff", "--name-only", "HEAD~1..HEAD"]).split(/\r?\n/).filter(Boolean);
    }
    console.error(`Cannot resolve workspace runtime scope base ref ${base}`);
    process.exit(1);
  }
  return git(["diff", "--name-only", `${base}...HEAD`]).split(/\r?\n/).filter(Boolean);
}

function diffBase() {
  return process.env.WORKSPACE_RUNTIME_SCOPE_BASE || `origin/${process.env.GITHUB_BASE_REF || "master"}`;
}

function assertRefExists(ref) {
  try {
    git(["rev-parse", "--verify", ref]);
    return true;
  } catch {
    return false;
  }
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

function introducesForbiddenWorkflow(diffLine) {
  const sourceLine = diffLine.replace(/^\+\s*/, "");
  if (/^export\s+(async\s+)?(function|const|let|var|class)\b/.test(sourceLine)) {
    return false;
  }
  if (/^export\s+(default|\{|\*)\b/.test(sourceLine)) {
    return false;
  }
  return /\b(bulk|assign(?:ment)?|mass action)\b/i.test(sourceLine)
    || /\bexport\s+(workflow|button|action|csv|download|file|report|data|results)\b/i.test(sourceLine)
    || /\b(export|download)\s+(csv|file|report|data|results)\b/i.test(sourceLine)
    || /\b(onExport|handleExport|export[A-Z][A-Za-z]*)\b/.test(sourceLine);
}

function isAuthSensitiveFrontendFile(file) {
  return authSensitiveFrontendPrefixes.some((prefix) => file.startsWith(prefix));
}

function introducesDirectDefaultApiWrapperUsage(diffLine) {
  const sourceLine = diffLine.replace(/^\+\s*/, "");
  return (
    /from\s+["'](?:[^"']*\/)?api\/alertsApi(?:\.[jt]sx?)?["']/.test(sourceLine)
    || /\balertsApi\./.test(sourceLine)
  ) && blockedWrapperPattern.test(sourceLine);
}

function isWorkspaceSourceFile(file) {
  return file.startsWith("analyst-console-ui/src/")
    && !file.startsWith("analyst-console-ui/src/auth/")
    && !/\.(test|spec)\.[jt]sx?$/.test(file)
    && !/\/generated[^/]*\.[jt]sx?$/.test(file);
}

function fileContentAsAddedLines(file) {
  const absolute = join(repoRoot, file);
  return existsSync(absolute)
    ? readFileSync(absolute, "utf8").split(/\r?\n/).map((line) => `+${line}`).join("\n")
    : "";
}

function withoutLocationNavigation(line) {
  return line.replace(/\b(?:window|globalThis)\.location\.assign\s*\([^)]*\)/g, "");
}
