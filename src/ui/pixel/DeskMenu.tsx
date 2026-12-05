import { useEffect, useRef } from "react";
import type { WarRoomStore } from "../../application/warRoomStore";
import { agentName, deskName, isWritable, whereItLives, type SessionView } from "../../domain/attention";
import { copy } from "../../domain/copy";
import { ArchiveIcon, BellIcon, BellOffIcon, CheckIcon, EyeIcon, GoIcon, PlayIcon, ReadIcon, RestoreIcon } from "../icons";
import { QuickInput } from "../QuickInput";
import type { Hit } from "./office";
import { OperatorBadge } from "../OperatorBadge";

type Props = { at: { x: number; y: number }; hit: Hit; store: WarRoomStore; onClose: () => void };

/** Right click on a desk or an agent: what you would do from its card, without opening anything. */
export function DeskMenu({ at, hit, store, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const s = hit.session;
  const title = s.title ?? deskName(s);

  useEffect(() => {
    // The prompt box if there is one; never the Approve button, so a stray Enter cannot approve.
    ref.current?.querySelector<HTMLElement>("input, button:not(.primary)")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  const act = (run: () => void) => () => {
    run();
    onClose();
  };

  return (
    <div ref={ref} className="desk-menu" role="menu" aria-label={copy.pixel.menuLabel(title)} style={{ left: at.x, top: at.y }}>
      <p className="desk-menu-title">{hit.agent ? agentName(hit.agent) : title}</p>
      {!hit.agent && <OperatorBadge operator={s.operator} full />}
      {hit.agent ? (
        <button role="menuitem" onClick={act(() => store.openSubagent(s.id, hit.agent!.id))}>
          <EyeIcon size={14} /> {copy.actions.openPreview}
        </button>
      ) : (
        <>
          {s.can_approve && (
            <div className="desk-menu-row">
              <button className="primary danger" role="menuitem" onClick={act(() => store.approve(s))}>
                <CheckIcon size={14} /> {copy.actions.approve}
              </button>
              <button role="menuitem" onClick={act(() => store.deny(s))}>
                {copy.actions.deny}
              </button>
            </div>
          )}
          {s.awaiting_question && (
            <button className="desk-menu-urgent" role="menuitem" onClick={act(() => store.openDetail(s.id, { reply: true }))}>
              <ReadIcon size={14} /> {copy.pixel.answer}
            </button>
          )}
          {isWritable(s) && !s.awaiting_question && (
            <div className="desk-menu-prompt" aria-label={copy.pixel.writePrompt}>
              <QuickInput session={s} store={store} onSent={onClose} placeholder={copy.pixel.promptPlaceholder} />
            </div>
          )}
          <button role="menuitem" onClick={act(() => store.openDetail(s.id))}>
            <EyeIcon size={14} /> {copy.actions.openPreview}
          </button>
          <Squad session={s} store={store} act={act} />
          {s.alive && s.pty_id && (
            <button role="menuitem" onClick={act(() => store.openTerminal(s.pty_id!, title))}>
              <GoIcon size={14} /> {copy.actions.openTerminal}
            </button>
          )}
          {s.alive ? (
            !s.pty_id && (
              <button role="menuitem" onClick={act(() => store.goTo(s))}>
                <GoIcon size={14} /> {copy.actions.goToWindowVia(whereItLives(s))}
              </button>
            )
          ) : (
            <button role="menuitem" onClick={act(() => store.resume(s, "app"))}>
              <PlayIcon size={13} /> {copy.actions.resume}
            </button>
          )}
          {s.last_reply && s.attention !== "working" && (
            <button role="menuitem" onClick={act(() => store.readAnswer(s.id))}>
              <ReadIcon size={14} /> {copy.actions.readAnswer}
            </button>
          )}
          {s.attention === "finished" && (
            <button role="menuitem" onClick={act(() => store.acknowledge(s))}>
              <CheckIcon size={14} /> {copy.actions.markSeen}
            </button>
          )}
          <button role="menuitem" onClick={act(() => store.toggleMute(s))}>
            {s.muted ? <BellIcon size={14} /> : <BellOffIcon size={14} />} {s.muted ? copy.actions.unmute : copy.actions.mute}
          </button>
          <button role="menuitem" onClick={act(() => store.toggleArchive(s))}>
            {s.archived ? <RestoreIcon size={14} /> : <ArchiveIcon size={14} />} {s.archived ? copy.actions.unarchive : copy.actions.archive}
          </button>
        </>
      )}
    </div>
  );
}

const SQUAD_ROWS = 5;

/** Every running subagent of a desk, by when it started, each opening its own preview. */
function Squad({ session, store, act }: { session: SessionView; store: WarRoomStore; act: (run: () => void) => () => void }) {
  const running = session.subagents.filter((a) => a.running).sort((a, b) => a.started_at - b.started_at);
  if (running.length === 0) return null;
  const rest = running.length - SQUAD_ROWS;
  return (
    <div className="desk-menu-squad" role="group" aria-label={copy.pixel.squad(running.length)}>
      <p>{copy.pixel.squad(running.length)}</p>
      {running.slice(0, rest > 0 ? SQUAD_ROWS - 1 : SQUAD_ROWS).map((a) => (
        <button key={a.id} role="menuitem" onClick={act(() => store.openSubagent(session.id, a.id))} title={agentName(a)}>
          <span className="squad-name">{agentName(a)}</span>
          {a.last_tool && <span className="muted">{a.last_tool}</span>}
        </button>
      ))}
      {rest > 0 && (
        <button role="menuitem" className="muted" onClick={act(() => store.openDetail(session.id))}>
          {copy.pixel.squadMore(rest + 1)}
        </button>
      )}
    </div>
  );
}
