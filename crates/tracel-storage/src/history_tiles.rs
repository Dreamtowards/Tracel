use crate::SqliteStore;
use flate2::{write::GzEncoder, Compression};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use std::{
    io::Write,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

// Increase when the projected capture or its exact analytics change shape or meaning.
const REVISION: i64 = 1;
const MAX_TILE_BYTES: usize = 768 * 1024;
const MAX_CACHE_BYTES: i64 = 16 * 1024 * 1024;
const MAX_CACHE_TILES: i64 = 512;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryTileKey {
    start_ms: i64,
    end_ms: i64,
    budget: u32,
    gpu_display: u8,
}

impl HistoryTileKey {
    fn closed(&self) -> bool {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        self.start_ms >= 0
            && self.end_ms > self.start_ms
            && self.end_ms - self.start_ms <= 25 * 3600 * 1000
            && self.end_ms as u128 + 6000 <= now.as_millis()
            && self.budget.is_power_of_two()
            && self.budget <= 256
            && self.gpu_display <= 3
    }
}

impl SqliteStore {
    /// This cache belongs to the archive it summarizes. Restoring a backup restores both.
    pub fn load_history_tile(path: &Path, key: &HistoryTileKey) -> Result<Option<Vec<u8>>, String> {
        if !key.closed() {
            return Ok(None);
        }
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        db.busy_timeout(Duration::from_millis(100))
            .map_err(|e| e.to_string())?;
        db.query_row(
            "SELECT payload FROM history_display_tiles
             WHERE start_ms=?1 AND end_ms=?2 AND budget=?3 AND gpu_display=?4 AND revision=?5",
            params![
                key.start_ms,
                key.end_ms,
                key.budget,
                key.gpu_display,
                REVISION
            ],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn save_history_tile(
        path: &Path,
        key: &HistoryTileKey,
        cursor: i64,
        json: &str,
    ) -> Result<(), String> {
        if !key.closed() || cursor < 0 || json.is_empty() || json.len() > MAX_TILE_BYTES {
            return Ok(());
        }
        let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
        encoder
            .write_all(json.as_bytes())
            .map_err(|e| e.to_string())?;
        let payload = encoder.finish().map_err(|e| e.to_string())?;

        let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|e| e.to_string())?;
        db.busy_timeout(Duration::from_millis(100))
            .map_err(|e| e.to_string())?;
        let transaction = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        // Check the source revision under the write lock: an append between the
        // snapshot and publication must not resurrect an invalidated tile.
        let current: i64 = transaction
            .query_row(
                "SELECT COALESCE(MAX(id),0) FROM system_samples INDEXED BY system_samples_time
             WHERE captured_at_ms>=?1 AND captured_at_ms<?2",
                params![(key.start_ms - 6000).max(0), key.end_ms + 6000],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if current != cursor {
            return Ok(());
        }
        transaction.execute(
            "INSERT OR REPLACE INTO history_display_tiles(start_ms,end_ms,budget,gpu_display,revision,payload)
             VALUES (?1,?2,?3,?4,?5,?6)",
            params![key.start_ms, key.end_ms, key.budget, key.gpu_display, REVISION, payload],
        ).map_err(|e| e.to_string())?;
        transaction
            .execute(
                "DELETE FROM history_display_tiles WHERE id IN (
                SELECT id FROM (
                    SELECT id, revision, ROW_NUMBER() OVER recent AS position,
                        SUM(LENGTH(payload)) OVER recent AS bytes
                    FROM history_display_tiles
                    WINDOW recent AS (ORDER BY id DESC)
                ) WHERE position>?1 OR bytes>?2 OR revision<>?3
            )",
                params![MAX_CACHE_TILES, MAX_CACHE_BYTES, REVISION],
            )
            .map_err(|e| e.to_string())?;
        transaction.commit().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::read::GzDecoder;
    use std::io::Read;
    use tracel_core::SystemObservation;

    #[test]
    fn archive_tiles_survive_reopen_but_cannot_outlive_changes_to_their_source() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("tracel-history-tiles-{stamp}.sqlite3"));
        let mut db = SqliteStore::open(&path).unwrap();
        let key = HistoryTileKey {
            start_ms: 10_000,
            end_ms: 86_410_000,
            budget: 64,
            gpu_display: 1,
        };
        let options = HistoryTileKey {
            gpu_display: 3,
            ..key
        };
        let point = |time| SystemObservation {
            captured_at_ms: time,
            cpu_percent: Some(0.0),
            ..Default::default()
        };
        db.append(&[point(12_000)]).unwrap();
        let snapshot = || {
            SqliteStore::query_timeline(&path, key.start_ms as u64, key.end_ms as u64, 0).unwrap()
        };
        let cursor = snapshot().next_cursor as i64;
        let payload = r#"{"summary":"编辑器"}"#;
        SqliteStore::save_history_tile(&path, &key, cursor, payload).unwrap();
        assert!(SqliteStore::load_history_tile(&path, &options)
            .unwrap()
            .is_none());
        drop(db);

        let bytes = SqliteStore::load_history_tile(&path, &key)
            .unwrap()
            .unwrap();
        let mut restored = String::new();
        GzDecoder::new(bytes.as_slice())
            .read_to_string(&mut restored)
            .unwrap();
        assert_eq!(restored, payload);

        let mut db = SqliteStore::open(&path).unwrap();
        db.append(&[point(95_000_000)]).unwrap();
        assert!(SqliteStore::load_history_tile(&path, &key)
            .unwrap()
            .is_some());
        db.append(&[point(86_412_000)]).unwrap(); // Late sample in the trailing support window.
        assert!(SqliteStore::load_history_tile(&path, &key)
            .unwrap()
            .is_none());
        SqliteStore::save_history_tile(&path, &key, cursor, payload).unwrap();
        assert!(SqliteStore::load_history_tile(&path, &key)
            .unwrap()
            .is_none());
        SqliteStore::save_history_tile(&path, &key, snapshot().next_cursor as i64, payload)
            .unwrap();
        assert!(SqliteStore::load_history_tile(&path, &key)
            .unwrap()
            .is_some());
        assert_eq!(db.count().unwrap(), 3);
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
}
