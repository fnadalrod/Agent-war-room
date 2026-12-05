use awr_application::ports::{CrewStore, EventStore, PortError, PortResult};
use awr_domain::{Crew, SessionEvent, Timestamp};
use rusqlite::OptionalExtension;
use rusqlite::{Connection, params};
use std::path::Path;
use std::sync::Mutex;

/// Append-only event store (state is rebuilt by folding the events), plus the crew's snapshot in
/// the same file: the one thing kept outside the events, which are pruned.
pub struct SqliteEventStore {
    conn: Mutex<Connection>,
}

impl SqliteEventStore {
    pub fn open(path: &Path) -> PortResult<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(fail)?;
        }
        Self::init(Connection::open(path).map_err(fail)?)
    }

    pub fn in_memory() -> PortResult<Self> {
        Self::init(Connection::open_in_memory().map_err(fail)?)
    }

    fn init(conn: Connection) -> PortResult<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS events (
                 id      INTEGER PRIMARY KEY AUTOINCREMENT,
                 at      INTEGER NOT NULL,
                 session TEXT    NOT NULL,
                 body    TEXT    NOT NULL
             );
             CREATE INDEX IF NOT EXISTS events_at ON events (at);
             CREATE TABLE IF NOT EXISTS crew (
                 id   INTEGER PRIMARY KEY CHECK (id = 0),
                 body TEXT    NOT NULL
             );",
        )
        .map_err(fail)?;
        Ok(Self { conn: Mutex::new(conn) })
    }
}

impl EventStore for SqliteEventStore {
    fn append(&self, event: &SessionEvent) -> PortResult<()> {
        let body = serde_json::to_string(event).map_err(fail)?;
        self.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO events (at, session, body) VALUES (?1, ?2, ?3)",
                params![event.at.0, event.session.0, body],
            )
            .map(drop)
            .map_err(fail)
    }

    fn load_since(&self, since: Timestamp) -> PortResult<Vec<SessionEvent>> {
        let conn = self.conn.lock().unwrap();
        // Insertion order, not `at` order: it is the order they were applied in.
        let mut stmt = conn.prepare("SELECT body FROM events WHERE at >= ?1 ORDER BY id").map_err(fail)?;
        let rows = stmt.query_map(params![since.0], |row| row.get::<_, String>(0)).map_err(fail)?;
        let mut events = Vec::new();
        for body in rows {
            // An unreadable event (e.g. from a future version) must not prevent startup.
            if let Ok(event) = serde_json::from_str(&body.map_err(fail)?) {
                events.push(event);
            }
        }
        Ok(events)
    }

    fn prune(&self, before: Timestamp) -> PortResult<usize> {
        self.conn.lock().unwrap().execute("DELETE FROM events WHERE at < ?1", params![before.0]).map_err(fail)
    }
}

impl CrewStore for SqliteEventStore {
    fn load_crew(&self) -> PortResult<Crew> {
        let conn = self.conn.lock().unwrap();
        let body: Option<String> =
            conn.query_row("SELECT body FROM crew WHERE id = 0", [], |row| row.get(0)).optional().map_err(fail)?;
        body.map_or(Ok(Crew::default()), |body| serde_json::from_str(&body).map_err(fail))
    }

    fn save_crew(&self, crew: &Crew) -> PortResult<()> {
        let body = serde_json::to_string(crew).map_err(fail)?;
        self.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO crew (id, body) VALUES (0, ?1) ON CONFLICT(id) DO UPDATE SET body = ?1",
                params![body],
            )
            .map(drop)
            .map_err(fail)
    }
}

fn fail(e: impl ToString) -> PortError {
    PortError::Failed(e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use awr_domain::{SessionEventKind, SessionId};

    fn event(at: i64, kind: SessionEventKind) -> SessionEvent {
        SessionEvent { session: SessionId("s".into()), at: Timestamp(at), context: None, kind }
    }

    #[test]
    fn appends_and_loads_in_insertion_order_from_a_point_in_time() {
        let store = SqliteEventStore::in_memory().unwrap();
        store.append(&event(10, SessionEventKind::Seen)).unwrap();
        store.append(&event(30, SessionEventKind::Archived)).unwrap();
        store.append(&event(20, SessionEventKind::Muted)).unwrap();

        let loaded = store.load_since(Timestamp(15)).unwrap();
        let kinds: Vec<_> = loaded.into_iter().map(|e| e.kind).collect();
        assert_eq!(kinds, vec![SessionEventKind::Archived, SessionEventKind::Muted]);

        assert_eq!(store.prune(Timestamp(25)).unwrap(), 2);
        assert_eq!(store.load_since(Timestamp(0)).unwrap().len(), 1);
    }

    #[test]
    fn the_crew_starts_empty_and_keeps_its_last_save_through_pruning() {
        let store = SqliteEventStore::in_memory().unwrap();
        assert_eq!(store.load_crew().unwrap(), Crew::default());
        let mut crew = Crew { hired: 1, ..Crew::default() };
        store.save_crew(&crew).unwrap();
        crew.hired = 2;
        store.save_crew(&crew).unwrap();
        store.prune(Timestamp(i64::MAX)).unwrap();
        assert_eq!(store.load_crew().unwrap(), crew);
    }
}
