import { describe, expect, it } from "vitest";
import { createGlobeMesh, globeNodeCountForWidth } from "./globeGeometry.js";

describe("procedural globe geometry", () => {
  it("keeps viewport node counts inside the accessible performance budget", () => {
    expect(globeNodeCountForWidth(390)).toBeGreaterThanOrEqual(100);
    expect(globeNodeCountForWidth(390)).toBeLessThanOrEqual(180);
    expect(globeNodeCountForWidth(1440)).toBeGreaterThanOrEqual(220);
    expect(globeNodeCountForWidth(1440)).toBeLessThanOrEqual(400);
  });

  it("produces a deterministic bounded spherical network", () => {
    const mesh = createGlobeMesh(280);
    const nextMesh = createGlobeMesh(280);

    expect(mesh).toEqual(nextMesh);
    expect(mesh.points).toHaveLength(280);
    expect(mesh.edges.length).toBeLessThanOrEqual(560);
    for (const point of mesh.points) {
      expect(Math.hypot(point.x, point.y, point.z)).toBeCloseTo(1, 8);
    }
    for (const edge of mesh.edges) {
      expect(edge.from).toBeGreaterThanOrEqual(0);
      expect(edge.to).toBeLessThan(mesh.points.length);
      expect(edge.from).not.toBe(edge.to);
    }
  });

  it("rejects an unbounded or malformed node budget", () => {
    expect(() => createGlobeMesh(401)).toThrow(RangeError);
    expect(() => createGlobeMesh(3)).toThrow(RangeError);
  });
});
