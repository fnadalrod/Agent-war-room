// Character sprites as pixel maps (one letter per pixel, "." is transparent), recoloured per agent.
// 16×22 chibi agents seen from the front, back and side: a big head with lit hair, eyes with a
// catch-light that blink, a mouth, a collar, sleeves that hang along the torso with the hands at
// its bottom corners; seated from behind with a headset, and lounging on a sofa.

/** Palette keys: k outline, s skin, S skin shade, h/H hair, a hair highlight, e eyes, w their light,
 *  o mouth, r cheeks, c/C shirt, t its collar, p/P trousers, b shoes, m headset, l its light. */
export type Palette = Record<string, string>;
export type Sprite = string[];

/** Width of every sprite (the waving one is wider: its arm is up beside the head). */
export const SPRITE_W = 16;
/** How far above the feet each pose's top is (what bubbles, marks and hit boxes measure from). */
export const STAND_TOP = 22;
export const SEATED_TOP = 20;
export const SOFA_TOP = 20;

/** A symmetric row from its left half. */
const sym = (half: string) => half + [...half].reverse().join("");
/** Shades the right side (light comes from the top left): `from` the column on, `a` → `h` → `H`. */
const shade = (row: string, from: number) => row.slice(0, from) + row.slice(from).replace(/a/g, "h").replace(/h/g, "H");

const HEAD_FRONT = [
  sym("....kkkk"),
  sym("..kkhhhh"),
  shade(sym(".khhaahh"), 11),
  shade(sym(".khaahhh"), 12),
  shade(sym("khhhhhhh"), 12),
  shade(sym("khhhshhs"), 12),
  shade(sym("khssssss"), 13),
  sym("kssewsss").replace(/s(?=k$)/, "S"),
  sym("ksseesss"),
  sym("kSrsssso"),
  sym(".kSsssss"),
  sym("..kkSSSS"),
];
const HEAD_BACK = [
  sym("....kkkk"),
  sym("..kkhhhh"),
  shade(sym(".khhaahh"), 11),
  shade(sym(".khaahhh"), 12),
  shade(sym("khhhhhhh"), 12),
  shade(sym("khhhhhhh"), 11),
  shade(sym("khhhhhhh"), 10),
  shade(sym("kHhhhhhh"), 10),
  shade(sym("kHhhhhhh"), 9),
  shade(sym(".kHhhhhh"), 9),
  sym("..kHHhhh").replace(/h/g, "H"),
  sym("...kkkkk"),
];
const HEAD_SIDE = [
  "....kkkkkk......",
  "...khhaaahk.....",
  "..khaaahhhhk....",
  "..khhhhhhhhHk...",
  ".khhhhhhhhhHk...",
  ".khhhhhhssshk...",
  ".kHhhhhsssssk...",
  ".kHhhhssssewk...",
  ".kHHhssssseek...",
  "..kHhsssrssok...",
  "...kHSsssssk....",
  "....kkSSSSk.....",
];
const TORSO = [
  sym(".....kSS"),
  sym("...kkcct"),
  sym("..kCccct"),
  sym("..kCkccc"),
  sym("..kCkccc"),
  sym("..kSskcc"),
  sym("...kPPpp"),
];
const TORSO_SIDE = [
  "......kSSk......",
  ".....kccctk.....",
  ".....kcCcck.....",
  ".....kcCcck.....",
  ".....kcCcck.....",
  ".....kcsSck.....",
  ".....kPPppk.....",
];
const LEGS = {
  stand: [sym("....kPpk"), sym("....kPpk"), sym("...kbbbk")],
  a: ["....kPpkkpPk....", "....kPpkkbbk....", "...kbbbk.kk....."],
  b: ["....kPpkkpPk....", "....kbbkkpPk....", ".....kk.kbbbk..."],
};
const LEGS_SIDE = {
  stand: [".....kPpk.......", ".....kPpk.......", ".....kbbbk......"],
  a: [".....kPkPk......", "....kPk.kPk.....", "....kbk..kbbk..."],
  b: [".....kPpk.......", ".....kPpk.......", ".....kbbbk......"],
};
/** From behind, at the console: the headset's band over the hair and a cup with its light on each side. */
const SEATED = [
  sym("....kkkk"),
  sym("..kkmmmm"),
  shade(sym(".khhaahh"), 11),
  shade(sym(".khaahhh"), 12),
  shade(sym("khhhhhhh"), 12),
  shade(sym("mhhhhhhh"), 11),
  shade(sym("lhhhhhhh"), 10),
  shade(sym("mHhhhhhh"), 10),
  shade(sym(".kHhhhhh"), 9),
  sym("..kHHhhh").replace(/h/g, "H"),
  sym(".kkkkcct"),
  sym("kCcccccc"),
  sym("kCcCcccc"),
  sym("kCcCcccc"),
  sym("kCCccccc"),
];
/** Typing: the elbows shift as the hands move (out of sight, on the console). */
const SEATED_TYPING = [...SEATED.slice(0, 12), sym("kcCccccc"), sym("kCccCccc"), sym("kCCccccc")];

export type Facing = "down" | "up" | "left" | "right";

/** A standing or walking agent; `frame` alternates the legs while walking. */
export function body(facing: Facing, walking: boolean, frame: number): Sprite {
  const legs = !walking ? "stand" : frame % 2 === 0 ? "a" : "b";
  if (facing === "left" || facing === "right") return [...HEAD_SIDE, ...TORSO_SIDE, ...LEGS_SIDE[legs]];
  return [...(facing === "up" ? HEAD_BACK : HEAD_FRONT), ...TORSO, ...LEGS[legs]];
}

/** Seated at the console, seen from behind, with a headset; the elbows move while typing. */
export function seated(typing: boolean, frame: number): Sprite {
  return typing && frame % 2 === 1 ? SEATED_TYPING : SEATED;
}

/** Seated with the right hand up, waving beside the head (18 wide). */
export function waving(frame: number): Sprite {
  const up = frame % 2 === 1;
  const arm: Record<number, string> = up
    ? { 1: "kk", 2: "sk", 3: "sk", 4: "Sk", 5: "ck", 6: "ck", 7: "ck", 8: "ck", 9: "ck", 10: "ck" }
    : { 3: "kk", 4: "sk", 5: "sk", 6: "Sk", 7: "ck", 8: "ck", 9: "ck", 10: "ck" };
  return SEATED.map((row, i) => {
    const wide = `${row}..`;
    if (i === 11) return `${wide.slice(0, 15)}cck`;
    return arm[i] ? wide.slice(0, 16) + arm[i] : wide;
  });
}

/** Head and torso, facing us: someone behind a desk. */
export const bust: Sprite = [...HEAD_FRONT, ...TORSO];

/** Seated on a sofa, facing us (the sofa hides the legs). */
export const lounging: Sprite = [...HEAD_FRONT, ...TORSO, sym("...kPPPP")];

/** The eyes closed for a moment: the catch-light row goes to skin, the eye row to a lash line. */
export function blink(sprite: Sprite): Sprite {
  const first = sprite.findIndex((row) => row.includes("e"));
  if (first < 0) return sprite;
  return sprite.map((row, i) =>
    i === first ? row.replace(/[ew]/g, "s") : i === first + 1 ? row.replace(/e/g, "k").replace(/w/g, "s") : row,
  );
}

/** Mid-word: the mouth opens a pixel lower. */
export function talking(sprite: Sprite): Sprite {
  const mouth = sprite.findIndex((row) => row.includes("o"));
  if (mouth < 0 || mouth + 1 >= sprite.length) return sprite;
  const cols = [...sprite[mouth]].flatMap((c, i) => (c === "o" ? [i] : []));
  return sprite.map((row, i) => (i === mouth + 1 ? [...row].map((c, j) => (cols.includes(j) ? "o" : c)).join("") : row));
}

/** A blink lasts two frames of every ~70, at a moment of its own for each agent. */
export function blinking(frame: number, seed: number): boolean {
  return (frame + (seed % 97)) % 71 < 2;
}

export const MINI: Sprite = ["..kkk..", ".khhhk.", "khhhhhk", "ksesesk", ".ksssk.", "kccCcck", "kCclcCk", ".kpkpk.", ".kk.kk."];

export const SKIN = [
  ["#f6d2b3", "#e2b18f"],
  ["#e8b48c", "#cf9670"],
  ["#c98d62", "#ae7449"],
  ["#91603f", "#784c2f"],
  ["#5e3b27", "#4a2d1d"],
];
export const HAIR = [
  ["#2d1e14", "#1c120c"],
  ["#6e3f1d", "#552f14"],
  ["#d8a13e", "#b7832a"],
  ["#262a33", "#171a21"],
  ["#9b3d2e", "#7c2e22"],
  ["#e9e2d2", "#c9c0ad"],
  ["#5b3a8c", "#452b6c"],
  ["#2f6b5e", "#224f45"],
];
/** The shirt says which agent it is. */
export const SHIRTS: Record<string, [string, string]> = {
  claude: ["#d97757", "#b25b3e"],
  codex: ["#e8eaef", "#b9bec9"],
  cursor: ["#343946", "#22262f"],
  antigravity: ["#4a86f0", "#2f63c4"],
};
const OTHER_SHIRTS: Array<[string, string]> = [
  ["#a855f7", "#7e3bc2"],
  ["#14b8a6", "#0e8b7d"],
  ["#eab308", "#b58a06"],
];

export function palette(provider: string, seed: number): Palette {
  const [s, S] = SKIN[seed % SKIN.length];
  const [h, H] = HAIR[(seed >>> 3) % HAIR.length];
  const [c, C] = SHIRTS[provider] ?? OTHER_SHIRTS[(seed >>> 6) % OTHER_SHIRTS.length];
  return {
    k: "#140f1c",
    K: "#140f1c",
    s,
    S,
    h,
    H,
    a: mix(h, "#ffffff", 0.3),
    e: "#140f1c",
    w: "#ffffff",
    o: mix(S, "#5a1f2a", 0.55),
    r: "#e79a8f",
    c,
    C,
    t: mix(c, "#ffffff", 0.35),
    p: "#343a52",
    P: "#272c40",
    b: "#1d1824",
    m: "#0b0f19",
    l: "#22d3ee",
  };
}

/** `color` moved `amount` of the way to `to` (both #rrggbb). */
function mix(color: string, to: string, amount: number): string {
  const a = color.slice(1).match(/../g)!.map((c) => parseInt(c, 16));
  const b = to.slice(1).match(/../g)!.map((c) => parseInt(c, 16));
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** Draws a sprite with its top-left at (x, y); `flip` mirrors it (left-facing). */
export function drawSprite(ctx: CanvasRenderingContext2D, sprite: Sprite, x: number, y: number, pal: Palette, flip = false) {
  const w = sprite[0].length;
  for (let row = 0; row < sprite.length; row++) {
    const line = sprite[row];
    for (let col = 0; col < w; col++) {
      const key = line[flip ? w - 1 - col : col];
      if (key === "." || key === undefined) continue;
      ctx.fillStyle = pal[key] ?? pal.k;
      ctx.fillRect(Math.round(x) + col, Math.round(y) + row, 1, 1);
    }
  }
}
