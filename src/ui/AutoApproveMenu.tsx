import { useState } from "react";
import { APPROVAL_KINDS, toggleKind } from "../domain/autoApprove";
import { copy } from "../domain/copy";
import { autoApprovePolicy, saveAutoApprovePolicy } from "../infrastructure/autoApprovePreference";
import { GearIcon } from "./icons";

/** What automatic approval answers by itself: kinds of permission, and a guard for risky commands. */
export function AutoApproveMenu() {
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState(autoApprovePolicy);
  const change = (next: typeof policy) => {
    setPolicy(next);
    void saveAutoApprovePolicy(next);
  };
  return (
    <div className="auto-approve-menu">
      <button
        className="icon"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={copy.autoApprove.button}
        aria-label={copy.autoApprove.button}
      >
        <GearIcon size={14} />
      </button>
      {open && (
        <div className="popover auto-approve-popover" role="dialog" aria-label={copy.autoApprove.title}>
          <strong>{copy.autoApprove.title}</strong>
          <p className="muted small">{copy.autoApprove.hint}</p>
          <div className="kind-list">
            {APPROVAL_KINDS.map((kind) => (
              <label key={kind} className="check">
                <input type="checkbox" checked={policy.kinds.includes(kind)} onChange={() => change(toggleKind(policy, kind))} />
                <span>{copy.autoApprove.kind[kind]}</span>
              </label>
            ))}
          </div>
          <label className="check guard" data-on={policy.keep_risky}>
            <input type="checkbox" checked={policy.keep_risky} onChange={() => change({ ...policy, keep_risky: !policy.keep_risky })} />
            <span>
              {copy.autoApprove.keepRisky}
              <small className="muted">{copy.autoApprove.keepRiskyHint}</small>
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
