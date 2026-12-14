import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type RGB = [number, number, number];
const tokensSource = readFileSync("src/design-system/tokens.css", "utf8");
const componentsSource = readFileSync("src/design-system/components.css", "utf8");
const legacyStylesSource = readFileSync("src/styles.css", "utf8");

function declarations(source: string): Map<string, string> {
  return new Map(Array.from(source.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi), (match) => [match[1], match[2].trim()]));
}

function colorFor(name: string, values: Map<string, string>): RGB {
  const expression = values.get(name);
  if (!expression) throw new Error(`Missing token ${name}`);
  const hex = expression.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    return [0, 2, 4].map((offset) => Number.parseInt(hex[1].slice(offset, offset + 2), 16)) as RGB;
  }
  const rgbVariable = expression.match(/^rgb\(var\((--[a-z0-9-]+)\)\)$/i);
  if (rgbVariable) {
    const channels = values.get(rgbVariable[1])?.match(/^(\d+)\s*,\s*(\d+)\s*,\s*(\d+)$/);
    if (channels) return [Number(channels[1]), Number(channels[2]), Number(channels[3])];
  }
  throw new Error(`Unsupported color expression for ${name}: ${expression}`);
}

function relativeLuminance([red, green, blue]: RGB): number {
  const linear = [red, green, blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(foreground: RGB, background: RGB): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("semantic design tokens", () => {
  it("keeps body and component styles free from literal color values", () => {
    const directColor = /#[\da-f]{3,8}\b|rgba?\(\s*\d+\s*,/i;
    expect(legacyStylesSource).not.toMatch(directColor);
    expect(componentsSource).not.toMatch(directColor);
  });

  it("keeps the institutional accent blue in both themes", () => {
    const lightBlock = tokensSource.match(/:root,\s*:root\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/)?.[1];
    const darkBlock = tokensSource.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1];
    if (!lightBlock || !darkBlock) throw new Error("Theme token blocks are missing");
    for (const [theme, block] of [["light", lightBlock], ["dark", `${lightBlock}\n${darkBlock}`]] as const) {
      const [red, green, blue] = colorFor("--color-accent", declarations(block));
      expect(blue, `${theme} accent should be blue-led`).toBeGreaterThan(red);
      expect(blue, `${theme} accent should be blue-led`).toBeGreaterThan(green);
    }
  });

  it.each(["light", "dark"] as const)("keeps essential %s text and status pairs at WCAG AA contrast", (theme) => {
    const lightBlock = tokensSource.match(/:root,\s*:root\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/)?.[1];
    const darkBlock = tokensSource.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1];
    if (!lightBlock || !darkBlock) throw new Error("Theme token blocks are missing");
    const values = declarations(`${lightBlock}\n${theme === "dark" ? darkBlock : ""}`);
    const surface = colorFor("--color-surface", values);
    const canvas = colorFor("--color-canvas", values);
    const textTokens = ["--color-text-primary", "--color-text-secondary", "--color-text-muted", "--color-accent", "--color-positive", "--color-warning", "--color-danger", "--color-critical", "--color-info", "--color-diagnostic"];

    for (const token of textTokens) {
      expect(contrast(colorFor(token, values), surface), `${theme} ${token} on surface`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colorFor("--color-text-muted", values), canvas), `${theme} muted text on canvas`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colorFor("--color-accent-contrast", values), colorFor("--color-accent", values)), `${theme} accent button label`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colorFor("--color-diagnostic", values), colorFor("--color-diagnostic-surface", values)), `${theme} diagnostic banner text`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colorFor("--color-on-danger", values), colorFor("--color-danger", values)), `${theme} error icon`).toBeGreaterThanOrEqual(4.5);
  });

  it("defines a reduced-motion mode and stable truncation affordance", () => {
    expect(componentsSource).toContain("prefers-reduced-motion: reduce");
    expect(legacyStylesSource).toContain("text-overflow: ellipsis");
    expect(componentsSource).toContain("text-overflow: ellipsis");
  });
});
