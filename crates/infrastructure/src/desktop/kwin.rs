//! Window activation on KDE Plasma (X11 and Wayland) through a KWin script loaded over DBus.
//! On Wayland it is the only way: only the compositor can give focus to another application.

use crate::locale;
use std::path::PathBuf;
use std::process::Command;

const SCRIPT_NAME: &str = "agent-war-room-focus";

pub struct Kwin {
    script_path: PathBuf,
}

impl Kwin {
    pub const VIA: &str = "kwin";

    pub fn detect() -> Option<Self> {
        let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
        if !desktop.to_uppercase().contains("KDE") {
            return None;
        }
        busctl(&["status", "org.kde.KWin"]).ok()?;
        Some(Self { script_path: awr_wire::runtime_dir().join("kwin-focus.js") })
    }

    /// Activates the normal window whose PID comes first in `pids`; among several from the same
    /// process (an IDE with several projects, several Warp windows) the one with a hint in its caption wins.
    pub fn activate(&self, pids: &[u32], hints: &[String]) -> Result<(), String> {
        if pids.is_empty() {
            return Err(locale::no_candidate_processes().into());
        }
        run_script(&self.script_path, SCRIPT_NAME, &script(pids, hints))
    }

    /// Puts the window with this exact caption in the bottom right corner of the active screen's work
    /// area, above every other window and out of the taskbar and switcher. On Wayland a window can't
    /// place itself: the compositor has to.
    pub fn pin_to_corner(&self, caption: &str, width: u32, height: u32, margin: u32) -> Result<(), String> {
        let path = self.script_path.with_file_name("kwin-corner.js");
        run_script(&path, CORNER_SCRIPT_NAME, &corner_script(caption, width, height, margin))
    }
}

const CORNER_SCRIPT_NAME: &str = "agent-war-room-corner";

fn run_script(file: &std::path::Path, name: &str, source: &str) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(file, source).map_err(|e| e.to_string())?;

    let path = file.to_string_lossy();
    let _ = busctl(&["call", "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting", "unloadScript", "s", name]);
    let loaded =
        busctl(&["call", "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting", "loadScript", "ss", &path, name])?;
    // Reply: `i <id>`.
    let id: i64 = loaded
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .filter(|id| *id >= 0)
        .ok_or_else(|| locale::kwin_script_not_loaded(&loaded))?;
    busctl(&["call", "org.kde.KWin", &format!("/Scripting/Script{id}"), "org.kde.kwin.Script", "run"])?;
    Ok(())
}

fn corner_script(caption: &str, width: u32, height: u32, margin: u32) -> String {
    format!(
        r#"(function () {{
    const caption = {caption};
    const windows = workspace.windowList ? workspace.windowList() : workspace.clientList();
    const area = workspace.clientArea(KWin.PlacementArea, workspace.activeScreen, workspace.currentDesktop);
    for (const w of windows) {{
        if (String(w.caption || "") !== caption) continue;
        w.keepAbove = true;
        w.skipTaskbar = true;
        w.skipSwitcher = true;
        w.skipPager = true;
        w.onAllDesktops = true;
        w.frameGeometry = {{
            x: area.x + area.width - {width} - {margin},
            y: area.y + area.height - {height} - {margin},
            width: {width},
            height: {height},
        }};
    }}
}})();
"#,
        caption = serde_json::to_string(caption).unwrap_or_else(|_| "\"\"".into()),
    )
}

fn script(pids: &[u32], hints: &[String]) -> String {
    let hints: Vec<String> = hints.iter().map(|h| h.to_lowercase()).filter(|h| !h.is_empty()).collect();
    format!(
        r#"(function () {{
    const pids = {pids};
    const hints = {hints};
    const wordChar = /[a-z0-9_-]/;
    function wholeWord(text, word) {{
        for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {{
            const before = i > 0 ? text[i - 1] : "";
            const after = text[i + word.length] || "";
            if (!wordChar.test(before) && !wordChar.test(after)) return true;
        }}
        return false;
    }}
    const windows = workspace.windowList ? workspace.windowList() : workspace.clientList();
    let best = null, bestScore = -1;
    for (const w of windows) {{
        if (!w.normalWindow) continue;
        const rank = pids.indexOf(w.pid);
        if (rank < 0) continue;
        const caption = String(w.caption || "").toLowerCase();
        // "Harbor" must not win on "Harbor3Repo": a whole-word match weighs ten times more.
        let bonus = 0;
        for (let i = 0; i < hints.length; i++) {{
            const weight = (hints.length - i) * 1000;
            if (wholeWord(caption, hints[i])) bonus = Math.max(bonus, weight * 10);
            else if (caption.indexOf(hints[i]) >= 0) bonus = Math.max(bonus, weight);
        }}
        const score = 100 - rank + bonus;
        if (score > bestScore) {{ best = w; bestScore = score; }}
    }}
    if (!best) return;
    if (best.minimized) best.minimized = false;
    if (best.desktops && best.desktops.length && best.desktops.indexOf(workspace.currentDesktop) < 0) {{
        workspace.currentDesktop = best.desktops[0];
    }}
    if ("activeWindow" in workspace) workspace.activeWindow = best; else workspace.activeClient = best;
}})();
"#,
        pids = serde_json::to_string(pids).unwrap_or_else(|_| "[]".into()),
        hints = serde_json::to_string(&hints).unwrap_or_else(|_| "[]".into()),
    )
}

fn busctl(args: &[&str]) -> Result<String, String> {
    let out = Command::new("busctl").arg("--user").args(args).output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn corner_script_quotes_the_caption_and_sizes_the_window() {
        let js = corner_script("awr \"toasts\"", 380, 200, 16);
        assert!(js.contains(r#"const caption = "awr \"toasts\"";"#));
        assert!(js.contains("area.width - 380 - 16"));
        assert!(js.contains("height: 200"));
    }

    #[test]
    fn script_embeds_pids_and_lowercased_hints_as_json() {
        let s = script(&[10, 20], &["Harbor3Repo-wt-f1".into(), "".into(), "It's \"quoted\"".into()]);
        assert!(s.contains("const pids = [10,20];"));
        assert!(s.contains(r#"const hints = ["harbor3repo-wt-f1","it's \"quoted\""];"#));
    }

    /// Runs the real script against a fake `workspace` with the captions of an IDE that has several
    /// projects open in one process. Needs Node; skipped if missing.
    #[test]
    fn picks_the_window_whose_caption_names_the_worktree() {
        const HARNESS: &str = r#"
            const captions = ["HarborBackend – Makefile", "Harbor3Repo – Commit: x.ts", "Harbor2Repo – .env", "Harbor – Commit: y.ts"];
            let active = null;
            globalThis.workspace = { windowList: () => captions.map(caption => ({ pid: 5638, caption, normalWindow: true, desktops: [] })) };
            Object.defineProperty(workspace, "activeWindow", { set(w) { active = w; }, get() { return active; }, enumerable: true });
            eval(require("fs").readFileSync(0, "utf8"));
            process.stdout.write(active ? active.caption : "");
        "#;
        let pick = |hints: &[&str]| -> Option<String> {
            use std::io::Write;
            let hints: Vec<String> = hints.iter().map(|h| h.to_string()).collect();
            let mut child = std::process::Command::new("node")
                .args(["-e", HARNESS])
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .ok()?;
            child.stdin.take()?.write_all(script(&[5638], &hints).as_bytes()).ok()?;
            String::from_utf8(child.wait_with_output().ok()?.stdout).ok()
        };
        let Some(harbor) = pick(&["Harbor", "Harbor"]) else { return };
        assert_eq!(harbor, "Harbor – Commit: y.ts");
        assert_eq!(pick(&["Harbor3Repo-wt-f1", "Harbor3Repo"]).unwrap(), "Harbor3Repo – Commit: x.ts");
        assert_eq!(pick(&["Some title", "Harbor2Repo"]).unwrap(), "Harbor2Repo – .env");
    }
}

#[cfg(test)]
mod live {
    /// Manual: `cargo test -p awr-infrastructure kwin_live -- --ignored`. Activates the window that
    /// contains this process (the terminal or IDE it is run from).
    #[test]
    #[ignore]
    fn kwin_live_activates_the_window_of_this_process_tree() {
        let kwin = super::Kwin::detect().expect("KDE Plasma with KWin");
        let pids = crate::desktop::proc::ancestry(std::process::id());
        kwin.activate(&pids, &["AgentWarRoom".into()]).unwrap();
    }
}
