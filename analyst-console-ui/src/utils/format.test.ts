import { describe, expect, it } from "vitest";
import { formatDateTime, formatScore } from "./format.js";

describe("formatDateTime", () => {
  it.each([
    ["unparseable text", "not-a-date"],
    ["impossible calendar date", "2026-02-30T12:00:00Z"],
    ["invalid timezone offset", "2026-04-20T09:00:00+18:01"],
    ["invalid Date", new Date(Number.NaN)],
    ["unrepresentable input", Symbol("private")]
  ])("returns the unavailable label for %s", (_label, value) => {
    expect(formatDateTime(value)).toBe("Not available");
  });

  it("preserves normal locale formatting for valid timestamps", () => {
    const timestamp = "2026-04-20T09:00:10Z";
    const expected = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(new Date(timestamp));

    expect(formatDateTime(timestamp)).toBe(expected);
  });
});

describe("formatScore", () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, "NaN", "not-a-score", ""])(
    "does not render a malformed score as a number (%s)", (value) => {
      expect(formatScore(value)).toBe("Not available");
    }
  );

  it("keeps valid recorded scores at two decimal places", () => {
    expect(formatScore(0.9)).toBe("0.90");
  });
});
