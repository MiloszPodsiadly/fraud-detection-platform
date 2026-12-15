import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemePreferenceControl, ThemeProvider } from "../design-system/theme.js";
import { LandingThemeControl } from "./LandingThemeControl.js";

const root = document.documentElement;

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("fdp.theme.preference");
  delete root.dataset.theme;
  delete root.dataset.themePreference;
  root.style.colorScheme = "";
});

describe("LandingThemeControl", () => {
  it("shares the persisted choice with the workspace selector", () => {
    localStorage.setItem("fdp.theme.preference", "dark");
    render(<ThemeProvider><LandingThemeControl /><ThemePreferenceControl /></ThemeProvider>);
    const group = within(screen.getByRole("radiogroup", { name: "Color theme" }));
    expect(group.getAllByRole("radio")).toHaveLength(3);
    expect(group.getByRole("radio", { checked: true })).toHaveAccessibleName("Dark");
    fireEvent.click(group.getByRole("radio", { name: "Light" }));
    expect(group.getByRole("radio", { checked: true })).toHaveAccessibleName("Light");
    expect(screen.getByRole("combobox")).toHaveValue("light");
    expect(localStorage.getItem("fdp.theme.preference")).toBe("light");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "system" } });
    expect(group.getByRole("radio", { checked: true })).toHaveAccessibleName("System");
  });

  it("follows system changes only while System is checked", () => {
    const media = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal("matchMedia", () => media);
    render(<ThemeProvider><LandingThemeControl /></ThemeProvider>);
    const change = (dark: boolean) => act(() => {
      media.matches = dark;
      media.dispatchEvent(new Event("change"));
    });
    expect(root.dataset.theme).toBe("light");
    change(true);
    expect(root.dataset.theme).toBe("dark");
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    change(false);
    expect(root.dataset.theme).toBe("dark");
    fireEvent.click(screen.getByRole("radio", { name: "System" }));
    expect(root.dataset.theme).toBe("light");
    expect(localStorage.getItem("fdp.theme.preference")).toBe("system");
  });
});
