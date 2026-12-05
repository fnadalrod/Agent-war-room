// The app's own toasts: what one carries (from src-tauri `toasts.rs`), the user's notice preferences,
// and how a new toast joins the stack.
import type { AttentionView } from "./generated/AttentionView";

/** Mirrors `Toast` in `src-tauri/src/toasts.rs`. An empty `session` is a sample (no actions). */
export type Toast = {
  id: number;
  session: string;
  attention: AttentionView;
  stalled: boolean;
  title: string;
  body: string;
  approvable: boolean;
  provider: string;
  repo_id: string;
  repo_name: string;
};

export type NoticeStyle = "toasts" | "system" | "off";
export const NOTICE_STYLES = ["toasts", "system", "off"] as const;
/** Seconds a toast stays; 0 = until closed. */
export const TOAST_SECONDS = [5, 8, 15, 30, 0] as const;
export type NoticePrefs = { style: NoticeStyle; seconds: number };
export const DEFAULT_NOTICES: NoticePrefs = { style: "toasts", seconds: 8 };
/** Cards shown at once; older ones go. */
export const MAX_TOASTS = 4;

export function parseNoticePrefs(raw: string | null): NoticePrefs {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<NoticePrefs>) : {};
    return {
      style: NOTICE_STYLES.includes(v.style as NoticeStyle) ? (v.style as NoticeStyle) : DEFAULT_NOTICES.style,
      seconds: TOAST_SECONDS.includes(v.seconds as never) ? (v.seconds as number) : DEFAULT_NOTICES.seconds,
    };
  } catch {
    return DEFAULT_NOTICES;
  }
}

/** The newest on top; a session's new toast replaces its old card; at most `MAX_TOASTS`. */
export function pushToast(stack: Toast[], toast: Toast): Toast[] {
  const others = toast.session ? stack.filter((t) => t.session !== toast.session) : stack;
  return [toast, ...others].slice(0, MAX_TOASTS);
}

/** What kind of notice it is, for its colour and label. */
export function toastKind(toast: Toast): "needs_you" | "finished" | "stuck" {
  if (toast.stalled) return "stuck";
  return toast.attention === "needs_you" ? "needs_you" : "finished";
}
