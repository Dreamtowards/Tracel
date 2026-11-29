//! Local quota snapshots. Never opens the Activity archive or stores provider credentials.
pub mod antigravity;
pub mod codex;
pub mod cursor;
pub mod process;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const PERIOD_MS: u64 = 300_000;
pub const PROVIDERS: [&str; 3] = ["codex", "cursor", "antigravity"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub id: String,
    pub name: String,
    pub remaining: f64,
    pub resets_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cycle_ms: Option<u64>,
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

pub struct Store(Connection);
impl Store {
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
            CREATE TABLE IF NOT EXISTS quota_settings (provider TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
            PRAGMA user_version=1;").map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Self(db))
    }
    pub fn append(&self, snapshot: &Snapshot) -> Result<(), String> {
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
        Ok(())
    }
    pub fn history(&self, since: u64) -> Result<Vec<Snapshot>, String> {
        let mut query = self
            .0
            .prepare("SELECT payload FROM quota_snapshots WHERE at>=?1 ORDER BY at,id LIMIT 100001")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map(
                [i64::try_from(since).map_err(|_| "Invalid timestamp")?],
                |r| r.get::<_, String>(0),
            )
            .map_err(|e| e.to_string())?;
        let mut result = Vec::new();
        for row in rows {
            result.push(
                serde_json::from_str(&row.map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?,
            );
        }
        if result.len() > 100000 {
            return Err("Quota history exceeds the query limit; select a shorter period".into());
        }
        Ok(result)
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
                }],
                reset_credits: Some(vec![ResetCredit {
                    expires_at: Some(888),
                }]),
            }),
            error_code: None,
            error: None,
        };
        db.append(&s).unwrap();
        s.at = 2;
        s.reading = None;
        s.error_code = Some("timeout".into());
        s.error = Some("Timed out".into());
        db.append(&s).unwrap();
        let rows = db.history(0).unwrap();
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
        assert_eq!(db.history(2).unwrap().len(), 1);
    }
}
