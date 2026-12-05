/** A crew operator's rank, by level: the title shown next to their name. */
export type Rank = "intern" | "junior" | "mid" | "senior" | "staff" | "principal" | "legend";

/** The level each rank starts at, lowest first. */
const LADDER: Array<[number, Rank]> = [
  [1, "intern"],
  [2, "junior"],
  [4, "mid"],
  [6, "senior"],
  [9, "staff"],
  [12, "principal"],
  [16, "legend"],
];

export function rankOf(level: number): Rank {
  let rank: Rank = "intern";
  for (const [from, name] of LADDER) if (level >= from) rank = name;
  return rank;
}

/** How far an operator is from their current level to the next one, 0–1. */
export function levelProgress(xp: number, levelXp: number, nextXp: number): number {
  return nextXp > levelXp ? Math.min(1, Math.max(0, (xp - levelXp) / (nextXp - levelXp))) : 1;
}
