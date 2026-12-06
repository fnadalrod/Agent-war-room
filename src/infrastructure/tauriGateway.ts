import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  IntegrationGateway,
  Launched,
  TerminalGateway,
  TerminalInfo,
  UpdateStatus,
  WarRoomGateway,
} from "../application/ports";
import type {
  IntegrationStatus,
  SessionChanges,
  SessionDetail,
  SubagentPreview,
  WarRoomView,
} from "../domain/attention";
import type { Toast } from "../domain/toasts";

/** Must match the event names in src-tauri (`adapters.rs`, `lib.rs`). */
const VIEW_EVENT = "warroom://view";
const PTY_OUTPUT_EVENT = "pty://output";
const PTY_EXIT_EVENT = "pty://exit";
const OPEN_DETAIL_EVENT = "warroom://open-detail";

export const tauriWarRoomGateway: WarRoomGateway = {
  load: () => invoke<WarRoomView>("get_view"),
  onChange: (listener) => listen<WarRoomView>(VIEW_EVENT, (e) => listener(e.payload)),
  markSeen: (id) => invoke("mark_seen", { id }),
  markAllSeen: () => invoke("mark_all_seen"),
  focus: (id) => invoke<string>("focus", { id }),
  archive: (id) => invoke("archive", { id }),
  unarchive: (id) => invoke("unarchive", { id }),
  mute: (id) => invoke("mute", { id }),
  unmute: (id) => invoke("unmute", { id }),
  approve: (id) => invoke("approve", { id }),
  deny: (id, message) => invoke("deny", { id, message: message ?? null }),
  answerQuestion: (id, answers) => invoke("answer_question", { id, answers }),
  autoApproveEnabled: () => invoke<boolean>("auto_approve_enabled"),
  setAutoApprove: (enabled) => invoke<boolean>("set_auto_approve", { enabled }),
  sendInput: (id, text) => invoke("send_input", { id, text }),
  promptSuggestion: (id) => invoke("prompt_suggestion", { id }),
  launch: (provider, cwd, target, options) => invoke<Launched>("launch", { provider, cwd, target, options: options ?? null }),
  resume: (id, target, options) => invoke<Launched>("resume", { id, target, options: options ?? null }),
  detail: (id, fullHistory = false) => invoke<SessionDetail>("session_detail", { id, limit: 80, full: fullHistory }),
  subagentDetail: (id, agent) => invoke<SubagentPreview>("subagent_detail", { id, agent }),
  openExternal: (url) => invoke("open_external", { url }),
  onOpenRequest: (listener) =>
    listen<{ id: string; reply: boolean }>(OPEN_DETAIL_EVENT, (e) => listener(e.payload.id, e.payload.reply)),
  focusNext: () => invoke<string | null>("focus_next"),
  sessionChanges: (id) => invoke<SessionChanges>("session_changes", { id }),
  commitDiff: (id, hash) => invoke<string>("commit_diff", { id, hash }),
};

function fromBase64(data: string): Uint8Array {
  const raw = atob(data);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export const tauriTerminalGateway: TerminalGateway = {
  list: () => invoke<TerminalInfo[]>("pty_list"),
  snapshot: async (id) => fromBase64(await invoke<string>("pty_snapshot", { id })),
  write: (id, data) => invoke("pty_write", { id, data }),
  resize: (id, cols, rows) => invoke("pty_resize", { id, cols, rows }),
  close: (id) => invoke("pty_close", { id }),
  onOutput: (listener) =>
    listen<{ id: string; data: string }>(PTY_OUTPUT_EVENT, (e) => listener(e.payload.id, fromBase64(e.payload.data))),
  onExit: (listener) => listen<string>(PTY_EXIT_EVENT, (e) => listener(e.payload)),
};

export const tauriIntegrationGateway: IntegrationGateway = {
  status: () => invoke<IntegrationStatus[]>("integration_status"),
  install: (provider) => invoke<IntegrationStatus>("install_integration", { provider }),
  uninstall: (provider) => invoke<IntegrationStatus>("uninstall_integration", { provider }),
  autostart: () => invoke<boolean>("autostart_enabled"),
  setAutostart: (enabled) => invoke<boolean>("set_autostart", { enabled }),
  checkUpdate: () => invoke<UpdateStatus>("update_check"),
  installUpdate: () => invoke("update_install"),
};

/** Must match `TOAST_EVENT` in `src-tauri/src/toasts.rs`. */
const TOAST_EVENT = "warroom://toast";

/** The toasts window's side of `toasts.rs`. */
export const tauriToastGateway = {
  onToast: (listener: (toast: Toast) => void) => listen<Toast>(TOAST_EVENT, (e) => listener(e.payload)),
  /** Call once listening: returns what queued up while the page loaded. */
  ready: () => invoke<Toast[]>("toasts_ready"),
  layout: (height: number) => invoke("toasts_layout", { height }),
  act: (session: string, action: "open" | "focus" | "approve") => invoke("toast_action", { session, action }),
};
