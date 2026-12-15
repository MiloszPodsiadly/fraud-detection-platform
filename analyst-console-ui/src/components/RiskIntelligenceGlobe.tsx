import { useEffect, useRef, useState } from "react";
import { globeYaw, startGlobeFrames } from "../landing/globe/globeAnimation.js";
import { createGlobeScene } from "../landing/globe/globeScene.js";
import type { GlobeScene } from "../landing/globe/globeScene.js";
import { StaticRiskGlobeArtwork } from "./RiskIntelligenceGlobeFallback.js";

export function RiskIntelligenceGlobe() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const canvas = document.createElement("canvas");
    canvas.className = "riskGlobeCanvas";
    canvas.setAttribute("aria-hidden", "true");
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let scene: GlobeScene | undefined;
    let width = 1;
    let time = 0;
    let visible = true;
    let resizeFrame: number | undefined;
    let stop: (() => void) | undefined;
    const theme = new MutationObserver(recolor);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const intersection = typeof IntersectionObserver === "undefined" ? null
      : new IntersectionObserver(([entry]) => {
        if (!entry || !scene || visible === entry.isIntersecting) return;
        visible = entry.isIntersecting;
        syncAndDraw();
      });

    function release() {
      if (resizeFrame !== undefined) window.cancelAnimationFrame(resizeFrame);
      stop?.();
      theme.disconnect();
      resize?.disconnect();
      intersection?.disconnect();
      window.removeEventListener("resize", measure);
      document.removeEventListener("visibilitychange", syncAndDraw);
      motion?.removeEventListener?.("change", syncAndDraw);
      canvas.removeEventListener("webglcontextlost", fail);
      canvas.remove();
      scene?.dispose();
      scene = undefined;
    }

    function fail() {
      release();
      setReady(false);
    }

    function draw() {
      if (!scene || !visible || document.visibilityState === "hidden") return;
      try {
        scene.render(globeYaw(time), 0, time, motion?.matches ?? false);
      } catch {
        fail();
      }
    }

    function canAnimate() {
      return scene && visible && document.visibilityState !== "hidden" && !motion?.matches;
    }

    function syncClock() {
      if (!canAnimate()) {
        stop?.();
        stop = undefined;
      } else {
        stop ??= startGlobeFrames(() => width, delta => {
          // A frame can run before the media query change event is delivered.
          if (!canAnimate()) {
            syncAndDraw();
            return;
          }
          time += delta;
          draw();
        });
      }
    }

    function syncAndDraw() {
      syncClock();
      draw();
    }

    function recolor() {
      if (!scene) return;
      try {
        scene.setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
        draw();
      } catch {
        fail();
      }
    }

    function measure() {
      if (resizeFrame !== undefined || !scene) return;
      resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = undefined;
        resizeAndDraw();
      });
    }

    function resizeAndDraw() {
      if (!scene) return;
      try {
        const bounds = host!.getBoundingClientRect();
        width = Math.max(1, Math.round(bounds.width));
        scene.resize(width, Math.max(1, Math.round(bounds.height)), window.devicePixelRatio || 1);
        draw();
      } catch {
        fail();
      }
    }

    try {
      width = Math.max(1, Math.round(host.getBoundingClientRect().width));
      scene = createGlobeScene(canvas, width);
      scene.setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
      resizeAndDraw();
      if (!scene) return;
      host.append(canvas);
      canvas.addEventListener("webglcontextlost", fail);
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      if (resize) resize.observe(host);
      else window.addEventListener("resize", measure);
      intersection?.observe(host);
      document.addEventListener("visibilitychange", syncAndDraw);
      motion?.addEventListener?.("change", syncAndDraw);
      setReady(true);
      syncClock();
      return release;
    } catch {
      fail();
    }
  }, []);

  return (
    <div className="riskGlobe" aria-hidden="true">
      <div className="riskGlobeVisual">
        <div className="riskGlobeHost" ref={hostRef} />
        {!ready && <StaticRiskGlobeArtwork />}
      </div>
    </div>
  );
}
