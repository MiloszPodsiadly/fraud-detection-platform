import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workspaceDir = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(workspaceDir, "..");

describe("SuspiciousTransaction summary active surface guard", () => {
  it("keeps the summary endpoint owned by the mounted workspace overview metric", () => {
    const shell = source(resolve(workspaceDir, "WorkspaceDashboardShell.tsx"));
    const counters = source(resolve(workspaceDir, "useWorkspaceCounters.ts"));
    const overview = source(resolve(workspaceDir, "WorkspaceOverviewMetrics.tsx"));
    const api = source(resolve(srcDir, "api", "alertsApi.ts"));

    expect(shell).toContain("useWorkspaceCounters({");
    expect(counters).toContain("promise: apiClient.getSuspiciousTransactionSummary({ signal })");
    expect(api).toMatch(/getSuspiciousTransactionSummary:\s*\(requestOptions\?:\s*RequestOptions\)\s*=>\s*request\("\/internal\/suspicious-transactions\/summary", requestOptions\)/);
    expect(overview).toContain("workspaceCounters.suspiciousTransactions");
  });
});

function source(path) {
  return readFileSync(path, "utf8");
}
