// Screenshots of the demo UI (no Tauri needed) so a human or an agent can *look* at changes.
//
//   npm run shot -- <out-dir> [width] [lang]     (lang: en, es…; default en)
//
// Builds nothing: run `npm run build` first if the source changed (npm run shot does it for you).
// Writes classic.png (full page), detail.png, reader.png, changes.png, diff.png, subagent.png, filtered.png,
// agents.png, settings.png, update.png, shortcuts.png, question.png, pixel.png, pixel-later.png, pixel-menu.png, pixel-menu-asking.png,
// pixel-menu-squad.png,
// lobby.png, closed.png, auto-approve.png and launch.png to <out-dir>.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const out = resolve(process.argv[2] ?? "shots");
const width = Number(process.argv[3] ?? 1500);
const lang = process.argv[4] ?? "en";
const port = 4179;
mkdirSync(out, { recursive: true });

const server = spawn("npx", ["vite", "preview", "--port", String(port), "--strictPort"], { stdio: "ignore" });
const stop = () => server.kill();
process.on("exit", stop);

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://localhost:${port}/`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("vite preview did not start");
}

const errors = [];
try {
  await waitForServer();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height: 950 } });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const shot = async (name, fullPage = false) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${name}.png`, fullPage });
    console.log(`${out}/${name}.png`);
  };

  await page.goto(`http://localhost:${port}/?lang=${lang}`);
  await shot("classic", true);
  await page.getByText("Sync conflicts strategy").first().click();
  await shot("question");
  await page.keyboard.press("Escape");
  // Subagent first: the detail panel would cover the chips. Esc goes back to its session's
  // detail (which has subagents), a second Esc closes it.
  await page.locator(".agent-chip").first().click();
  await shot("subagent");
  await page.keyboard.press("Escape");
  await shot("detail");
  await page.locator(".load-changes").click();
  await page.locator(".commit").first().waitFor();
  await page.locator(".detail-body").evaluate((el) => (el.scrollTop = 0));
  await page.locator(".detail-body section", { has: page.locator(".changes") }).scrollIntoViewIfNeeded();
  await shot("changes");
  await page.locator(".commit").first().click();
  await shot("diff");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // A finished session's answer at reading size; Esc closes only the reader, then the panel.
  // A click opens the reader; "More details" the panel.
  await page.getByText("Document the test bench").first().click();
  await page.locator(".reader").waitFor();
  await shot("reader");
  await page.locator(".reader-brief button").click();
  await shot("reader-asked");
  await page.locator(".reader-reply button").last().click();
  await page.locator(".detail").waitFor({ timeout: 2000 });
  await page.keyboard.press("Escape");
  // A finished Claude session in tmux: its suggested next prompt above the reply box.
  await page.getByText("Review PR #42: diff viewer").first().click();
  await page.locator(".reader-suggestion").waitFor();
  await shot("reader-suggestion");
  await page.keyboard.press("Escape");
  // The top bar's filter menu (repos are picked in the sidebar).
  const toggle = page.locator(".filter-toggle");
  if (await toggle.count()) await toggle.click();
  const chip = page.locator(".filter-chip.source").first();
  if (await chip.count()) {
    await chip.click();
    await shot("filtered");
    await chip.click();
  }
  // Closed again, so it covers nothing.
  if (await toggle.count()) await toggle.click();
  await page.locator(".agents-menu > button").click();
  await shot("agents");
  await page.locator(".agents-menu > button").click();
  await page.locator(".settings-menu > button").click();
  await shot("settings");
  await page.locator(".settings-menu > button").click();
  // A newer release out: the sidebar offers it and Options says which.
  await page.goto(`http://localhost:${port}/?lang=${lang}&update=0.2.0`);
  await page.locator(".side-update").waitFor();
  await page.locator(".settings-menu > button").click();
  await shot("update");
  await page.locator(".settings-menu > button").click();
  await page.goto(`http://localhost:${port}/?lang=${lang}`);
  await page.keyboard.press("?");
  await shot("shortcuts");
  await page.keyboard.press("Escape");
  // Places live in the sidebar: classic, war room, lobby, closed.
  const place = (n) => page.locator(".sidebar .nav-item").nth(n);
  await place(1).click();
  await shot("pixel", true);
  // A few seconds later, to see agents on the move.
  await page.waitForTimeout(2500);
  await shot("pixel-later", true);
  // Right click on a desk: its quick menu.
  const stage = page.locator(".pixel-stage canvas");
  const box = await stage.boundingBox();
  await page.mouse.click(box.x + box.width * 0.367, box.y + box.height * 0.41, { button: "right" });
  await shot("pixel-menu");
  await page.keyboard.press("Escape");
  // And on a desk whose agent asks something: answer, approve or deny from the menu.
  await page.mouse.click(box.x + box.width * 0.632, box.y + box.height * 0.41, { button: "right" });
  await shot("pixel-menu-asking");
  await page.keyboard.press("Escape");
  // On a desk with a squad of subagents: every one of them, each opening its own preview.
  await page.mouse.click(box.x + box.width * 0.434, box.y + box.height * 0.41, { button: "right" });
  await shot("pixel-menu-squad");
  await page.keyboard.press("Escape");
  // Through the door: the lobby, where idle agents rest.
  await place(2).click();
  await page.waitForTimeout(1500);
  await shot("lobby", true);
  // The closed sessions, ready to resume.
  await place(3).click();
  await shot("closed");
  await place(1).click();
  await place(0).click();
  await page.locator(".drinking-bird").click();
  await shot("auto-approve", true);
  // The "new session" dialog, opened from the header.
  await page.locator(".topbar-tools > button.new-session").click();
  await page.locator(".launch-dialog").waitFor();
  await shot("launch");
  await page.keyboard.press("Escape");
  await browser.close();
} finally {
  stop();
}
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"));
  process.exit(1);
}
