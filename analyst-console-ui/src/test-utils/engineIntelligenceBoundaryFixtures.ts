import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  areDiagnosticSignalsCoherent,
  deriveEngineIntelligenceResponseStatus,
  hasRequiredRulesMlEngineSet,
  isCanonicalEngineIntelligenceTimestamp,
  isComparisonCoherent,
  isComparisonShape,
  isDedicatedDiagnosticSignalShape,
  isDedicatedEngineShape,
  isDiagnosticSignalShape,
  isEngineIntelligenceResponseShape,
  isEngineShape,
  isPublicDiagnosticSignalShape,
  isPublicEngineShape,
  isWarningShape
} from "../engineIntelligence/engineIntelligenceContractValidation.js";
import type {
  DedicatedEngineDiagnosticSignal,
  DedicatedEngineResult,
  EngineComparison,
  EngineDiagnosticSignal,
  EngineResult,
  EngineWarning
} from "../engineIntelligence/engineIntelligenceContractTypes.js";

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

export interface EmbeddedEngineIntelligenceFixture extends Record<string, unknown> {
  status: "AVAILABLE" | "ABSENT" | "UNAVAILABLE" | "DEGRADED";
  generatedAt: string | null;
  comparison: EngineComparison | null;
  engines: EngineResult[];
  diagnosticSignals: EngineDiagnosticSignal[];
  warnings: EngineWarning[];
}

export interface DedicatedEngineIntelligenceFixture extends Record<string, unknown> {
  transactionId: string;
  available: true;
  generatedAt: string;
  comparison: EngineComparison;
  engineCount: number;
  diagnosticSignalCount: number;
  warningCount: number;
  engines: DedicatedEngineResult[];
  diagnosticSignals: DedicatedEngineDiagnosticSignal[];
  warnings: EngineWarning[];
}

export function readSharedEngineIntelligenceFixture<T = Record<string, unknown>>(name: string): T {
  return JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence",
    name
  ), "utf8")) as T;
}

/** Starts from the Java-serialized embedded response, then applies one corpus mutation. */
export function publicEngineIntelligenceMutation(mutationCase: SharedMutationCase): EmbeddedEngineIntelligenceFixture {
  const corpus = readSharedEngineIntelligenceFixture<unknown>("engine_intelligence_public_boundary_cases.json");
  if (!isRecord(corpus) || corpus.baseFixture !== "embedded_transaction_engine_intelligence_available.json") {
    throw new Error("ENGINE_INTELLIGENCE_EMBEDDED_CORPUS_BASELINE_INVALID");
  }
  const response = embeddedEngineIntelligenceFixture(corpus.baseFixture);
  if (!isEngineIntelligenceResponseShape(response)) {
    throw new Error("ENGINE_INTELLIGENCE_EMBEDDED_CORPUS_BASELINE_REJECTED");
  }
  for (const operation of mutationCase.operations) {
    applyOperation(response, operation);
  }
  return response;
}

/** Maps an internal summary example for tests that specifically exercise the public-status translation. */
export function mappedEmbeddedFixtureFromInternalSummary(name: string): EmbeddedEngineIntelligenceFixture {
  const summary = readSharedEngineIntelligenceFixture<unknown>(name);
  if (!isRecord(summary) || !isString(summary.generatedAt) || !isComparisonShape(summary.comparison)) {
    throw new Error("ENGINE_INTELLIGENCE_PUBLIC_SUMMARY_FIXTURE_INVALID");
  }
  const engines = requireArray(summary.engines, isEngineShape, "ENGINE_INTELLIGENCE_PUBLIC_SUMMARY_ENGINES_INVALID")
    .map(toPublicEngine);
  const diagnosticSignals = requireArray(
    summary.diagnosticSignals,
    isDiagnosticSignalShape,
    "ENGINE_INTELLIGENCE_PUBLIC_SUMMARY_SIGNALS_INVALID"
  ).map(toPublicDiagnosticSignal);
  const warnings = requireArray(summary.warnings, isWarningShape, "ENGINE_INTELLIGENCE_PUBLIC_SUMMARY_WARNINGS_INVALID");
  if (!engines.every(isPublicEngineShape) || !diagnosticSignals.every(isPublicDiagnosticSignalShape)) {
    throw new Error("ENGINE_INTELLIGENCE_PUBLIC_SUMMARY_MAPPING_INVALID");
  }
  const response: EmbeddedEngineIntelligenceFixture = {
    status: deriveEngineIntelligenceResponseStatus(engines, warnings),
    generatedAt: summary.generatedAt,
    comparison: summary.comparison,
    engines,
    diagnosticSignals,
    warnings
  };
  if (!isEngineIntelligenceResponseShape(response)) {
    throw new Error("ENGINE_INTELLIGENCE_PUBLIC_SUMMARY_RESPONSE_INVALID");
  }
  return response;
}

/** Builds the dedicated API payload using only its Java-serialized read-model baseline. */
export function dedicatedEngineIntelligenceFixture(transactionId: string): DedicatedEngineIntelligenceFixture {
  const payload = readSharedEngineIntelligenceFixture<unknown>("dedicated_read_model_full_response.json");
  const fixture = dedicatedFixtureFromUnknown(payload);
  fixture.transactionId = transactionId;
  return fixture;
}

const DEDICATED_BOUNDARY_EXCLUDED_CASES = new Set([
  "public-engine-status-skipped",
  "public-engine-status-fallback-used",
  "response-status-claims-available-while-ml-times-out"
]);

/** Maps only applicable corpus mutations to the dedicated wire contract. */
export function dedicatedEngineIntelligenceMutationPayload(
  mutationCase: SharedMutationCase,
  transactionId = "txn-dedicated-boundary"
): DedicatedEngineIntelligenceFixture | null {
  if (DEDICATED_BOUNDARY_EXCLUDED_CASES.has(mutationCase.caseId)) return null;
  const response = dedicatedEngineIntelligenceFixture(transactionId);
  for (const operation of mutationCase.operations) {
    const mapped = toDedicatedMutationOperation(operation);
    if (mapped) applyOperation(response, mapped);
  }
  response.engineCount = response.engines.length;
  response.diagnosticSignalCount = response.diagnosticSignals.length;
  response.warningCount = response.warnings.length;
  return response;
}

/** Reads and validates the actual embedded JSON captured from the transaction controller. */
export function embeddedEngineIntelligenceFixture(name: string): EmbeddedEngineIntelligenceFixture {
  const value = readSharedEngineIntelligenceFixture<unknown>(name);
  if (!isRecord(value)
    || !isEmbeddedStatus(value.status)
    || !(value.generatedAt === null || typeof value.generatedAt === "string")
    || !(value.comparison === null || isComparisonShape(value.comparison))) {
    throw new Error("ENGINE_INTELLIGENCE_EMBEDDED_FIXTURE_INVALID");
  }
  const fixture: EmbeddedEngineIntelligenceFixture = {
    status: value.status,
    generatedAt: value.generatedAt,
    comparison: value.comparison,
    engines: requireArray(value.engines, isPublicEngineShape, "ENGINE_INTELLIGENCE_EMBEDDED_ENGINES_INVALID"),
    diagnosticSignals: requireArray(
      value.diagnosticSignals,
      isPublicDiagnosticSignalShape,
      "ENGINE_INTELLIGENCE_EMBEDDED_SIGNALS_INVALID"
    ),
    warnings: requireArray(value.warnings, isWarningShape, "ENGINE_INTELLIGENCE_EMBEDDED_WARNINGS_INVALID")
  };
  if (!isEngineIntelligenceResponseShape(fixture)) {
    throw new Error("ENGINE_INTELLIGENCE_EMBEDDED_FIXTURE_REJECTED");
  }
  return fixture;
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

function dedicatedFixtureFromUnknown(value: unknown): DedicatedEngineIntelligenceFixture {
  if (!isRecord(value)
    || !isString(value.transactionId)
    || value.available !== true
    || !isCanonicalEngineIntelligenceTimestamp(value.generatedAt)
    || !isComparisonShape(value.comparison)) {
    throw new Error("ENGINE_INTELLIGENCE_DEDICATED_FIXTURE_INVALID");
  }
  const engines = requireArray(value.engines, isDedicatedEngineShape, "ENGINE_INTELLIGENCE_DEDICATED_ENGINES_INVALID");
  const diagnosticSignals = requireArray(
    value.diagnosticSignals,
    isDedicatedDiagnosticSignalShape,
    "ENGINE_INTELLIGENCE_DEDICATED_SIGNALS_INVALID"
  );
  const warnings = requireArray(value.warnings, isWarningShape, "ENGINE_INTELLIGENCE_DEDICATED_WARNINGS_INVALID");
  if (!Number.isInteger(value.engineCount) || value.engineCount !== engines.length
    || typeof value.engineCount !== "number"
    || typeof value.diagnosticSignalCount !== "number"
    || !Number.isInteger(value.diagnosticSignalCount) || value.diagnosticSignalCount !== diagnosticSignals.length
    || typeof value.warningCount !== "number"
    || !Number.isInteger(value.warningCount) || value.warningCount !== warnings.length
    || !hasRequiredRulesMlEngineSet(engines)
    || !isComparisonCoherent(value.comparison, engines)
    || !areDiagnosticSignalsCoherent(diagnosticSignals, engines)) {
    throw new Error("ENGINE_INTELLIGENCE_DEDICATED_FIXTURE_INCOHERENT");
  }
  const allowedKeys = new Set([
    "transactionId", "available", "generatedAt", "comparison", "engineCount", "diagnosticSignalCount",
    "warningCount", "engines", "diagnosticSignals", "warnings"
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
    throw new Error("ENGINE_INTELLIGENCE_DEDICATED_FIXTURE_HAS_UNKNOWN_FIELDS");
  }
  return {
    transactionId: value.transactionId,
    available: true,
    generatedAt: value.generatedAt,
    comparison: value.comparison,
    engineCount: value.engineCount,
    diagnosticSignalCount: value.diagnosticSignalCount,
    warningCount: value.warningCount,
    engines,
    diagnosticSignals,
    warnings
  };
}

function toDedicatedMutationOperation(operation: SharedMutationOperation): SharedMutationOperation | null {
  if (operation.path === "status") return null;
  if (operation.op !== "set") return operation;
  if (operation.path.endsWith("/riskLevel") && operation.value === null) {
    return { op: "remove", path: operation.path };
  }
  if (operation.path.endsWith("/status") && operation.value === "NOT_APPLICABLE") {
    return { ...operation, value: "SKIPPED" };
  }
  if (operation.path === "diagnosticSignals" && Array.isArray(operation.value)) {
    const signals = operation.value.map((signal) => {
      if (!isRecord(signal)) throw new Error("ENGINE_INTELLIGENCE_DEDICATED_MUTATION_SIGNAL_INVALID");
      const dedicatedSignal = { ...signal };
      if (dedicatedSignal.riskLevel === null) delete dedicatedSignal.riskLevel;
      if (dedicatedSignal.engineStatus === "NOT_APPLICABLE") dedicatedSignal.engineStatus = "UNAVAILABLE";
      return dedicatedSignal;
    });
    return { ...operation, value: signals };
  }
  return operation;
}

function toPublicEngine(engine: EngineResult): EngineResult {
  const status = engine.status === "SKIPPED"
    ? "NOT_APPLICABLE"
    : engine.status === "FALLBACK_USED" ? "DEGRADED" : engine.status;
  return { ...engine, status };
}

function toPublicDiagnosticSignal(signal: EngineDiagnosticSignal): EngineDiagnosticSignal {
  const engineStatus = signal.engineStatus === "FALLBACK_USED" ? "DEGRADED" : signal.engineStatus;
  return { ...signal, engineStatus };
}

function requireArray<T>(value: unknown, guard: (candidate: unknown) => candidate is T, errorCode: string): T[] {
  if (!Array.isArray(value)) throw new Error(errorCode);
  const result: T[] = [];
  const candidates: unknown[] = value;
  for (const candidate of candidates) {
    if (!guard(candidate)) throw new Error(errorCode);
    result.push(candidate);
  }
  return result;
}

function isEmbeddedStatus(value: unknown): value is EmbeddedEngineIntelligenceFixture["status"] {
  return value === "AVAILABLE" || value === "ABSENT" || value === "UNAVAILABLE" || value === "DEGRADED";
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
