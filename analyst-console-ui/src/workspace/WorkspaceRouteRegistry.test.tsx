import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  WORKSPACE_ROUTE_ENTRIES,
  WORKSPACE_ROUTE_ORDER,
  WORKSPACE_ROUTE_REGISTRY,
  resolveWorkspaceRoute,
  resolveWorkspaceRouteResult
} from "./WorkspaceRouteRegistry.tsx";

const registrySource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "WorkspaceRouteRegistry.tsx"), "utf8");

describe("WorkspaceRouteRegistry", () => {
  it("contains every workspace route with declarative metadata", () => {
    const expectedOrder = [
      "operationsOverview",
      "transactionScoring",
      "fraudTransaction",
      "suspiciousTransactions",
      "analyst",
      "reports",
      "shadowPerformance",
      "policyGovernance",
      "policySecurity",
      "compliance"
    ];

    expect(WORKSPACE_ROUTE_ORDER).toEqual(expectedOrder);
    expect(new Set(WORKSPACE_ROUTE_ORDER).size).toBe(WORKSPACE_ROUTE_ORDER.length);
    expect(WORKSPACE_ROUTE_ORDER.toSorted()).toEqual(Object.keys(WORKSPACE_ROUTE_REGISTRY).toSorted());
    expect(WORKSPACE_ROUTE_ENTRIES.map((route) => route.key)).toEqual(expectedOrder);

    for (const route of WORKSPACE_ROUTE_ENTRIES) {
      expect(route).toEqual(expect.objectContaining({
        key: expect.any(String),
        label: expect.any(String),
        navigationLabel: expect.any(String),
        routeValue: expect.any(String),
        href: expect.any(String),
        capabilityKey: expect.any(String),
        Runtime: expect.any(Function)
      }));
      expect(route.heading).toEqual(expect.objectContaining({ label: expect.any(String) }));
    }
  });

  it("resolves unknown workspace keys to the analyst default with explicit metadata", () => {
    expect(resolveWorkspaceRoute("unknown")).toBe(WORKSPACE_ROUTE_REGISTRY.analyst);
    expect(resolveWorkspaceRouteResult("unknown")).toEqual({
      route: WORKSPACE_ROUTE_REGISTRY.analyst,
      wasInvalid: true,
      requestedKey: "unknown"
    });
  });

  it("references only known runtime capability keys", () => {
    const knownCapabilityKeys = new Set([
      "canReadOperationsOverview",
      "canReadFraudCases",
      "canReadAlerts",
      "canReadTransactions",
      "canReadSuspiciousTransactions",
      "canReadGovernanceAdvisories",
      "canReadModelGovernance",
      "canReadPolicyGovernance",
      "canReadPolicySecurity"
    ]);

    expect(WORKSPACE_ROUTE_ENTRIES.every((route) => knownCapabilityKeys.has(route.capabilityKey))).toBe(true);
  });

  it("does not become an API or authorization engine", () => {
    expect(registrySource).not.toMatch(/apiClient|authProvider|authorit/i);
    expect(registrySource).not.toMatch(/session|roles|allowed|hasAuthority/);
    expect(registrySource).not.toMatch(/includes\(["']authority/);
    expect(registrySource).not.toMatch(/\bfetch\s*\(/);
    expect(registrySource).not.toMatch(/from\s+["'][^"']*\/api\//);
    expect(registrySource).not.toMatch(/\/(?:api|governance|system|bff)\//);
  });
});
