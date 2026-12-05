// The toasts window's composition root (`index.html?window=toasts`, opened by src-tauri `toasts.rs`).
// Outside the app it shows sample cards, for design and screenshots.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Toast } from "./domain/toasts";
import { noticePrefs } from "./infrastructure/noticePreference";
import { tauriToastGateway } from "./infrastructure/tauriGateway";
import { type ToastGateway, ToastStack } from "./ui/ToastStack";

const insideTauri = "__TAURI_INTERNALS__" in window;
document.documentElement.dataset.window = "toasts";

const sample = (id: number, extra: Partial<Toast>): Toast => ({
  id,
  session: `demo-${id}`,
  attention: "finished",
  stalled: false,
  title: "Ada Moreno · Harbor · main",
  body: "Done — I updated docs/tasks/bench.md with the handover for block V.",
  approvable: false,
  provider: "claude",
  repo_id: "harbor",
  repo_name: "Harbor",
  ...extra,
});

const demo: ToastGateway = {
  onToast: async () => () => {},
  ready: async () => [
    sample(1, {}),
    sample(2, { attention: "needs_you", approvable: true, provider: "codex", title: "Kenji Delgado · HarborBackend · main", body: "Bash · npm run e2e -- --grep sync", repo_name: "HarborBackend" }),
    sample(3, { attention: "working", stalled: true, provider: "antigravity", title: "Hugo Byrne · Harbor · chore/i18n", body: "9 min without a word · Bash · npm run build:i18n -- --watch" }),
  ],
  layout: async () => undefined,
  act: async () => undefined,
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastStack gateway={insideTauri ? tauriToastGateway : demo} seconds={() => (insideTauri ? noticePrefs().seconds : 0)} />
  </StrictMode>,
);
