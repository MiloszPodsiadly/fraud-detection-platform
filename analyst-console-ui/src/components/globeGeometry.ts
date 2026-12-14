export interface GlobePoint {
  x: number;
  y: number;
  z: number;
}

export interface GlobeEdge {
  from: number;
  to: number;
}

export interface GlobeMesh {
  points: readonly GlobePoint[];
  edges: readonly GlobeEdge[];
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export function globeNodeCountForWidth(width: number): number {
  return width < 700 ? 132 : 280;
}

export function createGlobeMesh(nodeCount: number): GlobeMesh {
  if (!Number.isSafeInteger(nodeCount) || nodeCount < 4 || nodeCount > 400) {
    throw new RangeError("Globe node count must be between 4 and 400.");
  }

  const points = Array.from({ length: nodeCount }, (_, index) => {
    const y = 1 - 2 * ((index + 0.5) / nodeCount);
    const ringRadius = Math.sqrt(Math.max(0, 1 - y * y));
    const angle = GOLDEN_ANGLE * index;
    return {
      x: Math.cos(angle) * ringRadius,
      y,
      z: Math.sin(angle) * ringRadius
    };
  });

  const edgeKeys = new Set<string>();
  for (let from = 0; from < points.length; from += 1) {
    const candidates: { to: number; alignment: number }[] = [];
    const first = points[from];
    if (!first) continue;
    for (let to = 0; to < points.length; to += 1) {
      if (to === from) continue;
      const second = points[to];
      if (!second) continue;
      candidates.push({ to, alignment: first.x * second.x + first.y * second.y + first.z * second.z });
    }
    candidates.sort((left, right) => right.alignment - left.alignment);
    for (const candidate of candidates.slice(0, 2)) {
      const lower = Math.min(from, candidate.to);
      const upper = Math.max(from, candidate.to);
      edgeKeys.add(`${lower}:${upper}`);
    }
  }

  const edges = Array.from(edgeKeys, (key) => {
    const separator = key.indexOf(":");
    return { from: Number(key.slice(0, separator)), to: Number(key.slice(separator + 1)) };
  });
  return { points, edges };
}
