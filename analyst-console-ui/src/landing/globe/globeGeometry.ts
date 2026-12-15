export interface GlobePoint {
  x: number;
  y: number;
  z: number;
}

export interface NetworkNode extends GlobePoint {
  id: number;
  cluster: number;
  tier: "fine" | "relay" | "hub";
  strength: number;
}

interface GlobeEdge {
  from: number;
  to: number;
  kind: "local" | "spoke" | "bridge";
}

export function globeQualityForWidth(width: number) {
  return width < 440
    ? { nodeCount: 800, maxPixelRatio: 1.25 }
    : { nodeCount: 2000, maxPixelRatio: 1.5 };
}

const distance = (a: GlobePoint, b: GlobePoint) =>
  (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

function direction(angle: number, y: number, radius: number) {
  const horizontal = radius * Math.sqrt(1 - y * y);
  return { x: horizontal * Math.cos(angle), y: radius * y, z: horizontal * Math.sin(angle) };
}

export function createGlobeMesh(nodeCount: number) {
  if (!Number.isSafeInteger(nodeCount) || nodeCount < 500 || nodeCount > 2600) {
    throw new RangeError("Invalid transaction network budget.");
  }
  let seed = 0x6d2b79f5;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const radial = (min: number, max: number) => Math.cbrt(min ** 3 + random() * (max ** 3 - min ** 3));
  const scatter = (radius: number) => direction(random() * 2 * Math.PI, 2 * random() - 1, radius);
  const points: NetworkNode[] = [];
  const edges: GlobeEdge[] = [];
  const degree = new Uint8Array(nodeCount);
  const pairs = new Set<number>();
  const add = (position: GlobePoint, cluster: number, hub = false) => {
    const id = points.length;
    const tier = hub ? "hub" : random() < 0.21 ? "relay" : "fine";
    points.push({ ...position, id, cluster, tier, strength: random() });
    return id;
  };
  const cap = (id: number) => points[id]!.tier === "hub" ? 16 : points[id]!.tier === "relay" ? 7 : 4;
  function link(a: number, b: number, kind: GlobeEdge["kind"]) {
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    const key = from * nodeCount + to;
    if (a === b || pairs.has(key) || degree[a]! >= cap(a) || degree[b]! >= cap(b)) return;
    pairs.add(key);
    degree[a]!++;
    degree[b]!++;
    edges.push({ from, to, kind });
  }

  // Irregular islands of activity around separated centers, with varying density.
  const clusters = nodeCount < 1000 ? 12 : 16;
  for (let i = 0; i < clusters; i++) {
    const y = 1 - 2 * (i + 0.32 + random() * 0.36) / clusters;
    add(direction(i * 2.4 + 0.9 + random() * 0.36, y, i % 5 === 2 ? 0.44 : radial(0.59, 0.79)), i, true);
  }
  // Prim's algorithm is restricted to the small set of primary hubs.
  const connected = new Set([0]);
  while (connected.size < clusters) {
    let best = Infinity;
    let a = 0;
    let b = 0;
    for (const i of connected) {
      for (let j = 0; j < clusters; j++) {
        if (connected.has(j)) continue;
        const d = distance(points[i]!, points[j]!);
        if (d < best) { best = d; a = i; b = j; }
      }
    }
    link(a, b, "bridge");
    connected.add(b);
  }
  for (let i = 0; i < clusters; i++) {
    const center = points[i]!;
    const size = Math.floor(nodeCount / clusters * (0.19 + random() * 0.39));
    const spread = 0.11 + random() * 0.09;
    for (let j = 0; j < size; j++) {
      const offset = scatter(radial(0.01, spread));
      const id = add({ x: center.x + offset.x, y: center.y + offset.y, z: center.z + offset.z },
        i);
      if (j < 5 + i % 4) link(i, id, "spoke");
    }
  }
  // Stratify the outermost points to avoid accidental holes along the silhouette.
  const rimCount = Math.floor(nodeCount * 0.29);
  const rimStart = points.length;
  while (points.length < nodeCount) {
    const index = points.length - rimStart;
    const band = random();
    const p = index < rimCount
      ? direction(index * 2.399963 + random() * 0.045, 1 - 2 * (index + random()) / rimCount, radial(0.982, 1))
      : scatter(band < 0.45 ? radial(0.72, 0.95) : band < 0.82 ? radial(0.38, 0.72) : radial(0.08, 0.48));
    let nearest = 0;
    for (let i = 1; i < clusters; i++) {
      if (distance(p, points[i]!) < distance(p, points[nearest]!)) nearest = i;
    }
    add(p, nearest);
  }

  // Grow a tree outwards from each hub before spending degrees on extra links.
  // Search only the current island, never all pairs across the volume.
  const islands = Array.from({ length: clusters }, () => [] as NetworkNode[]);
  for (const point of points) islands[point.cluster]!.push(point);
  for (const [i, members] of islands.entries()) {
    const center = points[i]!;
    members.sort((a, b) => distance(a, center) - distance(b, center));
    for (const [index, point] of members.entries()) {
      if (degree[point.id]) continue;
      let parent = center.id;
      let best = Infinity;
      for (let j = 0; j < index; j++) {
        const candidate = members[j]!;
        if (degree[candidate.id]! >= cap(candidate.id)) continue;
        const d = distance(candidate, point);
        if (d < best) { best = d; parent = candidate.id; }
      }
      if (!Number.isFinite(best)) throw new Error("Missing network parent.");
      link(parent, point.id, parent === i ? "spoke" : "local");
    }
  }

  // Search adjacent grid cells only. The stride leaves padding around the unit ball.
  const cell = nodeCount < 1000 ? 0.28 : 0.18;
  const keyOf = (p: GlobePoint) => Math.floor(p.x / cell) + 32 * Math.floor(p.y / cell) + 1024 * Math.floor(p.z / cell);
  const grid = new Map<number, number[]>();
  for (const p of points) {
    const key = keyOf(p);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key)!.push(p.id);
  }
  for (const p of points) {
    const key = keyOf(p);
    const near: { id: number; d: number }[] = [];
    for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      const bucket = grid.get(key + x + 32 * y + 1024 * z);
      if (!bucket) continue;
      for (const id of bucket) {
        if (id === p.id || degree[id]! >= cap(id)) continue;
        const d = distance(p, points[id]!);
        if (d < 2 * cell * cell) near.push({ id, d });
      }
    }
    near.sort((a, b) => a.d - b.d);
    const target = p.tier === "fine" ? (p.strength < 0.55 ? 2 : 3)
      : p.tier === "hub" ? 12 : 6;
    for (const other of near) {
      if (degree[p.id]! >= target) break;
      link(p.id, other.id, p.tier === "hub" ? "spoke" : "local");
    }
  }
  return { points, edges };
}

export function orbitPoint(index: number, phase: number): GlobePoint {
  const angle = index ? 0.47 : 0.22;
  const x = 1.16 * Math.cos(phase);
  const y = (index ? 0.28 : 0.41) * Math.sin(phase);
  return { x: x * Math.cos(angle) - y * Math.sin(angle),
    y: x * Math.sin(angle) + y * Math.cos(angle), z: 0.94 * Math.sin(phase) };
}
