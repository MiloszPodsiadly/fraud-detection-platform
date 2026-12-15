import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GlobeRendererErrorBoundary } from "./GlobeRendererErrorBoundary.js";

function FailedRenderer(): never {
  throw new Error("Renderer chunk failed");
}

describe("GlobeRendererErrorBoundary", () => {
  it("isolates module failures behind silent local artwork", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { container } = render(<GlobeRendererErrorBoundary><FailedRenderer /></GlobeRendererErrorBoundary>);
      expect(container.querySelector('[aria-hidden="true"] .riskGlobeFallback')).toBeInTheDocument();
      expect(screen.queryByRole("button", { hidden: true })).not.toBeInTheDocument();
      expect(container.textContent).toBe("");
    } finally {
      consoleError.mockRestore();
    }
  });
});
