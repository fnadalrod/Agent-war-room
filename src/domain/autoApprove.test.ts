import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, parsePolicy, toggleKind } from "./autoApprove";

describe("auto-approve policy", () => {
  it("reads a saved policy and keeps the guard unless it was turned off", () => {
    expect(parsePolicy('{"kinds":["shell","read","bogus"]}')).toEqual({ kinds: ["read", "shell"], keep_risky: true });
    expect(parsePolicy('{"kinds":[],"keep_risky":false}')).toEqual({ kinds: [], keep_risky: false });
    expect(parsePolicy("nope")).toEqual(DEFAULT_POLICY);
    expect(parsePolicy(null)).toEqual(DEFAULT_POLICY);
  });

  it("toggles a kind and keeps the canonical order", () => {
    const off = toggleKind(DEFAULT_POLICY, "shell");
    expect(off.kinds).not.toContain("shell");
    expect(toggleKind(off, "shell").kinds).toEqual(DEFAULT_POLICY.kinds);
  });
});
