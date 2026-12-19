import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deriveEngineIntelligenceResponseStatus } from "../engineIntelligence/engineIntelligenceContractValidation.js";

export interface SharedMutationOperation {
  op: "set" | "remove" | "copy" | "swap" | "repeatFrom" | "appendFrom";
  path: string;
  value?: unknown;
  from?: string;
  with?: string;
  count?: number;
}

export interface SharedMutationCase {
  caseId: string;
  baseFixture?: string;
  operations: readonly SharedMutationOperation[];
}

export function readSharedEngineIntelligenceFixture<T = Record<string, unknown>>(name: string): T {
  return JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence",
    name
  ), "utf8")) as T;
}

/** Builds the public API shape, applying mutations after SKIPPED is translated to NOT_APPLICABLE. */
export function publicEngineIntelligenceMutation(mutationCase: SharedMutationCase): Record<string, unknown> {
  const baseFixture = mutationCase.baseFixture
    ?? readSharedEngineIntelligenceFixture<{ baseFixture: string }>("engine_intelligence_public_boundary_cases.json").baseFixture;
  const response = publicEngineIntelligenceFixture(baseFixture);
  for (const operation of mutationCase.operations) {
    applyOperation(response, operation);
  }
  return response;
}

export function publicEngineIntelligenceFixture(name: string): Record<string, unknown> {
  const response = JSON.parse(JSON.stringify(readSharedEngineIntelligenceFixture(name))) as Record<string, unknown>;
  const engines = response.engines;
  if (Array.isArray(engines)) {
    for (const engine of engines) {
      if (isRecord(engine) && engine.status === "SKIPPED") {
        engine.status = "NOT_APPLICABLE";
      }
    }
  }
  const warnings = response.warnings;
  try {
    response.status = deriveEngineIntelligenceResponseStatus(
      response.engines as never,
      warnings as never
    );
  } catch {
    response.status = "DEGRADED";
  }
  return response;
}

export function publicEngineIntelligenceApiPayload(
  mutationCase: SharedMutationCase,
  transactionId = "txn-public-boundary"
): Record<string, unknown> {
  const response = publicEngineIntelligenceMutation(mutationCase);
  const engines = response.engines;
  const diagnosticSignals = response.diagnosticSignals;
  const warnings = response.warnings;
  return {
    ...response,
    transactionId,
    available: true,
    engineCount: Array.isArray(engines) ? engines.length : 0,
    diagnosticSignalCount: Array.isArray(diagnosticSignals) ? diagnosticSignals.length : 0,
    warningCount: Array.isArray(warnings) ? warnings.length : 0
  };
}

export function applyOperation(root: Record<string, unknown>, operation: SharedMutationOperation): void {
  switch (operation.op) {
    case "set":
      writePath(root, operation.path, structuredClone(operation.value));
      return;
    case "remove":
      removePath(root, operation.path);
      return;
    case "copy":
      writePath(root, operation.path, structuredClone(readPath(root, required(operation.from))));
      return;
    case "swap": {
      const current = structuredClone(readPath(root, operation.path));
      const other = structuredClone(readPath(root, required(operation.with)));
      writePath(root, operation.path, other);
      writePath(root, required(operation.with), current);
      return;
    }
    case "repeatFrom": {
      const source = readPath(root, required(operation.from));
      writePath(root, operation.path, Array.from({ length: operation.count ?? 0 }, () => structuredClone(source)));
      return;
    }
    case "appendFrom": {
      const target = readPath(root, operation.path);
      if (!Array.isArray(target)) throw new Error("Mutation target is not an array");
      target.push(structuredClone(readPath(root, required(operation.from))));
      return;
    }
  }
}

function readPath(root: unknown, path: string): unknown {
  return path.split("/").reduce<unknown>((current, segment) => {
    if (Array.isArray(current)) return current[Number(segment)];
    if (isRecord(current)) return current[segment];
    throw new Error("Mutation path does not identify a value");
  }, root);
}

function writePath(root: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split("/");
  if (segments.length === 1) {
    root[segments[0] ?? ""] = value;
    return;
  }
  const parent = readPath(root, segments.slice(0, -1).join("/"));
  const property = segments.at(-1) ?? "";
  if (Array.isArray(parent)) {
    parent[Number(property)] = value;
  } else if (isRecord(parent)) {
    parent[property] = value;
  } else {
    throw new Error("Mutation target is not a container");
  }
}

function removePath(root: Record<string, unknown>, path: string): void {
  const segments = path.split("/");
  if (segments.length === 1) {
    delete root[segments[0] ?? ""];
    return;
  }
  const parent = readPath(root, segments.slice(0, -1).join("/"));
  const property = segments.at(-1) ?? "";
  if (Array.isArray(parent)) {
    parent.splice(Number(property), 1);
  } else if (isRecord(parent)) {
    delete parent[property];
  } else {
    throw new Error("Mutation target is not a container");
  }
}

function required(value: string | undefined): string {
  if (typeof value !== "string") throw new Error("Mutation operation is missing a source path");
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
