import { describe, expect, it } from "vitest";
import { levelProgress, rankOf } from "./crew";

describe("crew ranks", () => {
  it("climbs from intern to legend as the level grows", () => {
    expect([1, 2, 3, 4, 6, 8, 9, 12, 16, 40].map(rankOf)).toEqual([
      "intern", "junior", "junior", "mid", "senior", "senior", "staff", "principal", "legend", "legend",
    ]);
  });
  it("measures the way to the next level", () => {
    expect(levelProgress(15, 12, 27)).toBeCloseTo(0.2);
    expect(levelProgress(0, 0, 3)).toBe(0);
    expect(levelProgress(5, 5, 5)).toBe(1);
  });
});
