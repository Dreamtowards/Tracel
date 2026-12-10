use super::MIGRATIONS;
use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use std::{
    collections::{BTreeSet, HashMap},
    path::Path,
    time::Duration,
};
use tracel_core::SystemObservation;

pub struct SqliteStore {
    connection: Connection,
    continuation: bool,
    tail_count: usize,
    last_sample: Option<(u64, SystemObservation)>,
    cache: super::intervals::EntityCache,
    adapters: HashMap<(String, String), u64>,
}
#[derive(Debug, Serialize)]
pub struct StoredObservation {
    pub id: u64,
    pub sample: SystemObservation,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivePage {
    pub observations: Vec<StoredObservation>,
    pub next_cursor: u64,
    pub first_at_ms: Option<u64>,
    pub last_at_ms: Option<u64>,
    pub intervals: super::intervals::StateIntervals,
}
impl SqliteStore {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut connection = Connection::open(path).map_err(|e| e.to_string())?;
        connection
            .busy_timeout(Duration::from_secs(2))
            .map_err(|e| e.to_string())?;
        let version: u32 = connection
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if version > MIGRATIONS.last().unwrap().version {
            return Err("Database was created by a newer Tracel version.".into());
        }
        connection
            .pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| e.to_string())?;
        connection
            .pragma_update(None, "synchronous", "NORMAL")
            .map_err(|e| e.to_string())?;
        connection
            .pragma_update(None, "foreign_keys", "ON")
            .map_err(|e| e.to_string())?;
        // Preserve a consistent pre-upgrade archive, including committed WAL data.
        // A failed backup prevents migration. Existing backups are never overwritten.
        if version > 0 && version < 11 {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_nanos();
            let backup = path.with_file_name(format!(
                "{}.schema-{version}-{stamp}.backup.sqlite3",
                path.file_name()
                    .ok_or("Missing database filename")?
                    .to_string_lossy()
            ));
            connection
                .backup(rusqlite::MAIN_DB, &backup, None)
                .map_err(|e| format!("Archive backup failed: {e}"))?;
        }
        let transaction = connection.transaction().map_err(|e| e.to_string())?;
        for migration in MIGRATIONS.iter().filter(|m| m.version > version) {
            if migration.version == 4 {
                let count: i64 = transaction
                    .query_row("SELECT COUNT(*) FROM system_samples", [], |r| r.get(0))
                    .map_err(|e| e.to_string())?;
                if count != 0 {
                    return Err("Reserved system_samples table contains unexpected data; migration cancelled".into());
                }
            }
            transaction
                .execute_batch(migration.sql)
                .map_err(|e| e.to_string())?;
            if migration.version == 4 {
                super::intervals::migrate(&transaction)?;
            }
            if migration.version == 7 {
                super::compact::migrate(&transaction)?;
            }
            if migration.version == 11 {
                super::rollups::migrate_v11(&transaction)?;
            }
            transaction
                .pragma_update(None, "user_version", migration.version)
                .map_err(|e| e.to_string())?;
        }
        transaction.commit().map_err(|e| e.to_string())?;
        let tail_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM numeric_tail_rows", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let last_sample = super::rollups::latest_observation(&connection)?;
        Ok(Self {
            connection,
            continuation: false,
            tail_count: tail_count as usize,
            last_sample,
            cache: super::intervals::EntityCache::default(),
            adapters: HashMap::new(),
        })
    }
    pub fn append(&mut self, samples: &[SystemObservation]) -> Result<(), String> {
        let result = (|| -> Result<(), String> {
            let transaction = self.connection.transaction().map_err(|e| e.to_string())?;
            let mut continuation = self.continuation;
            let mut tail_count = self.tail_count;
            let mut last_sample = self.last_sample.clone();
            let mut dirty_metric_range: Option<(u64, u64)> = None;
            let mut dirty_activity_l2 = BTreeSet::new();

            let mark_metric_dirty = |range: &mut Option<(u64, u64)>, from_ms: u64, to_ms: u64| {
                let min_m = (from_ms / super::rollups::L1_MS) * super::rollups::L1_MS;
                let max_m = (to_ms / super::rollups::L1_MS) * super::rollups::L1_MS;
                *range = Some(match *range {
                    Some((a, b)) => (a.min(min_m), b.max(max_m)),
                    None => (min_m, max_m),
                });
            };

            for sample in samples {
                let id = super::intervals::write_v11(
                    &transaction,
                    sample,
                    continuation,
                    &mut self.cache,
                    &mut dirty_activity_l2,
                )? as u64;
                super::compact::stage_tail_row(&transaction, id, sample, &mut self.adapters)?;
                tail_count += 1;
                continuation = true;

                let is_overlap_or_late = last_sample.as_ref().is_some_and(|(_, prev)| {
                    sample.captured_at_ms <= prev.captured_at_ms
                        || super::rollups::rate_support(sample)
                            .is_some_and(|(iv, _)| iv < prev.captured_at_ms)
                });

                if dirty_metric_range.is_some() || is_overlap_or_late {
                    if let Some((_, prev)) = &last_sample {
                        mark_metric_dirty(
                            &mut dirty_metric_range,
                            prev.captured_at_ms.saturating_sub(super::rollups::MAX_SUPPORT_MS),
                            prev.captured_at_ms + super::rollups::ISOLATED_GAUGE_MS,
                        );
                    }
                    mark_metric_dirty(
                        &mut dirty_metric_range,
                        sample.captured_at_ms.saturating_sub(super::rollups::MAX_SUPPORT_MS),
                        sample.captured_at_ms + super::rollups::ISOLATED_GAUGE_MS,
                    );
                } else {
                    if let Some((_, ref prev)) = last_sample {
                        if let Some((gs, ge)) = super::rollups::gauge_support(prev, Some(sample)) {
                            for (key, val) in super::rollups::collect_gauge_metrics(prev) {
                                super::rollups::upsert_interval_all_levels(
                                    &transaction,
                                    &key,
                                    gs,
                                    ge,
                                    val,
                                )?;
                            }
                        }
                    }
                    if let Some((rs, re)) = super::rollups::rate_support(sample) {
                        for (key, val) in super::rollups::collect_rate_metrics(sample) {
                            super::rollups::upsert_interval_all_levels(
                                &transaction,
                                &key,
                                rs,
                                re,
                                val,
                            )?;
                        }
                    }
                    last_sample = Some((id, sample.clone()));
                }
            }

            if tail_count >= 256 {
                tail_count = super::compact::seal_tail_if_full(&transaction)?;
            }
            if let Some((min_m, max_m)) = dirty_metric_range {
                super::rollups::recompute_metric_minutes(&transaction, min_m, max_m)?;
                last_sample = super::rollups::latest_observation(&transaction)?;
            }
            super::rollups::recompute_activity_buckets(&transaction, &dirty_activity_l2, true)?;
            transaction.commit().map_err(|e| e.to_string())?;
            self.continuation = continuation;
            self.tail_count = tail_count;
            self.last_sample = last_sample;
            Ok(())
        })();
        if result.is_err() {
            self.cache = super::intervals::EntityCache::default();
            self.adapters.clear();
        }
        result
    }
    pub fn count(&self) -> Result<u64, String> {
        self.connection
            .query_row("SELECT COUNT(*) FROM system_samples", [], |r| {
                r.get::<_, i64>(0)
            })
            .map(|v| v as u64)
            .map_err(|e| e.to_string())
    }
    /// Offline maintenance only: caller must stop all Tracel clients first.
    /// VACUUM is separate from migration so normal startup never needs a second
    /// database-sized temporary file or a long exclusive maintenance operation.
    pub fn reclaim_space(&self) -> Result<(), String> {
        self.connection
            .execute_batch(
                "PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);",
            )
            .map_err(|e| e.to_string())?;
        let result: String = self
            .connection
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if result != "ok" {
            return Err(format!("Archive integrity check failed: {result}"));
        }
        let violations: i64 = self
            .connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| {
                r.get(0)
            })
            .map_err(|e| e.to_string())?;
        if violations != 0 {
            return Err("Archive foreign-key check failed".into());
        }
        Ok(())
    }
    /// Read-only full comparison with a schema-6 backup for offline maintenance.
    pub fn verify_legacy_archive(&self, backup: &Path) -> Result<(), String> {
        super::compact::verify_legacy(&self.connection, backup)
    }
    pub fn recent(&self) -> Result<Vec<SystemObservation>, String> {
        let mut statement = self.connection.prepare("SELECT * FROM (SELECT * FROM archived_observations ORDER BY id DESC LIMIT 1800) ORDER BY id").map_err(|e|e.to_string())?;
        let rows = statement.query_map([], decode).map_err(|e| e.to_string())?;
        let mut reader = super::compact::Reader::new(&self.connection);
        rows.map(|r| {
            let mut row = r.map_err(|e| e.to_string())?;
            reader.restore(&mut row)?;
            Ok(row.sample)
        })
        .collect()
    }
    /// One local calendar day (including DST), never unbounded history over IPC.
    /// Cursor is a row identity, independent of wall-clock changes and timestamps.
    pub fn query(path: &Path, start: u64, end: u64, after_id: u64) -> Result<ArchivePage, String> {
        Self::query_mode(path, start, end, after_id, false)
    }
    /// Presentation projection: exact adjacent/overlapping presence union before budgeting.
    pub fn query_timeline(
        path: &Path,
        start: u64,
        end: u64,
        after_id: u64,
    ) -> Result<ArchivePage, String> {
        Self::query_mode(path, start, end, after_id, true)
    }
    fn query_mode(
        path: &Path,
        start: u64,
        end: u64,
        after_id: u64,
        coalesce: bool,
    ) -> Result<ArchivePage, String> {
        if start >= end
            || end - start > 25 * 3600 * 1000
            || end > i64::MAX as u64 - 6000
            || after_id > i64::MAX as u64
        {
            return Err("Query must cover at most one calendar day.".into());
        }
        let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        connection
            .busy_timeout(Duration::from_secs(2))
            .map_err(|e| e.to_string())?;
        let connection = connection
            .unchecked_transaction()
            .map_err(|e| e.to_string())?;
        let version: u32 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|e| e.to_string())?;
        let (errors, join) = error_columns(&connection)?;
        let sql = if version >= 11 {
            format!("SELECT s.id,s.captured_at_ms,s.interval_start_ms,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,{errors},NULL,NULL,NULL,0,NULL,NULL,NULL,NULL FROM system_samples s INDEXED BY system_samples_time {join} WHERE s.id > ?1 AND s.captured_at_ms >= ?2 AND s.captured_at_ms < ?3 ORDER BY s.id LIMIT 50001")
        } else {
            format!("SELECT s.id,s.captured_at_ms,s.interval_start_ms,s.cpu_percent,s.memory_used_bytes,s.memory_total_bytes,s.network_receive,s.network_send,s.disk_read,s.disk_write,s.audio_peak,NULL,{errors},NULL,NULL,NULL,0,s.cpu_frequency_mhz,s.gpus_json,s.battery_json,s.audio_input_peak FROM system_samples s INDEXED BY system_samples_time {join} WHERE s.id > ?1 AND s.captured_at_ms >= ?2 AND s.captured_at_ms < ?3 ORDER BY s.id LIMIT 50001")
        };
        let mut statement = connection.prepare(&sql).map_err(|e| e.to_string())?;
        let mut observations: Vec<_> = statement
            .query_map(
                params![
                    after_id as i64,
                    start.saturating_sub(6000) as i64,
                    (end + 6000) as i64
                ],
                decode,
            )
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        if observations.len() > 50000 {
            return Err("Too many observations for this day. A finer query is required.".into());
        }
        let mut reader = super::compact::Reader::new(&connection);
        for row in &mut observations {
            reader.restore(row)?;
        }
        let first_at_ms = connection
            .query_row("SELECT MIN(captured_at_ms) FROM system_samples", [], |r| {
                r.get::<_, Option<i64>>(0)
            })
            .map_err(|e| e.to_string())?
            .map(|v| v as u64);
        let last_at_ms = connection
            .query_row("SELECT MAX(captured_at_ms) FROM system_samples", [], |r| {
                r.get::<_, Option<i64>>(0)
            })
            .map_err(|e| e.to_string())?
            .map(|v| v as u64);
        let next_cursor = observations.last().map_or(after_id, |row| row.id);
        Ok(ArchivePage {
            observations,
            next_cursor,
            first_at_ms,
            last_at_ms,
            intervals: if coalesce {
                super::intervals::query_display(&connection, start, end)?
            } else {
                super::intervals::query(&connection, start, end)?
            },
        })
    }
}
/// Read-only tools may open an archive before the Desktop writer upgrades it.
pub(crate) fn error_columns(db: &Connection) -> Result<(&'static str, &'static str), String> {
    let version: u32 = db.pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|error| error.to_string())?;
    Ok(if version >= 11 {
        ("CASE WHEN s.error_set_id IS NOT NULL THEN err.payload ELSE '[]' END", "LEFT JOIN collector_error_sets err ON err.id=s.error_set_id")
    } else if version >= 8 {
        ("CASE WHEN s.error_set_id IS NOT NULL THEN err.payload ELSE COALESCE(NULLIF(s.errors_json,''),'[]') END", "LEFT JOIN collector_error_sets err ON err.id=s.error_set_id")
    } else {
        ("s.errors_json", "")
    })
}

pub(crate) fn decode(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredObservation> {
    fn json<T: serde::de::DeserializeOwned>(text: &str, column: usize) -> rusqlite::Result<T> {
        serde_json::from_str(text).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(
                column,
                rusqlite::types::Type::Text,
                Box::new(e),
            )
        })
    }
    let media: Option<String> = row.get(11)?;
    let errors: String = row.get(12)?;
    Ok(StoredObservation {
        id: unsigned(row, 0)?,
        sample: SystemObservation {
            captured_at_ms: unsigned(row, 1)?,
            interval_start_ms: row.get::<_, Option<i64>>(2)?.map(|v| v as u64),
            cpu_percent: row.get(3)?,
            cpu_frequency_mhz: if row.as_ref().column_count() > 17 {
                row.get(17)?
            } else {
                None
            },
            gpus: if row.as_ref().column_count() > 18 {
                row.get::<_, Option<String>>(18)?
                    .map(|s| json(&s, 18))
                    .transpose()?
            } else {
                None
            },
            battery: if row.as_ref().column_count() > 19 {
                row.get::<_, Option<String>>(19)?
                    .map(|s| json(&s, 19))
                    .transpose()?
            } else {
                None
            },
            memory_used_bytes: row.get::<_, Option<i64>>(4)?.map(|v| v as u64),
            memory_total_bytes: row.get::<_, Option<i64>>(5)?.map(|v| v as u64),
            network_receive_bytes_per_second: row.get(6)?,
            network_send_bytes_per_second: row.get(7)?,
            disk_read_bytes_per_second: row.get(8)?,
            disk_write_bytes_per_second: row.get(9)?,
            audio_peak_percent: row.get(10)?,
            audio_input_peak_percent: if row.as_ref().column_count() > 20 {
                row.get(20)?
            } else {
                None
            },
            media: media.map(|s| json(&s, 11)).transpose()?,
            errors: json(&errors, 12)?,
            activity: {
                let foreground: Option<String> = row.get(13)?;
                let background: Option<String> = row.get(14)?;
                let idle: Option<i64> = row.get(15)?;
                if !row.get::<_, bool>(16)? {
                    None
                } else {
                    Some(tracel_core::ActivityObservation {
                        foreground: foreground.map(|s| json(&s, 13)).transpose()?,
                        background: background.map(|s| json(&s, 14)).transpose()?,
                        idle_ms: idle.map(|v| v as u64),
                    })
                }
            },
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn input_migration_keeps_old_output_and_round_trips_zero_and_null() {
        let path = std::env::temp_dir().join(format!(
            "tracel-input-{}-{}.sqlite3",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let old = Connection::open(&path).unwrap();
        for migration in MIGRATIONS.iter().take(5) {
            old.execute_batch(migration.sql).unwrap();
        }
        old.pragma_update(None, "user_version", 5).unwrap();
        old.execute("INSERT INTO system_samples(captured_at_ms,audio_peak,errors_json,activity_present,background_observed) VALUES(10000,42,'[]',0,0)",[]).unwrap();
        drop(old);
        let mut store = SqliteStore::open(&path).unwrap();
        let prior = store.recent().unwrap();
        assert_eq!(prior[0].audio_peak_percent, Some(42.0));
        assert_eq!(prior[0].audio_input_peak_percent, None);
        let zero = SystemObservation {
            captured_at_ms: 12000,
            interval_start_ms: Some(10000),
            audio_input_peak_percent: Some(0.0),
            ..Default::default()
        };
        let missing = SystemObservation {
            captured_at_ms: 14000,
            interval_start_ms: Some(12000),
            errors: vec!["Audio input: unavailable".into()],
            ..Default::default()
        };
        store.append(&[zero.clone(), missing.clone()]).unwrap();
        drop(store);
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(
            &store.recent().unwrap()[1..],
            &[zero.clone(), missing.clone()]
        );
        let page = SqliteStore::query(&path, 11000, 15000, 1).unwrap();
        assert_eq!(page.observations[0].sample, zero);
        assert_eq!(page.observations[1].sample, missing);
        drop(store);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn schema_four_hardware_migration_preserves_history_and_round_trips_new_fields() {
        let path = std::env::temp_dir().join(format!(
            "tracel-hardware-{}-{}.sqlite3",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let old = Connection::open(&path).unwrap();
        for migration in MIGRATIONS.iter().take(4) {
            old.execute_batch(migration.sql).unwrap();
        }
        old.pragma_update(None, "user_version", 4).unwrap();
        old.execute("INSERT INTO system_samples(captured_at_ms,cpu_percent,errors_json,activity_present,background_observed) VALUES(10000,12,'[]',0,0)",[]).unwrap();
        drop(old);
        let mut store = SqliteStore::open(&path).unwrap();
        let prior = store.recent().unwrap();
        assert_eq!(prior[0].cpu_percent, Some(12.0));
        assert!(
            prior[0].gpus.is_none()
                && prior[0].battery.is_none()
                && prior[0].cpu_frequency_mhz.is_none()
        );
        let sample = SystemObservation {
            captured_at_ms: 12000,
            interval_start_ms: Some(10000),
            cpu_frequency_mhz: Some(3200.0),
            battery: Some(tracel_core::BatteryObservation {
                present: Some(true),
                percent: Some(0),
                plugged_in: Some(true),
                charging: Some(false),
            }),
            gpus: Some(vec![tracel_core::GpuObservation {
                id: "adapter-1".into(),
                name: "显卡".into(),
                utilization_percent: Some(0.0),
                dedicated_used_bytes: Some(0),
                shared_used_bytes: None,
                engines: vec![tracel_core::GpuEngineObservation {
                    id: "0".into(),
                    name: "3D".into(),
                    utilization_percent: 0.0,
                }],
            }]),
            ..Default::default()
        };
        store.append(&[sample.clone()]).unwrap();
        drop(store);
        let reopened = SqliteStore::open(&path).unwrap();
        let mut archived = sample.clone();
        archived.gpus.as_mut().unwrap()[0].engines.clear();
        assert_eq!(reopened.recent().unwrap()[1], archived);
        assert_eq!(
            SqliteStore::query(&path, 11000, 13000, 1)
                .unwrap()
                .observations[0]
                .sample,
            archived
        );
        drop(reopened);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn version_two_history_is_preserved_when_activity_columns_are_added() {
        let path = std::env::temp_dir().join(format!(
            "tracel-v2-{}-{}.sqlite3",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let old = Connection::open(&path).unwrap();
        for migration in MIGRATIONS.iter().take(2) {
            old.execute_batch(migration.sql).unwrap();
        }
        old.pragma_update(None, "user_version", 2).unwrap();
        old.execute("INSERT INTO observations(captured_at_ms,cpu_percent,errors_json) VALUES(10000,12,'[]')",[]).unwrap();
        drop(old);
        let migrated = SqliteStore::open(&path).unwrap();
        let history = migrated.recent().unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].cpu_percent, Some(12.0));
        assert!(history[0].activity.is_none());
        assert_eq!(
            migrated
                .connection
                .pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
                .unwrap(),
            MIGRATIONS.last().unwrap().version
        );
        drop(migrated);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn persistence_intervals_nulls_unicode_cursors_and_atomic_batch_failure() {
        let path = std::env::temp_dir().join(format!(
            "tracel-db-test-{}-{}.sqlite3",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut store = SqliteStore::open(&path).unwrap();
        let sample = SystemObservation {
            captured_at_ms: 10000,
            interval_start_ms: Some(8000),
            cpu_percent: Some(0.0),
            activity: Some(tracel_core::ActivityObservation {
                foreground: Some(tracel_core::WindowObservation {
                    process: tracel_core::ProcessObservation {
                        instance_id: "42:123".into(),
                        process_id: 42,
                        name: "Editor.exe".into(),
                        executable: Some("C:\\Editor.exe".into()),
                    },
                    window_id: "100".into(),
                    title: "测试文档".into(),
                }),
                background: Some(vec![]),
                idle_ms: Some(300000),
            }),
            media: Some(tracel_core::MediaObservation {
                title: "测试曲目".into(),
                artist: "Artist".into(),
                application: "player.app".into(),
                playback_status: "Playing".into(),
            }),
            errors: vec!["测试".into()],
            ..Default::default()
        };
        store.append(&[sample.clone()]).unwrap();
        // Second row violates interval constraint: the entire batch must roll back.
        assert!(store
            .append(&[
                sample.clone(),
                SystemObservation {
                    interval_start_ms: Some(20000),
                    ..sample.clone()
                }
            ])
            .is_err());
        assert_eq!(store.count().unwrap(), 1);
        drop(store);
        let reopened = SqliteStore::open(&path).unwrap();
        assert_eq!(reopened.recent().unwrap(), vec![sample.clone()]);
        let page = SqliteStore::query(&path, 9000, 11000, 0).unwrap();
        assert!(page.observations[0].sample.media.is_none());
        assert!(page.observations[0].sample.activity.is_none());
        assert_eq!(page.intervals.media[0].value, sample.media.clone().unwrap());
        assert_eq!(
            page.intervals.foreground[0].value,
            sample.activity.clone().unwrap().foreground.unwrap()
        );
        assert!(SqliteStore::query(&path, 9000, 11000, page.next_cursor)
            .unwrap()
            .observations
            .is_empty());
        assert_eq!(page.first_at_ms, Some(10000));
        let mut writer = reopened;
        writer
            .append(&[SystemObservation {
                captured_at_ms: 12000,
                ..sample.clone()
            }])
            .unwrap();
        let incremental = SqliteStore::query(&path, 9000, 13000, page.next_cursor).unwrap();
        assert_eq!(incremental.observations.len(), 1);
        assert_eq!(incremental.observations[0].sample.captured_at_ms, 12000);
        assert_eq!(
            writer
                .connection
                .query_row("SELECT COUNT(*) FROM process_instances", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            1,
            "process metadata must be deduplicated"
        );
        assert!(SqliteStore::query(&path, 0, 26 * 3600 * 1000, 0).is_err());
        drop(writer);
        // A future-version database must be rejected without rewriting its version or rows.
        let future = Connection::open(&path).unwrap();
        future.pragma_update(None, "user_version", 999).unwrap();
        drop(future);
        assert!(SqliteStore::open(&path).is_err());
        let future = Connection::open(&path).unwrap();
        assert_eq!(
            future
                .pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
                .unwrap(),
            999
        );
        assert_eq!(
            future
                .query_row("SELECT COUNT(*) FROM system_samples", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            2
        );
        drop(future);
        std::fs::remove_file(path).unwrap();
    }
}

fn unsigned(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<u64> {
    let value: i64 = row.get(index)?;
    u64::try_from(value).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            index,
            rusqlite::types::Type::Integer,
            Box::new(e),
        )
    })
}

#[cfg(test)]
#[path = "interval_tests.rs"]
mod interval_tests;
