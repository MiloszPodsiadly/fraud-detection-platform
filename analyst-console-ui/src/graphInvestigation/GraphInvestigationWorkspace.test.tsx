import { fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphInvestigationWorkspace } from "./GraphInvestigationWorkspace.js";
import type { GraphInvestigationResponse } from "./graphInvestigationContract.js";
import { graphInvestigationUiStateFromResponse, validateGraphInvestigationResponse } from "./graphInvestigationContract.js";

const syntheticVerifiedResponse: GraphInvestigationResponse = {
  contractVersion: 1,
  state: "VERIFIED_BOUNDED",
  reason: "NONE",
  semantics: "RETROSPECTIVE_ONLY",
  limits: {
    maxDepth: 2,
    maxNodes: 128,
    maxEdges: 256,
    maxWindowMillis: 2_592_000_000,
    maxHistoryRows: 1_000,
    maxPageSize: 100,
    maxQueryTimeMillis: 5_000
  },
  witness: {
    rootReference: "b292a522-0f25-4e8f-80b5-63462c0bc099",
    nodes: [
      { renderId: "b292a522-0f25-4e8f-80b5-63462c0bc099", kind: "ROOT_OCCURRENCE", eventTime: "2026-12-10T12:00:00Z" },
      { renderId: "d9437f72-b233-4622-baa8-b93ab8b8b4ea", kind: "DEVICE_PSEUDONYM", eventTime: null },
      { renderId: "a476269d-66c4-462c-a6e5-80bdd5dd6a8e", kind: "PRIOR_OCCURRENCE", eventTime: "2026-12-09T12:00:00.123456789Z" }
    ],
    edges: [
      { fromRenderId: "b292a522-0f25-4e8f-80b5-63462c0bc099", toRenderId: "d9437f72-b233-4622-baa8-b93ab8b8b4ea", kind: "OCCURRENCE_ASSOCIATED_WITH_DEVICE" },
      { fromRenderId: "a476269d-66c4-462c-a6e5-80bdd5dd6a8e", toRenderId: "d9437f72-b233-4622-baa8-b93ab8b8b4ea", kind: "OCCURRENCE_ASSOCIATED_WITH_DEVICE" }
    ],
    associationObservedAt: "2026-12-10T12:00:01.000000001Z",
    readAt: "2026-12-10T12:00:02Z"
  }
};

describe("GraphInvestigationWorkspace with synthetic test fixtures", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["not-enabled", "Connection review not enabled", "No search was performed"],
    ["loading", "Preparing connection review", "current authorized transaction"],
    ["denied", "Investigation access denied", "No connection evidence is shown"],
    ["unavailable", "Connection review could not be completed", "read was attempted but could not be completed"],
    ["incomplete", "Evidence is incomplete", "No partial results are shown"],
    ["expired-conflict", "Evidence requires review", "No association is presented"],
    ["timeout", "Investigation timed out", "did not complete in time"]
  ] as const)("renders the %s state without witness details", (status, heading, copy) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<GraphInvestigationWorkspace state={{ status }} />);

    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(copy, "i"))).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders only the validated bounded witness and clearly separates evidence and read times", () => {
    render(<GraphInvestigationWorkspace state={{ status: "verified", response: syntheticVerifiedResponse }} />);

    expect(screen.getByText("Verified historical connection")).toBeInTheDocument();
    expect(screen.getAllByText("Shared device reference").length).toBeGreaterThan(0);
    expect(screen.getByText("Association is not proof of fraud")).toBeInTheDocument();
    expect(screen.getByText(/not scoring timestamps/)).toBeInTheDocument();
    expect(screen.getByText(/Evidence read at/)).toBeInTheDocument();
    expect(screen.getByText(/3 records · 2 connections/)).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Verified connections in this limited historical review" })).toBeInTheDocument();
    expect(screen.queryByText(syntheticVerifiedResponse.witness!.rootReference)).not.toBeInTheDocument();
  });

  it("keeps graph-node and relationship-table selection in parity", () => {
    render(<GraphInvestigationWorkspace state={{ status: "verified", response: syntheticVerifiedResponse }} />);
    const priorNode = screen.getByRole("button", { name: /Earlier transaction.*Historical record/ });
    priorNode.focus();
    expect(priorNode).toHaveFocus();
    fireEvent.click(priorNode);
    expect(priorNode).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Earlier transaction" })).toBeInTheDocument();

    const table = screen.getByRole("table");
    const deviceTableControl = within(table).getAllByRole("button", { name: "Shared device reference" })[0]!;
    fireEvent.click(deviceTableControl);
    expect(deviceTableControl).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("heading", { name: "Shared device reference" })).toHaveLength(2);
  });

  it("clears the witness immediately on denial and resets selection for a new request-scoped witness", () => {
    const { rerender } = render(<GraphInvestigationWorkspace state={{ status: "verified", response: syntheticVerifiedResponse }} />);
    fireEvent.click(screen.getByRole("button", { name: /Earlier transaction.*Historical record/ }));
    expect(screen.getByRole("heading", { name: "Earlier transaction" })).toBeInTheDocument();

    rerender(<GraphInvestigationWorkspace state={{ status: "denied" }} />);
    expect(screen.getByRole("heading", { name: "Investigation access denied" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("Earlier transaction")).not.toBeInTheDocument();

    rerender(<GraphInvestigationWorkspace state={{ status: "verified", response: syntheticVerifiedResponse }} />);
    expect(screen.getByRole("heading", { name: "Selected transaction" })).toBeInTheDocument();
  });

  it.each(["not-enabled", "loading", "denied", "unavailable", "incomplete", "expired-conflict", "timeout"] as const)(
    "clears a verified witness and its selected node when the state changes to %s",
    (status) => {
      const { rerender } = render(<GraphInvestigationWorkspace state={{ status: "verified", response: syntheticVerifiedResponse }} />);
      fireEvent.click(screen.getByRole("button", { name: /Earlier transaction.*Historical record/ }));
      rerender(<GraphInvestigationWorkspace state={{ status }} />);

      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(screen.queryByText("Verified historical connection")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Earlier transaction.*Historical record/ })).not.toBeInTheDocument();
      expect(screen.queryByText(syntheticVerifiedResponse.witness!.rootReference)).not.toBeInTheDocument();
    }
  );

  it("resets node selection when a new request-scoped root replaces the current witness", () => {
    const { rerender } = render(<GraphInvestigationWorkspace state={{ status: "verified", response: syntheticVerifiedResponse }} />);
    fireEvent.click(screen.getByRole("button", { name: /Earlier transaction.*Historical record/ }));
    const nextRootId = "a476269d-66c4-462c-a6e5-80bdd5dd6a8f";
    const nextResponse: GraphInvestigationResponse = {
      ...syntheticVerifiedResponse,
      witness: {
        ...syntheticVerifiedResponse.witness!,
        rootReference: nextRootId,
        nodes: syntheticVerifiedResponse.witness!.nodes.map((node) => node.kind === "ROOT_OCCURRENCE"
          ? { ...node, renderId: nextRootId }
          : node),
        edges: syntheticVerifiedResponse.witness!.edges.map((edge) => edge.fromRenderId === syntheticVerifiedResponse.witness!.rootReference
          ? { ...edge, fromRenderId: nextRootId }
          : edge)
      }
    };

    rerender(<GraphInvestigationWorkspace state={{ status: "verified", response: nextResponse }} />);

    expect(screen.getByRole("heading", { name: "Selected transaction" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Earlier transaction" })).not.toBeInTheDocument();
  });

  it("does not render a partial witness when an alleged verified response is invalid", () => {
    render(<GraphInvestigationWorkspace state={{
      status: "verified",
      response: { ...syntheticVerifiedResponse, witness: { ...syntheticVerifiedResponse.witness, edges: [] } }
    }} />);

    expect(screen.getByRole("heading", { name: "Evidence is incomplete" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("Verified historical connection")).not.toBeInTheDocument();
  });

  it.each(["light", "dark", "system"] as const)("uses shared design tokens under the %s theme", (theme) => {
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    const { container } = render(<GraphInvestigationWorkspace state={{ status: "verified", response: syntheticVerifiedResponse }} />);
    expect(container.querySelector(".graphInvestigation")).toBeInTheDocument();
    expect(container.querySelector(".graphInvestigation")).not.toHaveAttribute("style");
  });

  it("keeps Graph out of application navigation and uses responsive, reduced-motion-aware token styling", () => {
    const registry = readFileSync(resolve(process.cwd(), "src/workspace/WorkspaceRouteRegistry.tsx"), "utf8");
    const styles = readFileSync(resolve(process.cwd(), "src/graphInvestigation/graphInvestigationWorkspace.css"), "utf8");
    expect(registry).not.toContain("graphInvestigation");
    expect(registry).not.toContain("GraphInvestigation");
    expect(styles).toContain("var(--color-surface)");
    expect(styles).toContain("@media (max-width: 760px)");
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(styles).toContain("overflow-wrap: anywhere");
  });
});

describe("Graph investigation response validator", () => {
  it("accepts a bounded three-node witness with maximum permitted server limits", () => {
    const result = validateGraphInvestigationResponse(syntheticVerifiedResponse);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.response.witness?.nodes).toHaveLength(3);
      expect(result.response.limits.maxNodes).toBe(128);
      expect(result.response.witness?.nodes[2]?.eventTime).toContain(".123456789Z");
      expect(result.response).not.toBe(syntheticVerifiedResponse);
    }
  });

  it.each([
    ["unknown contract version", { ...syntheticVerifiedResponse, contractVersion: 2 }],
    ["positive witness above the declared depth", { ...syntheticVerifiedResponse, limits: { ...syntheticVerifiedResponse.limits, maxDepth: 1 } }],
    ["unknown top-level field", { ...syntheticVerifiedResponse, extra: true }],
    ["missing required edge", { ...syntheticVerifiedResponse, witness: { ...syntheticVerifiedResponse.witness, edges: [] } }],
    ["unknown node kind", { ...syntheticVerifiedResponse, witness: { ...syntheticVerifiedResponse.witness, nodes: syntheticVerifiedResponse.witness!.nodes.map((node) => ({ ...node, kind: node.kind === "ROOT_OCCURRENCE" ? "IDENTITY" : node.kind })) } }],
    ["duplicate render identifiers", { ...syntheticVerifiedResponse, witness: { ...syntheticVerifiedResponse.witness, nodes: syntheticVerifiedResponse.witness!.nodes.map((node) => ({ ...node, renderId: syntheticVerifiedResponse.witness!.nodes[0]!.renderId })) } }],
    ["wrong edge direction", { ...syntheticVerifiedResponse, witness: { ...syntheticVerifiedResponse.witness, edges: syntheticVerifiedResponse.witness!.edges.map((edge) => ({ ...edge, fromRenderId: edge.toRenderId, toRenderId: edge.fromRenderId })) } }],
    ["future prior event", { ...syntheticVerifiedResponse, witness: { ...syntheticVerifiedResponse.witness, nodes: syntheticVerifiedResponse.witness!.nodes.map((node) => node.kind === "PRIOR_OCCURRENCE" ? { ...node, eventTime: "2026-12-10T12:00:00Z" } : node) } }],
    ["invalid calendar date", { ...syntheticVerifiedResponse, witness: { ...syntheticVerifiedResponse.witness, readAt: "2026-02-31T12:00:00Z" } }],
    ["witness on denied response", { ...syntheticVerifiedResponse, state: "DENIED", reason: "GRANT_DENIED" }],
    ["empty witness on verified response", { ...syntheticVerifiedResponse, witness: null }],
    ["missing response semantics", { ...syntheticVerifiedResponse, semantics: "CURRENT_RISK" }]
  ] as const)("rejects %s", (_description, response) => {
    expect(validateGraphInvestigationResponse(response).valid).toBe(false);
  });

  it("accepts safe non-positive states without a witness", () => {
    const response = {
      ...syntheticVerifiedResponse,
      state: "DENIED",
      reason: "GRANT_DENIED",
      witness: null
    };
    const result = validateGraphInvestigationResponse(response);
    expect(result.valid).toBe(true);
    if (result.valid) expect(result.response.witness).toBeNull();
  });

  it("maps validated backend outcomes to truthful UI states", () => {
    expect(graphInvestigationUiStateFromResponse(syntheticVerifiedResponse).status).toBe("verified");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "DENIED", reason: "GRANT_DENIED", witness: null }).status).toBe("denied");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "PENDING", reason: "OWNER_UNAVAILABLE", witness: null }).status).toBe("loading");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "UNAVAILABLE", reason: "DEADLINE_EXCEEDED", witness: null }).status).toBe("timeout");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "UNAVAILABLE", reason: "TRUNCATED_UNVERIFIED", witness: null }).status).toBe("incomplete");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "CONFLICT", reason: "CONFLICTING_EVIDENCE", witness: null }).status).toBe("expired-conflict");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "UNAVAILABLE", reason: "SOURCE_UNAVAILABLE", witness: null }).status).toBe("unavailable");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "UNAVAILABLE", reason: "RETENTION_EXPIRED", witness: null }).status).toBe("expired-conflict");
    expect(graphInvestigationUiStateFromResponse({ ...syntheticVerifiedResponse, state: "VERIFIED_BOUNDED", reason: "NONE", witness: null }).status).toBe("incomplete");
  });

  it("rejects malformed, oversized and cyclic values without exposing payload details", () => {
    expect(validateGraphInvestigationResponse("not-json")).toEqual({ valid: false, reason: "INVALID_CONTRACT" });
    expect(validateGraphInvestigationResponse("x".repeat(16_385))).toEqual({ valid: false, reason: "RESPONSE_TOO_LARGE" });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(validateGraphInvestigationResponse(cyclic)).toEqual({ valid: false, reason: "INVALID_JSON" });
  });

  it("accepts a bounded structured response encoded as JSON text", () => {
    const result = validateGraphInvestigationResponse(JSON.parse(JSON.stringify(syntheticVerifiedResponse)) as unknown);
    expect(result.valid).toBe(true);
  });
});
