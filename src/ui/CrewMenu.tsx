import { useState } from "react";
import type { WarRoomStore } from "../application/warRoomStore";
import type { WarRoomView } from "../domain/generated/WarRoomView";
import { copy } from "../domain/copy";
import { levelProgress, rankOf } from "../domain/crew";
import { deskName, providerName } from "../domain/attention";
import { Portrait } from "./OperatorCard";
import { since } from "./useStore";
import { UsersIcon } from "./icons";

/** The header's crew button: every operator, what they are on (click → its preview) or since when free. */
export function CrewMenu({ view, store }: { view: WarRoomView | null; store: WarRoomStore }) {
  const [open, setOpen] = useState(false);
  const crew = view?.crew ?? [];
  const sessions = new Map((view?.rooms ?? []).flatMap((r) => r.sessions.map((s) => [s.id, s] as const)));
  const busy = crew.filter((m) => m.session).length;
  const mixed = new Set(crew.map((m) => m.provider)).size > 1;
  const now = Date.now();
  return (
    <div className="crew-menu">
      <button className="counter crew-button" onClick={() => setOpen(!open)} aria-expanded={open} title={copy.operator.crewTitle}>
        <UsersIcon size={13} />
        <b>
          {busy}/{crew.length}
        </b>
        <span className="crew-label">{copy.operator.crewButton}</span>
      </button>
      {open && (
        <div className="popover crew-popover" role="dialog" aria-label={copy.operator.crewTitle}>
          <p className="crew-summary">
            <strong>{copy.operator.crewCount(crew.length)}</strong>
            <span className="muted">
              {" · "}
              {copy.operator.crewBusy(busy)} · {copy.operator.crewFree(crew.length - busy)}
            </span>
          </p>
          {crew.length === 0 && <p className="muted">{copy.operator.crewEmpty}</p>}
          <ul className="crew-list">
            {crew.map((m) => {
              const { operator: o } = m;
              const session = m.session ? sessions.get(m.session) : undefined;
              return (
                <li key={o.id} className="crew-row" data-rank={rankOf(o.level)} data-busy={!!m.session}>
                  <Portrait id={o.id} provider={m.provider} className="crew-portrait" />
                  <div className="crew-who">
                    <strong>{o.name}</strong>
                    <span className="crew-rank">
                      {copy.operator.rank[rankOf(o.level)]} · {copy.operator.level(o.level)}
                      {mixed && <span className="muted"> · {providerName(m.provider)}</span>}
                    </span>
                    <span className="operator-xp" title={copy.operator.title(o.name, o.level, o.xp, o.next_xp)}>
                      <span style={{ width: `${Math.round(levelProgress(o.xp, o.level_xp, o.next_xp) * 100)}%` }} />
                    </span>
                  </div>
                  {session ? (
                    <button
                      className="crew-session"
                      data-attention={session.attention}
                      title={copy.operator.openSession}
                      onClick={() => {
                        store.openDetail(session.id);
                        setOpen(false);
                      }}
                    >
                      <span className="crew-dot" />
                      <span className="crew-session-title">{session.title ?? deskName(session)}</span>
                    </button>
                  ) : (
                    <span className="crew-free muted">{copy.operator.freeSince(since(m.free_since, now))}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
