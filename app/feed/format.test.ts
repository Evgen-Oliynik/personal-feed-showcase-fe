import { describe, expect, it } from "vitest";

import { relativeDate } from "./format";

describe("relativeDate", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const ago = (sec: number) => new Date(now - sec * 1000).toISOString();

  it("says now under a minute", () => {
    expect(relativeDate(ago(30), now)).toBe("now");
  });

  it("uses the largest whole unit", () => {
    expect(relativeDate(ago(5 * 60), now)).toBe("5 minutes ago");
    expect(relativeDate(ago(24 * 3600), now)).toBe("yesterday");
    expect(relativeDate(ago(-2 * 3600), now)).toBe("in 2 hours");
  });

  it("counts whole elapsed units, never rounding up to the next one", () => {
    expect(relativeDate(ago(59.5 * 60), now)).toBe("59 minutes ago");
    expect(relativeDate(ago(23.5 * 3600), now)).toBe("23 hours ago");
    expect(relativeDate(ago(6.6 * 24 * 3600), now)).toBe("6 days ago");
    expect(relativeDate(ago(-59.5 * 60), now)).toBe("in 59 minutes");
  });
});
