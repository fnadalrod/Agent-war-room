// The notice preferences live in localStorage (shared by the main and the toasts windows, same
// origin); the Rust core only needs the style, to route each notice.
import { invoke } from "@tauri-apps/api/core";
import { type NoticePrefs, parseNoticePrefs } from "../domain/toasts";

const KEY = "awr.notices";

function insideTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

export function noticePrefs(): NoticePrefs {
  try {
    return parseNoticePrefs(localStorage.getItem(KEY));
  } catch {
    return parseNoticePrefs(null);
  }
}

/** Tells the core how to send notices; called once at start and on every change. */
export async function syncNoticeStyle(prefs: NoticePrefs = noticePrefs()): Promise<void> {
  if (insideTauri()) await invoke("set_notice_style", { style: prefs.style });
}

export async function saveNoticePrefs(prefs: NoticePrefs): Promise<void> {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Private mode: the choice lasts until the window closes.
  }
  await syncNoticeStyle(prefs);
}

/** Shows a sample toast (only inside the app). */
export async function testToast(): Promise<void> {
  if (insideTauri()) await invoke("test_toast");
}

export function canTestToast(): boolean {
  return insideTauri();
}
