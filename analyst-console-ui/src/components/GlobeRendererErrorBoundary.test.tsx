import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { GlobeRendererErrorBoundary } from "./GlobeRendererErrorBoundary.js";

function RetryableRenderer({ attempt }: { attempt: number }) {
  if (attempt === 0) throw new Error("Renderer chunk failed");
  return <p>Interactive renderer recovered</p>;
}

function RetryableRendererHarness() {
  const [attempt, setAttempt] = useState(0);
  return (
    <GlobeRendererErrorBoundary key={attempt} onRetry={() => setAttempt((current) => current + 1)}>
      <RetryableRenderer attempt={attempt} />
    </GlobeRendererErrorBoundary>
  );
}

describe("GlobeRendererErrorBoundary", () => {
  it("keeps the page usable with static artwork and retries a failed renderer", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<RetryableRendererHarness />);

    expect(screen.getByRole("img", { name: /illustrative three-dimensional network sphere/i })).toBeInTheDocument();
    expect(screen.getByText(/sign-in and workspace access remain available/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry illustration" }));

    expect(screen.getByText("Interactive renderer recovered")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
