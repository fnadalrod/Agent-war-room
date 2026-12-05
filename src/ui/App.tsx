import { lazy, Suspense, useCallback, useState } from "react";
import type { WarRoomStore } from "../application/warRoomStore";
import { agentName, deskName, money, type Place, PLACES, providerName, tokenCount, type WarRoomView } from "../domain/attention";
import type { OperatorView } from "../domain/generated/OperatorView";
import type { WarRoomState } from "../application/warRoomStore";
import { answersOnlyInTerminal, applyFilter, countBy, isWritable, plainText, launchableAgents, mixesAgents, type SessionView } from "../domain/attention";
import { copy } from "../domain/copy";
import { AnswerReader } from "./AnswerReader";
import { AttentionQueue } from "./AttentionQueue";
import { DetailPanel } from "./DetailPanel";
import { FilterMenu } from "./FilterBar";
import { CheckIcon, GoIcon, PlusIcon } from "./icons";
import { LaunchDialog } from "./LaunchDialog";
import { IntegrationBar } from "./IntegrationBar";
import { WarRoomScene } from "./pixel/WarRoomScene";
import { RoomPanel } from "./RoomPanel";
import { PendingAsk } from "./PendingAsk";
import { QuickInput } from "./QuickInput";
import { useSuggestion } from "./useSuggestion";
import { ShortcutHelp } from "./ShortcutHelp";
import { Sidebar } from "./Sidebar";
import { useShortcuts } from "./useShortcuts";
import { useNow, usePreference, useWarRoom } from "./useStore";
// xterm is heavy: load it only when a terminal is opened.
const TerminalPanel = lazy(() => import("./TerminalPanel").then((m) => ({ default: m.TerminalPanel })));

type Props = { store: WarRoomStore; language: string; onLanguageChange: (language: string) => Promise<void> };

export function App({ store, language, onLanguageChange }: Props) {
  const state = useWarRoom(store);
  const now = useNow();
  const [showArchived, setShowArchived] = useState(false);
  // Where you are: the classic list or a place of the War Room (the closed shelf lies over the war room).
  const [place, setPlace] = usePreference<Place>("awr.place", legacyPlace(), PLACES);
  const mode = place === "classic" ? "classic" : "pixel";
  const fullView = state.view;
  // What is shown goes through the filter; the status readouts always count the whole room.
  const view = fullView ? applyFilter(fullView, state.filter) : null;
  const mixed = fullView ? mixesAgents(fullView) : false;
  const detailFallback =
    state.detail && view ? (view.rooms.flatMap((r) => r.sessions).find((x) => x.id === state.detail!.id) ?? null) : null;
  const [help, setHelp] = useState(false);
  const toggleHelp = useCallback(() => setHelp((h) => !h), []);
  useShortcuts(store, { view, showArchived, onHelp: toggleHelp });
  const reader = fullView ? readerContent(state, fullView) : null;
  const title = { classic: copy.topbar.classic, war: copy.pixel.warRoom, lobby: copy.pixel.lobby, closed: copy.pixel.closed }[place];
  // One repo picked in the sidebar: its own room (the classic list, or its own war room).
  const focusRoom = state.filter.repos.length === 1 ? fullView?.rooms.find((r) => r.repo_id === state.filter.repos[0]) : undefined;
  const focus = focusRoom ? { repoId: focusRoom.repo_id, name: focusRoom.repo_name } : null;
  // The lobby is everyone's: only the other filters apply there.
  const sceneView = place === "lobby" && fullView ? applyFilter(fullView, { ...state.filter, repos: [] }) : view;

  return (
    <div className="app" data-view={mode} data-terminal={state.terminal != null} data-detail={state.detail != null}>
      <Sidebar
        view={fullView}
        state={state}
        store={store}
        place={place}
        onPlace={setPlace}
        showArchived={showArchived}
        onShowArchived={setShowArchived}
        language={language}
        onLanguageChange={onLanguageChange}
        onHelp={toggleHelp}
      />

      <div className="main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>
              {title}
              {focus && place !== "lobby" && <span className="title-repo">{focus.name}</span>}
            </h1>
          </div>

          {fullView && (
            <div className="readouts" aria-label={copy.topbar.summary}>
              {(["needs_you", "finished", "working"] as const).map((a) => (
                <span key={a} className="readout" data-attention={a} data-zero={countBy(fullView, a) === 0}>
                  <b>{String(countBy(fullView, a)).padStart(2, "0")}</b>
                  <span>{copy.attention[a]}</span>
                </span>
              ))}
              {fullView.today.total_tokens > 0 && (
                <span className="readout today" title={copy.topbar.todayTitle}>
                  <b>{money(fullView.today.cost_usd)}</b>
                  <span>{tokenCount(fullView.today.total_tokens)} tok</span>
                </span>
              )}
            </div>
          )}

          <div className="topbar-tools">
            {fullView && view && <FilterMenu view={fullView} shown={view} filter={state.filter} store={store} />}
            {view && countBy(view, "finished") > 0 && (
              <button className="ghost" onClick={() => store.acknowledgeAll()}>
                <CheckIcon size={14} /> {copy.topbar.allSeen}
              </button>
            )}
            <button className="new-session" onClick={() => store.openLauncher()} title={copy.launch.buttonTitle}>
              <PlusIcon size={15} /> <span className="label">{copy.launch.button}</span>
            </button>
            <button className="primary next" onClick={() => store.goNext()} title={copy.topbar.nextTitle}>
              <GoIcon size={14} /> {copy.topbar.next}
            </button>
          </div>
        </header>

        <div className="content">
          {state.error && (
            <div className="error" role="alert">
              <span>{state.error}</span>
              <button className="ghost" onClick={() => store.dismissError()}>
                {copy.app.close}
              </button>
            </div>
          )}

          <IntegrationBar integrations={state.integrations} busy={state.busy} store={store} />

          {view && mode === "classic" && <AttentionQueue view={view} store={store} now={now} />}

          {sceneView && mode === "pixel" && (
            <WarRoomScene
              view={sceneView}
              store={store}
              showArchived={showArchived}
              room={place === "lobby" ? "lobby" : "war"}
              showClosed={place === "closed"}
              onRoom={setPlace}
              focus={place === "lobby" ? null : focus}
              selectedId={state.detail?.id ?? null}
              selectedAgent={state.detail?.agent?.id ?? null}
              onShowRepo={(repoId) => {
                store.showOnlyRepo(repoId);
                setPlace("classic");
              }}
            />
          )}

          <main className="rooms" hidden={mode === "pixel"}>
            {view?.rooms
              .filter((room) => showArchived || room.sessions.some((s) => !s.archived))
              .map((room) => (
                <RoomPanel
                  key={room.repo_id}
                  room={room}
                  store={store}
                  now={now}
                  showArchived={showArchived}
                  agents={launchableAgents(state.integrations)}
                  showProvider={mixed}
                />
              ))}
            {view && fullView && view.rooms.length === 0 && fullView.rooms.length > 0 && (
              <div className="empty">
                <p>{copy.app.noMatch}</p>
                <button className="ghost" onClick={() => store.clearFilter()}>
                  {copy.app.clearFilters}
                </button>
              </div>
            )}
            {fullView && fullView.rooms.length === 0 && (
              <div className="empty">
                <p>{copy.app.emptyRoom}</p>
                <p className="muted">{copy.app.emptyRoomHint}</p>
              </div>
            )}
          </main>
        </div>
      </div>

      {state.toast && (
        <div className="toast" data-tone={state.toast.tone} role="status">
          {state.toast.text}
        </div>
      )}

      {state.detail && <DetailPanel detail={state.detail} fallback={detailFallback} store={store} now={now} />}

      {state.launching && (
        <LaunchDialog store={store} view={fullView} agents={launchableAgents(state.integrations)} cwd={state.launching.cwd} />
      )}
      {reader && (
        <AnswerReader
          heading={reader.heading}
          title={reader.title}
          text={reader.text}
          meta={reader.meta}
          narrator={reader.narrator}
          brief={reader.brief}
          ask={reader.asks ? <PendingAsk session={reader.session} store={store} /> : null}
          footer={<ReaderFoot reader={reader} store={store} />}
          onLink={(url) => store.openExternal(url)}
          onClose={() => store.closeReader()}
        />
      )}
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}

      {state.terminal && (
        <Suspense fallback={null}>
          <TerminalPanel key={state.terminal.id} terminal={state.terminal} store={store} />
        </Suspense>
      )}
    </div>
  );
}

/** Where an older version left you (view and pixel room were separate preferences then). */
function legacyPlace(): Place {
  try {
    if (localStorage.getItem("awr.view") !== "pixel") return "classic";
    return localStorage.getItem("awr.pixelRoom") === "lobby" ? "lobby" : "war";
  } catch {
    return "classic";
  }
}

/** What the open reader shows: a session's final answer, or its subagent's (once its preview loaded). */
function readerContent(
  state: WarRoomState,
  view: WarRoomView,
): {
  heading: string;
  title: string;
  text: string;
  meta: string;
  narrator: { operator: OperatorView; provider: string; working: boolean } | null;
  session: SessionView;
  subagent: boolean;
  /** It waits on you: the permission or question goes above the answer. */
  asks: boolean;
  /** What the session is about, and the last thing you asked it. */
  brief: { about: string | null; asked: string | null } | null;
} | null {
  const open = state.reading;
  if (!open) return null;
  const s = view.rooms.flatMap((r) => r.sessions).find((x) => x.id === open.id);
  if (!s) return null;
  const repo = view.rooms.find((r) => r.sessions.some((x) => x.id === s.id))?.repo_name;
  const meta = [repo, s.branch, providerName(s.provider)].filter(Boolean).join(" · ");
  // Who worked on it tells it; a subagent's result has no crew member of its own.
  const working = s.attention === "working";
  const narrator =
    s.operator && open.agent == null ? { operator: s.operator, provider: s.provider, working } : null;
  if (open.agent == null) {
    const asks = s.awaiting_question || s.attention === "needs_you";
    if (!s.last_reply && !asks) return null;
    return {
      // What it waits on you for comes first; still working, what it said last is not its final word.
      heading: s.awaiting_question
        ? copy.reader.asksYou
        : asks
          ? copy.reader.asksPermission
          : working
            ? copy.detail.lastReply
            : copy.detail.finalAnswer,
      title: s.title ?? deskName(s),
      text: s.last_reply ?? "",
      meta,
      narrator,
      session: s,
      subagent: false,
      asks,
      brief: {
        about: s.first_prompt ? plainText(s.first_prompt) : null,
        asked: s.last_prompt ?? s.first_prompt,
      },
    };
  }
  const sub = state.detail?.id === open.id && state.detail.agent?.id === open.agent ? state.detail.agent.data : null;
  if (!sub?.last_reply) return null;
  const agent = sub.agent ?? s.subagents.find((a) => a.id === open.agent);
  return {
    heading: agent?.running ? copy.subagent.lastReply : copy.subagent.result,
    title: agent ? agentName(agent) : copy.subagent.title,
    text: sub.last_reply,
    meta,
    narrator,
    session: s,
    subagent: true,
    asks: false,
    // What the subagent was sent to do.
    brief: sub.first_prompt ? { about: plainText(sub.first_prompt), asked: sub.first_prompt } : null,
  };
}

/** The reader's foot: Claude's suggested next prompt, a reply box, go to the session, more details. */
function ReaderFoot({ reader, store }: { reader: { session: SessionView; subagent: boolean }; store: WarRoomStore }) {
  const s = reader.session;
  const replies = canReplyHere(reader);
  const suggestion = useSuggestion(store, s, replies);
  return (
    <>
      {suggestion && (
        <button
          className="reader-suggestion"
          onClick={() => void store.send(s, suggestion)}
          title={copy.reader.sendSuggestion}
        >
          <span className="reader-brief-label">{copy.reader.suggested}</span>
          <span className="reader-suggestion-text">{suggestion}</span>
          <span aria-hidden>↵</span>
        </button>
      )}
      {replies &&
        (isWritable(s) ? (
          <QuickInput session={s} store={store} placeholder={copy.reader.replyPlaceholder} suggestion={suggestion} />
        ) : (
          <span className="muted">{copy.reader.replyElsewhere}</span>
        ))}
      <span className="spacer" />
      {s.alive && (
        <button className="primary" onClick={() => store.goTo(s)}>
          <GoIcon size={14} /> {copy.detail.goToSession}
        </button>
      )}
      <button onClick={() => store.moreDetails()}>{copy.reader.moreDetails}</button>
    </>
  );
}

/** A reply box in the reader, unless a dialog waits (typing would land in it) or it is a subagent's. */
function canReplyHere(reader: { session: SessionView; subagent: boolean }): boolean {
  const s = reader.session;
  return s.alive && !reader.subagent && !s.can_approve && !s.can_answer_question && !answersOnlyInTerminal(s);
}
