const ROTATION_PERIOD_MS = 70_000;

export function startGlobeFrames(readWidth: () => number, paint: (time: number) => void) {
  let previous = performance.now();
  let frameId: number | null = window.requestAnimationFrame(frame);

  function frame(now: number) {
    if (frameId === null) return;
    const delta = now - previous;
    const interval = 1000 / (readWidth() < 440 ? 30 : 60);
    if (delta >= interval - 1) {
      previous = now;
      paint(Math.min(delta, 100));
    }
    if (frameId !== null) frameId = window.requestAnimationFrame(frame);
  }

  return () => {
    if (frameId !== null) window.cancelAnimationFrame(frameId);
    frameId = null;
  };
}

export function globeYaw(time: number) {
  return time / ROTATION_PERIOD_MS * Math.PI * 2;
}
