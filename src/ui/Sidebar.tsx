import type { ReactNode } from "react";
import type { WarRoomStore, WarRoomState } from "../application/warRoomStore";
import { archivedCount, closedSessions, type Place, restingCount, type WarRoomView } from "../domain/attention";
import type { AttentionView } from "../domain/generated/AttentionView";
import { copy } from "../domain/copy";
import { AutoApproveMenu } from "./AutoApproveMenu";
import { CrewMenu } from "./CrewMenu";
import { DrinkingBird } from "./DrinkingBird";
import { AgentsMenu } from "./IntegrationBar";
import { ArchiveIcon, ListIcon, LobbyIcon, RadarIcon, ShelfIcon } from "./icons";
import { SettingsMenu } from "./SettingsMenu";

type Props = {
  /** The whole room (counts never go through the filter). */
  view: WarRoomView | null;
  state: WarRoomState;
  store: WarRoomStore;
  place: Place;
  onPlace: (place: Place) => void;
  showArchived: boolean;
  onShowArchived: (show: boolean) => void;
  language: string;
  onLanguageChange: (language: string) => Promise<void>;
  onHelp: () => void;
};

/**
 * The app's navigation: where you are (classic list, war room, lobby, closed shelf), which repos you
 * look at (a repo is a filter), and at the foot the crew and the app's own controls.
 */
export function Sidebar({ view, state, store, place, onPlace, showArchived, onShowArchived, language, onLanguageChange, onHelp }: Props) {
  const sessions = view?.rooms.reduce((n, r) => n + r.sessions.filter((s) => showArchived || !s.archived).length, 0) ?? 0;
  const closed = view ? closedSessions(view).reduce((n, g) => n + g.sessions.length, 0) : 0;
  const picked = state.filter.repos;
  const repos = (view?.rooms ?? [])
    .map((r) => ({ id: r.repo_id, name: r.repo_name, attention: r.attention, live: r.sessions.filter((s) => !s.archived).length }))
    .filter((r) => r.live > 0 || picked.includes(r.id));
  return (
    <aside className="sidebar" aria-label={copy.nav.views}>
      <div className="side-brand">
        <Logo attention={view?.aggregate ?? "offline"} />
        <div>
          <strong>{copy.appName}</strong>
          <span>{copy.nav.eyebrow}</span>
        </div>
      </div>

      <nav className="side-section">
        <h2 className="side-label">{copy.nav.views}</h2>
        <NavItem icon={<ListIcon />} label={copy.topbar.classic} count={sessions} active={place === "classic"} onClick={() => onPlace("classic")} />
        <NavItem icon={<RadarIcon />} label={copy.pixel.warRoom} active={place === "war"} onClick={() => onPlace("war")} />
        <NavItem
          icon={<LobbyIcon />}
          label={copy.pixel.lobby}
          count={view ? restingCount(view) : 0}
          title={copy.pixel.lobbyTitle}
          active={place === "lobby"}
          onClick={() => onPlace("lobby")}
        />
        <NavItem icon={<ShelfIcon />} label={copy.pixel.closed} count={closed} title={copy.pixel.closedTitle} active={place === "closed"} onClick={() => onPlace("closed")} />
      </nav>

      {repos.length > 0 && (
        <nav className="side-section side-repos">
          <h2 className="side-label">{copy.nav.repos}</h2>
          <NavItem icon={<span className="dot all" />} label={copy.nav.allRepos} count={sessions} active={picked.length === 0} onClick={() => store.setFilter({ ...state.filter, repos: [] })} />
          {repos.map((r) => (
            <NavItem
              key={r.id}
              icon={<span className="dot" data-attention={r.attention} />}
              label={r.name}
              count={r.live}
              attention={r.attention}
              active={picked.length === 1 && picked[0] === r.id}
              onClick={() => {
                // A repo is a room of its own: its list, or its own war room (the lobby is everyone's).
                if (picked.length === 1 && picked[0] === r.id) store.setFilter({ ...state.filter, repos: [] });
                else store.showOnlyRepo(r.id);
                if (place === "lobby" || place === "closed") onPlace("war");
              }}
            />
          ))}
        </nav>
      )}

      <div className="side-foot">
        {view && <CrewMenu view={view} store={store} />}
        <div className="side-row">
          <DrinkingBird
            active={state.autoApprove ?? false}
            count={view?.auto_approved ?? 0}
            disabled={state.autoApprove == null || state.busy}
            onToggle={() => store.setAutoApprove(!state.autoApprove)}
          />
          <span className="side-row-label">{copy.nav.autoApprove}</span>
          <AutoApproveMenu />
        </div>
        <button className="side-switch" aria-pressed={showArchived} onClick={() => onShowArchived(!showArchived)}>
          <ArchiveIcon size={14} />
          <span>{copy.topbar.archived}</span>
          <span className="nav-count">{view ? archivedCount(view) : 0}</span>
        </button>
        {state.update?.available && (
          <button className="side-update" disabled={state.update.installing} onClick={() => store.installUpdate()}>
            <span aria-hidden>↑</span>
            <span>{state.update.installing ? copy.update.installing : copy.update.button(state.update.available)}</span>
          </button>
        )}
        <div className="side-tools">
          <AgentsMenu integrations={state.integrations} busy={state.busy} store={store} autostart={state.autostart} />
          <SettingsMenu
            language={language}
            busy={state.busy}
            onLanguageChange={onLanguageChange}
            update={state.update}
            store={store}
          />
          <button className="icon help" onClick={onHelp} title={copy.shortcuts.button} aria-label={copy.shortcuts.button}>
            ?
          </button>
        </div>
      </div>
    </aside>
  );
}

type NavProps = {
  icon?: ReactNode;
  label: string;
  count?: number;
  title?: string;
  active: boolean;
  attention?: AttentionView;
  onClick: () => void;
};

function NavItem({ icon, label, count, title, active, attention, onClick }: NavProps) {
  return (
    <button className="nav-item" aria-current={active ? "page" : undefined} data-attention={attention} title={title ?? label} onClick={onClick}>
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {count != null && <span className="nav-count">{count}</span>}
    </button>
  );
}

/** The mark: a pixel radar dish whose centre takes the room's attention colour. */
function Logo({ attention }: { attention: AttentionView }) {
  const cells = [
    "..###..",
    ".#...#.",
    "#..#..#",
    "#.#@#.#",
    "#..#..#",
    ".#...#.",
    "..###..",
  ];
  return (
    <svg className="logo" data-attention={attention} viewBox="0 0 7 7" width="28" height="28" aria-hidden="true" shapeRendering="crispEdges">
      {cells.flatMap((row, y) =>
        [...row].map((c, x) =>
          c === "." ? null : <rect key={`${x},${y}`} x={x} y={y} width={1} height={1} className={c === "@" ? "logo-core" : c === "#" && (x === 3 || y === 3) ? "logo-axis" : "logo-ring"} />,
        ),
      )}
    </svg>
  );
}
