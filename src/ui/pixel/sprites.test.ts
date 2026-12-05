import { describe, expect, it } from "vitest";
import { MINI, SPRITE_W, blink, body, lounging, seated, talking, waving } from "./sprites";

describe("sprites", () => {
  it("every pose is a clean rectangle of known pixels", () => {
    const poses = [
      ...(["down", "up", "left", "right"] as const).flatMap((f) => [body(f, false, 0), body(f, true, 0), body(f, true, 1)]),
      seated(false, 0),
      seated(true, 1),
      waving(0),
      waving(1),
      lounging,
      MINI,
    ];
    for (const sprite of poses) {
      expect(new Set(sprite.map((r) => r.length)).size).toBe(1);
      expect(sprite.join("")).toMatch(/^[.kKshHaeSwocCtpPbrml]+$/);
    }
    for (const f of ["down", "up", "left", "right"] as const) expect(body(f, true, 1)[0]).toHaveLength(SPRITE_W);
    expect(body("down", false, 0)).toHaveLength(22);
    expect(waving(0)[0]).toHaveLength(SPRITE_W + 2);
  });

  it("nothing sticks out of the silhouette at the sides of the torso", () => {
    // The torso rows (12–18) keep their outermost pixels as outline, never loose hands.
    for (const row of body("down", false, 0).slice(12, 19)) {
      const inked = row.replace(/^\.+|\.+$/g, "");
      expect(inked[0]).toBe("k");
      expect(inked[inked.length - 1]).toBe("k");
    }
  });

  it("faces look at you and blink", () => {
    const face = body("down", false, 0);
    expect(face.join("")).toContain("w");
    const closed = blink(face);
    expect(closed.join("")).not.toMatch(/[ew]/);
    expect(closed).toHaveLength(face.length);
    expect(talking(face).join("").split("o").length).toBeGreaterThan(face.join("").split("o").length);
    // From behind there are no eyes to close.
    expect(blink(body("up", false, 0))).toEqual(body("up", false, 0));
  });
});
