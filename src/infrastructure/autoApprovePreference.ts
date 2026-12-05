// The auto-approve policy lives in localStorage and is sent to the Rust core, which applies it.
import { invoke } from "@tauri-apps/api/core";
import { type AutoApprovePolicy, parsePolicy } from "../domain/autoApprove";

const KEY = "awr.autoApprovePolicy";

export function autoApprovePolicy(): AutoApprovePolicy {
  try {
    return parsePolicy(localStorage.getItem(KEY));
  } catch {
    return parsePolicy(null);
  }
}

/** Tells the core; called once at start and on every change. */
export async function syncAutoApprovePolicy(policy: AutoApprovePolicy = autoApprovePolicy()): Promise<void> {
  if ("__TAURI_INTERNALS__" in window) await invoke("set_auto_approve_policy", { policy });
}

export async function saveAutoApprovePolicy(policy: AutoApprovePolicy): Promise<void> {
  try {
    localStorage.setItem(KEY, JSON.stringify(policy));
  } catch {
    // Private mode: the choice lasts until the window closes.
  }
  await syncAutoApprovePolicy(policy);
}
