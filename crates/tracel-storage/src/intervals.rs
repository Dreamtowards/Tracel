use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{BTreeSet, HashMap};
use tracel_core::{ProcessObservation, SystemObservation};

pub const TABLES: &[&str] = &[
    "app_presence_intervals",
    "foreground_intervals",
    "window_title_intervals",
    "media_intervals",
    "idle_intervals",
];

#[derive(Clone, Default)]
pub(crate) struct EntityCache {
    strings: HashMap<String, i64>,
    applications: HashMap<String, i64>,
    processes: HashMap<(i64, String, u32, String), i64>,
    windows: HashMap<(i64, String), i64>,
    media_items: HashMap<(i64, i64, i64), i64>,
    error_sets: HashMap<String, i64>,
}

impl EntityCache {
    fn trim_if_needed(&mut self) {
        if self.strings.len() > 4096 {
            self.strings.clear();
        }
        if self.processes.len() > 2048 {
            self.processes.clear();
            self.windows.clear();
        }
        if self.media_items.len() > 1024 {
            self.media_items.clear();
        }
        if self.error_sets.len() > 512 {
            self.error_sets.clear();
        }
    }
}

fn text_cached(db: &Connection, value: &str, cache: Option<&mut EntityCache>) -> rusqlite::Result<i64> {
    if let Some(cache) = cache.as_ref() {
        if let Some(&id) = cache.strings.get(value) {
            return Ok(id);
        }
    }
    db.execute(
        "INSERT INTO strings(value) VALUES(?1) ON CONFLICT DO NOTHING",
        [value],
    )?;
    let id: i64 = db.query_row("SELECT id FROM strings WHERE value=?1", [value], |r| {
        r.get(0)
    })?;
    if let Some(cache) = cache {
        cache.strings.insert(value.to_string(), id);
    }
    Ok(id)
}

fn process_cached(
    db: &Connection,
    p: &ProcessObservation,
    mut cache: Option<&mut EntityCache>,
) -> rusqlite::Result<i64> {
    let key = p
        .executable
        .as_ref()
        .map(|path| format!("exe:{}", path.to_lowercase()))
        .unwrap_or_else(|| format!("instance:{}", p.instance_id));
    let app = if let Some(id) = cache.as_ref().and_then(|c| c.applications.get(&key).copied()) {
        id
    } else {
        db.execute(
            "INSERT INTO applications(identity_key,executable) VALUES(?1,?2) ON CONFLICT DO NOTHING",
            params![key, p.executable],
        )?;
        let id: i64 = db.query_row(
            "SELECT id FROM applications WHERE identity_key=?1",
            [&key],
            |r| r.get(0),
        )?;
        if let Some(c) = cache.as_mut() {
            c.applications.insert(key, id);
        }
        id
    };
    let pkey = (app, p.instance_id.clone(), p.process_id, p.name.clone());
    if let Some(id) = cache.as_ref().and_then(|c| c.processes.get(&pkey).copied()) {
        return Ok(id);
    }
    db.execute(
        "INSERT INTO process_instances(application_id,instance_key,process_id,name) VALUES(?1,?2,?3,?4) ON CONFLICT DO NOTHING",
        params![app, p.instance_id, p.process_id, p.name],
    )?;
    let id: i64 = db.query_row(
        "SELECT id FROM process_instances WHERE application_id=?1 AND instance_key=?2 AND process_id=?3 AND name=?4",
        params![app, p.instance_id, p.process_id, p.name],
        |r| r.get(0),
    )?;
    if let Some(c) = cache {
        c.processes.insert(pkey, id);
    }
    Ok(id)
}

fn mark_l2_span(dirty: &mut BTreeSet<u64>, start_ms: i64, end_ms: i64) {
    if start_ms >= end_ms || end_ms <= 0 {
        return;
    }
    let s = start_ms.max(0) as u64;
    let e = end_ms as u64;
    let mut b = (s / super::rollups::L2_MS) * super::rollups::L2_MS;
    let last_b = ((e - 1) / super::rollups::L2_MS) * super::rollups::L2_MS;
    while b <= last_b {
        dirty.insert(b);
        b += super::rollups::L2_MS;
    }
}

/// State equality is expressed with normalized entity IDs; only adjacent confirmed samples merge.
fn state(
    db: &Connection,
    table: &str,
    columns: &[(&str, rusqlite::types::Value)],
    previous: Option<i64>,
    id: i64,
    start: i64,
    end: i64,
) -> rusqlite::Result<()> {
    // Table/column names are private constants, never IPC or data input.
    let condition = columns
        .iter()
        .map(|(name, _)| format!("{name}=?"))
        .collect::<Vec<_>>()
        .join(" AND ");
    let mut values = columns.iter().map(|(_, v)| v.clone()).collect::<Vec<_>>();
    values.push(previous.unwrap_or(-1).into());
    let prior: Option<i64> = db
        .query_row(
            &format!(
                "SELECT id FROM {table} WHERE {}last_sample_id=? LIMIT 1",
                if condition.is_empty() {
                    String::new()
                } else {
                    format!("{condition} AND ")
                }
            ),
            rusqlite::params_from_iter(values),
            |r| r.get(0),
        )
        .optional()?;
    if let Some(prior) = prior {
        db.execute(
            &format!("UPDATE {table} SET end_ms=?1,last_sample_id=?2 WHERE id=?3"),
            params![end, id, prior],
        )?;
    } else {
        let names = columns
            .iter()
            .map(|(name, _)| *name)
            .collect::<Vec<_>>()
            .join(",");
        let mut values = columns.iter().map(|(_, v)| v.clone()).collect::<Vec<_>>();
        values.extend([start.into(), end.into(), id.into(), id.into()]);
        db.execute(
            &format!(
                "INSERT INTO {table}({}start_ms,end_ms,first_sample_id,last_sample_id) VALUES({})",
                if names.is_empty() {
                    String::new()
                } else {
                    format!("{names},")
                },
                vec!["?"; values.len()].join(",")
            ),
            rusqlite::params_from_iter(values),
        )?;
    }
    Ok(())
}

pub fn write(
    db: &Connection,
    s: &SystemObservation,
    original_id: Option<i64>,
    allow_continuation: bool,
    compact: bool,
) -> Result<i64, String> {
    let mut dirty = BTreeSet::new();
    write_impl(db, s, original_id, allow_continuation, compact, false, None, &mut dirty)
}

pub(crate) fn write_v11(
    db: &Connection,
    s: &SystemObservation,
    allow_continuation: bool,
    cache: &mut EntityCache,
    dirty_activity_l2: &mut BTreeSet<u64>,
) -> Result<i64, String> {
    cache.trim_if_needed();
    write_impl(db, s, None, allow_continuation, true, true, Some(cache), dirty_activity_l2)
}

#[allow(clippy::too_many_arguments)]
fn write_impl(
    db: &Connection,
    s: &SystemObservation,
    original_id: Option<i64>,
    allow_continuation: bool,
    compact: bool,
    schema_v11: bool,
    mut cache: Option<&mut EntityCache>,
    dirty_activity_l2: &mut BTreeSet<u64>,
) -> Result<i64, String> {
    let integer = |v: u64| {
        i64::try_from(v).map_err(|_| "Value exceeds SQLite signed integer range".to_string())
    };
    let start = integer(s.captured_at_ms)?;
    let end = start
        .checked_add(2000)
        .ok_or("Timestamp exceeds interval range")?;
    let interval = s.interval_start_ms.map(integer).transpose()?;
    let last: Option<(i64, i64)> = db
        .query_row(
            "SELECT id,captured_at_ms FROM system_samples ORDER BY id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let previous = last
        .filter(|(_, time)| {
            allow_continuation && interval == Some(*time) && start > *time && start - *time <= 6000
        })
        .map(|(id, _)| id);
    if let Some((last_id, last_time)) = last.filter(|(_, time)| allow_continuation && start > *time)
    {
        // The next observation bounds the old sample's hold support, even if state changes.
        let bound = if previous.is_some() {
            start
        } else {
            (last_time + 2000).min(start)
        };
        for table in TABLES {
            let changed = db
                .execute(
                    &format!("UPDATE {table} SET end_ms=?1 WHERE last_sample_id=?2"),
                    params![bound, last_id],
                )
                .map_err(|e| e.to_string())?;
            if changed > 0 && (*table == "foreground_intervals" || *table == "idle_intervals") {
                mark_l2_span(dirty_activity_l2, last_time, bound.max(last_time + 2000));
            }
        }
    }
    let activity = s.activity.as_ref();
    let background_observed = activity.is_some_and(|a| a.background.is_some());
    let idle = activity.and_then(|a| a.idle_ms).map(integer).transpose()?;
    if compact {
        let error_set = if s.errors.is_empty() {
            None
        } else {
            let payload = serde_json::to_string(&s.errors).map_err(|e| e.to_string())?;
            if let Some(id) = cache.as_ref().and_then(|c| c.error_sets.get(&payload).copied()) {
                Some(id)
            } else {
                db.execute(
                    "INSERT INTO collector_error_sets(payload) VALUES(?1) ON CONFLICT DO NOTHING",
                    [&payload],
                )
                .map_err(|e| e.to_string())?;
                let id: i64 = db
                    .query_row(
                        "SELECT id FROM collector_error_sets WHERE payload=?1",
                        [&payload],
                        |row| row.get(0),
                    )
                    .map_err(|e| e.to_string())?;
                if let Some(c) = cache.as_mut() {
                    c.error_sets.insert(payload, id);
                }
                Some(id)
            }
        };
        if schema_v11 {
            db.execute(
                "INSERT INTO system_samples(captured_at_ms,interval_start_ms,activity_present,background_observed,idle_ms,error_set_id) VALUES(?1,?2,?3,?4,?5,?6)",
                params![start, interval, activity.is_some(), background_observed, idle, error_set],
            )
            .map_err(|e| e.to_string())?;
        } else {
            db.execute(
                "INSERT INTO system_samples(captured_at_ms,interval_start_ms,errors_json,activity_present,background_observed,idle_ms,numeric_encoded,error_set_id) VALUES(?1,?2,'',?3,?4,?5,1,?6)",
                params![start, interval, activity.is_some(), background_observed, idle, error_set],
            )
            .map_err(|e| e.to_string())?;
        }
    } else {
        db.execute("INSERT INTO system_samples(id,captured_at_ms,interval_start_ms,cpu_percent,memory_used_bytes,memory_total_bytes,network_receive,network_send,disk_read,disk_write,audio_peak,errors_json,activity_present,background_observed,idle_ms) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)", params![original_id,start,interval,s.cpu_percent,s.memory_used_bytes.map(integer).transpose()?,s.memory_total_bytes.map(integer).transpose()?,s.network_receive_bytes_per_second,s.network_send_bytes_per_second,s.disk_read_bytes_per_second,s.disk_write_bytes_per_second,s.audio_peak_percent,serde_json::to_string(&s.errors).map_err(|e|e.to_string())?,activity.is_some(),background_observed,idle]).map_err(|e|e.to_string())?;
    }
    let id = db.last_insert_rowid();
    // Legacy migration 4 has no input column; old observations always have None.
    if !compact && s.audio_input_peak_percent.is_some() {
        db.execute(
            "UPDATE system_samples SET audio_input_peak=?1 WHERE id=?2",
            params![s.audio_input_peak_percent, id],
        )
        .map_err(|e| e.to_string())?;
    }
    // Legacy migration 4 runs this writer before the hardware columns exist.
    if !compact && (s.cpu_frequency_mhz.is_some() || s.gpus.is_some() || s.battery.is_some()) {
        db.execute("UPDATE system_samples SET cpu_frequency_mhz=?1,gpus_json=?2,battery_json=?3 WHERE id=?4", params![s.cpu_frequency_mhz,
            s.gpus.as_ref().map(serde_json::to_string).transpose().map_err(|e|e.to_string())?,
            s.battery.as_ref().map(serde_json::to_string).transpose().map_err(|e|e.to_string())?,id]).map_err(|e|e.to_string())?;
    }
    let result = (|| -> rusqlite::Result<()> {
        if let Some(activity) = activity {
            if let Some(background) = &activity.background {
                let mut seen = std::collections::HashSet::new();
                for p in background {
                    let pid = process_cached(db, p, cache.as_deref_mut())?;
                    if seen.insert(pid) {
                        state(
                            db,
                            "app_presence_intervals",
                            &[("process_instance_id", pid.into())],
                            previous,
                            id,
                            start,
                            end,
                        )?;
                    }
                }
            }
            if let Some(window) = &activity.foreground {
                let pid = process_cached(db, &window.process, cache.as_deref_mut())?;
                let wkey = (pid, window.window_id.clone());
                let wid: i64 = if let Some(cached) = cache.as_ref().and_then(|c| c.windows.get(&wkey).copied()) {
                    cached
                } else {
                    db.execute("INSERT INTO windows(process_instance_id,handle) VALUES(?1,?2) ON CONFLICT DO NOTHING",params![pid,window.window_id])?;
                    let wid: i64 = db.query_row(
                        "SELECT id FROM windows WHERE process_instance_id=?1 AND handle=?2",
                        params![pid, window.window_id],
                        |r| r.get(0),
                    )?;
                    if let Some(c) = cache.as_mut() {
                        c.windows.insert(wkey, wid);
                    }
                    wid
                };
                let title = text_cached(db, &window.title, cache.as_deref_mut())?;
                state(
                    db,
                    "foreground_intervals",
                    &[("window_id", wid.into())],
                    previous,
                    id,
                    start,
                    end,
                )?;
                mark_l2_span(dirty_activity_l2, start, end);
                state(
                    db,
                    "window_title_intervals",
                    &[("window_id", wid.into()), ("title_id", title.into())],
                    previous,
                    id,
                    start,
                    end,
                )?;
            }
            if activity.idle_ms.is_some_and(|ms| ms >= 300000) {
                state(db, "idle_intervals", &[], previous, id, start, end)?;
                mark_l2_span(dirty_activity_l2, start, end);
            }
        }
        if let Some(media) = &s.media {
            let title = text_cached(db, &media.title, cache.as_deref_mut())?;
            let artist = text_cached(db, &media.artist, cache.as_deref_mut())?;
            let source = text_cached(db, &media.application, cache.as_deref_mut())?;
            let mkey = (title, artist, source);
            let item: i64 = if let Some(cached) = cache.as_ref().and_then(|c| c.media_items.get(&mkey).copied()) {
                cached
            } else {
                db.execute("INSERT INTO media_items(title_id,artist_id,source_id) VALUES(?1,?2,?3) ON CONFLICT DO NOTHING",params![title,artist,source])?;
                let item: i64 = db.query_row(
                    "SELECT id FROM media_items WHERE title_id=?1 AND artist_id=?2 AND source_id=?3",
                    params![title, artist, source],
                    |r| r.get(0),
                )?;
                if let Some(c) = cache.as_mut() {
                    c.media_items.insert(mkey, item);
                }
                item
            };
            state(
                db,
                "media_intervals",
                &[
                    ("media_item_id", item.into()),
                    ("playback_status", media.playback_status.clone().into()),
                ],
                previous,
                id,
                start,
                end,
            )?;
        }
        Ok(())
    })();
    result.map_err(|e| e.to_string())?;
    Ok(id)
}

/// Convert legacy snapshots inside the same migration transaction, preserving IDs and every sample.
pub fn migrate(db: &Connection) -> Result<(), String> {
    let mut statement=db.prepare("SELECT o.id,o.captured_at_ms,o.interval_start_ms,o.cpu_percent,o.memory_used_bytes,o.memory_total_bytes,o.network_receive,o.network_send,o.disk_read,o.disk_write,o.audio_peak,o.media_json,o.errors_json,(SELECT payload FROM activity_values WHERE id=o.foreground_id),(SELECT payload FROM activity_values WHERE id=o.background_id),o.idle_ms,CASE WHEN o.foreground_id IS NULL AND o.background_id IS NULL AND o.idle_ms IS NULL THEN 0 ELSE 1 END FROM observations o ORDER BY o.id").map_err(|e|e.to_string())?;
    let rows = statement
        .query_map([], super::sqlite::decode)
        .map_err(|e| e.to_string())?;
    let mut continuation = false;
    for row in rows {
        let row = row.map_err(|e| e.to_string())?;
        write(db, &row.sample, Some(row.id as i64), continuation, false)?;
        continuation = true;
    }
    drop(statement);
    db.execute_batch("DROP TABLE observations; DROP TABLE activity_values;")
        .map_err(|e| e.to_string())
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Interval<T> {
    pub id: i64,
    pub start_ms: u64,
    pub end_ms: u64,
    pub value: T,
}
#[derive(Debug, serde::Serialize)]
pub struct StateIntervals {
    pub apps: Vec<Interval<tracel_core::ProcessObservation>>,
    pub foreground: Vec<Interval<tracel_core::WindowObservation>>,
    pub media: Vec<Interval<tracel_core::MediaObservation>>,
    pub idle: Vec<Interval<()>>,
}
fn process_row(r: &rusqlite::Row<'_>, at: usize) -> rusqlite::Result<ProcessObservation> {
    Ok(ProcessObservation {
        instance_id: r.get(at)?,
        process_id: r.get(at + 1)?,
        name: r.get(at + 2)?,
        executable: r.get(at + 3)?,
    })
}
pub fn query(db: &Connection, start: u64, end: u64) -> Result<StateIntervals, String> {
    query_mode(db, start, end, false)
}
pub fn query_display(db: &Connection, start: u64, end: u64) -> Result<StateIntervals, String> {
    query_mode(db, start, end, true)
}
fn query_mode(
    db: &Connection,
    start: u64,
    end: u64,
    coalesce: bool,
) -> Result<StateIntervals, String> {
    fn read<T, F: FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>>(
        db: &Connection,
        sql: &str,
        start: u64,
        end: u64,
        mut value: F,
    ) -> Result<Vec<Interval<T>>, String> {
        let mut statement = db.prepare(sql).map_err(|e| e.to_string())?;
        let rows = statement
            .query_map(params![start as i64, end as i64], |r| {
                Ok(Interval {
                    id: r.get(0)?,
                    start_ms: r.get::<_, i64>(1)? as u64,
                    end_ms: r.get::<_, i64>(2)? as u64,
                    value: value(r)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let values: Vec<_> = rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?;
        if values.len() > 50000 {
            return Err("Too many state intervals for this day".into());
        }
        Ok(values)
    }
    // Exclude unidentified apps before merging or counting toward the display budget.
    // Merge only the same process identity, preserving every genuine gap.
    let apps_sql = if coalesce {
        "WITH ordered AS (
            SELECT i.id,i.start_ms,i.end_ms,i.process_instance_id,p.instance_key,p.process_id,p.name,a.executable,
                MAX(i.end_ms) OVER (PARTITION BY i.process_instance_id ORDER BY i.start_ms,i.end_ms,i.id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prior_end
            FROM app_presence_intervals i
            JOIN process_instances p ON p.id=i.process_instance_id
            JOIN applications a ON a.id=p.application_id
            WHERE i.start_ms<?2 AND i.end_ms>?1 AND trim(a.executable)<>''
        ), marked AS (
            SELECT *,SUM(CASE WHEN prior_end IS NULL OR start_ms>prior_end THEN 1 ELSE 0 END)
                OVER (PARTITION BY process_instance_id ORDER BY start_ms,end_ms,id) AS island FROM ordered
        )
        SELECT MIN(id) AS id,MIN(start_ms) AS start_ms,MAX(end_ms) AS end_ms,instance_key,process_id,name,executable
        FROM marked GROUP BY process_instance_id,island ORDER BY start_ms,id LIMIT 50001"
    } else {
        "SELECT i.id,i.start_ms,i.end_ms,p.instance_key,p.process_id,p.name,a.executable FROM app_presence_intervals i JOIN process_instances p ON p.id=i.process_instance_id JOIN applications a ON a.id=p.application_id WHERE i.start_ms<?2 AND i.end_ms>?1 ORDER BY i.start_ms,i.id LIMIT 50001"
    };
    let apps = read(db, apps_sql, start, end, |r| process_row(r, 3))?;
    // Split foreground focus by title transitions at query time; changing a title never splits app presence.
    let foreground=read(db,"SELECT t.id,MAX(f.start_ms,t.start_ms),MIN(f.end_ms,t.end_ms),p.instance_key,p.process_id,p.name,a.executable,w.handle,s.value FROM foreground_intervals f JOIN windows w ON w.id=f.window_id JOIN process_instances p ON p.id=w.process_instance_id JOIN applications a ON a.id=p.application_id JOIN window_title_intervals t ON t.window_id=w.id AND t.start_ms<f.end_ms AND t.end_ms>f.start_ms AND t.first_sample_id<=f.last_sample_id AND t.last_sample_id>=f.first_sample_id JOIN strings s ON s.id=t.title_id WHERE f.start_ms<?2 AND f.end_ms>?1 AND t.start_ms<?2 AND t.end_ms>?1 ORDER BY f.start_ms,t.start_ms,t.id LIMIT 50001",start,end,|r|Ok(tracel_core::WindowObservation {process:process_row(r,3)?,window_id:r.get(7)?,title:r.get(8)?}))?;
    let media=read(db,"SELECT i.id,i.start_ms,i.end_ms,t.value,a.value,s.value,i.playback_status FROM media_intervals i JOIN media_items m ON m.id=i.media_item_id JOIN strings t ON t.id=m.title_id JOIN strings a ON a.id=m.artist_id JOIN strings s ON s.id=m.source_id WHERE i.start_ms<?2 AND i.end_ms>?1 ORDER BY i.start_ms,i.id LIMIT 50001",start,end,|r|Ok(tracel_core::MediaObservation{title:r.get(3)?,artist:r.get(4)?,application:r.get(5)?,playback_status:r.get(6)?}))?;
    let idle=read(db,"SELECT id,start_ms,end_ms FROM idle_intervals WHERE start_ms<?2 AND end_ms>?1 ORDER BY start_ms,id LIMIT 50001",start,end,|_|Ok(()))?;
    if apps.len() + foreground.len() + media.len() + idle.len() > 50000 {
        return Err("Too many state intervals for this day".into());
    }
    Ok(StateIntervals {
        apps,
        foreground,
        media,
        idle,
    })
}
