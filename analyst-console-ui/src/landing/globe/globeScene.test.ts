import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BufferGeometry, Group, LineSegments, PerspectiveCamera, Points, Scene, ShaderMaterial } from "three";
import { createGlobeScene } from "./globeScene.js";

const renderer = vi.hoisted(() => ({
  setClearColor: vi.fn(),
  setPixelRatio: vi.fn(),
  setSize: vi.fn(),
  render: vi.fn<(scene: Scene, camera: PerspectiveCamera) => void>(),
  dispose: vi.fn(),
  debug: { onShaderError: undefined }
}));

vi.mock("three", async (importOriginal) => ({
  ...await importOriginal<typeof import("three")>(),
  WebGLRenderer: vi.fn(function () { return renderer; })
}));

function canvasWithContext() {
  const canvas = document.createElement("canvas");
  const loseContext = vi.fn();
  vi.spyOn(canvas, "getContext").mockReturnValue({ getExtension: () => ({ loseContext }) } as unknown as WebGL2RenderingContext);
  return { canvas, loseContext };
}

beforeEach(() => vi.clearAllMocks());

describe("WebGL globe scene", () => {
  it("frames the sphere and updates palette and signal positions without rebuilding the scene", () => {
    const { canvas } = canvasWithContext();
    const globe = createGlobeScene(canvas, 620);
    try {
      globe.resize(620, 550, 3);
      globe.render(0, 0, 0);
      const [scene, camera] = renderer.render.mock.calls[0]!;
      const sphere = scene.children[0] as Group;
      const links = sphere.children[0] as LineSegments<BufferGeometry, ShaderMaterial>;
      const signals = sphere.children[2] as Points<BufferGeometry>;
      const position = signals.geometry.getAttribute("position");
      expect(signals.geometry.drawRange.count).toBe(10 * 7);
      const initialPositions = [...position.array];
      const lightLinks = links.material.uniforms.base!.value.getHexString();
      expect(canvas.getContext).toHaveBeenCalledWith("webgl2", expect.objectContaining({ alpha: true }));
      expect(renderer.setPixelRatio).toHaveBeenCalledWith(1.5);
      expect(renderer.setSize).toHaveBeenCalledWith(620, 550, false);
      expect(camera.aspect).toBeCloseTo(620 / 550);
      expect(sphere.children).toHaveLength(3);
      expect(links.isLineSegments).toBe(true);
      expect(links.material.depthWrite).toBe(false);

      globe.setTheme("dark");
      globe.resize(380, 420, 2);
      expect(signals.geometry.drawRange.count).toBe(5 * 7);
      globe.render(0.6, -0.15, 20);
      expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(1.25);
      expect(renderer.render).toHaveBeenLastCalledWith(scene, camera);
      expect(camera.aspect).toBeCloseTo(380 / 420);
      expect(links.material.uniforms.base!.value.getHexString()).not.toBe(lightLinks);
      expect(sphere.rotation.y).toBe(0.6);
      expect(sphere.rotation.z).toBeCloseTo(-0.14);
      expect([...position.array]).not.toEqual(initialPositions);
      const frozenPositions = [...position.array];
      globe.render(0.7, -0.15, 20);
      expect([...position.array]).toEqual(frozenPositions);
    } finally {
      globe.dispose();
    }
  });

  it("fades pulses out at route boundaries and keeps them inside the graph", () => {
    const { canvas } = canvasWithContext();
    const globe = createGlobeScene(canvas, 320);
    try {
      globe.render(0, 0, 5_199);
      const sphere = renderer.render.mock.calls[0]![0].children[0] as Group;
      const signals = sphere.children[2] as Points<BufferGeometry>;
      const positions = signals.geometry.getAttribute("position");
      const strength = signals.geometry.getAttribute("strength");
      expect(strength.getX(0)).toBeLessThan(0.001);
      const read = (index: number) => [positions.getX(index), positions.getY(index), positions.getZ(index)];
      const approaching = read(0);
      globe.render(0, 0, 5200);
      const hub = read(0);
      expect(read(6)).toEqual(hub);
      expect(strength.getX(6)).toBeCloseTo(0.36);
      globe.render(0, 0, 5_201);
      expect(strength.getX(0)).toBeLessThan(0.001);
      expect(read(0).every((v, i) => Math.abs(v - approaching[i]!) < 0.001)).toBe(true);
      globe.render(0, 0, 7_800);
      expect(strength.getX(0)).toBeCloseTo(1);
      expect(strength.getX(6)).toBe(0);
      const middle = read(0);
      const tail = read(5);
      globe.render(0, 0, 10400);
      const destination = read(0);
      const links = (sphere.children[0] as LineSegments<BufferGeometry>).geometry.getAttribute("position");
      const at = (index: number, p: number[]) =>
        links.getX(index) === p[0] && links.getY(index) === p[1] && links.getZ(index) === p[2];
      let linked = false;
      for (let i = 0; i < links.count; i += 2) {
        if ((at(i, hub) && at(i + 1, destination)) || (at(i, destination) && at(i + 1, hub))) linked = true;
      }
      expect(linked).toBe(true);
      hub.forEach((v, i) => {
        expect(middle[i]).toBeCloseTo((v + destination[i]!) / 2);
        expect(tail[i]).toBeCloseTo(v + (destination[i]! - v) * 0.44);
      });
      for (let index = 0; index < positions.count; index++) {
        expect(Math.hypot(positions.getX(index), positions.getY(index), positions.getZ(index))).toBeLessThanOrEqual(1);
      }
    } finally {
      globe.dispose();
    }
  });

  it("hides transient pulses in a static pose and resumes with finite coordinates", () => {
    const { canvas } = canvasWithContext();
    const globe = createGlobeScene(canvas, 620);
    try {
      globe.render(0, 0, 0, true);
      const scene = renderer.render.mock.calls[0]![0];
      const signals = scene.children[0]!.children[2] as Points<BufferGeometry>;
      const satellites = scene.children[2] as Points<BufferGeometry>;
      expect(signals.visible).toBe(false);
      for (const time of [0, 2600, 5200, 31_200, 70_000, 3_600_000]) {
        globe.render(0, 0, time);
        expect(signals.visible).toBe(true);
        const positions = signals.geometry.getAttribute("position");
        const strengths = signals.geometry.getAttribute("strength");
        expect(positions.array.every(Number.isFinite)).toBe(true);
        expect(strengths.array.every(value => value >= 0 && value <= 1)).toBe(true);
        const orbit = [...satellites.geometry.getAttribute("position").array];
        globe.render(0, 0, time, true);
        expect(signals.visible).toBe(false);
        expect([...satellites.geometry.getAttribute("position").array]).toEqual(orbit);
      }
    } finally {
      globe.dispose();
    }
  });

  it("releases the renderer and context once, and rejects unavailable WebGL", () => {
    const { canvas, loseContext } = canvasWithContext();
    const globe = createGlobeScene(canvas, 320);
    globe.dispose();
    globe.dispose();
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(loseContext).toHaveBeenCalledTimes(1);

    vi.mocked(canvas.getContext).mockReturnValue(null);
    expect(() => createGlobeScene(canvas, 320)).toThrow("WebGL 2 is unavailable.");
  });
});
