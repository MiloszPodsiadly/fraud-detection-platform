import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemePreferenceControl, ThemeProvider, resolveTheme } from "./theme.js";

function ThemeProbe() {
  return <ThemePreferenceControl />;
}

describe("theme preference", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themePreference;
    document.documentElement.style.colorScheme = "";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves explicit and system preferences", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("loads the safe external theme bootstrap before the application module", () => {
    const html = readFileSync("index.html", "utf8");
    const bootstrap = readFileSync("public/theme-bootstrap.js", "utf8");
    const securityHeaders = readFileSync("nginx.conf", "utf8");

    expect(html.indexOf('<script src="/theme-bootstrap.js"></script>')).toBeGreaterThanOrEqual(0);
    expect(html.indexOf('<script src="/theme-bootstrap.js"></script>')).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
    expect(bootstrap).toContain('"fdp.theme.preference"');
    expect(bootstrap).toContain('document.documentElement.dataset.theme = resolvedTheme');
    expect(securityHeaders).toContain("script-src 'self'");
  });

  it("applies and persists only the appearance preference", () => {
    window.localStorage.setItem("fdp.theme.preference", "dark");
    render(<ThemeProvider><ThemeProbe /></ThemeProvider>);

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themePreference).toBe("dark");
    expect(screen.getByRole("combobox", { name: "Color theme" })).toHaveValue("dark");

    fireEvent.change(screen.getByRole("combobox", { name: "Color theme" }), { target: { value: "light" } });

    expect(window.localStorage.getItem("fdp.theme.preference")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.length).toBe(1);
  });

  it("follows operating system changes only while System is selected", () => {
    let systemPrefersDark = true;
    const mediaListeners = new Set<(event: MediaQueryListEvent) => void>();
    vi.stubGlobal("matchMedia", vi.fn(() => ({
      get matches() { return systemPrefersDark; },
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => { mediaListeners.add(listener); },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => { mediaListeners.delete(listener); }
    })));
    render(<ThemeProvider><ThemeProbe /></ThemeProvider>);
    expect(document.documentElement.dataset.theme).toBe("dark");

    fireEvent.change(screen.getByRole("combobox", { name: "Color theme" }), { target: { value: "system" } });
    expect(window.localStorage.getItem("fdp.theme.preference")).toBe("system");
    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => {
      systemPrefersDark = false;
      mediaListeners.forEach((listener) => listener({ matches: false } as MediaQueryListEvent));
    });
    expect(document.documentElement.dataset.theme).toBe("light");

    fireEvent.change(screen.getByRole("combobox", { name: "Color theme" }), { target: { value: "dark" } });
    act(() => mediaListeners.forEach((listener) => listener({ matches: false } as MediaQueryListEvent)));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
