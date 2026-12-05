// What automatic approval answers by itself. Mirrors `AutoApprovePolicy` / `ApprovalKind` in
// crates/domain/src/approval.rs (the core decides; the front keeps the choice and shows it).

export const APPROVAL_KINDS = ["read", "edit", "shell", "web", "mcp", "agents", "plan", "other"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export type AutoApprovePolicy = { kinds: ApprovalKind[]; keep_risky: boolean };

/** Everything, except risky commands (as the core's default). */
export const DEFAULT_POLICY: AutoApprovePolicy = { kinds: [...APPROVAL_KINDS], keep_risky: true };

export function parsePolicy(raw: string | null): AutoApprovePolicy {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<AutoApprovePolicy>) : null;
    if (!v || !Array.isArray(v.kinds)) return DEFAULT_POLICY;
    return {
      kinds: APPROVAL_KINDS.filter((k) => v.kinds!.includes(k)),
      keep_risky: v.keep_risky !== false,
    };
  } catch {
    return DEFAULT_POLICY;
  }
}

export function toggleKind(policy: AutoApprovePolicy, kind: ApprovalKind): AutoApprovePolicy {
  const on = policy.kinds.includes(kind);
  return { ...policy, kinds: APPROVAL_KINDS.filter((k) => (k === kind ? !on : policy.kinds.includes(k))) };
}
