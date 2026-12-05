use crate::locale;
use crate::ports::{
    AgentLauncher, AgentProvider, Clock, CrewStore, EventStore, FocusOutcome, FocusTarget, GitHistory, HookFacts, HookResponder,
    HookResponse, LaunchOptions, LaunchOutcome, LaunchRequest, LaunchTarget, Notice, Notifier, PortError, PortResult, ProcessProbe,
    QuestionPrompt, RepoResolver, SessionInput, SkillCatalog, TranscriptReader, TranscriptSummary, Usage,
    ViewPublisher, WindowNavigator,
};
use crate::view::{
    self, CommitView, QuestionView, SessionChanges, SessionDetail, SubagentPreview, TouchedFileView, WarRoomView,
};
use awr_domain::{
    Attention, AttentionChange, AutoApprovePolicy, Crew, ProviderKind, SessionContext, SessionEvent, SessionEventKind, SessionId, TerminalHost,
    Timestamp, WarRoom,
};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

/// How much history is rebuilt on startup.
const RESTORE_WINDOW_MS: i64 = 3 * 24 * 60 * 60 * 1000;
/// What the store keeps; anything older is deleted on startup.
const RETENTION_MS: i64 = 14 * 24 * 60 * 60 * 1000;

/// Raw signal from an agent, already detached from the transport.
pub struct IncomingSignal {
    pub provider: String,
    pub received_at: Option<Timestamp>,
    pub host: TerminalHost,
    pub payload: serde_json::Value,
    /// Present if the agent awaits a permission decision or question answer from the app.
    pub reply: Option<Arc<dyn HookResponder>>,
}

/// Everything external the service needs.
/// Everything specific to one kind of agent (Claude Code, Codex…). The rest of the ports are shared.
pub struct AgentPorts {
    pub provider: Arc<dyn AgentProvider>,
    pub transcripts: Arc<dyn TranscriptReader>,
    pub skills: Arc<dyn SkillCatalog>,
}

pub struct Ports {
    pub agents: Vec<AgentPorts>,
    pub resolver: Arc<dyn RepoResolver>,
    pub store: Arc<dyn EventStore>,
    pub crew: Arc<dyn CrewStore>,
    pub clock: Arc<dyn Clock>,
    pub probe: Arc<dyn ProcessProbe>,
    pub notifier: Arc<dyn Notifier>,
    pub publisher: Arc<dyn ViewPublisher>,
    pub navigator: Arc<dyn WindowNavigator>,
    pub launcher: Arc<dyn AgentLauncher>,
    pub input: Arc<dyn SessionInput>,
    pub git: Arc<dyn GitHistory>,
}

pub struct WarRoomService {
    room: Mutex<WarRoom>,
    /// Enrichment derived from the transcript; not domain state and not persisted.
    summaries: Mutex<HashMap<SessionId, TranscriptSummary>>,
    /// Permissions resolvable from the app. Ephemeral: they live as long as the hook connection.
    approvals: Mutex<HashMap<SessionId, PendingApproval>>,
    /// What automatic approval answers by itself (the rest waits for you even with it on).
    auto_policy: Mutex<AutoApprovePolicy>,
    /// Questions answerable through a hook that is currently waiting for the app.
    questions: Mutex<HashMap<SessionId, PendingQuestion>>,
    /// While enabled, permission hooks with a reply channel are approved before they reach the room.
    auto_approve: AtomicBool,
    /// Permissions successfully answered by automatic approval during this app run.
    auto_approved: AtomicU64,
    /// Sessions already notified as possibly stuck (until they show activity again).
    stalled: Mutex<HashSet<SessionId>>,
    /// What hooks said that transcripts don't (model, tokens…), merged into the summaries.
    hook_facts: Mutex<HashMap<SessionId, HookTotals>>,
    /// The named operators who take the sessions. Kept apart from the events (which are pruned).
    /// Lock order: after `room`.
    crew: Mutex<Crew>,
    ports: Ports,
}

#[derive(Clone)]
struct PendingQuestion {
    prompts: Vec<QuestionPrompt>,
    responder: Arc<dyn HookResponder>,
}

/// [`HookFacts`] accumulated per session.
#[derive(Default)]
struct HookTotals {
    model: Option<String>,
    context_tokens: Option<u64>,
    context_window: Option<u64>,
    usage: Usage,
    /// By [`Clock::day`], for "today".
    daily: HashMap<i64, Usage>,
}

impl HookTotals {
    fn add(&mut self, facts: HookFacts, day: i64) {
        self.model = facts.model.or(self.model.take());
        self.context_tokens = facts.context_tokens.or(self.context_tokens);
        self.context_window = facts.context_window.or(self.context_window);
        if let Some(usage) = facts.usage {
            self.usage.add(&usage);
            self.daily.entry(day).or_default().add(&usage);
        }
    }

    /// Fills what the transcript did not say; tokens add up (a transcript and hooks never both count).
    fn overlay(&self, summary: &mut TranscriptSummary, today: i64) {
        summary.model = summary.model.take().or_else(|| self.model.clone());
        summary.context_tokens = summary.context_tokens.or(self.context_tokens);
        summary.context_window = summary.context_window.or(self.context_window);
        summary.usage.add(&self.usage);
        summary.usage_today.add(&self.daily.get(&today).copied().unwrap_or_default());
    }
}

impl WarRoomService {
    pub fn new(ports: Ports) -> Self {
        Self {
            room: Mutex::new(WarRoom::new()),
            summaries: Mutex::default(),
            approvals: Mutex::default(),
            auto_policy: Mutex::default(),
            questions: Mutex::default(),
            auto_approve: AtomicBool::new(false),
            auto_approved: AtomicU64::new(0),
            stalled: Mutex::default(),
            hook_facts: Mutex::default(),
            crew: Mutex::default(),
            ports,
        }
    }

    /// Rebuilds the state from the store without notifying anything. Returns the events applied.
    /// Transcripts are not read here (full scans can take a while): call
    /// [`Self::refresh_all_summaries`] afterwards, off the startup path.
    pub fn restore(&self) -> PortResult<usize> {
        let now = self.ports.clock.now().0;
        self.ports.store.prune(Timestamp(now - RETENTION_MS))?;
        let since = Timestamp(now - RESTORE_WINDOW_MS);
        let events = self.ports.store.load_since(since)?;
        let count = events.len();
        {
            let mut room = self.room();
            for event in events {
                room.apply(event);
            }
            // Sessions whose agent died while the app was closed are closed before the crew is
            // handed out, or each would hire an operator for nothing (the tick would close them anyway).
            for event in room.detect_lost(|pid| self.ports.probe.is_alive(pid), Timestamp(now)) {
                let _ = self.ports.store.append(&event);
                room.apply(event);
            }
        }
        // A crew that cannot be read starts afresh rather than keeping the app from starting.
        *self.crew() = self.ports.crew.load_crew().unwrap_or_default();
        self.sync_crew();
        self.publish();
        Ok(count)
    }

    /// Reads every known session's transcript and republishes. Slow on first run (full scans).
    pub fn refresh_all_summaries(&self) {
        let ids: Vec<SessionId> = self.room().sessions().map(|s| s.id.clone()).collect();
        for id in &ids {
            self.refresh_summary(id);
        }
        self.publish();
    }

    /// The session that has waited for you the longest: permissions and questions first, then
    /// finished turns. Muted and archived sessions don't count.
    pub fn next_waiting(&self) -> Option<SessionId> {
        let room = self.room();
        let summaries = self.summaries();
        room.sessions()
            .filter(|s| s.is_on_watch() && view::effective_attention(s, summaries.get(&s.id)).is_alerting())
            .min_by_key(|s| (std::cmp::Reverse(view::effective_attention(s, summaries.get(&s.id))), s.status_since))
            .map(|s| s.id.clone())
    }

    /// Jumps to [`Self::next_waiting`]. `Ok(None)` when nothing is waiting.
    pub fn focus_next(&self) -> PortResult<Option<(SessionId, FocusOutcome)>> {
        let Some(id) = self.next_waiting() else { return Ok(None) };
        let outcome = self.focus(id.clone())?;
        Ok(Some((id, outcome)))
    }

    /// What the session changed: files it edited (transcript) and commits in its worktree since it
    /// started (git). On demand: both are relatively expensive.
    pub fn session_changes(&self, id: SessionId) -> PortResult<SessionChanges> {
        let (transcript, worktree, since, until) = {
            let room = self.room();
            let s = known(&room, &id)?;
            let until = (!s.is_alive()).then_some(s.last_activity_at.0);
            (
                s.transcript_path.clone().map(|p| (s.provider, p)),
                s.workspace.worktree_path.clone(),
                s.started_at.0,
                until,
            )
        };
        let prefix = format!("{}/", worktree.trim_end_matches('/'));
        let mut files: Vec<TouchedFileView> = transcript
            .and_then(|(provider, path)| Some(self.agent(provider)?.transcripts.touched_files(&path)))
            .unwrap_or_default()
            .into_iter()
            .map(|f| TouchedFileView {
                path: f.path.strip_prefix(&prefix).map(str::to_owned).unwrap_or(f.path),
                edits: f.edits,
                written: f.written,
            })
            .collect();
        files.sort_by(|a, b| b.edits.cmp(&a.edits).then_with(|| a.path.cmp(&b.path)));
        // A minute of slack: the session may be registered slightly after its first commit.
        let commits = self
            .ports
            .git
            .commits(&worktree, since - 60_000, until)?
            .into_iter()
            .map(|c| CommitView {
                short: c.hash.chars().take(8).collect(),
                hash: c.hash,
                subject: c.subject,
                author: c.author,
                at: c.at,
                files_changed: c.files_changed,
                insertions: c.insertions,
                deletions: c.deletions,
            })
            .collect();
        Ok(SessionChanges { worktree, files, commits })
    }

    /// `git show` of one commit in the session's worktree.
    pub fn commit_diff(&self, id: SessionId, hash: &str) -> PortResult<String> {
        if hash.len() < 7 || hash.len() > 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(PortError::Failed(locale::invalid_commit().into()));
        }
        let worktree = known(&self.room(), &id)?.workspace.worktree_path.clone();
        self.ports.git.show(&worktree, hash)
    }

    pub fn ingest(&self, signal: IncomingSignal) -> PortResult<()> {
        let agent = self
            .ports
            .agents
            .iter()
            .find(|a| a.provider.wire_name() == signal.provider)
            .ok_or_else(|| PortError::Failed(format!("unknown provider: {}", signal.provider)))?;
        let provider = &agent.provider;
        let Some(translated) = provider.translate(&signal.payload)? else {
            return Ok(());
        };

        let at = signal.received_at.unwrap_or_else(|| self.ports.clock.now());
        if !translated.facts.is_empty() {
            let day = self.ports.clock.day(at);
            self.hook_facts.lock().unwrap().entry(translated.session.clone()).or_default().add(translated.facts, day);
        }
        let Some(kind) = translated.kind else {
            // Facts only: refresh what is shown if the session is already known.
            if self.room().get(&translated.session).is_some() && self.refresh_summary(&translated.session) {
                self.publish();
            }
            return Ok(());
        };

        if let Some(reply) = signal.reply {
            match &kind {
                SessionEventKind::AwaitingYou { reason: awr_domain::WaitReason::Permission, tool, detail } => {
                    let pending = PendingApproval {
                        responder: reply.clone(),
                        tool: tool.clone(),
                        detail: detail.clone(),
                        input: translated.permission_input.clone().or_else(|| detail.clone()),
                    };
                    // Recheck while holding the approvals lock: enabling the mode drains this same map, so
                    // an arriving permission cannot slip between the toggle and the drain.
                    let automatic = {
                        let mut approvals = self.approvals();
                        if self.auto_approve.load(Ordering::SeqCst) && self.answers_itself(&pending) {
                            true
                        } else {
                            approvals.insert(translated.session.clone(), pending);
                            false
                        }
                    };
                    if automatic {
                        // PermissionRequest follows PreToolUse, which already left the session working.
                        // Do not persist a synthetic "needs you" state that nobody needs to answer.
                        if reply.respond(HookResponse::Allow) {
                            self.auto_approved.fetch_add(1, Ordering::SeqCst);
                            self.publish();
                        }
                        return Ok(());
                    }
                }
                SessionEventKind::AwaitingYou { reason: awr_domain::WaitReason::Question, .. } => {
                    if let Some(prompts) = translated.question.clone().filter(|prompts| !prompts.is_empty()) {
                        self.questions()
                            .insert(translated.session.clone(), PendingQuestion { prompts, responder: reply });
                    }
                }
                _ => {}
            }
        }

        let workspace = self.ports.resolver.resolve(&translated.cwd);
        let worktree = workspace.worktree_path.clone();
        self.commit(SessionEvent {
            session: translated.session.clone(),
            at,
            context: Some(SessionContext {
                provider: provider.kind(),
                workspace,
                host: signal.host,
                transcript_path: translated.transcript_path,
                cwd: Some(translated.cwd.clone()).filter(|c| !c.is_empty()),
            }),
            kind,
        })?;

        for kind in translated.extra {
            let kind = match kind {
                SessionEventKind::SkillInvoked { name, by, .. } => {
                    let source = agent.skills.classify(&name, &translated.cwd, &worktree);
                    SessionEventKind::SkillInvoked { name, by, source }
                }
                other => other,
            };
            self.commit(SessionEvent { session: translated.session.clone(), at, context: None, kind })?;
        }
        Ok(())
    }

    pub fn mark_seen(&self, id: SessionId) -> PortResult<()> {
        let finished = self
            .room()
            .get(&id)
            .is_some_and(|s| view::effective_attention(s, self.summaries().get(&id)) == Attention::Finished);
        if finished { self.intent(id, SessionEventKind::Seen) } else { Ok(()) }
    }

    /// Marks every finished session as reviewed.
    pub fn mark_all_seen(&self) -> PortResult<()> {
        let finished: Vec<SessionId> = self
            .room()
            .sessions()
            .filter(|s| view::effective_attention(s, self.summaries().get(&s.id)) == Attention::Finished)
            .map(|s| s.id.clone())
            .collect();
        for id in finished {
            self.mark_seen(id)?;
        }
        Ok(())
    }

    pub fn archive(&self, id: SessionId) -> PortResult<()> {
        self.intent(id, SessionEventKind::Archived)
    }

    pub fn unarchive(&self, id: SessionId) -> PortResult<()> {
        self.intent(id, SessionEventKind::Unarchived)
    }

    pub fn mute(&self, id: SessionId) -> PortResult<()> {
        self.intent(id, SessionEventKind::Muted)
    }

    pub fn unmute(&self, id: SessionId) -> PortResult<()> {
        self.intent(id, SessionEventKind::Unmuted)
    }

    /// Approves the pending permission as if you had pressed "Yes" in the terminal.
    pub fn approve(&self, id: SessionId) -> PortResult<()> {
        self.decide(id, HookResponse::Allow)
    }

    pub fn deny(&self, id: SessionId, message: Option<String>) -> PortResult<()> {
        self.decide(id, HookResponse::Deny { message })
    }

    pub fn auto_approve_enabled(&self) -> bool {
        self.auto_approve.load(Ordering::SeqCst)
    }

    /// Enables or disables automatic approval. Enabling also answers the permissions already
    /// waiting that the policy covers.
    pub fn set_auto_approve(&self, enabled: bool) -> bool {
        self.auto_approve.store(enabled, Ordering::SeqCst);
        if enabled {
            self.answer_covered();
        }
        enabled
    }

    pub fn auto_approve_policy(&self) -> AutoApprovePolicy {
        self.auto_policy.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// Which permissions automatic approval answers by itself. With it on, those now covered and
    /// already waiting are answered.
    pub fn set_auto_approve_policy(&self, policy: AutoApprovePolicy) -> AutoApprovePolicy {
        *self.auto_policy.lock().unwrap_or_else(|p| p.into_inner()) = policy.clone();
        if self.auto_approve.load(Ordering::SeqCst) {
            self.answer_covered();
        }
        policy
    }

    fn answers_itself(&self, pending: &PendingApproval) -> bool {
        self.auto_policy.lock().unwrap_or_else(|p| p.into_inner()).allows(pending.tool.as_deref(), pending.input.as_deref())
    }

    /// Allows every waiting permission the policy covers; the rest keep waiting for you.
    fn answer_covered(&self) {
        let covered: Vec<_> = {
            let mut approvals = self.approvals();
            let ids: Vec<SessionId> =
                approvals.iter().filter(|(_, pending)| self.answers_itself(pending)).map(|(id, _)| id.clone()).collect();
            ids.into_iter().filter_map(|id| approvals.remove(&id)).collect()
        };
        for pending in covered {
            if pending.responder.respond(HookResponse::Allow) {
                self.auto_approved.fetch_add(1, Ordering::SeqCst);
            }
        }
        self.publish();
    }

    fn decide(&self, id: SessionId, response: HookResponse) -> PortResult<()> {
        let responder =
            self.approvals().remove(&id).ok_or_else(|| PortError::Failed(locale::no_pending_permission().into()))?.responder;
        let delivered = responder.respond(response);
        self.publish();
        if delivered { Ok(()) } else { Err(PortError::Failed(locale::already_answered_in_terminal().into())) }
    }

    /// Answers the exact questions carried by a waiting Claude `AskUserQuestion` hook.
    pub fn answer_question(&self, id: SessionId, answers: BTreeMap<String, String>) -> PortResult<()> {
        let pending = {
            let mut questions = self.questions();
            let pending = questions.get(&id).ok_or_else(|| PortError::Failed(locale::no_pending_question().into()))?;
            let complete = pending
                .prompts
                .iter()
                .all(|prompt| answers.get(&prompt.question).is_some_and(|answer| !answer.trim().is_empty()));
            if !complete {
                return Err(PortError::Failed(locale::incomplete_question_answer().into()));
            }
            questions.remove(&id).expect("question checked above")
        };
        let delivered = pending.responder.respond(HookResponse::Answer { answers });
        self.publish();
        if delivered { Ok(()) } else { Err(PortError::Failed(locale::question_already_answered().into())) }
    }

    /// Preview: the session card and its last `limit` conversation entries.
    pub fn session_detail(&self, id: SessionId, limit: usize) -> PortResult<SessionDetail> {
        let (session, transcript) = {
            let room = self.room();
            let session = known(&room, &id)?;
            let open = self.approvals().get(&id).and_then(PendingApproval::open);
            let mut view = view::session_view(session, self.summaries().get(&id), open.as_ref(), self.ports.clock.now());
            self.enrich_question(&id, &mut view);
            view.shared_files = view::shared_files(&room, &self.summaries()).remove(&id).unwrap_or_default();
            view.operator = self.crew().operator_of(&id).map(view::OperatorView::from);
            (view, session.transcript_path.clone().map(|p| (session.provider, p)))
        };
        let timeline = transcript
            .and_then(|(provider, path)| Some(self.agent(provider)?.transcripts.recent(&path, limit)))
            .unwrap_or_default()
            .into_iter()
            .map(Into::into)
            .collect();
        Ok(SessionDetail { session, timeline })
    }

    /// Preview of one of the session's subagents.
    pub fn subagent_detail(&self, id: SessionId, agent_id: &str, limit: usize) -> PortResult<SubagentPreview> {
        let (agent, transcript) = {
            let room = self.room();
            let session = known(&room, &id)?;
            let open = self.approvals().get(&id).and_then(PendingApproval::open);
            let view = view::session_view(session, self.summaries().get(&id), open.as_ref(), self.ports.clock.now());
            let agent = view
                .subagents
                .into_iter()
                .find(|a| a.id == agent_id)
                .ok_or_else(|| PortError::Failed(locale::unknown_subagent(agent_id)))?;
            (agent, session.transcript_path.clone().map(|p| (session.provider, p)))
        };
        let transcript = transcript
            .and_then(|(provider, path)| self.agent(provider)?.transcripts.subagent(&path, agent_id, limit))
            .unwrap_or_default();
        Ok(SubagentPreview {
            session_id: id.0,
            agent,
            first_prompt: transcript.first_prompt,
            last_reply: transcript.last_reply,
            timeline: transcript.timeline.into_iter().map(Into::into).collect(),
        })
    }

    /// The agents this app watches, in the order they were wired.
    pub fn providers(&self) -> Vec<ProviderKind> {
        self.ports.agents.iter().map(|a| a.provider.kind()).collect()
    }

    fn agent(&self, provider: ProviderKind) -> Option<&AgentPorts> {
        self.ports.agents.iter().find(|a| a.provider.kind() == provider)
    }

    /// Opens a new agent in a folder (usually a room's worktree).
    pub fn launch(
        &self,
        provider: ProviderKind,
        cwd: String,
        target: LaunchTarget,
        options: LaunchOptions,
    ) -> PortResult<LaunchOutcome> {
        let label = folder_name(&cwd);
        self.ports.launcher.launch(&LaunchRequest { provider, cwd, resume: None, target, label, options })
    }

    /// Resumes a closed session (`claude --resume`, `codex resume`) in its original folder.
    pub fn resume(&self, id: SessionId, target: LaunchTarget, options: LaunchOptions) -> PortResult<LaunchOutcome> {
        let request = {
            let room = self.room();
            let session = known(&room, &id)?;
            if session.is_alive() {
                return Err(PortError::Failed(locale::session_still_open().into()));
            }
            let label = self
                .summaries()
                .get(&id)
                .and_then(|s| s.title.clone())
                .unwrap_or_else(|| folder_name(&session.workspace.worktree_path));
            LaunchRequest {
                provider: session.provider,
                cwd: session.launch_dir().to_owned(),
                resume: Some(id.clone()),
                target,
                label,
                // Its model and effort, so it goes on as it was; a first prompt makes no sense here.
                options: LaunchOptions { prompt: None, ..options },
            }
        };
        self.ports.launcher.launch(&request)
    }

    /// The next prompt the agent suggests, when its screen can be read and it waits for you.
    pub fn prompt_suggestion(&self, id: SessionId) -> PortResult<Option<String>> {
        let host = {
            let room = self.room();
            let session = known(&room, &id)?;
            let waits = matches!(session.status, awr_domain::SessionStatus::AwaitingInput);
            if !session.is_alive() || !waits || session.provider != ProviderKind::Claude {
                return Ok(None);
            }
            session.host.clone()
        };
        Ok(self.ports.input.suggestion(&host))
    }

    /// Types a message into the session and sends it (Enter).
    pub fn send_input(&self, id: SessionId, text: &str) -> PortResult<()> {
        let host = {
            let room = self.room();
            let session = known(&room, &id)?;
            if !session.is_alive() {
                return Err(PortError::Failed(locale::session_closed().into()));
            }
            session.host.clone()
        };
        self.ports.input.send(&host, text)
    }

    /// Jumps to the session's window (and pane). Going to a finished session counts as reviewing it.
    pub fn focus(&self, id: SessionId) -> PortResult<FocusOutcome> {
        let (target, finished) = {
            let room = self.room();
            let session = known(&room, &id)?;
            if !session.is_alive() {
                return Ok(FocusOutcome::Unreachable { reason: locale::session_closed().into() });
            }
            let mut hints = vec![];
            if let Some(title) = self.summaries().get(&id).and_then(|s| s.title.clone()) {
                hints.push(title);
            }
            hints.push(folder_name(&session.workspace.worktree_path));
            hints.push(session.workspace.repo_name.clone());
            let target = FocusTarget { host: session.host.clone(), caption_hints: hints };
            (target, view::effective_attention(session, self.summaries().get(&id)) == Attention::Finished)
        };

        let outcome = self.ports.navigator.focus(&target)?;
        if finished && matches!(outcome, FocusOutcome::Focused { .. }) {
            self.mark_seen(id)?;
        }
        Ok(outcome)
    }

    /// Periodic maintenance: closes sessions whose process died and refreshes the transcripts of
    /// the running ones.
    pub fn tick(&self) -> PortResult<()> {
        let now = self.ports.clock.now();
        let (lost, active) = {
            let room = self.room();
            let lost = room.detect_lost(|pid| self.ports.probe.is_alive(pid), now);
            let active: Vec<SessionId> = room.sessions().filter(|s| s.is_alive()).map(|s| s.id.clone()).collect();
            (lost, active)
        };
        for event in lost {
            self.commit(event)?;
        }
        // Permissions answered in the terminal: Claude killed the hook and the connection closed.
        let mut changed = {
            let mut approvals = self.approvals();
            let before = approvals.len();
            approvals.retain(|_, pending| pending.responder.is_open());
            approvals.len() != before
        };
        changed |= {
            let mut questions = self.questions();
            let before = questions.len();
            questions.retain(|_, pending| pending.responder.is_open());
            questions.len() != before
        };
        for id in &active {
            let from = self.room().get(id).map(|s| view::effective_attention(s, self.summaries().get(id)));
            changed |= self.refresh_summary(id);
            let change = self.room().get(id).map(|s| AttentionChange {
                session: id.clone(),
                from,
                to: view::effective_attention(s, self.summaries().get(id)),
                on_watch: s.is_on_watch(),
            });
            if let Some(change) = change.filter(|c| c.deserves_notice())
                && let Some(notice) = self.notice_for(&change)
            {
                self.ports.notifier.notify(&notice);
            }
        }
        changed |= self.check_stalled(now);
        if changed {
            self.publish();
        }
        Ok(())
    }

    /// Notifies once when a working session goes silent for too long, and forgets it when it moves
    /// again. Returns whether the set of stuck sessions changed (the view must be republished).
    fn check_stalled(&self, now: Timestamp) -> bool {
        let stuck: Vec<(SessionId, i64, bool)> = self
            .room()
            .sessions()
            .filter_map(|s| view::stalled_since(s, now).map(|since| (s.id.clone(), since, s.is_on_watch())))
            .collect();
        let stuck_ids: HashSet<SessionId> = stuck.iter().map(|(id, ..)| id.clone()).collect();
        let fresh: Vec<(SessionId, i64, bool)> = {
            let mut known = self.stalled.lock().unwrap_or_else(|p| p.into_inner());
            let before = known.len();
            known.retain(|id| stuck_ids.contains(id));
            let fresh: Vec<_> = stuck.into_iter().filter(|(id, ..)| known.insert(id.clone())).collect();
            if fresh.is_empty() && known.len() == before {
                return false;
            }
            fresh
        };
        for (id, since, on_watch) in fresh {
            if on_watch && let Some(notice) = self.stalled_notice(&id, now.0 - since) {
                self.ports.notifier.notify(&notice);
            }
        }
        true
    }

    fn stalled_notice(&self, id: &SessionId, silent_ms: i64) -> Option<Notice> {
        let room = self.room();
        let session = room.get(id)?;
        let doing = self.summaries().get(id).and_then(|s| s.last_action.clone());
        Some(Notice {
            session: id.clone(),
            attention: Attention::Working,
            title: locale::stalled_title(&place_of(session)),
            body: locale::stalled_body(silent_ms / 60_000, doing.as_deref()),
            approvable: false,
            provider: session.provider,
            repo_id: session.workspace.repo.0.clone(),
            repo_name: session.workspace.repo_name.clone(),
            stalled: true,
        })
    }

    pub fn view(&self) -> WarRoomView {
        let approvable: HashMap<SessionId, view::OpenPermission> =
            self.approvals().iter().filter_map(|(id, pending)| Some((id.clone(), pending.open()?))).collect();
        let mut view = view::project(&self.room(), &self.summaries(), &approvable, self.ports.clock.now());
        let crew = self.crew().clone();
        for room in &mut view.rooms {
            for session in &mut room.sessions {
                let id = SessionId(session.id.clone());
                self.enrich_question(&id, session);
                session.operator = crew.operator_of(&id).map(view::OperatorView::from);
            }
        }
        view.auto_approved = self.auto_approved.load(Ordering::SeqCst);
        let mut members: Vec<&awr_domain::Operator> = crew.operators.iter().collect();
        members.sort_by_key(|o| (o.session.is_none(), std::cmp::Reverse(o.xp), o.id));
        view.crew = members.into_iter().map(view::CrewMemberView::from).collect();
        view
    }

    /// Brings the crew in line with the room and saves it when it changed.
    fn sync_crew(&self) {
        let now = self.ports.clock.now();
        let changed = {
            let room = self.room();
            let mut crew = self.crew();
            crew.sync(room.sessions(), now).then(|| crew.clone())
        };
        // Losing a save costs a little experience, never the session.
        if let Some(crew) = changed {
            let _ = self.ports.crew.save_crew(&crew);
        }
    }

    fn enrich_question(&self, id: &SessionId, session: &mut view::SessionView) {
        let questions = self.questions();
        let Some(pending) = questions.get(id) else { return };
        session.can_answer_question = pending.responder.is_open();
        session.questions = pending.prompts.iter().map(QuestionView::from).collect();
    }

    fn intent(&self, id: SessionId, kind: SessionEventKind) -> PortResult<()> {
        let at = self.ports.clock.now();
        self.commit(SessionEvent { session: id, at, context: None, kind })
    }

    fn commit(&self, event: SessionEvent) -> PortResult<()> {
        let persisted = event.clone();
        let id = event.session.clone();
        let from_agent = event.context.is_some();
        // The pending interaction is over once the turn moves past it. Other signals (a parallel tool,
        // a subagent) can arrive while the dialog still waits; answering it in the terminal kills the
        // hook, which the closed connection tells (`is_open`).
        let resolved = matches!(
            event.kind,
            SessionEventKind::PromptSubmitted
                | SessionEventKind::TurnEnded
                | SessionEventKind::Interrupted
                | SessionEventKind::IdlePrompt
                | SessionEventKind::Ended { .. }
        );
        if from_agent && resolved {
            self.approvals().remove(&id);
            self.questions().remove(&id);
        }
        let mut change = {
            let mut room = self.room();
            let from = room.get(&id).map(|s| view::effective_attention(s, self.summaries().get(&id)));
            let Some(mut change) = room.apply(event) else {
                return Ok(());
            };
            change.from = from;
            change
        };

        // In-memory state wins even if persisting fails: the UI must not lie.
        let stored = self.ports.store.append(&persisted);
        self.sync_crew();
        if from_agent {
            self.refresh_summary(&id);
        }
        if let Some(session) = self.room().get(&id) {
            change.to = view::effective_attention(session, self.summaries().get(&id));
        }
        self.publish();
        if change.deserves_notice()
            && let Some(notice) = self.notice_for(&change)
        {
            self.ports.notifier.notify(&notice);
        }
        stored
    }

    /// Rereads a session's transcript and merges what its hooks said. Returns whether anything
    /// visible changed.
    fn refresh_summary(&self, id: &SessionId) -> bool {
        let Some((provider, path, subagents)) = self
            .room()
            .get(id)
            .map(|s| (s.provider, s.transcript_path.clone(), s.subagents.keys().cloned().collect::<Vec<_>>()))
        else {
            return false;
        };
        let read = path.and_then(|path| self.agent(provider)?.transcripts.read(&path, &subagents));
        let today = self.ports.clock.day(self.ports.clock.now());
        let summary = {
            let facts = self.hook_facts.lock().unwrap();
            match (read, facts.get(id)) {
                (None, None) => return false,
                (read, facts) => {
                    let mut summary = read.unwrap_or_default();
                    if let Some(facts) = facts {
                        facts.overlay(&mut summary, today);
                    }
                    summary
                }
            }
        };
        self.summaries().insert(id.clone(), summary.clone()) != Some(summary)
    }

    fn publish(&self) {
        let view = self.view();
        self.ports.publisher.publish(&view);
    }

    fn notice_for(&self, change: &AttentionChange) -> Option<Notice> {
        let room = self.room();
        let session = room.get(&change.session)?;
        let place = match self.crew().operator_of(&change.session) {
            Some(operator) => format!("{} · {}", operator.name, place_of(session)),
            None => place_of(session),
        };
        let summary = self.summaries().get(&change.session).cloned().unwrap_or_default();
        let (title, fallback) = match change.to {
            Attention::NeedsYou => (locale::needs_you_title(&place), locale::needs_you_fallback_body()),
            Attention::Finished => (locale::finished_title(&place), locale::finished_fallback_body()),
            _ => return None,
        };
        let body =
            summary.title.or(summary.last_reply.map(|r| truncate(&r, 140))).unwrap_or_else(|| fallback.to_string());
        let approvable = change.to == Attention::NeedsYou && self.approvals().contains_key(&change.session);
        Some(Notice {
            session: change.session.clone(),
            attention: change.to,
            title,
            body,
            approvable,
            provider: session.provider,
            repo_id: session.workspace.repo.0.clone(),
            repo_name: session.workspace.repo_name.clone(),
            stalled: false,
        })
    }

    fn crew(&self) -> MutexGuard<'_, Crew> {
        self.crew.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn room(&self) -> MutexGuard<'_, WarRoom> {
        self.room.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn approvals(&self) -> MutexGuard<'_, HashMap<SessionId, PendingApproval>> {
        self.approvals.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn questions(&self) -> MutexGuard<'_, HashMap<SessionId, PendingQuestion>> {
        self.questions.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn summaries(&self) -> MutexGuard<'_, HashMap<SessionId, TranscriptSummary>> {
        self.summaries.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn folder_name(path: &str) -> String {
    path.rsplit('/').find(|p| !p.is_empty()).unwrap_or(path).to_string()
}

/// "repo · branch", how notices name a session.
/// A permission waiting for an answer: how to reply, and what it asks (for automatic approval).
struct PendingApproval {
    responder: Arc<dyn HookResponder>,
    tool: Option<String>,
    /// What it asks, clipped for display.
    detail: Option<String>,
    /// The whole command or input when the hook gave it, else the clipped detail.
    input: Option<String>,
}

impl PendingApproval {
    fn open(&self) -> Option<view::OpenPermission> {
        self.responder.is_open().then(|| view::OpenPermission { tool: self.tool.clone(), detail: self.detail.clone() })
    }
}

fn place_of(session: &awr_domain::Session) -> String {
    match &session.workspace.branch {
        Some(branch) => format!("{} · {branch}", session.workspace.repo_name),
        None => session.workspace.repo_name.clone(),
    }
}

/// The session, or the error the UI shows for an unknown one.
fn known<'a>(room: &'a WarRoom, id: &SessionId) -> PortResult<&'a awr_domain::Session> {
    room.get(id).ok_or_else(|| PortError::Failed(locale::unknown_session(id)))
}

fn truncate(text: &str, max: usize) -> String {
    let max = max.max(1);
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= max { text } else { format!("{}…", text.chars().take(max - 1).collect::<String>()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ports::Translated;
    use crate::view::AttentionView;
    use awr_domain::{ProviderKind, RepoId, WaitReason, Workspace};
    use std::sync::atomic::{AtomicI64, Ordering};

    struct FakeProvider;
    impl AgentProvider for FakeProvider {
        fn kind(&self) -> ProviderKind {
            ProviderKind::Claude
        }
        fn wire_name(&self) -> &'static str {
            "fake"
        }
        fn translate(&self, payload: &serde_json::Value) -> PortResult<Option<Translated>> {
            if payload["e"] == "tokens" {
                // Like Cursor's `afterAgentResponse`: no state, only model and tokens.
                return Ok(Some(Translated {
                    session: SessionId(payload["s"].as_str().unwrap().into()),
                    cwd: "/code/app".into(),
                    transcript_path: None,
                    kind: None,
                    extra: vec![],
                    facts: HookFacts {
                        model: Some("gpt-x".into()),
                        usage: Some(Usage {
                            input_tokens: 100,
                            output_tokens: 10,
                            unpriced_messages: 1,
                            ..Usage::default()
                        }),
                        ..HookFacts::default()
                    },
                    question: None,
                    permission_input: None,
                }));
            }
            let event = payload["e"].as_str().unwrap();
            let kind = match event {
                "prompt" => SessionEventKind::PromptSubmitted,
                "stop" => SessionEventKind::TurnEnded,
                "ask" => SessionEventKind::AwaitingYou { reason: WaitReason::Permission, tool: None, detail: None },
                "ask_read" => SessionEventKind::AwaitingYou {
                    reason: WaitReason::Permission,
                    tool: Some("Read".into()),
                    detail: Some("README.md".into()),
                },
                "ask_push" => SessionEventKind::AwaitingYou {
                    reason: WaitReason::Permission,
                    tool: Some("Bash".into()),
                    detail: Some("git push origin main".into()),
                },
                "question" => SessionEventKind::AwaitingYou {
                    reason: WaitReason::Question,
                    tool: Some("AskUserQuestion".into()),
                    detail: Some("Which database?".into()),
                },
                "slash" => SessionEventKind::PromptSubmitted,
                "read_done" => SessionEventKind::ToolFinished { tool: "Read".into(), failed: false },
                "sub_tool" => SessionEventKind::SubagentTool { id: "s1".into(), tool: "Grep".into() },
                "end" => SessionEventKind::Ended { reason: awr_domain::EndReason::Exited("exit".into()) },
                _ => return Ok(None),
            };
            let extra = if payload["e"] == "slash" {
                vec![SessionEventKind::SkillInvoked {
                    name: "close-task".into(),
                    by: awr_domain::SkillInvoker::User,
                    source: awr_domain::SkillSource::Builtin,
                }]
            } else {
                vec![]
            };
            Ok(Some(Translated {
                session: SessionId(payload["s"].as_str().unwrap().into()),
                cwd: "/code/app".into(),
                transcript_path: Some("/t.jsonl".into()),
                kind: Some(kind),
                extra,
                facts: HookFacts::default(),
                question: (event == "question").then(|| {
                    vec![QuestionPrompt {
                        question: "Which database?".into(),
                        header: Some("Database".into()),
                        options: vec![crate::ports::QuestionOption {
                            label: "SQLite".into(),
                            description: Some("Local file".into()),
                        }],
                        multi_select: false,
                    }]
                }),
                permission_input: None,
            }))
        }
    }

    struct FixedResolver;
    impl RepoResolver for FixedResolver {
        fn resolve(&self, cwd: &str) -> Workspace {
            Workspace {
                repo: RepoId(format!("{cwd}/.git")),
                repo_name: "app".into(),
                worktree_path: cwd.into(),
                branch: Some("main".into()),
                is_linked_worktree: false,
            }
        }
    }

    #[derive(Default)]
    struct MemoryStore(Mutex<Vec<SessionEvent>>, Mutex<Crew>);
    impl CrewStore for MemoryStore {
        fn load_crew(&self) -> PortResult<Crew> {
            Ok(self.1.lock().unwrap().clone())
        }
        fn save_crew(&self, crew: &Crew) -> PortResult<()> {
            *self.1.lock().unwrap() = crew.clone();
            Ok(())
        }
    }
    impl EventStore for MemoryStore {
        fn append(&self, event: &SessionEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(event.clone());
            Ok(())
        }
        fn load_since(&self, since: Timestamp) -> PortResult<Vec<SessionEvent>> {
            Ok(self.0.lock().unwrap().iter().filter(|e| e.at >= since).cloned().collect())
        }
        fn prune(&self, before: Timestamp) -> PortResult<usize> {
            let mut events = self.0.lock().unwrap();
            let len = events.len();
            events.retain(|e| e.at >= before);
            Ok(len - events.len())
        }
    }

    struct TickClock(AtomicI64);
    impl Clock for TickClock {
        fn now(&self) -> Timestamp {
            Timestamp(self.0.fetch_add(1, Ordering::SeqCst))
        }
    }

    struct Probe(bool);
    impl ProcessProbe for Probe {
        fn is_alive(&self, _: u32) -> bool {
            self.0
        }
    }

    struct FakeTranscripts(Mutex<TranscriptSummary>);
    impl TranscriptReader for FakeTranscripts {
        fn touched_files(&self, _: &str) -> Vec<crate::ports::TouchedFile> {
            vec![
                crate::ports::TouchedFile { path: "/code/app/src/a.rs".into(), edits: 1, written: false },
                crate::ports::TouchedFile { path: "/code/app/src/b.rs".into(), edits: 3, written: true },
                crate::ports::TouchedFile { path: "/elsewhere/c.md".into(), edits: 1, written: false },
            ]
        }
        fn read(&self, _: &str, _: &[String]) -> Option<TranscriptSummary> {
            Some(self.0.lock().unwrap().clone())
        }
        fn recent(&self, path: &str, limit: usize) -> Vec<crate::ports::TimelineItem> {
            use crate::ports::{TimelineItem, TimelineKind};
            let all = vec![
                TimelineItem {
                    kind: TimelineKind::Prompt,
                    text: format!("prompt from {path}"),
                    at: Some(1),
                    model: None,
                    effort: None,
                },
                TimelineItem {
                    kind: TimelineKind::Reply,
                    text: "**done**".into(),
                    at: Some(2),
                    model: Some("claude-opus-5-5".into()),
                    effort: Some("high".into()),
                },
            ];
            all.into_iter().rev().take(limit).rev().collect()
        }
        fn subagent(&self, _: &str, agent_id: &str, _: usize) -> Option<crate::ports::AgentTranscript> {
            Some(crate::ports::AgentTranscript {
                first_prompt: Some(format!("task for {agent_id}")),
                last_reply: Some("ready".into()),
                timeline: vec![],
            })
        }
    }

    #[derive(Default)]
    struct Recorder {
        notices: Mutex<Vec<Notice>>,
        views: Mutex<Vec<WarRoomView>>,
        focused: Mutex<Vec<FocusTarget>>,
        launched: Mutex<Vec<LaunchRequest>>,
        typed: Mutex<Vec<(Option<u32>, String)>>,
    }
    impl Notifier for Recorder {
        fn notify(&self, notice: &Notice) {
            self.notices.lock().unwrap().push(notice.clone());
        }
    }
    impl ViewPublisher for Recorder {
        fn publish(&self, view: &WarRoomView) {
            self.views.lock().unwrap().push(view.clone());
        }
    }
    impl WindowNavigator for Recorder {
        fn focus(&self, target: &FocusTarget) -> PortResult<FocusOutcome> {
            self.focused.lock().unwrap().push(target.clone());
            Ok(FocusOutcome::Focused { via: "test".into() })
        }
    }

    impl AgentLauncher for Recorder {
        fn launch(&self, request: &LaunchRequest) -> PortResult<LaunchOutcome> {
            self.launched.lock().unwrap().push(request.clone());
            Ok(LaunchOutcome::AppTerminal { pty_id: "p1".into() })
        }
    }
    impl SessionInput for Recorder {
        fn send(&self, host: &TerminalHost, text: &str) -> PortResult<()> {
            self.typed.lock().unwrap().push((host.agent_pid, text.to_owned()));
            Ok(())
        }
    }

    /// Every skill is a repo skill in the tests.
    struct RepoSkills;
    impl SkillCatalog for RepoSkills {
        fn classify(&self, _: &str, _: &str, _: &str) -> awr_domain::SkillSource {
            awr_domain::SkillSource::Project
        }
    }

    /// Records the window it was asked for; returns one commit.
    #[derive(Default)]
    struct FakeGit(Mutex<Vec<(String, i64, Option<i64>)>>);
    impl GitHistory for FakeGit {
        fn commits(&self, worktree: &str, since: i64, until: Option<i64>) -> PortResult<Vec<crate::ports::CommitInfo>> {
            self.0.lock().unwrap().push((worktree.into(), since, until));
            Ok(vec![crate::ports::CommitInfo {
                hash: "0123456789abcdef".into(),
                subject: "fix login".into(),
                author: "me".into(),
                at: 5,
                files_changed: 2,
                insertions: 10,
                deletions: 1,
            }])
        }
        fn show(&self, _: &str, hash: &str) -> PortResult<String> {
            Ok(format!("commit {hash}"))
        }
    }

    struct Harness {
        svc: WarRoomService,
        clock: Arc<TickClock>,
        git: Arc<FakeGit>,
        store: Arc<MemoryStore>,
        rec: Arc<Recorder>,
        transcript: Arc<FakeTranscripts>,
    }

    fn harness_with(store: Arc<MemoryStore>, alive: bool) -> Harness {
        let rec = Arc::new(Recorder::default());
        let transcript = Arc::new(FakeTranscripts(Mutex::default()));
        let clock = Arc::new(TickClock(AtomicI64::new(1_000_000_000_000)));
        let git = Arc::new(FakeGit::default());
        let svc = WarRoomService::new(Ports {
            agents: vec![AgentPorts {
                provider: Arc::new(FakeProvider),
                transcripts: transcript.clone(),
                skills: Arc::new(RepoSkills),
            }],
            resolver: Arc::new(FixedResolver),
            store: store.clone(),
            crew: store.clone(),
            clock: clock.clone(),
            probe: Arc::new(Probe(alive)),
            notifier: rec.clone(),
            publisher: rec.clone(),
            navigator: rec.clone(),
            launcher: rec.clone(),
            input: rec.clone(),
            git: git.clone(),
        });
        Harness { svc, clock, git, store, rec, transcript }
    }

    fn harness() -> Harness {
        harness_with(Arc::default(), true)
    }

    fn signal(s: &str, e: &str) -> IncomingSignal {
        IncomingSignal {
            provider: "fake".into(),
            received_at: None,
            host: TerminalHost { agent_pid: Some(7), ..Default::default() },
            payload: serde_json::json!({ "s": s, "e": e }),
            reply: None,
        }
    }

    #[derive(Default)]
    struct FakeResponder {
        closed: std::sync::atomic::AtomicBool,
        got: Mutex<Option<HookResponse>>,
    }
    impl HookResponder for FakeResponder {
        fn is_open(&self) -> bool {
            !self.closed.load(Ordering::SeqCst)
        }
        fn respond(&self, response: HookResponse) -> bool {
            *self.got.lock().unwrap() = Some(response);
            self.is_open()
        }
    }

    fn asking(s: &str) -> (IncomingSignal, Arc<FakeResponder>) {
        let responder = Arc::new(FakeResponder::default());
        let mut sig = signal(s, "ask");
        sig.reply = Some(responder.clone());
        (sig, responder)
    }

    fn asking_question(s: &str) -> (IncomingSignal, Arc<FakeResponder>) {
        let responder = Arc::new(FakeResponder::default());
        let mut sig = signal(s, "question");
        sig.reply = Some(responder.clone());
        (sig, responder)
    }

    fn id(s: &str) -> SessionId {
        SessionId(s.into())
    }

    #[test]
    fn finishing_a_turn_notifies_with_the_session_title() {
        let h = harness();
        h.transcript.0.lock().unwrap().title = Some("Fix the login".into());
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.ingest(signal("a", "stop")).unwrap();

        let notices = h.rec.notices.lock().unwrap();
        assert_eq!(notices.len(), 1);
        let operator = h.svc.view().rooms[0].sessions[0].operator.clone().expect("every session has an operator");
        assert_eq!(notices[0].title, locale::finished_title(&format!("{} · app · main", operator.name)));
        assert_eq!(notices[0].body, "Fix the login");
        let view = h.rec.views.lock().unwrap().last().unwrap().clone();
        assert_eq!(view.aggregate, AttentionView::Finished);
        assert_eq!(view.rooms[0].sessions[0].title.as_deref(), Some("Fix the login"));
    }

    #[test]
    fn background_commands_delay_completion_and_cannot_be_acknowledged_early() {
        let h = harness();
        h.transcript.0.lock().unwrap().running_commands = 2;
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.ingest(signal("a", "stop")).unwrap();
        assert_eq!(h.svc.view().aggregate, AttentionView::Working);
        assert!(h.rec.notices.lock().unwrap().is_empty());
        assert_eq!(h.svc.next_waiting(), None);
        h.svc.mark_all_seen().unwrap();
        h.svc.mark_seen(id("a")).unwrap();
        h.transcript.0.lock().unwrap().running_commands = 1;
        h.svc.tick().unwrap();
        assert_eq!(h.svc.view().aggregate, AttentionView::Working);
        h.transcript.0.lock().unwrap().running_commands = 0;
        h.svc.tick().unwrap();
        assert_eq!(h.svc.view().aggregate, AttentionView::Finished);
        assert_eq!(h.rec.notices.lock().unwrap().len(), 1);
        h.svc.tick().unwrap();
        assert_eq!(h.rec.notices.lock().unwrap().len(), 1);
        h.svc.mark_seen(id("a")).unwrap();
        assert_eq!(h.svc.view().aggregate, AttentionView::Idle);
    }

    #[test]
    fn automatic_permission_review_is_working_but_questions_still_need_you() {
        let h = harness();
        h.transcript.0.lock().unwrap().automatic_permission_review = true;
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.ingest(signal("a", "ask")).unwrap();
        assert_eq!(h.svc.view().aggregate, AttentionView::Working);
        assert_eq!(h.svc.view().rooms[0].sessions[0].status_label, locale::status_thinking());
        assert_eq!(h.svc.next_waiting(), None);
        assert!(h.rec.notices.lock().unwrap().is_empty());
        h.svc
            .intent(
                id("a"),
                SessionEventKind::AwaitingYou {
                    reason: awr_domain::WaitReason::Question,
                    tool: None,
                    detail: Some("Which database should we use?".into()),
                },
            )
            .unwrap();
        let view = h.svc.view();
        assert_eq!(view.aggregate, AttentionView::NeedsYou);
        assert!(view.rooms[0].sessions[0].awaiting_question);
        assert_eq!(view.rooms[0].sessions[0].pending_question.as_deref(), Some("Which database should we use?"));
        assert_eq!(h.rec.notices.lock().unwrap().len(), 1);
    }

    #[test]
    fn files_edited_by_two_live_sessions_of_a_worktree_are_flagged() {
        let h = harness();
        h.transcript.0.lock().unwrap().edited_files =
            ["/code/app/src/a.rs".to_owned(), "notes.md".to_owned()].into_iter().collect();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        assert!(h.svc.view().rooms[0].sessions[0].shared_files.is_empty(), "alone, nothing clashes");

        h.svc.ingest(signal("b", "prompt")).unwrap();
        let view = h.svc.view();
        let a = view.rooms[0].sessions.iter().find(|s| s.id == "a").unwrap();
        let paths: Vec<_> = a.shared_files.iter().map(|f| (f.path.as_str(), f.sessions.clone())).collect();
        assert_eq!(paths, vec![("notes.md", vec!["b".to_owned()]), ("src/a.rs", vec!["b".to_owned()])]);
        assert_eq!(h.svc.session_detail(id("a"), 5).unwrap().session.shared_files.len(), 2);

        h.svc.archive(id("b")).unwrap();
        assert!(h.svc.view().rooms[0].sessions.iter().all(|s| s.shared_files.is_empty()), "archived ones don't count");
    }

    #[test]
    fn manual_permission_review_remains_visible() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.ingest(signal("a", "ask")).unwrap();
        assert_eq!(h.svc.view().aggregate, AttentionView::NeedsYou);
        assert_eq!(h.svc.next_waiting(), Some(id("a")));
    }

    #[test]
    fn irrelevant_hooks_change_nothing() {
        let h = harness();
        h.svc.ingest(signal("a", "whatever")).unwrap();
        assert!(h.store.0.lock().unwrap().is_empty());
        assert!(h.rec.views.lock().unwrap().is_empty());
    }

    #[test]
    fn restore_rebuilds_state_including_user_intents_without_notifying() {
        let store = Arc::new(MemoryStore::default());
        let first = harness_with(store.clone(), true);
        first.svc.ingest(signal("a", "prompt")).unwrap();
        first.svc.ingest(signal("a", "ask")).unwrap();
        first.svc.archive(id("a")).unwrap();

        let second = harness_with(store, true);
        assert_eq!(second.svc.restore().unwrap(), 3);
        assert!(second.rec.notices.lock().unwrap().is_empty());

        let view = second.svc.view();
        assert!(view.rooms[0].sessions[0].archived);
        assert_eq!(view.aggregate, AttentionView::Offline, "archived sessions don't count");
    }

    #[test]
    fn an_operator_keeps_their_career_across_restarts_and_takes_the_next_session() {
        let store = Arc::new(MemoryStore::default());
        let first = harness_with(store.clone(), true);
        for _ in 0..3 {
            first.svc.ingest(signal("a", "prompt")).unwrap();
            first.svc.ingest(signal("a", "stop")).unwrap();
        }
        let operator = first.svc.view().rooms[0].sessions[0].operator.clone().unwrap();
        assert_eq!((operator.xp, operator.level), (3, 2));

        // Replaying the same events after a restart counts nothing twice.
        let second = harness_with(store, true);
        second.svc.restore().unwrap();
        assert_eq!(second.svc.view().rooms[0].sessions[0].operator, Some(operator.clone()));
        second.svc.ingest(signal("a", "end")).unwrap();
        second.svc.ingest(signal("b", "prompt")).unwrap();
        let view = second.svc.view();
        let b = view.rooms[0].sessions.iter().find(|s| s.id == "b").unwrap();
        assert_eq!(b.operator.as_ref().map(|o| (o.id, o.sessions)), Some((operator.id, 1)), "the free operator, not a new hire");
    }

    #[test]
    fn the_preview_shows_the_same_operator_as_the_room() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let view = h.svc.view();
        let operator = view.rooms[0].sessions[0].operator.clone();
        assert!(operator.is_some());
        assert_eq!(view.crew.len(), 1);
        assert_eq!(view.crew[0].session.as_deref(), Some("a"), "the roster says who is on what");
        assert_eq!(h.svc.session_detail(id("a"), 10).unwrap().session.operator, operator);
    }

    #[test]
    fn sessions_that_died_while_the_app_was_closed_hire_nobody() {
        let store = Arc::new(MemoryStore::default());
        let first = harness_with(store.clone(), true);
        first.svc.ingest(signal("a", "prompt")).unwrap();
        *store.1.lock().unwrap() = Crew::default();

        let second = harness_with(store.clone(), false);
        second.svc.restore().unwrap();
        assert!(!second.svc.view().rooms[0].sessions[0].alive);
        assert!(store.load_crew().unwrap().operators.is_empty());
    }

    #[test]
    fn intents_on_unknown_sessions_are_not_persisted() {
        let h = harness();
        h.svc.mute(id("ghost")).unwrap();
        assert!(h.store.0.lock().unwrap().is_empty());
    }

    #[test]
    fn tick_closes_sessions_whose_process_died() {
        let h = harness_with(Arc::default(), false);
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.tick().unwrap();
        let view = h.svc.view();
        assert_eq!(view.rooms[0].sessions[0].attention, AttentionView::Offline);
        assert!(!view.rooms[0].sessions[0].alive);
    }

    #[test]
    fn tick_republishes_only_when_the_transcript_of_a_working_session_changed() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let before = h.rec.views.lock().unwrap().len();

        h.svc.tick().unwrap();
        assert_eq!(h.rec.views.lock().unwrap().len(), before);

        h.transcript.0.lock().unwrap().last_reply = Some("Reading the code".into());
        h.svc.tick().unwrap();
        assert_eq!(h.rec.views.lock().unwrap().len(), before + 1);
    }

    #[test]
    fn going_to_a_finished_session_reviews_it_and_hints_the_window() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.ingest(signal("a", "stop")).unwrap();

        let outcome = h.svc.focus(id("a")).unwrap();
        assert!(matches!(outcome, FocusOutcome::Focused { .. }));
        assert_eq!(h.svc.view().rooms[0].sessions[0].attention, AttentionView::Idle);
        let focused = h.rec.focused.lock().unwrap();
        assert_eq!(focused[0].caption_hints, vec!["app".to_string(), "app".to_string()]);
        assert_eq!(focused[0].host.agent_pid, Some(7));
    }

    #[test]
    fn mark_all_seen_clears_every_finished_screen() {
        let h = harness();
        for s in ["a", "b"] {
            h.svc.ingest(signal(s, "prompt")).unwrap();
            h.svc.ingest(signal(s, "stop")).unwrap();
        }
        h.svc.mark_all_seen().unwrap();
        assert_eq!(h.svc.view().aggregate, AttentionView::Idle);
    }

    #[test]
    fn a_pending_permission_can_be_approved_from_the_app() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let (sig, responder) = asking("a");
        h.svc.ingest(sig).unwrap();
        assert!(h.svc.view().rooms[0].sessions[0].can_approve);

        h.svc.approve(id("a")).unwrap();
        assert_eq!(*responder.got.lock().unwrap(), Some(HookResponse::Allow));
        assert!(!h.svc.view().rooms[0].sessions[0].can_approve);
        assert!(h.svc.approve(id("a")).is_err(), "it can only be answered once");
    }

    #[test]
    fn a_pending_question_can_be_answered_from_the_app() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let (sig, responder) = asking_question("a");
        h.svc.ingest(sig).unwrap();

        let session = h.svc.view().rooms[0].sessions[0].clone();
        assert!(session.awaiting_question);
        assert!(session.can_answer_question);
        assert_eq!(session.questions[0].header.as_deref(), Some("Database"));
        assert_eq!(session.questions[0].options[0].label, "SQLite");

        let answers: BTreeMap<String, String> = [("Which database?".into(), "SQLite".into())].into_iter().collect();
        h.svc.answer_question(id("a"), answers.clone()).unwrap();
        assert_eq!(*responder.got.lock().unwrap(), Some(HookResponse::Answer { answers }));
        assert!(!h.svc.view().rooms[0].sessions[0].can_answer_question);
        assert!(h.svc.answer_question(id("a"), BTreeMap::new()).is_err(), "it can only be answered once");
    }

    #[test]
    fn a_question_requires_an_answer_for_every_prompt() {
        let h = harness();
        let (sig, responder) = asking_question("a");
        h.svc.ingest(sig).unwrap();

        assert!(h.svc.answer_question(id("a"), BTreeMap::new()).is_err());
        assert!(responder.got.lock().unwrap().is_none());
        assert!(h.svc.view().rooms[0].sessions[0].can_answer_question);
    }

    #[test]
    fn automatic_approval_answers_current_and_future_permissions() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let (waiting, current) = asking("a");
        h.svc.ingest(waiting).unwrap();
        assert!(h.svc.view().rooms[0].sessions[0].can_approve);

        assert!(h.svc.set_auto_approve(true));
        assert!(h.svc.auto_approve_enabled());
        assert_eq!(*current.got.lock().unwrap(), Some(HookResponse::Allow));
        assert!(!h.svc.view().rooms[0].sessions[0].can_approve);
        assert_eq!(h.svc.view().auto_approved, 1);

        h.svc.ingest(signal("b", "prompt")).unwrap();
        let (future, next) = asking("b");
        h.svc.ingest(future).unwrap();
        assert_eq!(*next.got.lock().unwrap(), Some(HookResponse::Allow));
        let b = h.svc.view().rooms[0].sessions.iter().find(|s| s.id == "b").unwrap().clone();
        assert_eq!(b.attention, AttentionView::Working);
        assert!(!b.can_approve);
        assert_eq!(h.svc.view().auto_approved, 2);

        assert!(!h.svc.set_auto_approve(false));
        let (manual, _) = asking("b");
        h.svc.ingest(manual).unwrap();
        assert!(h.svc.view().rooms[0].sessions.iter().find(|s| s.id == "b").unwrap().can_approve);
    }

    #[test]
    fn automatic_approval_answers_only_what_its_policy_covers() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.ingest(signal("b", "prompt")).unwrap();
        h.svc.set_auto_approve(true);
        let ask = |s: &str, kind: &str| {
            let responder = Arc::new(FakeResponder::default());
            let mut sig = signal(s, kind);
            sig.reply = Some(responder.clone());
            h.svc.ingest(sig).unwrap();
            responder
        };

        // Risky commands wait for you even with everything else allowed.
        let read = ask("a", "ask_read");
        let push = ask("b", "ask_push");
        assert_eq!(*read.got.lock().unwrap(), Some(HookResponse::Allow));
        assert_eq!(*push.got.lock().unwrap(), None);
        let can_approve = |s: &str| h.svc.view().rooms[0].sessions.iter().find(|x| x.id == s).unwrap().can_approve;
        assert!(can_approve("b"));

        // Lifting the guard answers what was waiting; a narrower policy leaves the rest to you.
        h.svc.set_auto_approve_policy(AutoApprovePolicy { keep_risky: false, ..AutoApprovePolicy::default() });
        assert_eq!(*push.got.lock().unwrap(), Some(HookResponse::Allow));
        h.svc.set_auto_approve_policy(AutoApprovePolicy {
            kinds: [awr_domain::ApprovalKind::Shell].into_iter().collect(),
            keep_risky: true,
        });
        let read_again = ask("a", "ask_read");
        assert_eq!(*read_again.got.lock().unwrap(), None);
        assert!(can_approve("a"));
        assert_eq!(h.svc.view().auto_approved, 2);
    }

    #[test]
    fn a_permission_stays_answerable_while_other_tools_report_in() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let (ask, responder) = asking("a");
        h.svc.ingest(ask).unwrap();
        // A parallel read finishing and a subagent working do not answer the dialog.
        h.svc.ingest(signal("a", "read_done")).unwrap();
        h.svc.ingest(signal("a", "sub_tool")).unwrap();
        let session = h.svc.view().rooms[0].sessions[0].clone();
        assert!(session.can_approve);
        assert_eq!(session.attention, AttentionView::NeedsYou);
        h.svc.approve(id("a")).unwrap();
        assert_eq!(*responder.got.lock().unwrap(), Some(HookResponse::Allow));

        // Answered in the terminal: the hook is killed and the button goes at once.
        let (ask, responder) = asking("a");
        h.svc.ingest(ask).unwrap();
        responder.closed.store(true, Ordering::SeqCst);
        assert!(!h.svc.view().rooms[0].sessions[0].can_approve);
        // The turn moving on drops it for good.
        h.svc.ingest(signal("a", "stop")).unwrap();
        assert!(h.svc.approve(id("a")).is_err());
    }

    #[test]
    fn answering_in_the_terminal_withdraws_the_approval() {
        let h = harness();
        let (sig, responder) = asking("a");
        h.svc.ingest(sig).unwrap();

        responder.closed.store(true, Ordering::SeqCst);
        h.svc.tick().unwrap();
        assert!(!h.svc.view().rooms[0].sessions[0].can_approve);

        let (sig, _) = asking("b");
        h.svc.ingest(sig).unwrap();
        h.svc.ingest(signal("b", "stop")).unwrap();
        let view = h.svc.view();
        let b = view.rooms[0].sessions.iter().find(|s| s.id == "b").unwrap();
        assert!(!b.can_approve, "another agent signal closes the approval window");
        assert!(h.svc.deny(id("b"), None).is_err());
    }

    #[test]
    fn a_closed_session_resumes_in_its_original_folder_with_its_title() {
        let h = harness_with(Arc::default(), false);
        h.transcript.0.lock().unwrap().title = Some("Fix login".into());
        h.svc.ingest(signal("a", "prompt")).unwrap();
        assert!(h.svc.resume(id("a"), LaunchTarget::Warp, LaunchOptions::default()).is_err(), "alive: go to it, don't resume it");

        h.svc.tick().unwrap();
        let options = LaunchOptions { model: Some("opus".into()), effort: Some("high".into()), prompt: Some("x".into()), ..LaunchOptions::default() };
        h.svc.resume(id("a"), LaunchTarget::Warp, options).unwrap();
        let launched = h.rec.launched.lock().unwrap();
        assert_eq!(launched[0].resume, Some(id("a")));
        assert_eq!(launched[0].cwd, "/code/app");
        assert_eq!(launched[0].label, "Fix login");
        assert_eq!(launched[0].options.model.as_deref(), Some("opus"), "it goes on with its own model");
        assert_eq!(launched[0].options.prompt, None, "no first prompt when resuming");
    }

    #[test]
    fn typing_goes_to_live_sessions_only() {
        let h = harness_with(Arc::default(), false);
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.send_input(id("a"), "go on").unwrap();
        assert_eq!(h.rec.typed.lock().unwrap()[0], (Some(7), "go on".to_string()));

        h.svc.tick().unwrap();
        assert!(h.svc.send_input(id("a"), "hello").is_err());
    }

    #[test]
    fn the_preview_brings_the_card_and_the_recent_conversation() {
        let h = harness();
        h.transcript.0.lock().unwrap().first_prompt = Some("Migrate the login".into());
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let detail = h.svc.session_detail(id("a"), 1).unwrap();
        assert_eq!(detail.session.first_prompt.as_deref(), Some("Migrate the login"));
        assert_eq!(detail.timeline.len(), 1);
        assert_eq!(detail.timeline[0].text, "**done**");
        assert_eq!(detail.timeline[0].effort.as_deref(), Some("high"));
        assert!(h.svc.session_detail(id("ghost"), 5).is_err());
    }

    #[test]
    fn restore_forgets_events_older_than_the_retention() {
        let store = Arc::new(MemoryStore::default());
        let old = SessionEvent {
            session: id("old"),
            at: Timestamp(1_000_000_000_000 - 30 * 24 * 60 * 60 * 1000),
            context: None,
            kind: SessionEventKind::Seen,
        };
        store.append(&old).unwrap();
        harness_with(store.clone(), true).svc.restore().unwrap();
        assert!(store.0.lock().unwrap().is_empty());
    }

    #[test]
    fn a_permission_notice_says_it_can_be_approved_from_the_notification() {
        let h = harness();
        let (sig, _responder) = asking("a");
        h.svc.ingest(sig).unwrap();
        let notices = h.rec.notices.lock().unwrap();
        assert!(notices[0].approvable);
    }

    #[test]
    fn a_subagent_preview_brings_its_task_and_reply() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc
            .commit(SessionEvent {
                session: id("a"),
                at: Timestamp(5),
                context: None,
                kind: SessionEventKind::SubagentStarted { id: "x1".into(), kind: Some("Explore".into()) },
            })
            .unwrap();
        let preview = h.svc.subagent_detail(id("a"), "x1", 10).unwrap();
        assert_eq!(preview.first_prompt.as_deref(), Some("task for x1"));
        assert!(preview.agent.running);
        assert!(h.svc.subagent_detail(id("a"), "other", 10).is_err());
    }

    #[test]
    fn a_slash_skill_counts_as_prompt_and_skill_with_its_real_source() {
        let h = harness();
        h.svc.ingest(signal("a", "slash")).unwrap();
        let view = h.svc.view();
        let s = &view.rooms[0].sessions[0];
        assert_eq!(s.turns, 1);
        assert_eq!(s.skills.len(), 1);
        assert_eq!(s.skills[0].name, "close-task");
        assert_eq!(s.skills[0].source, crate::view::SkillSourceView::Project, "the catalog settles the source");
        assert!(s.skills[0].by_user && !s.skills[0].by_agent);
    }

    #[test]
    fn next_waiting_prefers_what_needs_you_then_the_oldest_finished() {
        let h = harness();
        for s in ["done-old", "done-new", "asks"] {
            h.svc.ingest(signal(s, "prompt")).unwrap();
        }
        h.svc.ingest(signal("done-old", "stop")).unwrap();
        h.svc.ingest(signal("done-new", "stop")).unwrap();
        assert_eq!(h.svc.next_waiting(), Some(id("done-old")));

        h.svc.ingest(signal("asks", "ask")).unwrap();
        assert_eq!(h.svc.next_waiting(), Some(id("asks")));

        h.svc.mute(id("asks")).unwrap();
        assert_eq!(h.svc.next_waiting(), Some(id("done-old")), "muted ones don't count");
    }

    #[test]
    fn a_silent_working_session_is_flagged_and_notified_once() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.tick().unwrap();
        assert!(h.svc.view().rooms[0].sessions[0].stalled_since.is_none());

        h.clock.0.fetch_add(crate::view::STALL_AFTER_MS + 1_000, Ordering::SeqCst);
        h.svc.tick().unwrap();
        h.svc.tick().unwrap();
        assert!(h.svc.view().rooms[0].sessions[0].stalled_since.is_some());
        let notices = h.rec.notices.lock().unwrap();
        assert_eq!(notices.len(), 1, "notified once");
        assert_eq!(notices[0].title, locale::stalled_title("app · main"));
        drop(notices);

        h.svc.ingest(signal("a", "stop")).unwrap();
        h.svc.tick().unwrap();
        assert!(h.svc.view().rooms[0].sessions[0].stalled_since.is_none());
    }

    #[test]
    fn changes_list_files_relative_to_the_worktree_and_commits_since_the_start() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        let changes = h.svc.session_changes(id("a")).unwrap();
        let files: Vec<_> = changes.files.iter().map(|f| (f.path.as_str(), f.edits)).collect();
        assert_eq!(files, vec![("src/b.rs", 3), ("/elsewhere/c.md", 1), ("src/a.rs", 1)]);
        assert_eq!(changes.commits[0].short, "01234567");
        let (worktree, since, until) = h.git.0.lock().unwrap()[0].clone();
        assert_eq!(worktree, "/code/app");
        assert!(since < 1_000_000_000_000 && until.is_none(), "from just before the start, still open");
    }

    #[test]
    fn commit_diffs_only_accept_real_hashes() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        assert_eq!(h.svc.commit_diff(id("a"), "0123456789ab").unwrap(), "commit 0123456789ab");
        assert!(h.svc.commit_diff(id("a"), "HEAD; rm -rf").is_err());
        assert!(h.svc.commit_diff(id("a"), "abc").is_err());
    }

    #[test]
    fn truncate_collapses_whitespace_and_cuts_on_chars() {
        assert_eq!(truncate("hello\n\n  world", 50), "hello world");
        assert_eq!(truncate("ßßßßß", 3), "ßß…");
    }

    #[test]
    fn hooks_can_bring_model_and_tokens_the_transcript_lacks() {
        let h = harness();
        h.svc.ingest(signal("a", "prompt")).unwrap();
        h.svc.ingest(signal("a", "tokens")).unwrap();
        h.svc.ingest(signal("a", "tokens")).unwrap();
        h.svc.ingest(signal("unknown", "tokens")).unwrap();
        let s = &h.svc.view().rooms[0].sessions[0];
        assert_eq!(s.model.as_deref(), Some("gpt-x"), "the transcript said nothing");
        assert_eq!(s.usage.input_tokens, 200);
        assert!(s.usage.partial_cost);
        assert_eq!(h.svc.view().rooms.iter().map(|r| r.sessions.len()).sum::<usize>(), 1, "facts alone start nothing");
    }
}
