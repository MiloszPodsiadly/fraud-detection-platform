import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, LineSegments, NoToneMapping,
  PerspectiveCamera, Points, Scene, SRGBColorSpace, WebGLRenderer
} from "three";
import type { Color, ShaderMaterial } from "three";
import type { ResolvedTheme } from "../../design-system/theme.js";
import { createGlobeMesh, globeQualityForWidth, orbitPoint } from "./globeGeometry.js";
import { networkMaterial, globePalettes } from "./globeMaterials.js";

export interface GlobeScene {
  resize(width: number, height: number, devicePixelRatio: number): void;
  setTheme(theme: ResolvedTheme): void;
  render(yaw: number, pitch: number, signalTime: number, reducedMotion?: boolean): void;
  dispose(): void;
}

export function createGlobeScene(canvas: HTMLCanvasElement, initialWidth: number): GlobeScene {
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!context) throw new Error("WebGL 2 is unavailable.");

  const geometries: BufferGeometry[] = [];
  const materials: ShaderMaterial[] = [];
  let renderer: WebGLRenderer | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    renderer?.dispose();
    // The canvas belongs to this mount. Release its context even after a partial setup.
    context.getExtension("WEBGL_lose_context")?.loseContext();
  };
  const registerGeometry = (geometry: BufferGeometry) => {
    geometries.push(geometry);
    return geometry;
  };
  const registerMaterial = (material: ShaderMaterial) => {
    materials.push(material);
    return material;
  };

  try {
    const output = new WebGLRenderer({ canvas, context });
    renderer = output;
    output.setClearColor(0, 0);
    output.outputColorSpace = SRGBColorSpace;
    output.toneMapping = NoToneMapping;
    output.debug.onShaderError = () => { throw new Error("The globe shader could not be initialized."); };

    const quality = globeQualityForWidth(initialWidth);
    let activePixelRatio = 1;
    const scene = new Scene();
    const camera = new PerspectiveCamera(35, 1, 0.1, 32);
    const sphere = new Group();
    sphere.rotation.order = "YXZ";
    scene.add(sphere);

    const { points, edges } = createGlobeMesh(quality.nodeCount);
    const links = new Batch();
    const nodes = new Batch();
    const orbits = new Batch();
    const markers = new Batch();
    const bridges = edges.filter(edge => edge.kind === "bridge");
    const spokes = points.map(() => [] as number[]);
    for (const edge of edges) {
      if (edge.kind === "spoke") {
        spokes[edge.from]!.push(edge.to);
        spokes[edge.to]!.push(edge.from);
      }
      const first = points[edge.from]!;
      const second = points[edge.to]!;
      const route = edge.kind === "bridge";
      const spoke = edge.kind === "spoke";
      const weight = (first.strength + second.strength) / 2;
      const tint = route ? 2 : spoke ? 1.9 : weight > 0.7 ? 1.9 : 0.44 * weight;
      const rim = Math.hypot(first.x, first.y, first.z) > 0.98 && Math.hypot(second.x, second.y, second.z) > 0.98;
      const alpha = route ? 1.28 : spoke ? 0.9 : (rim ? 0.66 : 1) * (0.25 + 0.42 * weight);
      links.add(first, alpha, tint);
      links.add(second, alpha, tint);
    }
    // Draw the brightest centers last, without depth writes or per-frame sorting.
    const hubs = points.filter(point => point.tier === "hub");
    for (const point of [...points.filter(point => point.tier !== "hub"), ...hubs]) {
      const hub = point.tier === "hub";
      const relay = point.tier === "relay";
      const size = hub ? 6.7 + point.strength * 1.3 : relay ? 2.4 + point.strength : 1.1 + point.strength;
      nodes.add(point, hub ? 1.6 : relay ? 1.12 : 0.92, hub || point.strength > 0.8 ? 2 : relay ? 0.72 : 0.06, size);
    }
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 256; j++) {
        if (i && j % 2) continue;
        const alpha = i ? 0.46 : 0.85;
        orbits.add(orbitPoint(i, j * Math.PI / 128), alpha, 2);
        orbits.add(orbitPoint(i, (j + 1) * Math.PI / 128), alpha, 2);
      }
    }
    // A transfer enters a hub, crosses the backbone and exits along another spoke.
    // Traverse the same connected edges in reverse on the return trip.
    const packets = Array.from({ length: 10 }, (_, i) => {
      const bridge = bridges[(i * 7) % bridges.length]!;
      const a = i % 2 ? bridge.to : bridge.from;
      const b = i % 2 ? bridge.from : bridge.to;
      const left = spokes[a]![i % spokes[a]!.length]!;
      const right = spokes[b]![(i + 3) % spokes[b]!.length]!;
      const path = [left, a, b, right, b, a, left].map(id => points[id]!);
      return { path, offset: (i * 1.618034) % 6, duration: 5200 - (i * 373) % 2100 };
    });
    const trail = 6;
    for (const { path } of packets) {
      for (let j = 0; j < trail; j++) markers.add(path[0]!, 0, j === 0 ? 2 : 1, j ? 2.8 - j * 0.3 : 4);
      markers.add(path[1]!, 0, 2, 8);
    }
    const satellites = new Batch();
    for (let i = 0; i < 2; i++) satellites.add(orbitPoint(i, 0), 1.1, 2, 5);
    const orbitGeometry = registerGeometry(satellites.geometry());
    const orbitPositions = (orbitGeometry.getAttribute("position") as BufferAttribute).setUsage(DynamicDrawUsage);

    const lines = registerMaterial(networkMaterial(false));
    const sprites = registerMaterial(networkMaterial(true));
    const moving = registerGeometry(markers.geometry());
    const positions = (moving.getAttribute("position") as BufferAttribute).setUsage(DynamicDrawUsage);
    const strengths = (moving.getAttribute("strength") as BufferAttribute).setUsage(DynamicDrawUsage);
    const tracks = new LineSegments(registerGeometry(orbits.geometry()), lines);
    const connections = new LineSegments(registerGeometry(links.geometry()), lines);
    const vertices = new Points(registerGeometry(nodes.geometry()), sprites);
    const signals = new Points(moving, sprites);
    signals.frustumCulled = false;
    connections.renderOrder = 1;
    vertices.renderOrder = 2;
    signals.renderOrder = 3;
    const orbitMarkers = new Points(orbitGeometry, sprites);
    orbitMarkers.frustumCulled = false;
    orbitMarkers.renderOrder = 4;
    sphere.add(connections, vertices, signals);
    scene.add(tracks, orbitMarkers);
    let lastSignalTime = -1;
    let packetCount = initialWidth < 440 ? 5 : packets.length;
    moving.setDrawRange(0, packetCount * (trail + 1));

    const setTheme = (theme: ResolvedTheme) => {
      const palette = globePalettes[theme];
      for (const material of materials) {
        setColor(material, "base", palette.base);
        setColor(material, "accent", palette.accent);
        setColor(material, "highlight", palette.highlight);
        material.uniforms.opacity!.value = material === sprites ? 1 : palette.opacity;
      }
    };
    setTheme("light");

    return {
      resize(width, height, devicePixelRatio) {
        packetCount = width < 440 ? 5 : packets.length;
        moving.setDrawRange(0, packetCount * (trail + 1));
        lastSignalTime = -1;
        const pixelRatio = Math.min(globeQualityForWidth(width).maxPixelRatio, Math.max(1, devicePixelRatio));
        if (pixelRatio !== activePixelRatio) {
          output.setPixelRatio(pixelRatio);
          activePixelRatio = pixelRatio;
        }
        output.setSize(width, height, false);
        sprites.uniforms.pixelRatio!.value = pixelRatio;
        camera.aspect = width / height;
        // Fit a sphere to 80% of the shorter viewport dimension, including perspective.
        const halfFov = Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect);
        camera.position.z = Math.hypot(1, 1 / (0.80 * halfFov));
        camera.updateProjectionMatrix();
      },
      setTheme,
      render(yaw, pitch, signalTime, reducedMotion = false) {
        signals.visible = !reducedMotion;
        sphere.rotation.set(pitch, yaw, -0.14);
        if (lastSignalTime !== signalTime) {
          for (let i = 0; i < 2; i++) {
            const p = orbitPoint(i, 2.9 + i * 3.5 + signalTime / (9200 + i * 3700));
            orbitPositions.setXYZ(i, p.x, p.y, p.z);
          }
          orbitPositions.needsUpdate = true;
          for (let i = 0; i < packetCount; i++) {
            const { path, duration, offset } = packets[i]!;
            const cycle = (signalTime / duration + offset) % 6;
            const step = Math.floor(cycle);
            const a = path[step]!;
            const b = path[step + 1]!;
            const t = cycle % 1;
            const envelope = Math.sin(Math.PI * Math.min(0.5, 3 * t, 3 * (1 - t))) ** 2;
            const base = i * (trail + 1);
            for (let j = 0; j < trail; j++) {
              const s = Math.max(0, t - j * 0.012);
              positions.setXYZ(base + j, mix(a.x, b.x, s), mix(a.y, b.y, s), mix(a.z, b.z, s));
              strengths.setX(base + j, envelope * (1 - j / trail) ** 2);
            }
            const hub = t < 0.5 ? a : b;
            const arrival = Math.max(0, 1 - Math.min(t, 1 - t) * 9);
            positions.setXYZ(base + trail, hub.x, hub.y, hub.z);
            strengths.setX(base + trail, hub.tier === "hub" ? 0.36 * arrival ** 2 * (3 - 2 * arrival) : 0);
          }
          positions.needsUpdate = true;
          lastSignalTime = signalTime;
          strengths.needsUpdate = true;
        }
        output.render(scene, camera);
      },
      dispose
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

class Batch {
  private positions: number[] = [];
  private strengths: number[] = [];
  private tints: number[] = [];
  private sizes: number[] = [];

  add(point: { x: number; y: number; z: number }, strength: number, tint: number, diameter = 1) {
    this.positions.push(point.x, point.y, point.z);
    this.strengths.push(strength);
    this.tints.push(tint);
    this.sizes.push(diameter);
  }

  geometry() {
    return new BufferGeometry()
      .setAttribute("position", new BufferAttribute(new Float32Array(this.positions), 3))
      .setAttribute("strength", new BufferAttribute(new Float32Array(this.strengths), 1))
      .setAttribute("tint", new BufferAttribute(new Float32Array(this.tints), 1))
      .setAttribute("diameter", new BufferAttribute(new Float32Array(this.sizes), 1));
  }
}

function setColor(material: ShaderMaterial, uniform: string, value: string) {
  (material.uniforms[uniform]!.value as Color).set(value);
}

function mix(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}
