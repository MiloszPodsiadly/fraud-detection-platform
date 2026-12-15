import { describe, expect, it } from "vitest";
import { createGlobeMesh, globeQualityForWidth, orbitPoint } from "../landing/globe/globeGeometry.js";

describe("transaction network geometry", () => {
  it.each([
    [390, 500, 900, 1000, 2200, 1.25],
    [680, 1800, 2600, 3500, 6500, 1.5]
  ] as const)("builds a bounded deterministic graph at width %i", (width, min, max, low, high, ratio) => {
    const { nodeCount, maxPixelRatio } = globeQualityForWidth(width);
    expect(maxPixelRatio).toBe(ratio);
    expect(nodeCount).toBeGreaterThanOrEqual(min);
    expect(nodeCount).toBeLessThanOrEqual(max);
    const graph = createGlobeMesh(nodeCount);
    expect(graph).toEqual(createGlobeMesh(nodeCount));
    const { points, edges } = graph;
    expect(points).toHaveLength(nodeCount);
    expect(edges.length).toBeGreaterThanOrEqual(low);
    expect(edges.length).toBeLessThanOrEqual(high);
    const clusters = new Set(points.map(p => p.cluster));
    expect(clusters.size).toBeGreaterThanOrEqual(12);
    expect(clusters.size).toBeLessThanOrEqual(18);
    const hubs = points.filter(p => p.tier === "hub");
    expect(hubs).toHaveLength(width < 440 ? 12 : 16);
    expect(hubs.map(p => p.cluster)).toEqual([...clusters]);
    expect(points.every((p, index) => p.id === index)).toBe(true);
    const neighbors = points.map(() => [] as number[]);
    const spokes = new Uint8Array(nodeCount);
    let shortLinks = 0;
    const radii = points.map(p => Math.hypot(p.x, p.y, p.z));
    expect(radii.every(r => Number.isFinite(r) && r > 0 && r <= 1)).toBe(true);
    expect(radii.filter(r => r < 0.55).length).toBeGreaterThan(nodeCount * 0.07);
    expect(radii.filter(r => r > 0.72).length).toBeGreaterThan(nodeCount * 0.45);
    expect(new Set(edges.map(({ from, to }) => `${from}:${to}`)).size).toBe(edges.length);
    const degrees = new Uint8Array(nodeCount);
    const reached = new Set([0]);
    for (const { from, to, kind } of edges) {
      if (!(from >= 0 && from < to && to < nodeCount)) throw Error("Invalid edge");
      neighbors[from]!.push(to);
      neighbors[to]!.push(from);
      const a = points[from]!;
      const b = points[to]!;
      if (kind === "spoke") spokes[from]!++;
      if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.3) shortLinks++;
      degrees[from]!++;
      degrees[to]!++;
      if (kind === "bridge") {
        expect(reached.has(from) || reached.has(to)).toBe(true);
        reached.add(from);
        reached.add(to);
      }
    }
    expect(reached).toEqual(clusters);
    expect(hubs.every(hub => spokes[hub.id]! >= 5)).toBe(true);
    expect(shortLinks).toBeGreaterThan(edges.length * 0.95);
    const connected = new Set([0]);
    for (const id of connected) {
      for (const neighbor of neighbors[id]!) connected.add(neighbor);
    }
    expect(connected.size).toBe(nodeCount);
    expect(points.every(({ id, tier }) => degrees[id]! >= 1 &&
      degrees[id]! <= (tier === "hub" ? 16 : tier === "relay" ? 7 : 4))).toBe(true);
  });

  it("keeps both tilted paths continuous and closed", () => {
    for (const index of [0, 1]) {
      const start = orbitPoint(index, 0);
      const end = orbitPoint(index, Math.PI * 2);
      expect(Math.hypot(start.x - end.x, start.y - end.y, start.z - end.z)).toBeLessThan(1e-8);
      expect(orbitPoint(index, Math.PI / 2).z).toBeGreaterThan(0);
    }
  });

  it("rejects an unbounded or malformed node budget", () => {
    for (const count of [2601, 3, 742.5]) expect(() => createGlobeMesh(count)).toThrow(RangeError);
  });
});
