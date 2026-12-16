export const GRAPH_INVESTIGATION_MAX_RESPONSE_BYTES = 16_384;

const graphStates = ["VERIFIED_BOUNDED", "PENDING", "UNAVAILABLE", "DENIED", "CONFLICT"] as const;
const graphReasons = [
  "NONE",
  "OWNER_UNAVAILABLE",
  "SOURCE_UNAVAILABLE",
  "COVERAGE_UNAVAILABLE",
  "SCOPE_MISMATCH",
  "REFERENCE_INVALID",
  "RETENTION_EXPIRED",
  "AUTHORITY_REVOKED",
  "GRANT_DENIED",
  "POLICY_UNAVAILABLE",
  "STORE_UNAVAILABLE",
  "CONFLICTING_EVIDENCE",
  "DEADLINE_EXCEEDED",
  "LIMIT_EXCEEDED",
  "TRUNCATED_UNVERIFIED",
  "NOT_SUPPORTED"
] as const;
const nodeKinds = ["ROOT_OCCURRENCE", "DEVICE_PSEUDONYM", "PRIOR_OCCURRENCE"] as const;
const edgeKinds = ["OCCURRENCE_ASSOCIATED_WITH_DEVICE"] as const;
const evidenceSemantics = ["RETROSPECTIVE_ONLY"] as const;

export type GraphProjectionState = typeof graphStates[number];
export type GraphReadReason = typeof graphReasons[number];
export type GraphInvestigationNodeKind = typeof nodeKinds[number];
export type GraphInvestigationEdgeKind = typeof edgeKinds[number];

export interface GraphInvestigationServerLimits {
  maxDepth: number;
  maxNodes: number;
  maxEdges: number;
  maxWindowMillis: number;
  maxHistoryRows: number;
  maxPageSize: number;
  maxQueryTimeMillis: number;
}

export interface GraphInvestigationNode {
  renderId: string;
  kind: GraphInvestigationNodeKind;
  eventTime: string | null;
}

export interface GraphInvestigationEdge {
  fromRenderId: string;
  toRenderId: string;
  kind: GraphInvestigationEdgeKind;
}

export interface GraphInvestigationWitness {
  rootReference: string;
  nodes: GraphInvestigationNode[];
  edges: GraphInvestigationEdge[];
  associationObservedAt: string;
  readAt: string;
}

export interface GraphInvestigationResponse {
  contractVersion: 1;
  state: GraphProjectionState;
  reason: GraphReadReason;
  semantics: "RETROSPECTIVE_ONLY";
  limits: GraphInvestigationServerLimits;
  witness: GraphInvestigationWitness | null;
}

export type GraphInvestigationValidation =
  | { valid: true; response: GraphInvestigationResponse }
  | { valid: false; reason: "INVALID_JSON" | "RESPONSE_TOO_LARGE" | "INVALID_CONTRACT" };

export type GraphInvestigationUiState =
  | { status: "loading" }
  | { status: "verified"; response: GraphInvestigationResponse }
  | { status: "denied" }
  | { status: "unavailable" }
  | { status: "incomplete" }
  | { status: "expired-conflict" }
  | { status: "timeout" };

const responseKeys = ["contractVersion", "state", "reason", "semantics", "limits", "witness"];
const limitKeys = ["maxDepth", "maxNodes", "maxEdges", "maxWindowMillis", "maxHistoryRows", "maxPageSize", "maxQueryTimeMillis"];
const witnessKeys = ["rootReference", "nodes", "edges", "associationObservedAt", "readAt"];
const nodeKeys = ["renderId", "kind", "eventTime"];
const edgeKeys = ["fromRenderId", "toRenderId", "kind"];
// Render identifiers use UUID.randomUUID(): canonical lowercase RFC 4122 UUIDv4 only.
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// UTC seconds with optional canonical millisecond, microsecond, or nanosecond precision.
const instantPattern = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d)(?:\.(\d{3}|\d{6}|\d{9}))?Z$/;

/** Validates the bounded server DTO and returns a fresh object containing only contract fields. */
export function validateGraphInvestigationResponse(value: unknown): GraphInvestigationValidation {
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(value);
  } catch {
    return { valid: false, reason: "INVALID_JSON" };
  }
  if (encoded === undefined) return { valid: false, reason: "INVALID_JSON" };
  if (new TextEncoder().encode(encoded).byteLength > GRAPH_INVESTIGATION_MAX_RESPONSE_BYTES) {
    return { valid: false, reason: "RESPONSE_TOO_LARGE" };
  }

  if (!isRecord(value) || !hasExactKeys(value, responseKeys)
    || value.contractVersion !== 1
    || !isOneOf(value.state, graphStates)
    || !isOneOf(value.reason, graphReasons)
    || !isOneOf(value.semantics, evidenceSemantics)) {
    return { valid: false, reason: "INVALID_CONTRACT" };
  }

  const limits = parseLimits(value.limits);
  if (!limits) return { valid: false, reason: "INVALID_CONTRACT" };

  if (value.state !== "VERIFIED_BOUNDED") {
    if (value.witness !== null || value.reason === "NONE"
      || (value.state === "CONFLICT" && value.reason !== "CONFLICTING_EVIDENCE")) {
      return { valid: false, reason: "INVALID_CONTRACT" };
    }
    return {
      valid: true,
      response: {
        contractVersion: 1,
        state: value.state,
        reason: value.reason,
        semantics: "RETROSPECTIVE_ONLY",
        limits,
        witness: null
      }
    };
  }

  if (value.reason !== "NONE") return { valid: false, reason: "INVALID_CONTRACT" };
  const witness = parseWitness(value.witness, limits);
  if (!witness) return { valid: false, reason: "INVALID_CONTRACT" };
  return {
    valid: true,
    response: {
      contractVersion: 1,
      state: "VERIFIED_BOUNDED",
      reason: "NONE",
      semantics: "RETROSPECTIVE_ONLY",
      limits,
      witness
    }
  };
}

/** Maps only a successfully validated API payload to a display state. */
export function graphInvestigationUiStateFromResponse(value: unknown): GraphInvestigationUiState {
  const validation = validateGraphInvestigationResponse(value);
  if (!validation.valid) return { status: "incomplete" };
  const { response } = validation;
  if (response.state === "VERIFIED_BOUNDED" && response.witness) return { status: "verified", response };
  if (response.state === "DENIED") return { status: "denied" };
  if (response.state === "PENDING") return { status: "loading" };
  if (response.state === "CONFLICT" || response.reason === "RETENTION_EXPIRED"
    || response.reason === "CONFLICTING_EVIDENCE") return { status: "expired-conflict" };
  if (response.reason === "DEADLINE_EXCEEDED") return { status: "timeout" };
  if (response.reason === "TRUNCATED_UNVERIFIED" || response.reason === "LIMIT_EXCEEDED") return { status: "incomplete" };
  return { status: "unavailable" };
}

function parseLimits(value: unknown): GraphInvestigationServerLimits | null {
  if (!isRecord(value) || !hasExactKeys(value, limitKeys)) return null;
  const maxDepth = boundedInteger(value.maxDepth, 1, 2);
  const maxNodes = boundedInteger(value.maxNodes, 1, 128);
  const maxEdges = boundedInteger(value.maxEdges, 1, 256);
  const maxWindowMillis = boundedInteger(value.maxWindowMillis, 1, 2_592_000_000);
  const maxHistoryRows = boundedInteger(value.maxHistoryRows, 1, 1_000);
  const maxPageSize = boundedInteger(value.maxPageSize, 1, 100);
  const maxQueryTimeMillis = boundedInteger(value.maxQueryTimeMillis, 1, 5_000);
  if (maxDepth === null || maxNodes === null || maxEdges === null || maxWindowMillis === null
    || maxHistoryRows === null || maxPageSize === null || maxQueryTimeMillis === null) return null;
  return { maxDepth, maxNodes, maxEdges, maxWindowMillis, maxHistoryRows, maxPageSize, maxQueryTimeMillis };
}

function parseWitness(value: unknown, limits: GraphInvestigationServerLimits): GraphInvestigationWitness | null {
  if (!isRecord(value) || !hasExactKeys(value, witnessKeys)
    || !isUuid(value.rootReference)
    || !Array.isArray(value.nodes) || value.nodes.length !== 3 || value.nodes.length > limits.maxNodes
    || !Array.isArray(value.edges) || value.edges.length !== 2 || value.edges.length > limits.maxEdges
    || limits.maxDepth < 2) return null;

  const nodes: GraphInvestigationNode[] = [];
  for (const candidate of value.nodes) {
    if (!isRecord(candidate) || !hasExactKeys(candidate, nodeKeys) || !isUuid(candidate.renderId)
      || !isOneOf(candidate.kind, nodeKinds)) return null;
    if (candidate.eventTime !== null && !isInstant(candidate.eventTime)) return null;
    if (candidate.kind === "DEVICE_PSEUDONYM" ? candidate.eventTime !== null : candidate.eventTime === null) return null;
    nodes.push({ renderId: candidate.renderId, kind: candidate.kind, eventTime: candidate.eventTime });
  }
  if (new Set(nodes.map((node) => node.renderId)).size !== nodes.length) return null;

  const root = onlyNode(nodes, "ROOT_OCCURRENCE");
  const device = onlyNode(nodes, "DEVICE_PSEUDONYM");
  const prior = onlyNode(nodes, "PRIOR_OCCURRENCE");
  if (!root || !device || !prior || root.renderId !== value.rootReference
    || !isInstant(value.associationObservedAt) || !isInstant(value.readAt)
    || compareInstants(prior.eventTime!, root.eventTime!) >= 0
    || instantDistanceExceeds(prior.eventTime!, root.eventTime!, limits.maxWindowMillis)
    || compareInstants(root.eventTime!, value.readAt) > 0
    || compareInstants(root.eventTime!, value.associationObservedAt) > 0
    || compareInstants(value.associationObservedAt, value.readAt) > 0) return null;

  const edges: GraphInvestigationEdge[] = [];
  for (const candidate of value.edges) {
    if (!isRecord(candidate) || !hasExactKeys(candidate, edgeKeys)
      || !isUuid(candidate.fromRenderId) || !isUuid(candidate.toRenderId)
      || !isOneOf(candidate.kind, edgeKinds) || candidate.fromRenderId === candidate.toRenderId) return null;
    edges.push({ fromRenderId: candidate.fromRenderId, toRenderId: candidate.toRenderId, kind: candidate.kind });
  }

  const expectedEdges: GraphInvestigationEdge[] = [
    { fromRenderId: root.renderId, toRenderId: device.renderId, kind: "OCCURRENCE_ASSOCIATED_WITH_DEVICE" },
    { fromRenderId: prior.renderId, toRenderId: device.renderId, kind: "OCCURRENCE_ASSOCIATED_WITH_DEVICE" }
  ];
  if (expectedEdges.some((expected) => !edges.some((edge) => sameEdge(edge, expected)))) return null;
  return {
    rootReference: value.rootReference,
    nodes,
    edges,
    associationObservedAt: value.associationObservedAt,
    readAt: value.readAt
  };
}

function onlyNode(nodes: GraphInvestigationNode[], kind: GraphInvestigationNodeKind): GraphInvestigationNode | null {
  const matching = nodes.filter((node) => node.kind === kind);
  return matching.length === 1 ? matching[0] ?? null : null;
}

function sameEdge(left: GraphInvestigationEdge, right: GraphInvestigationEdge): boolean {
  return left.fromRenderId === right.fromRenderId && left.toRenderId === right.toRenderId && left.kind === right.kind;
}

function boundedInteger(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}

function isInstant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = instantPattern.exec(value);
  if (!match) return false;
  const second = Date.parse(`${match[1]}Z`);
  return Number.isFinite(second) && new Date(second).toISOString().slice(0, 19) === match[1];
}

function compareInstants(left: string, right: string): number {
  const normalize = (value: string) => {
    const match = instantPattern.exec(value);
    return match ? `${match[1]}.${(match[2] ?? "").padEnd(9, "0")}Z` : value;
  };
  const normalizedLeft = normalize(left);
  const normalizedRight = normalize(right);
  return normalizedLeft < normalizedRight ? -1 : normalizedLeft > normalizedRight ? 1 : 0;
}

function instantDistanceExceeds(earlier: string, later: string, maximumMillis: number): boolean {
  const earlierNanos = epochNanos(earlier);
  const laterNanos = epochNanos(later);
  return earlierNanos === null || laterNanos === null
    || laterNanos - earlierNanos > BigInt(maximumMillis) * 1_000_000n;
}

function epochNanos(value: string): bigint | null {
  const match = instantPattern.exec(value);
  if (!match) return null;
  const epochMillis = Date.parse(`${match[1]}Z`);
  if (!Number.isFinite(epochMillis)) return null;
  const epochSeconds = Math.trunc(epochMillis / 1_000);
  const fraction = BigInt((match[2] ?? "").padEnd(9, "0"));
  return BigInt(epochSeconds) * 1_000_000_000n + fraction;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === expected.length && expected.every((key) => Object.hasOwn(value, key));
}

function isOneOf<const Values extends readonly string[]>(value: unknown, values: Values): value is Values[number] {
  return typeof value === "string" && values.some((candidate) => candidate === value);
}
