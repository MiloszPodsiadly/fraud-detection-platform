import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { createGlobeMesh, globeNodeCountForWidth } from "./globeGeometry.js";
import type { GlobeMesh } from "./globeGeometry.js";
import { StaticRiskGlobeArtwork } from "./RiskIntelligenceGlobeFallback.js";

const ROTATION_PERIOD_MS = 70_000;
const MAX_DEVICE_PIXEL_RATIO = 1.5;
const DESKTOP_FRAME_INTERVAL_MS = 1_000 / 60;
const MOBILE_FRAME_INTERVAL_MS = 1_000 / 30;

interface GlobeViewport {
  width: number;
  height: number;
  pixelRatio: number;
}

interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
}

interface GlobeDrag {
  pointerId: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  active: boolean;
}

export function RiskIntelligenceGlobe() {
  const visualRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const contextRef = useRef<CanvasRenderingContext2D | null>(null);
  const meshRef = useRef<GlobeMesh>(createGlobeMesh(280));
  const nodeBudgetRef = useRef(280);
  const accentRef = useRef("36, 89, 190");
  const viewportRef = useRef<GlobeViewport>({ width: 640, height: 360, pixelRatio: 1 });
  const rotationRef = useRef(0);
  const orientationRef = useRef({ yaw: 0, pitch: 0 });
  const pointerRef = useRef({ x: 0, y: 0 });
  const dragRef = useRef<GlobeDrag | null>(null);
  const drawRef = useRef<(time: number) => void>(() => undefined);
  const animationEnabledRef = useRef(false);
  const [canvasUnavailable, setCanvasUnavailable] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
  const [inViewport, setInViewport] = useState(true);
  const [documentVisible, setDocumentVisible] = useState(() =>
    typeof document === "undefined" || document.visibilityState !== "hidden"
  );
  const [userPaused, setUserPaused] = useState(false);
  const [reducedMotionOptIn, setReducedMotionOptIn] = useState(false);

  const shouldAnimate = !canvasUnavailable && !userPaused && (!reducedMotion || reducedMotionOptIn)
    && inViewport && documentVisible;

  drawRef.current = (time) => {
    const context = contextRef.current;
    const canvas = canvasRef.current;
    if (!context || !canvas) return;

    try {
      const { width, height, pixelRatio } = viewportRef.current;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, width, height);

    const accent = accentRef.current;
    const centerX = width * 0.5 + pointerRef.current.x * width * 0.018;
    const centerY = height * 0.49 + pointerRef.current.y * height * 0.018;
    const radius = Math.max(1, Math.min(width * 0.37, height * 0.43));
    const yaw = rotationRef.current + orientationRef.current.yaw + pointerRef.current.x * 0.12;
    const pitch = orientationRef.current.pitch + pointerRef.current.y * 0.055;
    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);

    context.save();
    context.beginPath();
    context.ellipse(centerX, centerY, radius * 1.02, radius * 0.31, -0.12, 0, Math.PI * 2);
    context.strokeStyle = `rgba(${accent}, 0.12)`;
    context.lineWidth = 1;
    context.stroke();
    context.beginPath();
    context.ellipse(centerX, centerY, radius * 0.35, radius * 0.94, -0.12, 0, Math.PI * 2);
    context.strokeStyle = `rgba(${accent}, 0.075)`;
    context.stroke();

    const projected: ProjectedPoint[] = meshRef.current.points.map((point) => {
      const x = point.x * cosYaw + point.z * sinYaw;
      const zAfterYaw = -point.x * sinYaw + point.z * cosYaw;
      const y = point.y * cosPitch - zAfterYaw * sinPitch;
      const depth = point.y * sinPitch + zAfterYaw * cosPitch;
      const perspective = 0.83 + depth * 0.14;
      return {
        x: centerX + x * radius * perspective,
        y: centerY + y * radius * perspective,
        depth
      };
    });

    for (const edge of meshRef.current.edges) {
      const first = projected[edge.from];
      const second = projected[edge.to];
      if (!first || !second) continue;
      const depth = (first.depth + second.depth) * 0.5;
      const opacity = 0.045 + ((depth + 1) * 0.5) * 0.17;
      context.beginPath();
      context.moveTo(first.x, first.y);
      context.lineTo(second.x, second.y);
      context.strokeStyle = `rgba(${accent}, ${opacity.toFixed(3)})`;
      context.lineWidth = depth > 0.35 ? 1 : 0.7;
      context.stroke();
    }

    const orderedPoints = projected.map((point, index) => ({ ...point, index }))
      .sort((left, right) => left.depth - right.depth);
    for (const point of orderedPoints) {
      const size = 0.9 + ((point.depth + 1) * 0.5) * 1.2;
      const opacity = 0.18 + ((point.depth + 1) * 0.5) * 0.7;
      context.beginPath();
      context.arc(point.x, point.y, size, 0, Math.PI * 2);
      context.fillStyle = `rgba(${accent}, ${opacity.toFixed(3)})`;
      context.fill();
    }

    if (animationEnabledRef.current && meshRef.current.edges.length > 0) {
      for (let pulse = 0; pulse < 5; pulse += 1) {
        const cycle = (time / 2_800 + pulse * 0.197) % 1;
        const edgeIndex = (pulse * 113 + Math.floor(time / 2_800)) % meshRef.current.edges.length;
        const edge = meshRef.current.edges[edgeIndex];
        if (!edge) continue;
        const first = projected[edge.from];
        const second = projected[edge.to];
        if (!first || !second) continue;
        if ((first.depth + second.depth) * 0.5 < -0.18) continue;
        const x = first.x + (second.x - first.x) * cycle;
        const y = first.y + (second.y - first.y) * cycle;
        context.beginPath();
        context.arc(x, y, 2.15, 0, Math.PI * 2);
        context.fillStyle = `rgba(${accent}, 0.9)`;
        context.shadowBlur = 9;
        context.shadowColor = `rgba(${accent}, 0.8)`;
        context.fill();
        context.shadowBlur = 0;
      }
    }
      context.restore();
    } catch {
      animationEnabledRef.current = false;
      contextRef.current = null;
      setCanvasUnavailable(true);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const visual = visualRef.current;
    if (!canvas || !visual) return;

    try {
      contextRef.current = canvas.getContext("2d");
    } catch {
      contextRef.current = null;
    }
    setCanvasUnavailable(!contextRef.current);
    accentRef.current = readAccentRgb();

    const resize = () => {
      const bounds = visual.getBoundingClientRect();
      const width = Math.max(280, Math.round(bounds.width || visual.clientWidth || 640));
      const height = Math.max(220, Math.round(bounds.height || visual.clientHeight || 360));
      const pixelRatio = Math.min(MAX_DEVICE_PIXEL_RATIO, Math.max(1, window.devicePixelRatio || 1));
      viewportRef.current = { width, height, pixelRatio };
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      const nodeBudget = globeNodeCountForWidth(width);
      if (nodeBudget !== nodeBudgetRef.current) {
        nodeBudgetRef.current = nodeBudget;
        meshRef.current = createGlobeMesh(nodeBudget);
      }
      drawRef.current(performance.now());
    };

    const motionPreference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const updateMotionPreference = () => setReducedMotion(Boolean(motionPreference?.matches));
    const updateDocumentVisibility = () => setDocumentVisible(document.visibilityState !== "hidden");
    updateMotionPreference();
    updateDocumentVisibility();
    motionPreference?.addEventListener?.("change", updateMotionPreference);
    document.addEventListener("visibilitychange", updateDocumentVisibility);

    const themeObserver = typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(() => {
        accentRef.current = readAccentRgb();
        drawRef.current(performance.now());
      });
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(visual);
    } else {
      window.addEventListener("resize", resize);
    }

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(([entry]) => {
        if (entry) setInViewport(entry.isIntersecting);
      });
      intersectionObserver.observe(visual);
    }

    resize();
    return () => {
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", updateDocumentVisibility);
      motionPreference?.removeEventListener?.("change", updateMotionPreference);
      themeObserver?.disconnect();
      const drag = dragRef.current;
      if (drag?.active && visual.hasPointerCapture?.(drag.pointerId)) {
        visual.releasePointerCapture?.(drag.pointerId);
      }
      dragRef.current = null;
      contextRef.current = null;
    };
  }, []);

  useEffect(() => {
    animationEnabledRef.current = shouldAnimate;
    drawRef.current(performance.now());
    if (!shouldAnimate || !contextRef.current) return undefined;

    let frameId = 0;
    let lastPaint = performance.now();
    const animate = (time: number) => {
      const elapsed = time - lastPaint;
      const { width } = viewportRef.current;
      const frameInterval = width < 700 ? MOBILE_FRAME_INTERVAL_MS : DESKTOP_FRAME_INTERVAL_MS;
      if (elapsed >= frameInterval) {
        rotationRef.current += (elapsed / ROTATION_PERIOD_MS) * Math.PI * 2;
        lastPaint = time;
        drawRef.current(time);
        if (!contextRef.current) return;
      }
      frameId = window.requestAnimationFrame(animate);
    };
    frameId = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frameId);
  }, [shouldAnimate]);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (canvasUnavailable || event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      active: false
    };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    pointerRef.current = {
      x: clamp(((event.clientX - bounds.left) / Math.max(1, bounds.width) - 0.5) * 2, -1, 1),
      y: clamp(((event.clientY - bounds.top) / Math.max(1, bounds.height) - 0.5) * 2, -1, 1)
    };
    let drag = dragRef.current;
    if (drag?.pointerId === event.pointerId) {
      if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 5) {
        drag = { ...drag, active: true };
        dragRef.current = drag;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
    }
    if (drag?.pointerId === event.pointerId && drag.active) {
      orientationRef.current = {
        yaw: orientationRef.current.yaw + (event.clientX - drag.x) * 0.008,
        pitch: clamp(orientationRef.current.pitch + (event.clientY - drag.y) * 0.006, -0.8, 0.8)
      };
      dragRef.current = { ...drag, x: event.clientX, y: event.clientY };
    }
    drawRef.current(performance.now());
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      if (dragRef.current.active && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }
      dragRef.current = null;
    }
  }

  function handlePointerLeave() {
    if (dragRef.current) return;
    pointerRef.current = { x: 0, y: 0 };
    drawRef.current(performance.now());
  }

  function handleKeyboardOrbit(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (canvasUnavailable) return;
    const step = 0.12;
    if (event.key === "ArrowLeft") orientationRef.current.yaw -= step;
    else if (event.key === "ArrowRight") orientationRef.current.yaw += step;
    else if (event.key === "ArrowUp") orientationRef.current.pitch = clamp(orientationRef.current.pitch - step, -0.8, 0.8);
    else if (event.key === "ArrowDown") orientationRef.current.pitch = clamp(orientationRef.current.pitch + step, -0.8, 0.8);
    else return;
    event.preventDefault();
    drawRef.current(performance.now());
  }

  function toggleMotion() {
    if (shouldAnimate) {
      setUserPaused(true);
      return;
    }
    if (reducedMotion) setReducedMotionOptIn(true);
    setUserPaused(false);
  }

  function resetView() {
    orientationRef.current = { yaw: 0, pitch: 0 };
    pointerRef.current = { x: 0, y: 0 };
    setUserPaused(false);
    drawRef.current(performance.now());
  }

  return (
    <section className="riskGlobe" aria-labelledby="risk-globe-title">
      <div
        ref={visualRef}
        className={`riskGlobeVisual${canvasUnavailable ? " isStatic" : ""}`}
        role="img"
        aria-label="Illustrative three-dimensional network sphere. It contains no live operational or customer data."
        aria-keyshortcuts={canvasUnavailable ? undefined : "ArrowLeft ArrowRight ArrowUp ArrowDown"}
        tabIndex={canvasUnavailable ? -1 : 0}
        onKeyDown={handleKeyboardOrbit}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
      >
        <canvas ref={canvasRef} className="riskGlobeCanvas" aria-hidden="true" />
        {canvasUnavailable && <StaticRiskGlobeArtwork />}
        <div className="riskGlobeAnnotation" aria-hidden="true">
          <span />
          <span>Network illustration</span>
        </div>
      </div>
      <div className="riskGlobeFooter">
        <div>
          <h2 id="risk-globe-title">A connected view of risk.</h2>
          <p>Illustrative geometry only. No live activity or customer information is displayed.</p>
        </div>
        <div className="riskGlobeControls" role="group" aria-label="Network illustration controls">
          <button type="button" className="riskGlobeControl" onClick={toggleMotion} disabled={canvasUnavailable}>
            {canvasUnavailable ? "Motion unavailable" : shouldAnimate ? "Pause animation" : "Resume animation"}
          </button>
          <button type="button" className="riskGlobeControl riskGlobeReset" onClick={resetView} disabled={canvasUnavailable}>Reset view</button>
        </div>
      </div>
      <p className="riskGlobeKeyboardHint">
        {canvasUnavailable
          ? "Canvas is unavailable; a static local illustration is shown."
          : "Drag to orbit, or focus the sphere and use the arrow keys. Motion follows your reduced-motion setting."}
      </p>
    </section>
  );
}

function readAccentRgb(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--rgb-accent").trim();
  return /^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/.test(value) ? value : "36, 89, 190";
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
