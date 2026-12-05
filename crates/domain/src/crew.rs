//! The crew: named operators who take the sessions, one at a time, and gain experience from them.
//!
//! The roster stays small: a session goes to the operator of its agent who has been free the
//! longest, and someone new is hired only when every operator of that agent is busy, so the crew
//! never outgrows the most sessions that agent ever ran at once. Experience is finished turns.
//! The crew is not rebuilt from events (they are pruned): it is a snapshot the application keeps,
//! brought up to date with [`Crew::sync`] whenever the room changes.

use crate::{ProviderKind, Session, SessionId, Timestamp};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Crew {
    #[serde(default)]
    pub operators: Vec<Operator>,
    /// How many have ever been hired: the next one's number (and name).
    #[serde(default)]
    pub hired: u32,
    /// Who took each session no longer running, while the room still knows it: a closed session
    /// keeps its operator's name, and resuming it brings the same operator back if free.
    #[serde(default)]
    pub past: BTreeMap<SessionId, u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Operator {
    pub id: u32,
    pub provider: ProviderKind,
    pub name: String,
    /// Finished turns over the operator's whole career.
    #[serde(default)]
    pub xp: u32,
    /// The session being worked on, if any.
    #[serde(default)]
    pub session: Option<SessionId>,
    /// Turns of the current session already counted in `xp`.
    #[serde(default)]
    pub credited: u32,
    /// Since when the operator is free (or was hired): the longest free takes the next session.
    #[serde(default)]
    pub free_since: Timestamp,
    /// Sessions seen through to the end.
    #[serde(default)]
    pub sessions: u32,
}

impl Operator {
    pub fn level(&self) -> u32 {
        level_for(self.xp)
    }
}

/// Experience needed to reach `level`: 3·(level − 1)², so 3 turns for level 2, 12 for 3, 27 for 4…
pub fn xp_for_level(level: u32) -> u32 {
    let n = level.saturating_sub(1);
    3 * n * n
}

pub fn level_for(xp: u32) -> u32 {
    let mut level = 1;
    while xp_for_level(level + 1) <= xp {
        level += 1;
    }
    level
}

impl Crew {
    /// The operator who has (or last had) a session.
    pub fn operator_of(&self, session: &SessionId) -> Option<&Operator> {
        let id = self.operators.iter().find(|o| o.session.as_ref() == Some(session)).map(|o| o.id);
        let id = id.or_else(|| self.past.get(session).copied())?;
        self.operators.iter().find(|o| o.id == id)
    }

    /// Brings the crew in line with the room: credits finished turns, frees the operators of
    /// sessions that ended or are gone, gives every live session an operator (hiring only when none
    /// of its agent is free) and forgets past assignments of sessions the room no longer knows.
    /// Idempotent: replaying the same room changes nothing. Returns whether anything changed.
    pub fn sync<'a>(&mut self, sessions: impl IntoIterator<Item = &'a Session>, now: Timestamp) -> bool {
        let before = self.clone();
        let mut sessions: Vec<&Session> = sessions.into_iter().collect();
        sessions.sort_by(|a, b| a.started_at.cmp(&b.started_at).then_with(|| a.id.cmp(&b.id)));
        let by_id: BTreeMap<&SessionId, &Session> = sessions.iter().map(|s| (&s.id, *s)).collect();

        for operator in &mut self.operators {
            let Some(id) = operator.session.clone() else { continue };
            let session = by_id.get(&id);
            if let Some(session) = session {
                credit(operator, session);
            }
            if !session.is_some_and(|s| s.is_alive()) {
                operator.session = None;
                operator.credited = 0;
                operator.free_since = now;
                operator.sessions += 1;
                self.past.insert(id, operator.id);
            }
        }

        let busy: HashSet<SessionId> = self.operators.iter().filter_map(|o| o.session.clone()).collect();
        for session in sessions.iter().filter(|s| s.is_alive() && !busy.contains(&s.id)) {
            let index = self.pick(session, now);
            let operator = &mut self.operators[index];
            operator.session = Some(session.id.clone());
            operator.credited = 0;
            credit(operator, session);
            self.past.remove(&session.id);
        }

        self.past.retain(|id, _| by_id.contains_key(id));
        *self != before
    }

    /// A free operator for `session`: the one who had it before, else the one of its agent free
    /// the longest, else a new hire.
    fn pick(&mut self, session: &Session, now: Timestamp) -> usize {
        let free = |o: &Operator| o.session.is_none() && o.provider == session.provider;
        let previous =
            self.past.get(&session.id).and_then(|id| self.operators.iter().position(|o| o.id == *id && free(o)));
        let longest = || {
            self.operators
                .iter()
                .enumerate()
                .filter(|(_, o)| free(o))
                .min_by_key(|(_, o)| (o.free_since, o.id))
                .map(|(i, _)| i)
        };
        if let Some(index) = previous.or_else(longest) {
            return index;
        }
        let id = self.hired;
        self.hired += 1;
        self.operators.push(Operator {
            id,
            provider: session.provider,
            name: name_for(id),
            xp: 0,
            session: None,
            credited: 0,
            free_since: now,
            sessions: 0,
        });
        self.operators.len() - 1
    }
}

fn credit(operator: &mut Operator, session: &Session) {
    operator.xp += session.turns_done.saturating_sub(operator.credited);
    operator.credited = operator.credited.max(session.turns_done);
}

const FIRST: [&str; 64] = [
    "Ada",
    "Alan",
    "Grace",
    "Linus",
    "Margaret",
    "Dennis",
    "Barbara",
    "Ken",
    "Frances",
    "Edsger",
    "Radia",
    "Donald",
    "Hedy",
    "Tim",
    "Joan",
    "Niklaus",
    "Katherine",
    "Bjarne",
    "Sophie",
    "Guido",
    "Annie",
    "Yukihiro",
    "Mary",
    "Rob",
    "Lucia",
    "Mateo",
    "Elena",
    "Hugo",
    "Nora",
    "Iker",
    "Carmen",
    "Pablo",
    "Ines",
    "Diego",
    "Marta",
    "Bruno",
    "Aiko",
    "Kenji",
    "Priya",
    "Arjun",
    "Amara",
    "Kofi",
    "Zara",
    "Omar",
    "Leila",
    "Tariq",
    "Mei",
    "Wei",
    "Freya",
    "Sven",
    "Ingrid",
    "Lars",
    "Chiara",
    "Luca",
    "Amelie",
    "Jules",
    "Olga",
    "Ivan",
    "Noor",
    "Rafael",
    "Yara",
    "Tomas",
    "Sara",
    "Felix",
];

const LAST: [&str; 60] = [
    "Moreno",
    "Navarro",
    "Ortega",
    "Delgado",
    "Castro",
    "Romero",
    "Herrera",
    "Molina",
    "Vidal",
    "Serrano",
    "Lovelace",
    "Hopper",
    "Turing",
    "Ritchie",
    "Liskov",
    "Knuth",
    "Perlman",
    "Hamilton",
    "Wilson",
    "Allen",
    "Tanaka",
    "Sato",
    "Kimura",
    "Nakamura",
    "Patel",
    "Rao",
    "Iyer",
    "Okafor",
    "Mensah",
    "Diallo",
    "Haddad",
    "Nasser",
    "Chen",
    "Li",
    "Wang",
    "Park",
    "Kim",
    "Nguyen",
    "Silva",
    "Costa",
    "Rossi",
    "Bianchi",
    "Ricci",
    "Dubois",
    "Laurent",
    "Moreau",
    "Schmidt",
    "Weber",
    "Fischer",
    "Novak",
    "Kowalski",
    "Larsen",
    "Berg",
    "Lindqvist",
    "Petrov",
    "Volkov",
    "Kaya",
    "Demir",
    "Murphy",
    "Byrne",
];

/// The `n`th hire's name: a walk through every first × last name combination with a step coprime
/// to their count, so no two hires share a name until the pool runs out (then a number is added).
pub fn name_for(n: u32) -> String {
    let total = (FIRST.len() * LAST.len()) as u64;
    let index = (n as u64 * 1597 + 421) % total;
    let first = FIRST[(index % FIRST.len() as u64) as usize];
    let last = LAST[(index / FIRST.len() as u64) as usize];
    match n as u64 / total {
        0 => format!("{first} {last}"),
        round => format!("{first} {last} {}", round + 1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{EndReason, RepoId, SessionContext, SessionEvent, SessionEventKind, TerminalHost, WarRoom, Workspace};

    fn context(provider: ProviderKind) -> SessionContext {
        SessionContext {
            provider,
            workspace: Workspace {
                repo: RepoId("/code/a/.git".into()),
                repo_name: "a".into(),
                worktree_path: "/code/a".into(),
                branch: None,
                is_linked_worktree: false,
            },
            host: TerminalHost::default(),
            transcript_path: None,
            cwd: None,
        }
    }

    fn event(room: &mut WarRoom, id: &str, at: i64, kind: SessionEventKind) {
        room.apply(SessionEvent {
            session: SessionId(id.into()),
            at: Timestamp(at),
            context: Some(context(ProviderKind::Claude)),
            kind,
        });
    }

    fn turn(room: &mut WarRoom, id: &str, at: i64) {
        event(room, id, at, SessionEventKind::PromptSubmitted);
        event(room, id, at + 1, SessionEventKind::TurnEnded);
    }

    fn end(room: &mut WarRoom, id: &str, at: i64) {
        event(room, id, at, SessionEventKind::Ended { reason: EndReason::Exited("exit".into()) });
    }

    fn name(crew: &Crew, id: &str) -> String {
        crew.operator_of(&SessionId(id.into())).unwrap().name.clone()
    }

    #[test]
    fn a_new_session_takes_the_operator_free_the_longest_and_only_hires_when_all_are_busy() {
        let mut room = WarRoom::new();
        let mut crew = Crew::default();
        event(&mut room, "a", 1, SessionEventKind::Started);
        event(&mut room, "b", 2, SessionEventKind::Started);
        crew.sync(room.sessions(), Timestamp(2));
        assert_eq!(crew.operators.len(), 2);
        let (first, second) = (name(&crew, "a"), name(&crew, "b"));
        assert_ne!(first, second);

        end(&mut room, "b", 10);
        crew.sync(room.sessions(), Timestamp(10));
        end(&mut room, "a", 20);
        crew.sync(room.sessions(), Timestamp(20));
        // Both free: b's operator has been free longer.
        event(&mut room, "c", 30, SessionEventKind::Started);
        crew.sync(room.sessions(), Timestamp(30));
        assert_eq!(name(&crew, "c"), second);
        event(&mut room, "d", 31, SessionEventKind::Started);
        crew.sync(room.sessions(), Timestamp(31));
        assert_eq!(name(&crew, "d"), first);
        assert_eq!(crew.operators.len(), 2, "nobody new while someone is free");
        // Closed sessions keep their operator's name.
        assert_eq!(name(&crew, "a"), first);
    }

    #[test]
    fn finished_turns_are_experience_counted_once_however_often_it_syncs() {
        let mut room = WarRoom::new();
        let mut crew = Crew::default();
        event(&mut room, "a", 1, SessionEventKind::Started);
        for t in 0..4 {
            turn(&mut room, "a", 10 + t * 10);
            crew.sync(room.sessions(), Timestamp(10 + t * 10));
            assert!(!crew.sync(room.sessions(), Timestamp(99)), "a second sync changes nothing");
        }
        // A duplicated turn end is not a second turn.
        event(&mut room, "a", 60, SessionEventKind::TurnEnded);
        crew.sync(room.sessions(), Timestamp(60));
        let operator = crew.operator_of(&SessionId("a".into())).unwrap();
        assert_eq!(operator.xp, 4);
        assert_eq!(operator.level(), 2);
        end(&mut room, "a", 70);
        crew.sync(room.sessions(), Timestamp(70));
        // The next session keeps building on the same career.
        event(&mut room, "b", 80, SessionEventKind::Started);
        turn(&mut room, "b", 90);
        crew.sync(room.sessions(), Timestamp(90));
        let operator = crew.operator_of(&SessionId("b".into())).unwrap();
        assert_eq!((operator.xp, operator.sessions), (5, 1));
    }

    #[test]
    fn each_agent_has_its_own_operators() {
        let mut room = WarRoom::new();
        let mut crew = Crew::default();
        event(&mut room, "a", 1, SessionEventKind::Started);
        crew.sync(room.sessions(), Timestamp(1));
        end(&mut room, "a", 2);
        crew.sync(room.sessions(), Timestamp(2));
        room.apply(SessionEvent {
            session: SessionId("x".into()),
            at: Timestamp(3),
            context: Some(context(ProviderKind::Codex)),
            kind: SessionEventKind::Started,
        });
        crew.sync(room.sessions(), Timestamp(3));
        assert_eq!(crew.operators.len(), 2, "a free Claude operator does not take a Codex session");
        assert_eq!(crew.operator_of(&SessionId("x".into())).unwrap().provider, ProviderKind::Codex);
    }

    #[test]
    fn levels_grow_with_the_square_of_experience() {
        assert_eq!([0, 2, 3, 11, 12, 27, 300].map(level_for), [1, 1, 2, 2, 3, 4, 11]);
        assert_eq!(xp_for_level(level_for(40)), 27);
    }

    #[test]
    fn names_do_not_repeat_until_the_pool_runs_out() {
        let total = (FIRST.len() * LAST.len()) as u32;
        let names: HashSet<String> = (0..total).map(name_for).collect();
        assert_eq!(names.len(), total as usize);
        assert_ne!(name_for(total), name_for(0));
    }

    #[test]
    fn an_old_snapshot_without_newer_fields_still_loads() {
        let crew: Crew =
            serde_json::from_str(r#"{"operators":[{"id":0,"provider":"claude","name":"Ada Moreno"}]}"#).unwrap();
        assert_eq!(crew.operators[0].xp, 0);
        assert_eq!(crew.hired, 0);
    }
}
