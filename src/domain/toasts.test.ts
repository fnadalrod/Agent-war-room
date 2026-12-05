import { describe, expect, it } from "vitest";
import { DEFAULT_NOTICES, MAX_TOASTS, parseNoticePrefs, pushToast, toastKind, type Toast } from "./toasts";

const toast = (id: number, session: string, extra: Partial<Toast> = {}): Toast => ({
  id,
  session,
  attention: "finished",
  stalled: false,
  title: "t",
  body: "b",
  approvable: false,
  provider: "claude",
  repo_id: "r",
  repo_name: "R",
  ...extra,
});

describe("toasts", () => {
  it("puts the newest first and replaces a session's older card", () => {
    const stack = pushToast(pushToast([toast(1, "a")], toast(2, "b")), toast(3, "a"));
    expect(stack.map((t) => t.id)).toEqual([3, 2]);
  });

  it("keeps a bounded stack, and never merges samples", () => {
    let stack: Toast[] = [];
    for (let i = 0; i < MAX_TOASTS + 2; i++) stack = pushToast(stack, toast(i, ""));
    expect(stack).toHaveLength(MAX_TOASTS);
    expect(stack[0].id).toBe(MAX_TOASTS + 1);
  });

  it("names the kind: stuck wins over the attention", () => {
    expect(toastKind(toast(1, "a", { attention: "needs_you" }))).toBe("needs_you");
    expect(toastKind(toast(1, "a", { attention: "working", stalled: true }))).toBe("stuck");
    expect(toastKind(toast(1, "a"))).toBe("finished");
  });

  it("reads saved preferences and falls back on anything odd", () => {
    expect(parseNoticePrefs('{"style":"system","seconds":0}')).toEqual({ style: "system", seconds: 0 });
    expect(parseNoticePrefs('{"style":"loud","seconds":7}')).toEqual(DEFAULT_NOTICES);
    expect(parseNoticePrefs("{oops")).toEqual(DEFAULT_NOTICES);
    expect(parseNoticePrefs(null)).toEqual(DEFAULT_NOTICES);
  });
});
