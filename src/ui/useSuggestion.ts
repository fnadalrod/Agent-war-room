import { useEffect, useState } from "react";
import type { WarRoomStore } from "../application/warRoomStore";
import { isWritable, type SessionView } from "../domain/attention";

/** How often the screen is read again while the suggestion is on show (Claude writes it a moment after the turn). */
const EVERY_MS = 2500;

/**
 * Claude Code's suggested next prompt, read off its screen while it waits for you. Only where the
 * app sees the screen and can type the answer back (its own terminal or tmux).
 */
export function useSuggestion(store: WarRoomStore, s: SessionView, enabled: boolean): string | null {
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const active =
    enabled && s.alive && s.provider === "claude" && isWritable(s) && (s.pty_id != null || s.tmux_pane != null) &&
    (s.attention === "finished" || s.attention === "idle");
  useEffect(() => {
    setSuggestion(null);
    if (!active) return;
    let live = true;
    const read = () => void store.promptSuggestion(s.id).then((text) => live && setSuggestion(text));
    read();
    const timer = window.setInterval(read, EVERY_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [store, s.id, s.status_since, active]);
  return suggestion;
}
