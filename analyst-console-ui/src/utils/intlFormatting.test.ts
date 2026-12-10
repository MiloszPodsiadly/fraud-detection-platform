import { describe, expect, it } from "vitest";
import { formatCount, formatTimestamp } from "./intlFormatting.js";

describe("Intl formatting helpers", () => {
  it("formats only valid non-negative integer counts", () => {
    expect(formatCount(0, "en-US")).toBe("0");
    expect(formatCount(9202, "en-US")).toBe("9,202");
    expect(formatCount(-1)).toBe("Unavailable");
    expect(formatCount(Number.NaN)).toBe("Unavailable");
  });

  it("formats timestamps with an explicit local time zone and rejects invalid input", () => {
    expect(formatTimestamp("2026-12-08T10:00:00Z", "en-US")).toContain("2026");
    expect(formatTimestamp("2026-12-08T10:00:00Z", "en-US")).toMatch(/\b[A-Z]{2,5}\b/);
    expect(formatTimestamp("not-a-timestamp")).toBeNull();
    expect(formatTimestamp(null)).toBeNull();
  });
});
