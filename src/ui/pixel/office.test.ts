import { describe, expect, it } from "vitest";
import { aRoom, aSession, aSubagent, aView } from "../../test/fixtures";
import type { SessionView } from "../../domain/attention";
import { cabinetAtPoint, deskAtPoint, doorwayAtPoint, FOLD_AFTER, LINGER_MS, feetOf, findPath, fitOffice, fitViewport, layoutOffice, packRings, pixelScale, propWidth, SCROLLBAR, TILE, WALL_ROWS, WAR_WALL_ROWS } from "./office";
import { type Actor, goals, step, subagentKey } from "./sim";
import { lobbyCount } from "./paint";

const sessions = (prefix: string, n: number, attention: "working" | "idle" = "working") =>
  Array.from({ length: n }, (_, i) => aSession({ id: `${prefix}${i}`, attention }));

describe("layoutOffice", () => {
  it("fits a tall room, a narrow preview and expanded filters without cropping or stretching", () => {
    for (const [width, height] of [[1000, 600], [450, 850], [1000, 250]]) {
      const fitted = fitViewport(1440, 1200, width, height);
      expect(fitted.width).toBeLessThanOrEqual(width);
      expect(fitted.height).toBeLessThanOrEqual(height);
      expect((fitted.width - 2) / (fitted.height - 2)).toBeCloseTo(1440 / 1200);
      expect(fitted.shrunk).toBe(true);
    }
    expect(fitViewport(1440, 1200, 1800, 1600)).toEqual({ width: 1442, height: 1202, shrunk: false });
    expect(fitViewport(1440, 1200, 0, 0)).toEqual({ width: 0, height: 0, shrunk: true });
  });
  it("gives each repo a zone under the wall, in order, with a desk and a free seat per session", () => {
    const office = layoutOffice(aView([aRoom("a", sessions("a", 2)), aRoom("b", sessions("b", 1))]), 480, false);
    expect(office.zones.map((z) => z.room.repo_name)).toEqual(["a", "b"]);
    for (const zone of office.zones) {
      expect(zone.rect.y).toBeGreaterThan(WAR_WALL_ROWS);
      for (const d of zone.desks) {
        expect(office.walkable[d.seat.y][d.seat.x], "a chair is not a corridor").toBe(false);
        for (const slot of d.slots) expect(office.walkable[slot.y][slot.x]).toBe(true);
        expect(office.walkable[d.seat.y - 1][d.seat.x], "the desk itself blocks").toBe(false);
      }
    }
    // Consecutive consoles: "a" has two, "b" its one and a spare.
    expect(office.zones.map((z) => z.segments.flat().length)).toEqual([2, 2]);
    expect(office.zones[1].spares).toHaveLength(1);
  });

  it("seats agents in a stable order, not by urgency, so nobody changes console", () => {
    const at = (id: string, started_at: number, attention: SessionView["attention"]) => aSession({ id, started_at, attention });
    const calm = aView([aRoom("zeta", [at("z1", 1, "idle")]), aRoom("alpha", [at("b", 2, "idle"), at("a", 1, "working")])]);
    const urgent = aView([
      aRoom("alpha", [at("b", 2, "needs_you"), at("a", 1, "working")], "needs_you"),
      aRoom("zeta", [at("z1", 1, "idle")]),
    ]);
    const seats = (v: typeof calm) =>
      layoutOffice(v, 480, false).zones.flatMap((z) => z.desks.map((d) => [d.session.id, d.seat.x, d.seat.y].join(":")));
    expect(seats(calm)).toEqual(seats(urgent));
    expect(layoutOffice(calm, 480, false).zones.map((z) => z.room.repo_name)).toEqual(["alpha", "zeta"]);
    expect(layoutOffice(calm, 480, false).zones[0].desks.map((d) => d.session.id)).toEqual(["a", "b"]);
  });

  it("keeps the tall command wall out of the navigation grid without enlarging the lobby wall", () => {
    const office = layoutOffice(aView([aRoom("a", sessions("a", 2))]), 480, false);
    for (let row = 0; row < WAR_WALL_ROWS; row++) expect(office.walkable[row].some(Boolean)).toBe(false);
    expect(office.door.y).toBe(WAR_WALL_ROWS);
    expect(office.walkable[office.door.y][office.door.x]).toBe(true);
    const lobbyFloor = office.bands.lobby.y + WALL_ROWS;
    expect(office.walkable[lobbyFloor][office.lobbyDoor.x - 1]).toBe(true);
    for (const desk of office.zones.flatMap((z) => z.desks)) {
      expect(findPath(office, office.door, desk.seat).length).toBeGreaterThan(0);
    }
  });

  it("grows the war room until its tiers hold every console, and leaves a lounge below", () => {
    const office = layoutOffice(aView([aRoom("big", sessions("g", 9)), aRoom("other", sessions("o", 2))]), 320, false);
    const [big, other] = office.zones;
    expect(big.desks).toHaveLength(9);
    expect(other.desks).toHaveLength(2);
    expect(office.arena.rings.length).toBeGreaterThan(1);
    expect(office.lounge.y).toBeGreaterThanOrEqual(office.bands.war.h);
    expect(office.spots.length).toBeGreaterThan(2);
    expect(office.height).toBe(office.rows * TILE);
  });

  it("every seat and lounge spot can be reached from the door", () => {
    const office = layoutOffice(aView([aRoom("a", sessions("a", 5)), aRoom("b", sessions("b", 3))]), 400, false, 500);
    for (const d of office.zones.flatMap((z) => z.desks)) expect(findPath(office, office.door, d.seat).length).toBeGreaterThan(0);
    for (const s of office.spots) expect(findPath(office, office.door, s.tile).length).toBeGreaterThan(0);
  });

  it("finds the desk under a point, and hides archived sessions unless asked", () => {
    const view = aView([aRoom("a", [aSession({ id: "x", archived: true }), aSession({ id: "y" })])]);
    const office = layoutOffice(view, 400, false);
    const d = office.zones[0].desks[0];
    expect(d.session.id).toBe("y");
    expect(deskAtPoint(office, feetOf(d.seat))?.session.id).toBe("y");
    expect(layoutOffice(view, 400, true).zones[0].desks).toHaveLength(2);
  });

  it("a busy repo keeps desks for live sessions and puts the closed ones in a cabinet", () => {
    const live = sessions("l", 3);
    const closed = Array.from({ length: 4 }, (_, i) => aSession({ id: `c${i}`, attention: "offline" }));
    const office = layoutOffice(aView([aRoom("busy", [...live, ...closed])]), 480, false);
    const zone = office.zones[0];
    expect(zone.desks.map((d) => d.session.id)).toEqual(["l0", "l1", "l2"]);
    expect(zone.folded).toHaveLength(4);
    expect(cabinetAtPoint(office, { x: zone.cabinet!.x * TILE + 8, y: zone.cabinet!.y * TILE + 8 })?.room.repo_name).toBe("busy");
    // A small repo keeps every desk, closed or not.
    const small = layoutOffice(aView([aRoom("small", [...live, closed[0]])]), 480, false).zones[0];
    expect(small.desks).toHaveLength(FOLD_AFTER);
    expect(small.cabinet).toBeNull();
  });

  it("hides empty repositories but keeps a module while its principal rests in the lobby", () => {
    const view = aView([
      aRoom("closed", [aSession({ attention: "offline" })]),
      aRoom("dismissed", [aSession({ archived: true })]),
      aRoom("resting", [aSession({ attention: "idle" })]),
    ]);
    for (const archived of [false, true]) {
      expect(layoutOffice(view, 400, archived).zones.map((z) => z.room.repo_name)).toEqual(["resting"]);
    }
  });

  it("keeps a repo's deck a while after its last session closed, so closing a terminal does not reshuffle the room", () => {
    const closedAt = 1_000_000;
    const view = aView([
      aRoom("a", [aSession({ id: "a", attention: "offline", alive: false, status_since: closedAt })]),
      aRoom("b", [aSession({ id: "b", attention: "working" })]),
    ]);
    const names = (now: number) => layoutOffice(view, 480, false, 0, now).zones.map((z) => z.room.repo_name);
    expect(names(closedAt + 60_000)).toEqual(["a", "b"]);
    expect(names(closedAt + LINGER_MS + 1)).toEqual(["b"]);
    expect(goals(layoutOffice(view, 480, false, 0, closedAt + 60_000), 0).has("a"), "nobody sits at it").toBe(false);
  });

  it("the lounge grows until every idle agent has a spot of its own", () => {
    const office = layoutOffice(aView([aRoom("lazy", sessions("i", 30, "idle"))]), 400, false);
    expect(office.spots.length).toBeGreaterThanOrEqual(30);
    const taken = new Set([...goals(office, 0).values()].map((g) => g.key));
    expect(taken.size).toBe(30);
    for (const s of office.spots) expect(findPath(office, office.door, s.tile).length).toBeGreaterThan(0);
  });

  it.each([160, 304, 480, 624])("keeps furnished lounge routes and seats usable at width %i", (width) => {
    const office = layoutOffice(aView([aRoom("resting", sessions("i", 30, "idle"))]), width, false, 480);
    const occupied = new Set<string>();
    for (const prop of office.props) {
      const size = propWidth(prop);
      for (let dx = 0; dx < size; dx++) {
        const key = `${prop.x + dx},${prop.y}`;
        expect(occupied.has(key), "furniture footprints do not overlap").toBe(false);
        occupied.add(key);
        expect(prop.x + dx).toBeLessThan(office.cols - 1);
        expect(office.walkable[prop.y][prop.x + dx]).toBe(false);
      }
    }
    const spots = office.spots.map((s) => `${s.tile.x},${s.tile.y}`);
    expect(new Set(spots).size).toBe(spots.length);
    expect(spots.length).toBeGreaterThanOrEqual(30);
    for (const spot of office.spots) {
      if (spot.pose === "stand") expect(occupied.has(`${spot.tile.x},${spot.tile.y}`)).toBe(false);
      const path = findPath(office, office.door, spot.tile);
      expect(path.length).toBeGreaterThan(0);
      for (const tile of path.slice(0, -1)) expect(occupied.has(`${tile.x},${tile.y}`)).toBe(false);
    }
    // More than one row of nooks (seats or games), and each room keeps its own service row.
    const nooks = office.props.filter((p) => ["sofa", "foosball", "billiards"].includes(p.kind));
    expect(new Set(nooks.map((p) => p.y)).size).toBeGreaterThan(1);
    expect(office.props.some((p) => p.kind === "counter" && !p.premium)).toBe(true);
    expect(office.props.some((p) => p.kind === "bar" && p.premium)).toBe(true);
  });

  it("each lobby room has its own furniture, inside it", () => {
    const office = layoutOffice(aView([aRoom("resting", sessions("i", 12, "idle"))]), 624, false, 480);
    for (const room of Object.values(office.lounges)) {
      const mine = office.props.filter((p) => !!p.premium === room.premium);
      for (const p of mine) {
        expect(p.x).toBeGreaterThanOrEqual(room.rect.x);
        expect(p.x + propWidth(p)).toBeLessThanOrEqual(room.rect.x + room.rect.w);
        expect(p.y).toBeGreaterThanOrEqual(room.rect.y + 2);
        expect(p.y).toBeLessThan(room.rect.y + room.rect.h);
      }
      const kinds = new Set(mine.map((p) => p.kind));
      if (room.premium) for (const k of ["bar", "billiards", "sofa"]) expect(kinds).toContain(k);
      else for (const k of ["counter", "fridge", "foosball", "sofa"]) expect(kinds).toContain(k);
    }
  });

  it("puts the lounge in a lobby under the war room, behind a wall with one doorway", () => {
    const office = layoutOffice(aView([aRoom("a", sessions("a", 3)), aRoom("b", sessions("b", 2, "idle"))]), 400, false, 300);
    const { war, lobby } = office.bands;
    expect(lobby.y).toBe(war.y + war.h);
    expect(lobby.y + lobby.h).toBe(office.rows);
    expect(lobby.h, "the lobby fills the window").toBeGreaterThanOrEqual(Math.floor(300 / TILE));
    // The war room ends a spare tier past its last repo: no acres of empty floor.
    const tall = layoutOffice(aView([aRoom("a", sessions("a", 3))]), 400, false, 2000);
    expect(tall.bands.war.h).toBeLessThan(Math.floor(2000 / TILE) / 2);
    expect(tall.arena.rings.length).toBe(2);
    for (const d of office.zones.flatMap((z) => z.desks)) expect(d.seat.y).toBeLessThan(war.h);
    for (const s of office.spots) expect(s.tile.y).toBeGreaterThanOrEqual(lobby.y + WALL_ROWS);
    // The only way between the rooms is the doorway.
    const crossings = [...Array(office.cols).keys()].filter((c) => office.walkable[war.h - 1][c]);
    expect(crossings).toEqual([office.lobbyDoor.x]);
    for (let r = lobby.y; r < lobby.y + WALL_ROWS; r++) expect(office.walkable[r].filter(Boolean)).toHaveLength(1);
    const through = findPath(office, office.door, office.spots[0].tile);
    expect(through).toContainEqual(office.lobbyDoor);
  });

  it("clicks the doorway from either room", () => {
    const office = layoutOffice(aView([aRoom("a", sessions("a", 2))]), 400, false, 300);
    const doorway = feetOf(office.lobbyDoor);
    expect(doorwayAtPoint(office, "war", { x: doorway.x, y: doorway.y - TILE })).toBe(true);
    expect(doorwayAtPoint(office, "lobby", { x: doorway.x, y: (office.bands.lobby.y + WALL_ROWS) * TILE - 4 })).toBe(true);
    expect(doorwayAtPoint(office, "war", { x: doorway.x + 3 * TILE, y: doorway.y })).toBe(false);
  });

  it("sets the consoles on tiers curving round the screen wall, touching along each tier", () => {
    const view = aView(["a", "b", "c"].map((n) => aRoom(n, sessions(n, 3))));
    const office = layoutOffice(view, 520, false, 20 * TILE);
    const cells = [...office.dark, ...office.zones.flatMap((z) => z.segments.flat())];
    const seats = cells.map((c) => ({ x: c.x / TILE + 1, y: (c.y + 6) / TILE + 1 }));
    expect(office.arena.rings.length).toBeGreaterThan(1);
    // Each tier's ends are nearer the wall than its middle, mirrored about the middle.
    const tier = seats.filter((s) => Math.abs(s.y - office.arena.rings[0]) <= office.arena.rise).sort((p, q) => p.x - q.x);
    const middle = tier.reduce((best, s) => (Math.abs(s.x - office.arena.center.x) < Math.abs(best.x - office.arena.center.x) ? s : best));
    expect(tier[0].y).toBeLessThan(middle.y);
    expect(tier[tier.length - 1].y).toBe(tier[0].y);
    // Neighbours on a tier touch: three columns apart (six across the free place between two
    // repos), at most a row up or down.
    tier.slice(1).forEach((s, i) => {
      expect([3, 6]).toContain(s.x - tier[i].x);
      expect(Math.abs(s.y - tier[i].y)).toBeLessThanOrEqual(1);
    });
    // No two consoles overlap, and everyone can reach every chair.
    for (const [i, p] of seats.entries()) {
      for (const q of seats.slice(i + 1)) expect(Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y))).toBeGreaterThanOrEqual(3);
    }
    for (const s of seats) expect(findPath(office, office.door, s).length).toBeGreaterThan(0);
    expect(findPath(office, office.door, office.lobbyDoor).length).toBeGreaterThan(0);
  });

  it.each([[200, 11], [320, 18], [520, 20], [700, 30], [1400, 14]])("every console of a %ipx-wide, %i-row room is reachable and inside the floor", (width, rows) => {
    const office = layoutOffice(aView([aRoom("a", sessions("a", 5)), aRoom("b", sessions("b", 4))]), width, false, rows * TILE);
    expect(office.zones.flatMap((z) => z.desks)).toHaveLength(9);
    for (const cell of [...office.dark, ...office.zones.flatMap((z) => z.segments.flat())]) {
      const seat = { x: cell.x / TILE + 1, y: (cell.y + 6) / TILE + 1 };
      expect(seat.y - 1).toBeGreaterThan(WAR_WALL_ROWS);
      expect(seat.y + 1).toBeLessThan(office.bands.war.h - 1);
      expect(seat.x - 1).toBeGreaterThan(0);
      expect(seat.x + 1).toBeLessThan(office.cols - 1);
      expect(findPath(office, office.door, seat).length).toBeGreaterThan(0);
    }
  });

  it("lays out dark consoles ahead, and a new repo lights some without growing the room", () => {
    const one = layoutOffice(aView([aRoom("a", sessions("a", 2))]), 520, false, 20 * TILE);
    const two = layoutOffice(aView([aRoom("a", sessions("a", 2)), aRoom("b", sessions("b", 1))]), 520, false, 20 * TILE);
    expect(one.dark.length).toBeGreaterThan(2);
    expect(two.dark.length).toBeLessThanOrEqual(one.dark.length - 2);
    expect(two.bands.war.h, "the room keeps its size").toBe(one.bands.war.h);
  });

  it("seats each repo as a run of neighbouring consoles on a ring, a free place apart, centred", () => {
    const ring = (n: number, y: number) => Array.from({ length: n }, (_, i) => ({ x: 3 * i, y }));
    // Two repos share the first ring with a gap; the third does not fit its tail and starts the next.
    const packed = packRings([ring(8, 0), ring(10, 5)], [2, 3, 4])!;
    const xs = (z: number) => packed.runs[z].map((p) => `${p.ring}:${p.seat.x / 3}`);
    expect(xs(0)).toEqual(["0:1", "0:2"]);
    expect(xs(1)).toEqual(["0:4", "0:5", "0:6"]);
    expect(xs(2)).toEqual(["1:3", "1:4", "1:5", "1:6"]);
    // The gap at place 3 stays empty floor; the rest are dark.
    expect(packed.dark.map((p) => `${p.ring}:${p.seat.x / 3}`)).toEqual(["0:0", "0:7", "1:0", "1:1", "1:2", "1:7", "1:8", "1:9"]);
    // A repo longer than a ring carries on into the next; too many for every ring: null.
    expect(packRings([ring(3, 0), ring(4, 5)], [6])!.runs[0]).toHaveLength(6);
    expect(packRings([ring(3, 0)], [2, 2])).toBeNull();
  });

  it.each([[480, 12, 20], [480, 30, 60], [360, 30, 40], [640, 25, 120]])(
    "seats a crowd at %ipx wide, %i rows, %i sessions: every desk, apart, reachable",
    (width, rows, count) => {
      const repos = Array.from({ length: 9 }, (_, r) => r);
      const view = aView(repos.map((r) => aRoom(`r${r}`, sessions(`r${r}-`, Math.ceil(count / repos.length) - (r % 3)))));
      const office = layoutOffice(view, width, false, rows * TILE);
      const desks = office.zones.flatMap((z) => z.desks);
      expect(desks).toHaveLength(view.rooms.reduce((n, r) => n + r.sessions.length, 0));
      const cells = [...office.dark, ...office.zones.flatMap((z) => z.segments.flat())];
      for (const [i, p] of cells.entries()) {
        for (const q of cells.slice(i + 1)) expect(Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y))).toBeGreaterThanOrEqual(3 * TILE);
      }
      for (const d of desks) expect(findPath(office, office.door, d.seat).length).toBeGreaterThan(0);
    },
  );

  it("picks a comfortable scale", () => {
    expect([pixelScale(600), pixelScale(1200), pixelScale(2000)]).toEqual([2, 3, 4]);
  });

  it("fills a wide, short window with a wide room instead of a shrunk square", () => {
    const view = aView([aRoom("a", sessions("a", 4)), aRoom("b", sessions("b", 2)), aRoom("c", sessions("c", 2))]);
    const { office, scale } = fitOffice(view, 1920, 700, false);
    expect(scale).toBeLessThan(pixelScale(1920));
    expect(office.width * scale).toBeGreaterThan(1920 - TILE * scale);
    expect(office.bands.war.h * TILE * scale).toBeLessThanOrEqual(700);
    // Each room is fitted on its own: the lobby on show must fit too.
    const lobby = fitOffice(view, 1920, 700, false, 0, "lobby");
    expect(lobby.office.bands.lobby.h * TILE * lobby.scale).toBeLessThanOrEqual(700);
    // A tall window keeps the largest scale for its width.
    expect(fitOffice(view, 1920, 1400, false).scale).toBe(pixelScale(1920));
    expect(fitOffice(view, 1920, 1400, false).scrolls).toBe(false);
  });
  it("scrolls a crowd that does not fit the height even at the smallest scale, at full width", () => {
    const view = aView(Array.from({ length: 14 }, (_, i) => aRoom(`r${i}`, sessions(`r${i}-`, 3))));
    const { office, scale, scrolls } = fitOffice(view, 1200, 400, false);
    expect(scale).toBe(2);
    expect(scrolls).toBe(true);
    expect(office.bands.war.h * TILE * scale).toBeGreaterThan(400);
    expect(office.width * scale).toBeLessThanOrEqual(1200 - SCROLLBAR);
    expect(office.width * scale).toBeGreaterThan(1200 - SCROLLBAR - TILE * scale);
  });
});

describe("sim", () => {
  const office = layoutOffice(
    aView([aRoom("a", [aSession({ id: "w", attention: "working" }), aSession({ id: "i", attention: "idle" }), aSession({ id: "o", attention: "offline" })])]),
    400,
    false,
    400,
  );

  it("sends working agents to their seat and idle ones to the lounge; closed ones have no agent", () => {
    const g = goals(office, 0);
    expect(g.get("w")?.pose).toBe("desk");
    expect(["stand", "sofa"]).toContain(g.get("i")?.pose);
    expect(g.has("o")).toBe(false);
  });

  it("new agents come in through the door and walk to their seat", () => {
    const actors = new Map<string, Actor>();
    const g = goals(office, 0);
    step(actors, office, g, 0, true);
    const w = actors.get("w")!;
    expect(w.pose).toBe("walk");
    for (let t = 0; t < 200; t++) step(actors, office, g, 100, true);
    expect(w.pose).toBe("desk");
    expect(w.dir).toBe("up");
    const seat = feetOf(office.zones[0].desks.find((d) => d.session.id === "w")!.seat);
    expect([w.x, w.y]).toEqual([seat.x, seat.y]);
  });

  it("on the first frame agents are already in place, and they leave through the door when gone", () => {
    const actors = new Map<string, Actor>();
    step(actors, office, goals(office, 0), 0, false);
    expect(actors.get("w")?.pose).toBe("desk");
    for (let t = 0; t < 300; t++) step(actors, office, new Map(), 100, true);
    expect(actors.size).toBe(0);
  });
});

describe("subagents", () => {
  const withSubagents = (running: boolean[]) =>
    layoutOffice(
      aView([aRoom("a", [aSession({ id: "w", attention: "working", subagents: running.map((r, i) => aSubagent({ id: `s${i}`, running: r })) })])]),
      400,
      false,
      400,
    );
  const walk = (actors: Map<string, Actor>, office: ReturnType<typeof layoutOffice>, at: number, ms: number) => {
    for (let t = 0; t < ms; t += 100) step(actors, office, goals(office, at), 100, true);
  };

  it("running teammates surround the principal and finished ones rest in the lobby", () => {
    const office = withSubagents([true, true, false]);
    const desk = office.zones[0].desks[0];
    const g = goals(office, 0);
    const a = g.get(subagentKey("s0"))!;
    const b = g.get(subagentKey("s1"))!;
    expect(desk.slots).toContainEqual(a.tile);
    expect(desk.slots).toContainEqual(b.tile);
    expect(a.tile, "spread, not side by side").not.toEqual(b.tile);
    expect(a.owner).toBe("w");
    expect(g.get(subagentKey("s2"))!.tile.y).toBeGreaterThan(office.bands.lobby.y);
  });

  it("they stand up from the chair, step to their spot and stay there", () => {
    const office = withSubagents([true]);
    const desk = office.zones[0].desks[0];
    const actors = new Map<string, Actor>();
    step(actors, office, goals(office, 0), 0, true);
    const mini = actors.get(subagentKey("s0"))!;
    expect([mini.x, mini.y]).toEqual([feetOf(desk.seat).x, feetOf(desk.seat).y]);
    walk(actors, office, 0, 3_000);
    const spot = feetOf(desk.slots[0]);
    for (let at = 0; at < 60_000; at += 2_000) {
      walk(actors, office, at, 2_000);
      expect([mini.x, mini.y], "no walking round the chair").toEqual([spot.x, spot.y]);
    }
  });

  it("when they finish they walk to the lobby and remain inspectable", () => {
    const office = withSubagents([true]);
    const actors = new Map<string, Actor>();
    step(actors, office, goals(office, 0), 0, false);
    expect(actors.has(subagentKey("s0"))).toBe(true);
    const done = withSubagents([false]);
    step(actors, done, goals(done, 0), 100, true);
    expect(actors.get(subagentKey("s0"))?.leaving).toBe(false);
    walk(actors, done, 0, 30_000);
    expect(actors.get(subagentKey("s0"))!.y).toBeGreaterThan(done.bands.lobby.y * TILE);
    expect(actors.has("w"), "their agent stays").toBe(true);
  });

  it("a big team fills the spots by the chair and the rest count as +N, without stretching the deck", () => {
    const small = withSubagents([true]);
    const office = withSubagents(Array(9).fill(true));
    const targets = goals(office, 0);
    expect(targets.size).toBe(1 + office.zones[0].desks[0].slots.length);
    expect(new Set([...targets.values()].map((g) => `${g.tile.x},${g.tile.y}`)).size).toBe(targets.size);
    for (const goal of targets.values()) expect(findPath(office, office.door, goal.tile).length).toBeGreaterThan(0);
    expect(office.zones[0].rect, "subagents never reshape the deck").toEqual(small.zones[0].rect);
  });

  it("a new session takes a free console without moving anyone, and moved agents do not march", () => {
    const one = layoutOffice(aView([aRoom("a", sessions("a", 1, "working")), aRoom("b", sessions("b", 1, "working"))]), 480, false);
    const two = layoutOffice(aView([aRoom("a", sessions("a", 2, "working")), aRoom("b", sessions("b", 1, "working"))]), 480, false);
    const seats = (o: typeof one) => Object.fromEntries(o.zones.flatMap((z) => z.desks.map((d) => [d.session.id, d.seat])));
    expect(seats(two)).toMatchObject(seats(one));
    expect(one.zones[0].spares).toHaveLength(1);
    expect(two.zones[0].spares).toHaveLength(0);

    // Three sessions need a wider deck: the other repo's agent reappears at its moved seat at once.
    const three = layoutOffice(aView([aRoom("a", sessions("a", 3, "working")), aRoom("b", sessions("b", 1, "working"))]), 480, false);
    const actors = new Map<string, Actor>();
    step(actors, one, goals(one, 0), 0, false);
    step(actors, three, goals(three, 0), 100, true);
    const b = actors.get("b0")!;
    expect(three.zones[1].desks[0].seat, "its console did move").not.toEqual(one.zones[1].desks[0].seat);
    const seat = feetOf(three.zones[1].desks[0].seat);
    expect([b.x, b.y, b.pose]).toEqual([seat.x, seat.y, "desk"]);
  });

  it("pairs resting teammates face to face and reserves enough lobby space", () => {
    const office = withSubagents(Array(30).fill(false));
    const targets = goals(office, 0);
    const a = targets.get(subagentKey("s0"))!;
    const b = targets.get(subagentKey("s1"))!;
    expect(a.face).toBe("right");
    expect(b.face).toBe("left");
    expect(b.tile).toEqual({ x: a.tile.x + 1, y: a.tile.y });
    expect(office.spots.length).toBeGreaterThanOrEqual(30);
    expect(lobbyCount(office)).toBe(30);
    expect(new Set([...targets.values()].map((g) => `${g.tile.x},${g.tile.y}`)).size).toBe(31);
  });

  it.each([160, 480])("separates resting principals and teammates into reachable rooms at width %i", (width) => {
    const office = layoutOffice(aView([aRoom("team", [aSession({
      id: "principal", attention: "idle", subagents: [aSubagent({ id: "helper", running: false })],
    })])]), width, false);
    for (const now of [0, 20_000, 36_000, 58_000]) {
      const targets = goals(office, now);
      for (const [id, room] of [["principal", office.lounges.principals], [subagentKey("helper"), office.lounges.team]] as const) {
        const tile = targets.get(id)!.tile;
        expect(tile.x).toBeGreaterThanOrEqual(room.rect.x);
        expect(tile.x).toBeLessThan(room.rect.x + room.rect.w);
        expect(tile.y).toBeGreaterThanOrEqual(room.rect.y);
        expect(tile.y).toBeLessThan(room.rect.y + room.rect.h);
        expect(findPath(office, office.door, tile).length).toBeGreaterThan(0);
      }
    }
  });

  it("a closed session's subagents leave too", () => {
    const office = layoutOffice(
      aView([aRoom("a", [aSession({ id: "o", attention: "offline", subagents: [aSubagent({ id: "s0", running: true })] })])]),
      400,
      false,
      400,
    );
    expect(goals(office, 0).has(subagentKey("s0"))).toBe(false);
  });
});

describe("what the room shows", () => {
  it("usage grows on a log scale and tools read at a glance", async () => {
    const { coinStack, paperStack, toolGlyph } = await import("./paint");
    expect([0, 500_000, 5_000_000, 40_000_000, 500_000_000].map(paperStack)).toEqual([0, 1, 2, 4, 5]);
    expect([0, 0.4, 3, 60].map(coinStack)).toEqual([0, 1, 2, 5]);
    expect(["Bash · npm test", "run_command", "Read · a.rs", "view_file", "StrReplace", "Grep · x", "WebFetch", "Task", "TodoWrite", null].map(toolGlyph)).toEqual(
      ["$", "$", "R", "R", "E", "S", "W", "A", null, null],
    );
  });
});
