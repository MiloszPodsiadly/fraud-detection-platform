import { useState } from "react";
import type { GraphInvestigationNode, GraphInvestigationWitness } from "./graphInvestigationContract.js";
import { validateGraphInvestigationResponse } from "./graphInvestigationContract.js";
import "./graphInvestigationWorkspace.css";

export type GraphInvestigationWorkspaceState =
  | { status: "initial" }
  | { status: "loading" }
  | { status: "verified"; response: unknown }
  | { status: "denied" }
  | { status: "unavailable" }
  | { status: "incomplete" }
  | { status: "expired-conflict" }
  | { status: "timeout" };

interface GraphInvestigationWorkspaceProps {
  state: GraphInvestigationWorkspaceState;
}

export function GraphInvestigationWorkspace({ state }: GraphInvestigationWorkspaceProps) {
  if (state.status === "verified") {
    const validation = validateGraphInvestigationResponse(state.response);
    if (!validation.valid || validation.response.state !== "VERIFIED_BOUNDED" || !validation.response.witness) {
      return <GraphStatePanel status="incomplete" />;
    }
    return <VerifiedGraph witness={validation.response.witness} maxDepth={validation.response.limits.maxDepth} />;
  }
  return <GraphStatePanel status={state.status} />;
}

function GraphStatePanel({ status }: { status: Exclude<GraphInvestigationWorkspaceState, { status: "verified" }>["status"] }) {
  const content = {
    initial: ["Transaction connections", "Choose an authorized scored transaction to review verified historical links."],
    loading: ["Preparing connection review", "The current authorized transaction is being checked."],
    denied: ["Investigation access denied", "The current session is not authorized to view this evidence. No connection evidence is shown."],
    unavailable: ["Connection evidence unavailable", "A transaction connection review is currently unavailable. No search was performed, so this status does not indicate whether a relationship exists."],
    incomplete: ["Evidence is incomplete", "The response is incomplete or exceeds the verified review limits. No partial results are shown."],
    "expired-conflict": ["Evidence requires review", "The evidence has expired or contains a conflict. No association is presented."],
    timeout: ["Investigation timed out", "The bounded evidence check did not complete in time. No results are shown."]
  } satisfies Record<string, [string, string]>;
  const [title, description] = content[status];
  return (
    <section className="graphInvestigation graphInvestigationState" aria-labelledby="graph-investigation-heading" aria-live="polite">
      <p className="graphInvestigationEyebrow">Retrospective connection review</p>
      <h2 id="graph-investigation-heading">{title}</h2>
      <p>{description}</p>
    </section>
  );
}

function VerifiedGraph({ witness, maxDepth }: { witness: GraphInvestigationWitness; maxDepth: number }) {
  const [selection, setSelection] = useState<{ rootReference: string; renderId: string } | null>(null);
  const rootNode = nodeOfKind(witness, "ROOT_OCCURRENCE");
  const deviceNode = nodeOfKind(witness, "DEVICE_PSEUDONYM");
  const priorNode = nodeOfKind(witness, "PRIOR_OCCURRENCE");
  if (!rootNode || !deviceNode || !priorNode) return <GraphStatePanel status="incomplete" />;

  const selectedId = selection?.rootReference === witness.rootReference ? selection.renderId : witness.rootReference;
  const selectedNode = witness.nodes.find((node) => node.renderId === selectedId) ?? rootNode;
  const nodesById = new Map(witness.nodes.map((node) => [node.renderId, node]));
  const orderedNodes = [rootNode, deviceNode, priorNode];
  const relationRows = witness.edges.map((edge) => ({
    edge,
    from: nodesById.get(edge.fromRenderId),
    to: nodesById.get(edge.toRenderId)
  }));
  if (relationRows.some((row) => !row.from || !row.to)) return <GraphStatePanel status="incomplete" />;

  return (
    <section className="graphInvestigation" aria-labelledby="graph-investigation-heading">
      <header className="graphInvestigationHeader">
        <div>
          <p className="graphInvestigationEyebrow">Retrospective connection review</p>
          <h2 id="graph-investigation-heading">Transaction connections</h2>
          <p className="graphInvestigationSummary">A limited view of one verified historical connection.</p>
        </div>
        <div className="graphInvestigationStatus" role="status">
          <span className="graphInvestigationStatusMark" aria-hidden="true">✓</span>
          <span>Verified historical connection</span>
        </div>
      </header>

      <div className="graphInvestigationContext" aria-label="Review details">
        <div>
          <span className="graphInvestigationLabel">Review scope</span>
          <strong>Retrospective only</strong>
        </div>
        <div>
          <span className="graphInvestigationLabel">Review summary</span>
          <strong>{witness.nodes.length} records · {witness.edges.length} connections</strong>
        </div>
        <div>
          <span className="graphInvestigationLabel">Evidence observed</span>
          <time dateTime={witness.associationObservedAt}>{formatInstant(witness.associationObservedAt)}</time>
        </div>
      </div>

      <div className="graphInvestigationBody">
        <div className="graphInvestigationMain">
          <section className="graphInvestigationCanvas" aria-labelledby="graph-canvas-heading">
            <div className="graphInvestigationSectionHeading">
              <div>
                <p className="graphInvestigationEyebrow">Connection map</p>
                <h3 id="graph-canvas-heading">Shared device reference</h3>
              </div>
              <span className="graphInvestigationBound">Depth ≤ {maxDepth}</span>
            </div>
            <div className="graphInvestigationTopology" role="group" aria-label="The selected transaction and an earlier transaction share a device reference">
              {orderedNodes.map((node, index) => (
                <div className="graphInvestigationTopologyItem" key={node.renderId}>
                  <GraphNodeButton node={node} selected={selectedNode.renderId === node.renderId} onSelect={selectNode} />
                  {index < orderedNodes.length - 1 && (
                    <span className={`graphInvestigationArrow graphInvestigationArrow${index}`} aria-hidden="true">
                      {index === 0 ? "→" : "←"}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <p className="graphInvestigationChronology">
              Evidence event times describe retrospective activity. They are separate from the investigation read time and are not scoring timestamps.
            </p>
          </section>

          <section className="graphInvestigationRelations" aria-labelledby="graph-relations-heading">
            <div className="graphInvestigationSectionHeading">
              <div>
                <p className="graphInvestigationEyebrow">Evidence ledger</p>
                <h3 id="graph-relations-heading">Relationships</h3>
              </div>
              <span className="graphInvestigationBound">Read only</span>
            </div>
            <div className="graphInvestigationTableWrap">
              <table className="graphInvestigationTable">
                <caption className="graphInvestigationSrOnly">Verified connections in this limited historical review</caption>
                <thead>
                  <tr><th scope="col">From</th><th scope="col">Relationship</th><th scope="col">To</th></tr>
                </thead>
                <tbody>
                  {relationRows.map(({ edge, from, to }) => {
                    if (!from || !to) return null;
                    return (
                      <tr key={`${edge.fromRenderId}-${edge.toRenderId}`}>
                        <td><GraphTableSelect node={from} selected={selectedNode.renderId === from.renderId} onSelect={selectNode} /></td>
                        <td><span className="graphInvestigationRelationType">Connected through</span><span className="graphInvestigationRelationDetail">Shared device reference</span></td>
                        <td><GraphTableSelect node={to} selected={selectedNode.renderId === to.renderId} onSelect={selectNode} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside className="graphInvestigationDetails" aria-labelledby="graph-details-heading" aria-live="polite">
          <p className="graphInvestigationEyebrow">Selected evidence</p>
          <h3 id="graph-details-heading">{nodeLabel(selectedNode.kind)}</h3>
          <p className="graphInvestigationDetailsCopy">{detailCopy(selectedNode.kind)}</p>
          {selectedNode.eventTime && (
            <dl className="graphInvestigationDetailList">
              <div><dt>Evidence event time</dt><dd><time dateTime={selectedNode.eventTime}>{formatInstant(selectedNode.eventTime)}</time></dd></div>
            </dl>
          )}
          <p className="graphInvestigationDisclaimer">Association is not proof of fraud</p>
        </aside>
      </div>

      <footer className="graphInvestigationFooter">
        <span>Evidence read at {formatInstant(witness.readAt)}</span>
        <span>Only connections included in this review are shown.</span>
      </footer>
    </section>
  );

  function selectNode(node: GraphInvestigationNode) {
    setSelection({ rootReference: witness.rootReference, renderId: node.renderId });
  }
}

function GraphNodeButton({ node, selected, onSelect }: { node: GraphInvestigationNode; selected: boolean; onSelect: (node: GraphInvestigationNode) => void }) {
  return (
    <button
      className={`graphInvestigationNode${selected ? " graphInvestigationNodeSelected" : ""}`}
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(node)}
    >
      <span className="graphInvestigationNodeMarker" aria-hidden="true">{nodeMarker(node.kind)}</span>
      <span className="graphInvestigationNodeLabel">{nodeLabel(node.kind)}</span>
      <span className="graphInvestigationNodeType">{nodeType(node.kind)}</span>
      {node.eventTime && <time dateTime={node.eventTime}>{formatInstant(node.eventTime)}</time>}
      {selected && <span className="graphInvestigationNodeSelectedText">Selected</span>}
    </button>
  );
}

function GraphTableSelect({ node, selected, onSelect }: { node: GraphInvestigationNode; selected: boolean; onSelect: (node: GraphInvestigationNode) => void }) {
  return <button className="graphInvestigationTableSelect" type="button" aria-pressed={selected} onClick={() => onSelect(node)}>{nodeLabel(node.kind)}</button>;
}

function nodeOfKind(witness: GraphInvestigationWitness, kind: GraphInvestigationNode["kind"]): GraphInvestigationNode | null {
  const matches = witness.nodes.filter((node) => node.kind === kind);
  return matches.length === 1 ? matches[0] ?? null : null;
}

function nodeLabel(kind: GraphInvestigationNode["kind"]): string {
  switch (kind) {
    case "ROOT_OCCURRENCE": return "Selected transaction";
    case "DEVICE_PSEUDONYM": return "Shared device reference";
    case "PRIOR_OCCURRENCE": return "Earlier transaction";
  }
}

function nodeType(kind: GraphInvestigationNode["kind"]): string {
  switch (kind) {
    case "ROOT_OCCURRENCE": return "Selected transaction";
    case "DEVICE_PSEUDONYM": return "Shared device link";
    case "PRIOR_OCCURRENCE": return "Historical record";
  }
}

function nodeMarker(kind: GraphInvestigationNode["kind"]): string {
  switch (kind) {
    case "ROOT_OCCURRENCE": return "B";
    case "DEVICE_PSEUDONYM": return "D";
    case "PRIOR_OCCURRENCE": return "A";
  }
}

function detailCopy(kind: GraphInvestigationNode["kind"]): string {
  switch (kind) {
    case "ROOT_OCCURRENCE": return "The authorized transaction selected for this review.";
    case "DEVICE_PSEUDONYM": return "A shared device reference connects these transaction records.";
    case "PRIOR_OCCURRENCE": return "An earlier transaction included in the verified connection review.";
  }
}

function formatInstant(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC";
}
