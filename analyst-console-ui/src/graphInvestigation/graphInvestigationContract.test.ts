import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GRAPH_INVESTIGATION_MAX_RESPONSE_BYTES,
  validateGraphInvestigationResponse
} from "./graphInvestigationContract.js";

interface VectorOperation {
  op: "set" | "remove" | "append";
  path: string;
  value?: unknown;
}

interface ContractVector {
  name: string;
  valid: boolean;
  operations: VectorOperation[];
}

const corpusRoot = resolve(process.cwd(), "../feature-enricher-service/src/test/resources/graph-investigation");
const canonicalResponse = JSON.parse(readFileSync(resolve(corpusRoot, "positive-response-v1.json"), "utf8")) as Record<string, unknown>;
const vectors = JSON.parse(readFileSync(resolve(corpusRoot, "response-v1-vectors.json"), "utf8")) as ContractVector[];

describe("shared graph investigation v1 wire contract", () => {
  it("accepts the canonical Java response fixture without exceeding its wire byte limit", () => {
    const encoded = JSON.stringify(canonicalResponse);
    expect(new TextEncoder().encode(encoded).byteLength).toBeLessThanOrEqual(GRAPH_INVESTIGATION_MAX_RESPONSE_BYTES);
    expect(validateGraphInvestigationResponse(canonicalResponse).valid).toBe(true);
  });

  it.each(vectors)("$name: TypeScript agrees with the shared Java compatibility verdict", (vector) => {
    const candidate = structuredClone(canonicalResponse);
    for (const operation of vector.operations) applyOperation(candidate, operation);
    expect(validateGraphInvestigationResponse(candidate).valid, vector.name).toBe(vector.valid);
  });

  it("accepts integral-valued JSON numbers and rejects oversized response objects", () => {
    const integralVersionAndLimit = JSON.parse(JSON.stringify(canonicalResponse)
      .replace('"contractVersion":1', '"contractVersion":1.0')
      .replace('"maxDepth":2', '"maxDepth":2.0')) as Record<string, unknown>;
    expect(validateGraphInvestigationResponse(integralVersionAndLimit).valid).toBe(true);

    const oversized = structuredClone(canonicalResponse);
    oversized["testOnlyOversizedField"] = "x".repeat(GRAPH_INVESTIGATION_MAX_RESPONSE_BYTES);
    expect(validateGraphInvestigationResponse(oversized)).toEqual({ valid: false, reason: "RESPONSE_TOO_LARGE" });
  });
});

function applyOperation(root: Record<string, unknown>, operation: VectorOperation): void {
  if (operation.op === "append") {
    const target = getAt(root, operation.path);
    if (!Array.isArray(target)) throw new Error(`Vector append target is not an array: ${operation.path}`);
    target.push(operation.value);
    return;
  }

  const segments = pointerSegments(operation.path);
  const key = segments.pop();
  if (key === undefined) throw new Error("Vector operation cannot replace the response root");
  const parent = segments.length === 0 ? root : getAt(root, `/${segments.join("/")}`);
  if (Array.isArray(parent)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= parent.length) throw new Error(`Invalid vector array index: ${key}`);
    if (operation.op === "remove") parent.splice(index, 1);
    else parent[index] = operation.value;
    return;
  }
  if (!isRecord(parent)) throw new Error(`Invalid vector path parent: ${operation.path}`);
  if (operation.op === "remove") delete parent[key];
  else parent[key] = operation.value;
}

function getAt(root: unknown, pointer: string): unknown {
  let current = root;
  for (const segment of pointerSegments(pointer)) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) throw new Error(`Invalid vector index: ${segment}`);
      current = current[index];
    } else if (isRecord(current)) {
      current = current[segment];
    } else {
      throw new Error(`Invalid vector path: ${pointer}`);
    }
  }
  return current;
}

function pointerSegments(pointer: string): string[] {
  if (!pointer.startsWith("/")) throw new Error(`Vector path must be a JSON pointer: ${pointer}`);
  return pointer.slice(1).split("/").map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
