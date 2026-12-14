import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProductBrandMark } from "./ProductBrandMark.js";

describe("product brand identity", () => {
  it("renders the shield and connected evidence nodes as a decorative vector mark", () => {
    const { container } = render(<ProductBrandMark />);
    const mark = container.querySelector("svg");

    expect(mark).toHaveAttribute("viewBox", "0 0 32 32");
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark).toHaveAttribute("focusable", "false");
    expect(mark?.querySelectorAll("circle")).toHaveLength(4);
    expect(mark?.querySelector("path")).not.toBeNull();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("publishes the matching platform title and local vector favicon", () => {
    const html = readFileSync("index.html", "utf8");
    const favicon = readFileSync("public/favicon.svg", "utf8");

    expect(html).toContain("<title>Fraud Detection Platform | Analyst Console</title>");
    expect(html).toContain('href="/favicon.svg"');
    expect(favicon).toContain('viewBox="0 0 32 32"');
    expect(favicon).toContain("#2459be");
    expect(favicon).not.toMatch(/<(?:image|use)\b/i);
    expect(favicon).not.toMatch(/(?:href|src)="https?:/i);
  });
});
