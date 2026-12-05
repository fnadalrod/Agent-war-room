use crate::{
    Attention, EndReason, ProviderKind, SessionContext, SessionEventKind, SessionId, SkillInvoker, SkillSource,
    TerminalHost, Timestamp, WaitReason, Workspace,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SessionStatus {
    /// Waiting for your first prompt, or already reviewed.
    Idle,
    Working {
        tool: Option<String>,
    },
    AwaitingYou {
        reason: WaitReason,
        tool: Option<String>,
        detail: Option<String>,
    },
    /// Turn ended: your move.
    AwaitingInput,
    Compacting,
    Ended {
        reason: EndReason,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Subagent {
    pub id: String,
    pub kind: Option<String>,
    pub started_at: Timestamp,
    #[serde(default)]
    pub current_tool: Option<String>,
    /// Finished: kept for a while so you can see what it did.
    #[serde(default)]
    pub finished_at: Option<Timestamp>,
}

impl Subagent {
    pub fn is_running(&self) -> bool {
        self.finished_at.is_none()
    }
}

/// A skill used in the session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SkillUse {
    pub name: String,
    pub source: SkillSource,
    pub by_user: bool,
    pub by_agent: bool,
    pub count: u32,
    pub last_at: Timestamp,
}

/// Finished subagents kept per session (the most recent ones).
const KEPT_FINISHED_SUBAGENTS: usize = 6;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Session {
    pub id: SessionId,
    pub provider: ProviderKind,
    pub workspace: Workspace,
    pub host: TerminalHost,
    pub transcript_path: Option<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    pub status: SessionStatus,
    pub subagents: BTreeMap<String, Subagent>,
    #[serde(default)]
    pub skills: BTreeMap<String, SkillUse>,
    pub started_at: Timestamp,
    pub last_activity_at: Timestamp,
    pub status_since: Timestamp,
    pub turns: u32,
    /// Turns the agent finished (a turn end, or a missed one caught by the idle prompt): its crew
    /// operator's experience.
    #[serde(default)]
    pub turns_done: u32,
    /// There is a turn end you have not looked at yet.
    pub unseen: bool,
    pub archived: bool,
    pub muted: bool,
}

impl Session {
    pub fn open(id: SessionId, context: SessionContext, at: Timestamp) -> Self {
        Self {
            id,
            provider: context.provider,
            workspace: context.workspace,
            host: context.host,
            transcript_path: context.transcript_path,
            cwd: context.cwd,
            status: SessionStatus::Idle,
            subagents: BTreeMap::new(),
            skills: BTreeMap::new(),
            started_at: at,
            last_activity_at: at,
            status_since: at,
            turns: 0,
            turns_done: 0,
            unseen: false,
            archived: false,
            muted: false,
        }
    }

    pub fn attention(&self) -> Attention {
        match &self.status {
            SessionStatus::AwaitingYou { .. } => Attention::NeedsYou,
            SessionStatus::Idle | SessionStatus::AwaitingInput if self.running_subagents() > 0 => Attention::Working,
            SessionStatus::AwaitingInput if self.unseen => Attention::Finished,
            SessionStatus::Working { .. } | SessionStatus::Compacting => Attention::Working,
            SessionStatus::Idle | SessionStatus::AwaitingInput => Attention::Idle,
            SessionStatus::Ended { .. } => Attention::Offline,
        }
    }

    /// Whether the session counts towards the tray colour and notifications.
    pub fn is_on_watch(&self) -> bool {
        !self.archived && !self.muted
    }

    /// Where to relaunch the agent to resume this session.
    pub fn launch_dir(&self) -> &str {
        self.cwd.as_deref().unwrap_or(&self.workspace.worktree_path)
    }

    pub fn is_alive(&self) -> bool {
        !matches!(self.status, SessionStatus::Ended { .. })
    }

    pub fn apply(&mut self, context: Option<SessionContext>, kind: &SessionEventKind, at: Timestamp) {
        if let Some(context) = context {
            self.absorb(context);
        }
        if !kind.is_user_intent() {
            self.last_activity_at = self.last_activity_at.max(at);
        }

        match kind {
            SessionEventKind::Started => {
                // After an automatic compaction the turn is still in progress.
                let next = if self.status == SessionStatus::Compacting {
                    SessionStatus::Working { tool: None }
                } else {
                    SessionStatus::Idle
                };
                self.set_status(next, at);
            }
            SessionEventKind::PromptSubmitted => {
                self.turns += 1;
                self.unseen = false;
                // Writing to an archived session again brings it back.
                self.archived = false;
                self.set_status(SessionStatus::Working { tool: None }, at);
            }
            SessionEventKind::ToolStarted { tool } => {
                self.set_status(SessionStatus::Working { tool: Some(tool.clone()) }, at);
            }
            SessionEventKind::ToolFinished { .. } => {
                self.set_status(SessionStatus::Working { tool: None }, at);
            }
            // Claude sends a bare `permission_prompt` notice a few seconds after asking a question:
            // it is the question's own dialog, which must stay a question.
            SessionEventKind::AwaitingYou { reason: WaitReason::Permission, tool: None, .. }
                if matches!(self.status, SessionStatus::AwaitingYou { reason: WaitReason::Question, .. }) => {}
            SessionEventKind::AwaitingYou { reason, tool, detail } => {
                // A second signal for the same wait (without a tool) does not erase what we already knew.
                let (tool, detail) = match &self.status {
                    SessionStatus::AwaitingYou { reason: current, tool: known_tool, detail: known_detail }
                        if current == reason =>
                    {
                        (tool.clone().or_else(|| known_tool.clone()), detail.clone().or_else(|| known_detail.clone()))
                    }
                    _ => (tool.clone(), detail.clone()),
                };
                self.set_status(SessionStatus::AwaitingYou { reason: *reason, tool, detail }, at);
            }
            SessionEventKind::IdlePrompt => {
                // Only corrects a missed turn end; never reopens something already seen.
                if matches!(self.status, SessionStatus::Working { .. }) {
                    self.turns_done += 1;
                    self.unseen = true;
                    self.set_status(SessionStatus::AwaitingInput, at);
                }
            }
            SessionEventKind::TurnEnded => {
                if !matches!(self.status, SessionStatus::AwaitingInput) || !self.unseen {
                    self.turns_done += 1;
                }
                self.unseen = true;
                self.set_status(SessionStatus::AwaitingInput, at);
            }
            SessionEventKind::Interrupted => {
                self.unseen = false;
                self.set_status(SessionStatus::AwaitingInput, at);
            }
            SessionEventKind::SubagentStarted { id, kind } => {
                self.subagents.insert(
                    id.clone(),
                    Subagent {
                        id: id.clone(),
                        kind: kind.clone(),
                        started_at: at,
                        current_tool: None,
                        finished_at: None,
                    },
                );
            }
            SessionEventKind::SubagentStopped { id } => {
                if let Some(subagent) = self.subagents.get_mut(id) {
                    subagent.finished_at = Some(at);
                    subagent.current_tool = None;
                }
                self.forget_old_subagents();
            }
            SessionEventKind::SubagentTool { id, tool } => {
                let subagent = self.subagents.entry(id.clone()).or_insert_with(|| Subagent {
                    id: id.clone(),
                    kind: None,
                    started_at: at,
                    current_tool: None,
                    finished_at: None,
                });
                subagent.current_tool = Some(tool.clone());
                // If a subagent keeps working, the pending permission has already been resolved. A
                // question is the main agent's: background subagents keep working while it waits.
                if matches!(self.status, SessionStatus::AwaitingYou { reason: WaitReason::Permission, .. }) {
                    self.set_status(SessionStatus::Working { tool: None }, at);
                }
            }
            SessionEventKind::CompactionStarted => {
                self.set_status(SessionStatus::Compacting, at);
            }
            SessionEventKind::Ended { reason } => {
                if self.is_alive() {
                    for subagent in self.subagents.values_mut().filter(|s| s.is_running()) {
                        subagent.finished_at = Some(at);
                        subagent.current_tool = None;
                    }
                    self.forget_old_subagents();
                    self.set_status(SessionStatus::Ended { reason: reason.clone() }, at);
                }
            }
            SessionEventKind::SkillInvoked { name, by, source } => {
                let skill = self.skills.entry(name.clone()).or_insert_with(|| SkillUse {
                    name: name.clone(),
                    source: *source,
                    by_user: false,
                    by_agent: false,
                    count: 0,
                    last_at: at,
                });
                skill.count += 1;
                skill.last_at = at;
                match by {
                    SkillInvoker::User => skill.by_user = true,
                    SkillInvoker::Agent => skill.by_agent = true,
                }
            }
            SessionEventKind::Seen => {
                if self.attention() == Attention::Finished {
                    self.unseen = false;
                }
            }
            SessionEventKind::Archived => self.archived = true,
            SessionEventKind::Unarchived => self.archived = false,
            SessionEventKind::Muted => self.muted = true,
            SessionEventKind::Unmuted => self.muted = false,
        }
    }

    pub fn running_subagents(&self) -> usize {
        self.subagents.values().filter(|s| s.is_running()).count()
    }

    fn forget_old_subagents(&mut self) {
        let mut finished: Vec<(Timestamp, String)> =
            self.subagents.values().filter_map(|s| s.finished_at.map(|at| (at, s.id.clone()))).collect();
        if finished.len() <= KEPT_FINISHED_SUBAGENTS {
            return;
        }
        finished.sort();
        for (_, id) in &finished[..finished.len() - KEPT_FINISHED_SUBAGENTS] {
            self.subagents.remove(id);
        }
    }

    fn absorb(&mut self, context: SessionContext) {
        self.workspace = context.workspace;
        if context.transcript_path.is_some() {
            self.transcript_path = context.transcript_path;
        }
        if context.cwd.is_some() {
            self.cwd = context.cwd;
        }
        // Hooks from the same session may arrive without a process chain (e.g. on exit).
        if context.host.agent_pid.is_some() {
            self.host = context.host;
        }
    }

    fn set_status(&mut self, status: SessionStatus, at: Timestamp) {
        if self.status != status {
            self.status = status;
            self.status_since = at;
        }
    }
}
