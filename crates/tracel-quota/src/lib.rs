//! Local quota snapshots. Never opens the Activity archive or stores provider credentials.
pub mod antigravity;
pub mod codex;
pub mod cursor;
pub mod opencode;
pub mod process;
pub mod qoder;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const PERIOD_MS: u64 = 300_000;
pub const PROVIDERS: [&str; 5] = ["codex", "cursor", "antigravity", "qoder", "opencode-go"];
const HISTORY_PAGE_SIZE: i64 = 4096;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WindowCadence {
    FiveHours,
    Daily,
    Weekly,
    Monthly,
    ThirtyDays,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "unit", rename_all = "camelCase")]
pub enum WindowBalance {
    Credits { remaining: f64, limit: f64 },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub id: String,
    pub name: String,
    pub remaining: f64,
    pub resets_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cycle_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cadence: Option<WindowCadence>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub balance: Option<WindowBalance>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetCredit {
    pub expires_at: Option<u64>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub account_id: String,
    pub account_name: String,
    pub plan: String,
    pub windows: Vec<Window>,
    // None means the service did not report an inventory, not zero cards.
    pub reset_credits: Option<Vec<ResetCredit>>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub provider: String,
    pub at: u64,
    pub duration_ms: u64,
    pub executable: Option<String>,
    pub reading: Option<Reading>,
    pub error_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub snapshots: Vec<Snapshot>,
    pub next_cursor: u64,
}

pub struct Store(Connection);
impl Store {
    pub fn read_only(path: &Path) -> Result<Self, String> {
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        db.busy_timeout(std::time::Duration::from_secs(2))
            .map_err(|e| e.to_string())?;
        let version: u32 = db
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if version != 1 {
            return Err("Unsupported quota database schema".into());
        }
        Ok(Self(db))
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut db = Connection::open(path).map_err(|e| e.to_string())?;
        db.busy_timeout(std::time::Duration::from_secs(2))
            .map_err(|e| e.to_string())?;
        let version: u32 = db
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if version > 1 {
            return Err("Quota database was created by a newer Tracel version".into());
        }
        db.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| e.to_string())?;
        db.pragma_update(None, "synchronous", "FULL")
            .map_err(|e| e.to_string())?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS quota_snapshots (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, provider TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS quota_snapshots_at ON quota_snapshots(at, id);
            CREATE INDEX IF NOT EXISTS quota_snapshots_provider ON quota_snapshots(provider, id);
            CREATE TABLE IF NOT EXISTS quota_settings (provider TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
            PRAGMA user_version=1;").map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Self(db))
    }
    pub fn append(&self, snapshot: &Snapshot) -> Result<u64, String> {
        self.0
            .execute(
                "INSERT INTO quota_snapshots(at,provider,payload) VALUES (?1,?2,?3)",
                params![
                    i64::try_from(snapshot.at).map_err(|_| "Invalid timestamp")?,
                    snapshot.provider,
                    serde_json::to_string(snapshot).map_err(|e| e.to_string())?
                ],
            )
            .map_err(|e| e.to_string())?;
        u64::try_from(self.0.last_insert_rowid()).map_err(|_| "Invalid quota history cursor".into())
    }
    pub fn history_cursor(&self) -> Result<u64, String> {
        self.0
            .query_row(
                "SELECT coalesce(max(id), 0) FROM quota_snapshots",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|e| e.to_string())
            .and_then(|id| u64::try_from(id).map_err(|_| "Invalid quota history cursor".into()))
    }
    pub fn first_observation(&self) -> Result<Option<u64>, String> {
        let at = self
            .0
            .query_row("SELECT min(at) FROM quota_snapshots", [], |row| {
                row.get::<_, Option<i64>>(0)
            })
            .map_err(|error| error.to_string())?;
        at.map(|value| u64::try_from(value).map_err(|_| "Invalid quota timestamp".into()))
            .transpose()
    }
    pub fn latest(
        &self,
        provider: &str,
        successful_only: bool,
    ) -> Result<Option<Snapshot>, String> {
        let sql = if successful_only {
            "SELECT payload FROM quota_snapshots WHERE provider=?1 AND json_type(payload, '$.reading')='object' ORDER BY id DESC LIMIT 1"
        } else {
            "SELECT payload FROM quota_snapshots WHERE provider=?1 ORDER BY id DESC LIMIT 1"
        };
        self.0
            .query_row(sql, [provider], |row| row.get::<_, String>(0))
            .optional()
            .map_err(|e| e.to_string())?
            .map(|payload| serde_json::from_str(&payload).map_err(|e| e.to_string()))
            .transpose()
    }
    pub fn history_page(
        &self,
        since: u64,
        until: Option<u64>,
        after: u64,
        through: u64,
    ) -> Result<HistoryPage, String> {
        if after > through {
            return Err("Invalid quota history cursor range".into());
        }
        let until = until
            .map(i64::try_from)
            .transpose()
            .map_err(|_| "Invalid timestamp")?
            .unwrap_or(i64::MAX);
        let mut query = self
            .0
            .prepare("SELECT id, payload FROM quota_snapshots WHERE id>?1 AND id<=?2 AND at>=?3 AND at<?5 ORDER BY id LIMIT ?4")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map(
                params![
                    i64::try_from(after).map_err(|_| "Invalid quota history cursor")?,
                    i64::try_from(through).map_err(|_| "Invalid quota history cursor")?,
                    i64::try_from(since).map_err(|_| "Invalid timestamp")?,
                    HISTORY_PAGE_SIZE,
                    until,
                ],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
            )
            .map_err(|e| e.to_string())?;
        let mut snapshots = Vec::new();
        let mut last_id = after;
        for row in rows {
            let (id, payload) = row.map_err(|e| e.to_string())?;
            last_id = u64::try_from(id).map_err(|_| "Invalid quota history cursor")?;
            snapshots.push(serde_json::from_str(&payload).map_err(|e| e.to_string())?);
        }
        let next_cursor = if snapshots.len() == HISTORY_PAGE_SIZE as usize {
            last_id
        } else {
            through
        };
        Ok(HistoryPage {
            snapshots,
            next_cursor,
        })
    }
    pub fn enabled(&self) -> Result<Vec<String>, String> {
        let mut query = self
            .0
            .prepare("SELECT provider FROM quota_settings WHERE enabled=1")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.map(|r| r.map_err(|e| e.to_string())).collect()
    }
    pub fn set_enabled(&self, provider: &str, enabled: bool) -> Result<(), String> {
        if !PROVIDERS.contains(&provider) {
            return Err("Unknown quota provider".into());
        }
        self.0.execute("INSERT INTO quota_settings VALUES (?1,?2) ON CONFLICT(provider) DO UPDATE SET enabled=excluded.enabled",params![provider,enabled]).map_err(|e|e.to_string())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quota_store_roundtrips_zero_failures_settings_and_reset_expiry() {
        let db = Store::open(Path::new(":memory:")).unwrap();
        assert!(db.enabled().unwrap().is_empty());
        db.set_enabled("codex", true).unwrap();
        assert_eq!(db.enabled().unwrap(), vec!["codex"]);
        assert!(db.set_enabled("unknown", true).is_err());
        let mut s = Snapshot {
            provider: "codex".into(),
            at: 1,
            duration_ms: 2,
            executable: None,
            reading: Some(Reading {
                account_id: "a".into(),
                account_name: "A".into(),
                plan: "pro".into(),
                windows: vec![Window {
                    id: "weekly".into(),
                    name: "每周".into(),
                    remaining: 0.,
                    resets_at: Some(999),
                    cycle_ms: None,
                    cadence: None,
                    balance: None,
                }],
                reset_credits: Some(vec![ResetCredit {
                    expires_at: Some(888),
                }]),
            }),
            error_code: None,
            error: None,
        };
        let first_id = db.append(&s).unwrap();
        s.at = 2;
        s.reading = None;
        s.error_code = Some("timeout".into());
        s.error = Some("Timed out".into());
        let second_id = db.append(&s).unwrap();
        let rows = db.history_page(0, None, 0, second_id).unwrap().snapshots;
        assert_eq!(rows[0].reading.as_ref().unwrap().windows[0].remaining, 0.);
        assert_eq!(
            rows[0]
                .reading
                .as_ref()
                .unwrap()
                .reset_credits
                .as_ref()
                .unwrap()[0]
                .expires_at,
            Some(888)
        );
        assert!(rows[1].reading.is_none());
        let delta = db.history_page(2, None, first_id, second_id).unwrap();
        assert_eq!(delta.snapshots.len(), 1);
        assert_eq!(delta.next_cursor, second_id);
        assert_eq!(db.first_observation().unwrap(), Some(1));
        let day = db.history_page(1, Some(2), 0, second_id).unwrap().snapshots;
        assert_eq!(day.len(), 1);
        assert_eq!(day[0].at, 1);
        assert_eq!(
            db.history_page(0, None, 0, first_id)
                .unwrap()
                .snapshots
                .len(),
            1
        );
        assert_eq!(
            db.history_page(3, None, 0, second_id).unwrap().next_cursor,
            second_id
        );
        assert_eq!(db.history_cursor().unwrap(), second_id);
        assert!(db
            .latest("codex", false)
            .unwrap()
            .unwrap()
            .reading
            .is_none());
        let last_success = db.latest("codex", true).unwrap().unwrap();
        assert_eq!(last_success.at, 1);
        assert_eq!(last_success.reading.unwrap().windows[0].remaining, 0.);
        assert!(db.latest("qoder", true).unwrap().is_none());
    }

    #[test]
    fn history_stops_at_the_observed_cursor_across_multiple_pages() {
        let mut db = Store::open(Path::new(":memory:")).unwrap();
        let insert = db.0.transaction().unwrap();
        let snapshot = Snapshot {
            provider: "qoder".into(),
            at: 10,
            duration_ms: 0,
            executable: None,
            reading: None,
            error_code: None,
            error: None,
        };
        let payload = serde_json::to_string(&snapshot).unwrap();
        for _ in 0..=HISTORY_PAGE_SIZE {
            insert
                .execute(
                    "INSERT INTO quota_snapshots(at,provider,payload) VALUES(10,'qoder',?1)",
                    [&payload],
                )
                .unwrap();
        }
        insert.commit().unwrap();
        let through = db.history_cursor().unwrap();
        let first = db.history_page(10, None, 0, through).unwrap();
        assert_eq!(first.snapshots.len(), HISTORY_PAGE_SIZE as usize);
        let new_id = db.append(&snapshot).unwrap();
        let second = db
            .history_page(10, None, first.next_cursor, through)
            .unwrap();
        assert_eq!(second.snapshots.len(), 1);
        assert_eq!(second.next_cursor, through);
        assert_eq!(
            db.history_page(10, None, through, new_id)
                .unwrap()
                .snapshots
                .len(),
            1
        );
    }
}
