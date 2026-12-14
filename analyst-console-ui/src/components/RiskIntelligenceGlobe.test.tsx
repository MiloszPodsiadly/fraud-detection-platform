import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RiskIntelligenceGlobe } from "./RiskIntelligenceGlobe.js";

function createCanvasContext() {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    beginPath: vi.fn(),
    ellipse: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    restore: vi.fn()
  } as unknown as CanvasRenderingContext2D;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("RiskIntelligenceGlobe", () => {
  it("provides a usable static fallback and disables unavailable renderer controls", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    render(<RiskIntelligenceGlobe />);

    expect(screen.getByRole("img", { name: /illustrative three-dimensional network sphere/i })).toHaveAttribute("tabindex", "-1");
    expect(document.querySelector(".riskGlobeFallback")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Motion unavailable" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset view" })).toBeDisabled();
    expect(screen.getByText(/Canvas is unavailable; a static local illustration is shown/i)).toBeInTheDocument();
  });

  it("falls back to local artwork when Canvas drawing throws", () => {
    const canvasContext = createCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext);
    vi.spyOn(canvasContext, "clearRect").mockImplementation(() => {
      throw new Error("Canvas renderer failed");
    });

    render(<RiskIntelligenceGlobe />);

    expect(document.querySelector(".riskGlobeFallback")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Motion unavailable" })).toBeDisabled();
    expect(screen.getByText(/Canvas is unavailable; a static local illustration is shown/i)).toBeInTheDocument();
  });

  it("supports intentional pointer drag, keyboard orbit, pause, resume and reset", () => {
    const canvasContext = createCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    render(<RiskIntelligenceGlobe />);
    const visual = screen.getByRole("img", { name: /illustrative three-dimensional network sphere/i });
    const setPointerCapture = vi.fn();
    const hasPointerCapture = vi.fn(() => true);
    const releasePointerCapture = vi.fn();
    Object.assign(visual, { setPointerCapture, hasPointerCapture, releasePointerCapture });

    fireEvent.pointerDown(visual, { pointerId: 7, button: 0, clientX: 100, clientY: 100 });
    expect(setPointerCapture).not.toHaveBeenCalled();
    fireEvent.pointerMove(visual, { pointerId: 7, clientX: 102, clientY: 102 });
    expect(setPointerCapture).not.toHaveBeenCalled();
    fireEvent.pointerMove(visual, { pointerId: 7, clientX: 108, clientY: 108 });
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(canvasContext.clearRect).toHaveBeenCalled();
    fireEvent.pointerUp(visual, { pointerId: 7 });
    expect(releasePointerCapture).toHaveBeenCalledWith(7);

    fireEvent.pointerDown(visual, { pointerId: 8, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(visual, { pointerId: 8, clientX: 108, clientY: 108 });
    fireEvent.pointerCancel(visual, { pointerId: 8 });
    expect(releasePointerCapture).toHaveBeenCalledWith(8);

    canvasContext.clearRect = vi.fn();
    fireEvent.keyDown(visual, { key: "ArrowRight" });
    expect(canvasContext.clearRect).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Pause animation" }));
    expect(screen.getByRole("button", { name: "Resume animation" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Resume animation" }));
    expect(screen.getByRole("button", { name: "Pause animation" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(canvasContext.clearRect).toHaveBeenCalled();
  });

  it("starts with motion paused when the user requests reduced motion and permits explicit opt-in", () => {
    const canvasContext = createCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext);
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    const requestFrame = vi.fn(() => 1);
    vi.stubGlobal("requestAnimationFrame", requestFrame);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    render(<RiskIntelligenceGlobe />);

    expect(screen.getByRole("button", { name: "Resume animation" })).toBeEnabled();
    expect(requestFrame).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resume animation" }));
    expect(screen.getByRole("button", { name: "Pause animation" })).toBeEnabled();
    expect(requestFrame).toHaveBeenCalled();
  });

  it("updates animation when the system reduced-motion preference changes", () => {
    const canvasContext = createCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext);
    let updatePreference: ((event: MediaQueryListEvent) => void) | undefined;
    let reducedMotion = false;
    const mediaQuery = {
      get matches() { return reducedMotion; },
      addEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
        updatePreference = listener;
      }),
      removeEventListener: vi.fn()
    } as unknown as MediaQueryList;
    vi.spyOn(window, "matchMedia").mockReturnValue(mediaQuery);
    const requestFrame = vi.fn(() => 1);
    const cancelFrame = vi.fn();
    vi.stubGlobal("requestAnimationFrame", requestFrame);
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);

    const { unmount } = render(<RiskIntelligenceGlobe />);
    expect(screen.getByRole("button", { name: "Pause animation" })).toBeEnabled();

    act(() => {
      reducedMotion = true;
      updatePreference?.({ matches: true } as MediaQueryListEvent);
    });
    expect(screen.getByRole("button", { name: "Resume animation" })).toBeEnabled();
    expect(cancelFrame).toHaveBeenCalledTimes(1);

    act(() => {
      reducedMotion = false;
      updatePreference?.({ matches: false } as MediaQueryListEvent);
    });
    expect(screen.getByRole("button", { name: "Pause animation" })).toBeEnabled();
    expect(requestFrame).toHaveBeenCalledTimes(2);

    unmount();
    expect(mediaQuery.removeEventListener).toHaveBeenCalledWith("change", updatePreference);
  });

  it("pauses offscreen and while the document is hidden, then resumes without a catch-up frame", () => {
    const canvasContext = createCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext);
    const requestFrame = vi.fn(() => 1);
    const cancelFrame = vi.fn();
    vi.stubGlobal("requestAnimationFrame", requestFrame);
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);

    let updateIntersection: IntersectionObserverCallback | undefined;
    const disconnectIntersection = vi.fn();
    class TestIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        updateIntersection = callback;
      }
      observe() {}
      disconnect() { disconnectIntersection(); }
      unobserve() {}
      takeRecords() { return []; }
    }
    vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);

    const { unmount } = render(<RiskIntelligenceGlobe />);
    expect(requestFrame).toHaveBeenCalledTimes(1);

    act(() => updateIntersection?.([{ isIntersecting: false } as IntersectionObserverEntry] as IntersectionObserverEntry[], {} as IntersectionObserver));
    expect(cancelFrame).toHaveBeenCalledTimes(1);
    expect(requestFrame).toHaveBeenCalledTimes(1);

    act(() => updateIntersection?.([{ isIntersecting: true } as IntersectionObserverEntry] as IntersectionObserverEntry[], {} as IntersectionObserver));
    expect(requestFrame).toHaveBeenCalledTimes(2);

    const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(cancelFrame).toHaveBeenCalledTimes(2);
    expect(requestFrame).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(requestFrame).toHaveBeenCalledTimes(3);

    unmount();
    expect(cancelFrame).toHaveBeenCalledTimes(3);
    expect(disconnectIntersection).toHaveBeenCalledTimes(1);
    if (visibilityDescriptor) Object.defineProperty(document, "visibilityState", visibilityDescriptor);
  });
});
