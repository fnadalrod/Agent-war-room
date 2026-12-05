import { expect, it } from "vitest";
import { aRoom, aSession, aView } from "../../test/fixtures";
import { layoutOffice } from "./office";
import { paintOffice } from "./paint";

it("keeps animated terminal lines inside the monitor with a one-pixel margin", () => {
  const office = layoutOffice(aView([aRoom("repo", [aSession({ attention: "working" })])]), 480, false);
  const desk = office.zones[0].desks[0];
  const left = desk.cell.x + Math.floor(desk.cell.w / 2) - 7;
  const lines: Array<{ x: number; w: number }> = [];
  const ctx = {
    fillStyle: "", globalAlpha: 1,
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
    fillRect(x: number, y: number, w: number) {
      if (y >= desk.desk.y - 8 && y < desk.desk.y &&
          (this.fillStyle === "#34d27a" || this.fillStyle === "#a7f3c9")) lines.push({ x, w });
    },
  };
  for (let frame = 0; frame < 120; frame++) {
    paintOffice(ctx as unknown as CanvasRenderingContext2D, office, {
      frame, scale: 3, now: new Date(0), selected: null, selectedAgent: null,
      hovered: null, hoveredAgent: null,
      hoveredCabinet: null, hoveredDoor: false, actors: new Map(),
    });
  }
  expect(lines).toHaveLength(480);
  for (const line of lines) {
    expect(line.x).toBeGreaterThanOrEqual(left + 1);
    expect(line.x + line.w).toBeLessThanOrEqual(left + 13);
  }
});

it("turns the board's pages over time, and a click hits the line on show", async () => {
  const { boardEntryAt, boardPage, boardRect, BOARD_PAGE_MS } = await import("./paint");
  const asking = Array.from({ length: 14 }, (_, i) => aSession({ id: `s${i}`, attention: "needs_you", title: `Task ${i}` }));
  const office = layoutOffice(aView([aRoom("repo", asking)]), 640, false);
  const first = boardPage(office, 0);
  expect(first.pages).toBeGreaterThan(1);
  const second = boardPage(office, BOARD_PAGE_MS);
  expect(second.page).toBe(1);
  expect(second.lines[0].session.id).not.toBe(first.lines[0].session.id);
  // Every session shows on some page.
  const seen = new Set<string>();
  for (let p = 0; p < first.pages; p++) for (const l of boardPage(office, p * BOARD_PAGE_MS).lines) seen.add(l.session.id);
  expect(seen.size).toBe(14);
  const board = boardRect(office);
  const at = (now: number) => boardEntryAt(office, { x: board.x + 20, y: board.y + 13 + 2 }, now)?.session.id;
  expect(at(0)).toBe(first.lines[0].session.id);
  expect(at(BOARD_PAGE_MS)).toBe(second.lines[0].session.id);
  expect(boardEntryAt(office, { x: board.x - 5, y: board.y + 15 }, 0)).toBeNull();
});
