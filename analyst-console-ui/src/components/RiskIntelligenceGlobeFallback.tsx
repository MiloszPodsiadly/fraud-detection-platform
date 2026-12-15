import { createGlobeMesh } from "../landing/globe/globeGeometry.js";

export function RiskIntelligenceGlobePlaceholder() {
  return (
    <div className="riskGlobe" aria-hidden="true">
      <div className="riskGlobeVisual">
        <StaticRiskGlobeArtwork />
      </div>
    </div>
  );
}

// Group the projected network into a few SVG paths, without a DOM element per point.
function projectNetwork() {
  const { points, edges } = createGlobeMesh(750);
  const projected = points.map(({ x, y, z }) => {
    const scale = 635 / (4.1 - z);
    return `${(200 + x * scale).toFixed(1)} ${(200 - y * scale).toFixed(1)}`;
  });
  const paths = { rear: "", front: "", spokes: "", fine: "", relay: "", hub: "" };
  for (const { from, to, kind } of edges) {
    const layer = kind !== "local" ? "spokes" : points[from]!.z + points[to]!.z < 0 ? "rear" : "front";
    paths[layer] += `M${projected[from]}L${projected[to]}`;
  }
  for (const point of points) paths[point.tier] += `M${projected[point.id]}h.01`;
  return paths;
}

let artwork: ReturnType<typeof projectNetwork> | undefined;

export function StaticRiskGlobeArtwork() {
  const paths = artwork ??= projectNetwork();
  return (
    <svg className="riskGlobeFallback" viewBox="0 0 400 400" aria-hidden="true" focusable="false"
      fill="none" strokeLinecap="round" strokeWidth=".7">
      <ellipse cx="200" cy="200" rx="192" ry="62" transform="rotate(-16 200 200)" stroke="#fff" opacity=".65" />
      <ellipse cx="200" cy="200" rx="187" ry="48" transform="rotate(-30 200 200)" stroke="#a9eeff" strokeDasharray="1 3" />
      <path d={paths.rear} stroke="var(--globe-art-mid)" opacity=".55" />
      <path d={paths.front} stroke="var(--globe-art-light)" opacity=".85" />
      <path d={paths.spokes} stroke="#eefaff" opacity=".8" />
      <path d={paths.fine} stroke="var(--globe-art-mid)" strokeWidth="1.5" />
      <path d={paths.relay} stroke="#c7f7ff" strokeWidth="2" />
      <path d={paths.hub} stroke="#41dfff" strokeWidth="10" opacity=".35" />
      <path d={paths.hub} stroke="white" strokeWidth="4.5" />
    </svg>
  );
}
