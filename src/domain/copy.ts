/**
 * User-facing copy, as a typed API over the translation catalogs (`locales/<lang>.json`, see
 * `i18n.ts`). No text lives here: add the string to every catalog, then expose it below.
 *
 * It lives in `domain` (not `ui`) because presentation rules and the store also produce visible text,
 * and `domain` must not import from `ui`. Plain strings are read once, when this module loads, so the
 * language must be set before that (main.tsx does it).
 */
import type { AttentionView } from "./generated/AttentionView";
import type { SkillSourceView } from "./generated/SkillSourceView";
import type { Rank } from "./crew";
import { t, tn } from "./i18n";

/** "you and the agent": who launched a skill. */
const who = (byUser: boolean, byAgent: boolean) =>
  byUser && byAgent ? t("skill.who_both") : byUser ? t("skill.who_you") : t("skill.who_agent");

export const copy = {
  appName: t("app_name"),

  attention: {
    needs_you: t("attention.needs_you"),
    finished: t("attention.finished"),
    working: t("attention.working"),
    idle: t("attention.idle"),
    offline: t("attention.offline"),
  } satisfies Record<AttentionView, string>,

  /** Agent names, by provider id. */
  provider: {
    claude: t("provider.claude"),
    codex: t("provider.codex"),
    cursor: t("provider.cursor"),
    antigravity: t("provider.antigravity"),
  } as Record<string, string>,

  /** The sidebar: places, repos and the app's own controls. */
  nav: {
    views: t("nav.views"),
    repos: t("nav.repos"),
    allRepos: t("nav.all_repos"),
    eyebrow: t("nav.eyebrow"),
    autoApprove: t("nav.auto_approve"),
  },

  /** The crew operator who took a session. */
  operator: {
    level: (level: number) => t("operator.level", { level }),
    title: (name: string, level: number, xp: number, next: number) => t("operator.title", { name, level, xp, next }),
    sessions: (n: number) => tn("operator.sessions", n, { n }),
    cardLabel: t("operator.card_label"),
    crewButton: t("operator.crew_button"),
    crewTitle: t("operator.crew_title"),
    crewCount: (n: number) => tn("operator.crew_count", n, { n }),
    crewBusy: (n: number) => t("operator.crew_busy", { n }),
    crewFree: (n: number) => tn("operator.crew_free", n, { n }),
    freeSince: (since: string) => t("operator.free_since", { since }),
    crewEmpty: t("operator.crew_empty"),
    openSession: t("operator.open_session"),
    rank: {
      intern: t("operator.rank.intern"),
      junior: t("operator.rank.junior"),
      mid: t("operator.rank.mid"),
      senior: t("operator.rank.senior"),
      staff: t("operator.rank.staff"),
      principal: t("operator.rank.principal"),
      legend: t("operator.rank.legend"),
    } satisfies Record<Rank, string>,
  },

  /** Short agent names, for tags. */
  providerShort: {
    claude: t("provider_short.claude"),
    codex: t("provider_short.codex"),
    cursor: t("provider_short.cursor"),
    antigravity: t("provider_short.antigravity"),
  } as Record<string, string>,

  skillSource: {
    project: t("skill_source.project"),
    personal: t("skill_source.personal"),
    plugin: t("skill_source.plugin"),
    builtin: t("skill_source.builtin"),
  } satisfies Record<SkillSourceView, string>,

  effort: {
    low: t("effort.low"),
    medium: t("effort.medium"),
    high: t("effort.high"),
    xhigh: t("effort.xhigh"),
    max: t("effort.max"),
    minimal: t("effort.minimal"),
  } as Record<string, string>,

  stalled: {
    label: (minutes: number) => t("stalled.label", { minutes }),
    long: (minutes: number) => t("stalled.long", { minutes }),
    title: t("stalled.title"),
  },
  shared: {
    badge: (n: number) => tn("shared.badge", n),
    title: t("shared.title"),
    heading: t("shared.heading"),
    with: t("shared.with"),
  },
  session: {
    /** "high effort". */
    effort: (name: string) => t("session.effort", { name }),
    context: (tokens: string) => t("session.context", { tokens }),
    turns: (n: number) => tn("session.turns", n),
    inWarp: t("session.in_warp"),
    tmux: (pane: string) => t("session.tmux", { pane }),
    unknownTerminal: t("session.unknown_terminal"),
    worktree: t("session.worktree"),
    subagent: t("session.subagent"),
    subagentState: (running: boolean) => (running ? t("session.subagent_working") : t("session.subagent_finished")),
  },

  time: {
    now: t("time.now"),
    minutesAgo: (n: number) => t("time.minutes_ago", { n }),
    hoursAgo: (n: number) => t("time.hours_ago", { n }),
    daysAgo: (n: number) => t("time.days_ago", { n }),
  },

  topbar: {
    next: t("topbar.next"),
    nextTitle: t("topbar.next_title"),
    nothingWaiting: t("topbar.nothing_waiting"),
    todayTitle: t("topbar.today_title"),
    summary: t("topbar.summary"),
    allSeen: t("topbar.all_seen"),
    classic: t("topbar.classic"),
    archived: t("topbar.archived"),
    agents: t("topbar.agents"),
    agentsTitle: t("topbar.agents_title"),
    autoApproveOn: t("topbar.auto_approve_on"),
    autoApproveOff: t("topbar.auto_approve_off"),
    autoApproveIncrement: t("topbar.auto_approve_increment"),
  },

  app: {
    close: t("app.close"),
    noMatch: t("app.no_match"),
    clearFilters: t("app.clear_filters"),
    emptyRoom: t("app.empty_room"),
    emptyRoomHint: t("app.empty_room_hint"),
  },

  settings: {
    title: t("settings.title"),
    language: t("settings.language"),
    english: t("settings.english"),
    spanish: t("settings.spanish"),
    languageHint: t("settings.language_hint"),
    notices: t("settings.notices"),
    noticeToasts: t("settings.notice_toasts"),
    noticeSystem: t("settings.notice_system"),
    noticeOff: t("settings.notice_off"),
    noticeSeconds: t("settings.notice_seconds"),
    seconds: (n: number) => t("settings.seconds", { n }),
    untilClosed: t("settings.until_closed"),
    test: t("settings.test"),
    noticeHint: t("settings.notice_hint"),
  },

  /** Self-update (Options → Updates, and the sidebar button when one is out). */
  update: {
    title: t("update.title"),
    version: (version: string) => t("update.version", { version }),
    upToDate: t("update.up_to_date"),
    available: (version: string) => t("update.available", { version }),
    check: t("update.check"),
    install: t("update.install"),
    installing: t("update.installing"),
    button: (version: string) => t("update.button", { version }),
    hint: t("update.hint"),
  },

  /** What automatic approval answers by itself (the bird's settings). */
  autoApprove: {
    title: t("auto_approve.title"),
    button: t("auto_approve.button"),
    hint: t("auto_approve.hint"),
    kind: {
      read: t("auto_approve.kind_read"),
      edit: t("auto_approve.kind_edit"),
      shell: t("auto_approve.kind_shell"),
      web: t("auto_approve.kind_web"),
      mcp: t("auto_approve.kind_mcp"),
      agents: t("auto_approve.kind_agents"),
      plan: t("auto_approve.kind_plan"),
      other: t("auto_approve.kind_other"),
    },
    keepRisky: t("auto_approve.keep_risky"),
    keepRiskyHint: t("auto_approve.keep_risky_hint"),
  },

  /** The answer reader's reply row. */
  reader: {
    replyPlaceholder: t("reader.reply_placeholder"),
    replyElsewhere: t("reader.reply_elsewhere"),
    moreDetails: t("reader.more_details"),
    open: t("reader.open"),
    about: t("reader.about"),
    showAsked: t("reader.show_asked"),
    hideAsked: t("reader.hide_asked"),
    asked: t("reader.asked"),
    suggested: t("reader.suggested"),
    sendSuggestion: t("reader.send_suggestion"),
    suggestionPlaceholder: (suggestion: string) => t("reader.suggestion_placeholder", { suggestion }),
    asksYou: t("reader.asks_you"),
    asksPermission: t("reader.asks_permission"),
  },

  /** The toasts window (a card per notice, over every other window). */
  toast: {
    go: t("toast.go"),
    view: t("toast.view"),
    approve: t("toast.approve"),
    close: t("toast.close"),
    needsYou: t("toast.needs_you"),
    finished: t("toast.finished"),
    stuck: t("toast.stuck"),
  },

  actions: {
    approve: t("actions.approve"),
    deny: t("actions.deny"),
    openPreview: t("actions.open_preview"),
    preview: t("actions.preview"),
    goToWindow: t("actions.go_to_window"),
    goToWindowVia: (where: string) => t("actions.go_to_window_via", { where }),
    markSeen: t("actions.mark_seen"),
    resume: t("actions.resume"),
    inWarp: t("actions.in_warp"),
    openTerminal: t("actions.open_terminal"),
    unmute: t("actions.unmute"),
    mute: t("actions.mute"),
    unarchive: t("actions.unarchive"),
    archive: t("actions.archive"),
    readAnswer: t("actions.read_answer"),
  },

  shortcuts: {
    title: t("shortcuts.title"),
    button: t("shortcuts.button"),
    next: t("shortcuts.next"),
    prev: t("shortcuts.prev"),
    go: t("shortcuts.go"),
    read: t("shortcuts.read"),
    close: t("shortcuts.close"),
    help: t("shortcuts.help"),
    keyEnter: t("shortcuts.key_enter"),
    keyEsc: t("shortcuts.key_esc"),
  },

  queue: {
    title: t("queue.title"),
  },

  card: {
    subagentsWorking: t("card.subagents_working"),
    muted: t("card.muted"),
    noBranch: t("card.no_branch"),
    goTo: t("card.go_to"),
    resumeInApp: t("card.resume_in_app"),
    resumeInWarp: t("card.resume_in_warp"),
    subagents: t("card.subagents"),
    seeAllInPreview: t("card.see_all_in_preview"),
  },

  quickInput: {
    placeholder: t("quick_input.placeholder"),
    label: t("quick_input.label"),
    answerPlaceholder: t("quick_input.answer_placeholder"),
    answerLabel: t("quick_input.answer_label"),
    send: t("quick_input.send"),
    otherAnswer: t("quick_input.other_answer"),
    sendAnswers: t("quick_input.send_answers"),
    sendAnswersOther: t("quick_input.send_answers_other"),
    multipleAllowed: t("quick_input.multiple_allowed"),
  },

  room: {
    newAgent: t("room.new_agent"),
    newAgentTitle: (cwd: string) => t("room.new_agent_title", { cwd }),
    newAgentInWarpTitle: (cwd: string) => t("room.new_agent_in_warp_title", { cwd }),
    launchTitle: (cwd: string) => t("room.launch_title", { cwd }),
    launchInApp: (agent: string) => t("room.launch_in_app", { agent }),
    launchInWarp: (agent: string) => t("room.launch_in_warp", { agent }),
  },

  launch: {
    button: t("launch.button"),
    buttonTitle: t("launch.button_title"),
    title: t("launch.title"),
    folder: t("launch.folder"),
    folderPlaceholder: t("launch.folder_placeholder"),
    agent: t("launch.agent"),
    model: t("launch.model"),
    modelDefault: t("launch.model_default"),
    effort: t("launch.effort"),
    effortDefault: t("launch.effort_default"),
    mode: t("launch.mode"),
    modeDefault: t("launch.mode_default"),
    modes: {
      plan: t("launch.mode_plan"),
      acceptEdits: t("launch.mode_accept_edits"),
      auto: t("launch.mode_auto"),
      bypassPermissions: t("launch.mode_bypass"),
    } as Record<string, string>,
    where: t("launch.where"),
    inApp: t("launch.in_app"),
    inWarp: t("launch.in_warp"),
    prompt: t("launch.prompt"),
    promptPlaceholder: t("launch.prompt_placeholder"),
    start: t("launch.start"),
    cancel: t("launch.cancel"),
    here: t("launch.here"),
    more: t("launch.more"),
  },

  skill: {
    /** Tooltip of a skill tag. */
    tagTitle: (name: string, source: string, byUser: boolean, byAgent: boolean, count: number) =>
      t("skill.tag_title", { name, source: source.toLowerCase(), who: who(byUser, byAgent) }) +
      (count > 1 ? t("skill.tag_times", { n: count }) : "") +
      `\n${t("skill.tag_click")}`,
    launchedBy: (byUser: boolean, byAgent: boolean) =>
      byUser && byAgent
        ? t("skill.launched_both")
        : byUser
          ? t("skill.launched_you")
          : t("skill.launched_agent"),
    times: (n: number) => tn("skill.times", n),
  },

  filters: {
    label: t("filters.label"),
    model: t("filters.model"),
    skills: t("filters.skills"),
    sessionsShown: (shown: number, total: number) => t("filters.sessions_shown", { shown, total }),
    clear: t("filters.clear"),
    show: t("filters.show"),
    effortTitle: (value: string) => t("filters.effort_title", { value }),
    skillTitle: (source: string, byUser: boolean, byAgent: boolean) =>
      t("filters.skill_title", { source, who: who(byUser, byAgent) }),
  },

  detail: {
    label: (title: string) => t("detail.label", { title }),
    close: t("detail.close"),
    closeEsc: t("detail.close_esc"),
    closeShort: t("detail.close_short"),
    answerInTerminal: t("detail.answer_in_terminal"),
    terminalOnly: t("detail.terminal_only"),
    terminalOnlyCodex: t("detail.terminal_only_codex"),
    terminalOnlyOther: t("detail.terminal_only_other"),
    terminalOnlyWhy: (provider: string) => (provider === "codex" ? copy.detail.terminalOnlyCodex : copy.detail.terminalOnlyOther),
    initialTask: t("detail.initial_task"),
    lastReply: t("detail.last_reply"),
    readAnswer: t("detail.read_answer"),
    finalAnswer: t("detail.final_answer"),
    readFull: t("detail.read_full"),
    skills: t("detail.skills"),
    subagents: t("detail.subagents"),
    recentConversation: t("detail.recent_conversation"),
    fullConversation: t("detail.full_conversation"),
    loadFullHistory: t("detail.load_full_history"),
    openToAnswer: t("detail.open_to_answer"),
    questionInTerminal: t("detail.question_in_terminal"),
    loading: t("detail.loading"),
    noTranscript: t("detail.no_transcript"),
    goToSession: t("detail.go_to_session"),
    terminal: t("detail.terminal"),
    resumeInWarp: t("detail.resume_in_warp"),
    seen: t("detail.seen"),
    unmute: t("detail.unmute"),
    mute: t("detail.mute"),
    unarchive: t("detail.unarchive"),
    archive: t("detail.archive"),
    copy: t("detail.copy"),
    showLess: t("detail.show_less"),
    showAll: t("detail.show_all"),
    tools: (n: number, digest: string) => tn("detail.tools", n, { digest }),
    you: t("detail.you"),
    agent: t("detail.agent"),
    usage: t("detail.usage"),
    contextUsed: (used: string, window: string, pct: number) => t("detail.context_used", { used, window, pct }),
    tokenBreakdown: (input: string, output: string, cacheRead: string, cacheWrite: string) =>
      t("detail.token_breakdown", { input, output, cache_read: cacheRead, cache_write: cacheWrite }),
    estimatedCost: (cost: string) => t("detail.estimated_cost", { cost }),
    partialCost: t("detail.partial_cost"),
    changes: t("detail.changes"),
    showChanges: t("detail.show_changes"),
    changesHint: t("detail.changes_hint"),
    files: (n: number) => tn("detail.files", n),
    noFiles: t("detail.no_files"),
    edits: (n: number) => tn("detail.edits", n),
    written: t("detail.written"),
    commits: (n: number) => tn("detail.commits", n),
    noCommits: t("detail.no_commits"),
    commitStats: (files: number, add: number, del: number) =>
      t("detail.commit_stats", { files: tn("detail.files", files), add, del }),
    diffTitle: (short: string) => t("detail.diff_title", { short }),
  },

  subagent: {
    label: (name: string) => t("subagent.label", { name }),
    back: t("subagent.back"),
    title: t("subagent.title"),
    working: t("subagent.working"),
    finished: t("subagent.finished"),
    since: (ago: string) => t("subagent.since", { ago }),
    finishedAgo: (ago: string) => t("subagent.finished_ago", { ago }),
    task: t("subagent.task"),
    lastReply: t("subagent.last_reply"),
    result: t("subagent.result"),
    activity: t("subagent.activity"),
    mainAgent: t("subagent.main_agent"),
  },

  markdown: {
    image: (alt: string | undefined) => (alt ? t("markdown.image_alt", { alt }) : t("markdown.image")),
  },

  terminal: {
    label: (name: string) => t("terminal.label", { name }),
    exited: t("terminal.exited"),
    hide: t("terminal.hide"),
    hideTitle: t("terminal.hide_title"),
    forget: t("terminal.forget"),
    kill: t("terminal.kill"),
    close: t("terminal.close"),
    terminate: t("terminal.terminate"),
  },

  integration: {
    incomplete: (agent: string) => t("integration.incomplete", { agent }),
    notConnected: (agent: string) => t("integration.not_connected", { agent }),
    /** Wraps two inline `<code>` elements: the settings path and the backup suffix. */
    installNote: {
      beforePath: t("integration.install_before_path"),
      beforeBackup: t("integration.install_before_backup"),
      end: t("integration.install_end"),
    },
    connect: (agent: string) => t("integration.connect", { agent }),
    states: {
      connected: t("integration.state_connected"),
      incomplete: t("integration.state_incomplete"),
      off: t("integration.state_off"),
      missing: t("integration.state_missing"),
    },
    /** Per agent, what to know before connecting it. */
    notes: {
      codex: t("integration.codex_trust"),
      cursor: t("integration.cursor_note"),
      antigravity: t("integration.antigravity_note"),
    } as Record<string, string>,
    bridge: t("integration.bridge"),
    autostart: t("integration.autostart"),
    reinstall: t("integration.reinstall"),
    disconnect: t("integration.disconnect"),
  },

  toasts: {
    approved: t("toasts.approved"),
    denied: t("toasts.denied"),
    questionAnswered: t("toasts.question_answered"),
    autoApproveOn: t("toasts.auto_approve_on"),
    autoApproveOff: t("toasts.auto_approve_off"),
    openedIn: (via: string) => t("toasts.opened_in", { via }),
  },

  pixel: {
    title: t("pixel.title"),
    allQuiet: t("pixel.all_quiet"),
    finishedBubble: t("pixel.finished_bubble"),
    mutedBubble: t("pixel.muted_bubble"),
    canvasLabel: t("pixel.canvas_label"),
    subagentOf: (session: string | null) =>
      session ? t("pixel.subagent_of", { session }) : t("pixel.subagent_of_unknown"),
    empty: t("pixel.empty"),
    cabinetTip: (n: number) => t("pixel.cabinet_tip", { n }),
    squadTip: (n: number) => t("pixel.squad_tip", { n }),
    squad: (n: number) => t("pixel.squad", { n }),
    squadMore: (n: number) => t("pixel.squad_more", { n }),
    lobbySign: t("pixel.lobby_sign"),
    teamLounge: t("pixel.team_lounge"),
    principalLounge: t("pixel.principal_lounge"),
    warRoom: t("pixel.war_room"),
    lobby: t("pixel.lobby"),
    lobbyTitle: t("pixel.lobby_title"),
    toLobbyTip: t("pixel.to_lobby_tip"),
    toWarTip: t("pixel.to_war_tip"),
    menuLabel: (title: string) => t("pixel.menu_label", { title }),
    answer: t("pixel.answer"),
    closed: t("pixel.closed"),
    closedTitle: t("pixel.closed_title"),
    closedEmpty: t("pixel.closed_empty"),
    closedAt: (when: string) => t("pixel.closed_at", { when }),
    writePrompt: t("pixel.write_prompt"),
    promptPlaceholder: t("pixel.prompt_placeholder"),
    warSign: t("pixel.war_sign"),
  },
};
