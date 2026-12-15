import { act, fireEvent, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RiskIntelligenceGlobe } from "./RiskIntelligenceGlobe.js";
import { createGlobeScene } from "../landing/globe/globeScene.js";

vi.mock("../landing/globe/globeScene.js", () => ({ createGlobeScene: vi.fn() }));

function mockScene() {
  const scene = { resize: vi.fn(), setTheme: vi.fn(), render: vi.fn(), dispose: vi.fn() };
  vi.mocked(createGlobeScene).mockReturnValue(scene);
  return scene;
}

function mockFrames() {
  let nextId = 0;
  const pending = new Map<number, FrameRequestCallback>();
  const request = vi.fn((frame: FrameRequestCallback) => {
    pending.set(++nextId, frame);
    return nextId;
  });
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => pending.delete(id));
  vi.spyOn(performance, "now").mockReturnValue(0);
  return {
    pending,
    request,
    advance(time: number) {
      act(() => {
        const frames = [...pending.values()];
        pending.clear();
        frames.forEach((frame) => frame(time));
      });
    }
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(createGlobeScene).mockReset();
  vi.unstubAllGlobals();
});

describe("RiskIntelligenceGlobe", () => {
  it("renders identical frames at the same clock times with and without input", () => {
    const frames = mockFrames();
    function sequence(interact: boolean) {
      const scene = mockScene();
      const { container, unmount } = render(<RiskIntelligenceGlobe />);
      expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
      expect(container.textContent).toBe("");
      expect(container.querySelector("button, [role], [tabindex], a, [title]")).toBeNull();
      const canvas = container.querySelector("canvas")!;
      frames.advance(50);
      if (interact) {
        fireEvent.pointerEnter(canvas);
        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 0 });
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 120, clientY: 40 });
        fireEvent.pointerUp(canvas, { pointerId: 1 });
        fireEvent.click(canvas);
        fireEvent.keyDown(canvas, { key: "ArrowRight" });
        expect(fireEvent.touchStart(canvas)).toBe(true);
        expect(fireEvent.wheel(canvas, { deltaY: 40 })).toBe(true);
      }
      frames.advance(100);
      for (let time = 200; time <= 8000; time += 100) frames.advance(time);
      expect(frames.pending.size).toBe(1);
      expect(scene.render).toHaveBeenLastCalledWith(8000 / 70_000 * Math.PI * 2, 0, 8000, false);
      unmount();
      return scene.render.mock.calls;
    }
    expect(sequence(true)).toEqual(sequence(false));
  });

  it.each([true, false])("honors reduced motion (initially %s) without replay", (matches) => {
    const media = Object.assign(new EventTarget(), { matches });
    vi.stubGlobal("matchMedia", () => media);
    const frames = mockFrames();
    const scene = mockScene();
    render(<RiskIntelligenceGlobe />);
    expect(scene.render).toHaveBeenCalledWith(0, 0, 0, matches);
    expect(frames.pending.size).toBe(matches ? 0 : 1);
    frames.advance(80);
    media.matches = true;
    media.dispatchEvent(new Event("change"));
    expect(frames.pending.size).toBe(0);
    const frozenTime = matches ? 0 : 80;
    expect(scene.render.mock.lastCall!.slice(2)).toEqual([frozenTime, true]);
    const renders = scene.render.mock.calls.length;
    frames.advance(6000);
    expect(scene.render).toHaveBeenCalledTimes(renders);
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    expect(frames.pending.size).toBe(1);
    expect(scene.render.mock.lastCall!.slice(2)).toEqual([frozenTime, false]);
  });

  it("stops an in-flight frame when the reduced motion event is delayed", () => {
    const media = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal("matchMedia", () => media);
    const frames = mockFrames();
    const scene = mockScene();
    render(<RiskIntelligenceGlobe />);
    frames.advance(60);
    media.matches = true;
    frames.advance(120);
    expect(scene.render.mock.lastCall!.slice(2)).toEqual([60, true]);
    expect(frames.pending.size).toBe(0);
  });

  it("preserves orientation on resize and palette changes", async () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const frames = mockFrames();
    const scene = mockScene();
    render(<RiskIntelligenceGlobe />);
    frames.advance(80);
    const settled = scene.render.mock.lastCall;
    try {
      await act(async () => { document.documentElement.dataset.theme = "dark"; });
      expect(scene.setTheme).toHaveBeenLastCalledWith("dark");
      fireEvent.resize(window);
      frames.advance(81);
      expect(scene.render.mock.lastCall).toEqual(settled);
      expect(frames.pending.size).toBe(1);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  });

  it.each(["hidden", "offscreen"])("pauses while %s and resumes without a jump", (reason) => {
    let notify: (entries: { isIntersecting: boolean }[]) => void;
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof notify) { notify = callback; }
      observe() {}
      disconnect = disconnect;
    });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const frames = mockFrames();
    const scene = mockScene();
    const { unmount } = render(<RiskIntelligenceGlobe />);
    frames.advance(100);
    const last = scene.render.mock.lastCall;
    scene.render.mockClear();
    if (reason === "hidden") {
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      expect(frames.pending.size).toBe(0);
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
    } else {
      notify!([{ isIntersecting: false }]);
      expect(frames.pending.size).toBe(0);
      notify!([{ isIntersecting: true }]);
    }
    expect(scene.render.mock.calls).toEqual([last]);
    expect(frames.pending.size).toBe(1);
    frames.advance(10_000);
    expect(scene.render.mock.lastCall![2]).toBe(200);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it.each(["initialization", "context loss", "draw"])("silently displays local artwork on %s failure", (failure) => {
    const frames = mockFrames();
    const scene = mockScene();
    const fail = () => { throw new Error("renderer failed"); };
    if (failure === "initialization") vi.mocked(createGlobeScene).mockImplementation(fail);
    const { container, rerender } = render(<RiskIntelligenceGlobe />);
    if (failure === "context loss") fireEvent(container.querySelector("canvas")!, new Event("webglcontextlost"));
    if (failure === "draw") {
      scene.render.mockImplementation(fail);
      frames.advance(100);
    }
    rerender(<RiskIntelligenceGlobe />);
    expect(createGlobeScene).toHaveBeenCalledOnce();
    expect(scene.dispose).toHaveBeenCalledTimes(failure === "initialization" ? 0 : 1);
    expect(container.querySelector(".riskGlobeFallback")).toBeInTheDocument();
    expect(container.querySelector("canvas, button, [tabindex]")).toBeNull();
    expect(container.textContent).toBe("");
    expect(frames.pending.size).toBe(0);
  });

  it("keeps a single frame owner in Strict Mode and releases both scenes", () => {
    const frames = mockFrames();
    const scene = mockScene();
    vi.stubGlobal("ResizeObserver", undefined);
    const { unmount } = render(<StrictMode><RiskIntelligenceGlobe /></StrictMode>);
    expect(frames.pending.size).toBe(1);
    fireEvent.resize(window);
    expect(frames.pending.size).toBe(2);
    unmount();
    const renders = scene.render.mock.calls.length;
    fireEvent.resize(window);
    frames.advance(200);
    expect(scene.render).toHaveBeenCalledTimes(renders);
    expect(scene.dispose).toHaveBeenCalledTimes(2);
    expect(frames.pending.size).toBe(0);
  });

  it("measures and recolors one scene, then releases it on unmount", async () => {
    const frames = mockFrames();
    const scene = mockScene();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 580, height: 560 } as DOMRect);
    vi.stubGlobal("ResizeObserver", undefined);
    const root = document.documentElement;
    root.dataset.theme = "light";
    try {
      const { unmount } = render(<RiskIntelligenceGlobe />);
      expect(scene.resize).toHaveBeenCalledWith(580, 560, window.devicePixelRatio || 1);
      expect(scene.setTheme).toHaveBeenCalledWith("light");
      expect(document.querySelectorAll(".riskGlobeCanvas")).toHaveLength(1);
      await act(async () => { root.dataset.theme = "dark"; });
      expect(scene.setTheme).toHaveBeenLastCalledWith("dark");
      act(() => window.dispatchEvent(new Event("resize")));
      frames.advance(50);
      expect(scene.resize).toHaveBeenCalledTimes(2);
      expect(createGlobeScene).toHaveBeenCalledTimes(1);
      unmount();
      expect(scene.dispose).toHaveBeenCalledTimes(1);
      expect(document.querySelector(".riskGlobeCanvas")).not.toBeInTheDocument();
    } finally {
      delete root.dataset.theme;
    }
  });
});
