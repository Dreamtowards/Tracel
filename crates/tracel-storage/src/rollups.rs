use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use tracel_core::SystemObservation;

pub(crate) const L1_MS: u64 = 60_000;
pub(crate) const L2_MS: u64 = 900_000;
pub(crate) const L3_MS: u64 = 3_600_000;
pub(crate) const MAX_SUPPORT_MS: u64 = 6_000;
pub(crate) const ISOLATED_GAUGE_MS: u64 = 2_000;

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct RollupBucket {
    pub weighted_sum: f64,
    pub covered_ms: u64,
    pub min_val: f64,
    pub max_val: f64,
}

impl RollupBucket {
    pub fn add(&mut self, duration_ms: u64, value: f64) {
        if duration_ms == 0 || !value.is_finite() {
            return;
        }
        if self.covered_ms == 0 {
            self.min_val = value;
            self.max_val = value;
        } else {
            self.min_val = self.min_val.min(value);
            self.max_val = self.max_val.max(value);
        }
        self.weighted_sum += value * duration_ms as f64;
        self.covered_ms += duration_ms;
    }

    pub fn merge(&mut self, other: &RollupBucket) {
        if other.covered_ms == 0 {
            return;
        }
        if self.covered_ms == 0 {
            *self = *other;
        } else {
            self.weighted_sum += other.weighted_sum;
            self.covered_ms += other.covered_ms;
            self.min_val = self.min_val.min(other.min_val);
            self.max_val = self.max_val.max(other.max_val);
        }
    }
}

pub(crate) fn gpu_identity(id: &str) -> String {
    id.to_lowercase()
}

pub(crate) fn collect_rate_metrics(sample: &SystemObservation) -> Vec<(String, f64)> {
    let mut out = Vec::new();
    let mut push = |key: String, val: Option<f64>| {
        if let Some(v) = val.filter(|v| v.is_finite()) {
            out.push((key, v));
        }
    };
    push("cpu".into(), sample.cpu_percent);
    push("download".into(), sample.network_receive_bytes_per_second);
    push("upload".into(), sample.network_send_bytes_per_second);
    push("read".into(), sample.disk_read_bytes_per_second);
    push("write".into(), sample.disk_write_bytes_per_second);
    if let Some(gpus) = &sample.gpus {
        let mut by_id: HashMap<String, f64> = HashMap::new();
        for gpu in gpus {
            if let Some(u) = gpu.utilization_percent.filter(|v| v.is_finite()) {
                let id = gpu_identity(&gpu.id);
                by_id
                    .entry(id)
                    .and_modify(|cur| *cur = cur.max(u))
                    .or_insert(u);
            }
        }
        for (id, u) in by_id {
            out.push((format!("gpu:{id}:total"), u));
        }
    }
    out
}

pub(crate) fn collect_gauge_metrics(sample: &SystemObservation) -> Vec<(String, f64)> {
    let mut out = Vec::new();
    let mut push = |key: String, val: Option<f64>| {
        if let Some(v) = val.filter(|v| v.is_finite()) {
            out.push((key, v));
        }
    };
    push("ram".into(), sample.memory_used_bytes.map(|v| v as f64));
    push("ram_total".into(), sample.memory_total_bytes.map(|v| v as f64));
    push("audio".into(), sample.audio_peak_percent);
    push("audio_input".into(), sample.audio_input_peak_percent);
    if let Some(battery) = &sample.battery {
        push("battery_present".into(), battery.present.map(|v| if v { 1.0 } else { 0.0 }));
        push("battery".into(), battery.percent.map(|v| v as f64));
        push("plugged_in".into(), battery.plugged_in.map(|v| if v { 1.0 } else { 0.0 }));
        push("charging".into(), battery.charging.map(|v| if v { 1.0 } else { 0.0 }));
    }
    if let Some(gpus) = &sample.gpus {
        for gpu in gpus {
            let id = gpu_identity(&gpu.id);
            push(format!("gpu:{id}:dedicated"), gpu.dedicated_used_bytes.map(|v| v as f64));
            push(format!("gpu:{id}:shared"), gpu.shared_used_bytes.map(|v| v as f64));
        }
    }
    out
}

pub(crate) fn rate_support(sample: &SystemObservation) -> Option<(u64, u64)> {
    let iv = sample.interval_start_ms?;
    if iv < sample.captured_at_ms && sample.captured_at_ms - iv <= MAX_SUPPORT_MS {
        Some((iv, sample.captured_at_ms))
    } else {
        None
    }
}

pub(crate) fn gauge_support(
    current: &SystemObservation,
    next: Option<&SystemObservation>,
) -> Option<(u64, u64)> {
    let start = current.captured_at_ms;
    let end = match next {
        Some(n) => {
            let continuous = n.interval_start_ms == Some(start)
                && n.captured_at_ms > start
                && n.captured_at_ms - start <= MAX_SUPPORT_MS;
            if continuous {
                n.captured_at_ms
            } else {
                start.saturating_add(ISOLATED_GAUGE_MS).min(n.captured_at_ms)
            }
        }
        None => start.saturating_add(ISOLATED_GAUGE_MS),
    };
    (start < end).then_some((start, end))
}

fn split_into_buckets<F>(start_ms: u64, end_ms: u64, bucket_ms: u64, mut f: F)
where
    F: FnMut(u64, u64),
{
    let mut left = start_ms;
    while left < end_ms {
        let bucket = (left / bucket_ms) * bucket_ms;
        let right = end_ms.min(bucket + bucket_ms);
        f(bucket, right - left);
        left = right;
    }
}

fn upsert_metric_interval(
    db: &Connection,
    level: u8,
    bucket_ms: u64,
    metric_key: &str,
    start_ms: u64,
    end_ms: u64,
    value: f64,
) -> Result<(), String> {
    if start_ms >= end_ms || !value.is_finite() {
        return Ok(());
    }
    let mut stmt = db
        .prepare_cached(
            "INSERT INTO metric_rollups(level, metric_key, bucket_start_ms, weighted_sum, covered_ms, min_val, max_val)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(level, metric_key, bucket_start_ms) DO UPDATE SET
                weighted_sum = metric_rollups.weighted_sum + excluded.weighted_sum,
                covered_ms = metric_rollups.covered_ms + excluded.covered_ms,
                min_val = MIN(metric_rollups.min_val, excluded.min_val),
                max_val = MAX(metric_rollups.max_val, excluded.max_val)",
        )
        .map_err(|e| e.to_string())?;
    let mut err: Option<String> = None;
    split_into_buckets(start_ms, end_ms, bucket_ms, |bucket, dur| {
        if err.is_some() {
            return;
        }
        if let Err(e) = stmt.execute(params![
            level as i64,
            metric_key,
            bucket as i64,
            value * dur as f64,
            dur as i64,
            value,
            value,
        ]) {
            err = Some(e.to_string());
        }
    });
    if let Some(e) = err {
        return Err(e);
    }
    Ok(())
}

pub(crate) fn upsert_interval_all_levels(
    db: &Connection,
    metric_key: &str,
    start_ms: u64,
    end_ms: u64,
    value: f64,
) -> Result<(), String> {
    upsert_metric_interval(db, 1, L1_MS, metric_key, start_ms, end_ms, value)?;
    upsert_metric_interval(db, 2, L2_MS, metric_key, start_ms, end_ms, value)?;
    upsert_metric_interval(db, 3, L3_MS, metric_key, start_ms, end_ms, value)?;
    Ok(())
}

/// Recompute L1 metric_rollups for `[min_bucket_ms, max_bucket_ms]` inclusive from L0,
/// preserving exact non-overlapping rate-union semantics and open-tail gauge semantics,
/// then cascade exact L1 -> L2 -> L3 summaries for touched buckets.
pub(crate) fn recompute_metric_minutes(
    db: &Connection,
    min_bucket_ms: u64,
    max_bucket_ms: u64,
) -> Result<(), String> {
    if min_bucket_ms > max_bucket_ms {
        return Ok(());
    }
    let window_start = min_bucket_ms.saturating_sub(MAX_SUPPORT_MS);
    let window_end = max_bucket_ms.saturating_add(L1_MS + MAX_SUPPORT_MS);

    let max_row: Option<(i64, i64)> = db
        .query_row(
            "SELECT id, captured_at_ms FROM system_samples ORDER BY captured_at_ms DESC, id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let mut rows = load_observations_in_time_window(db, window_start, window_end)?;
    rows.sort_by_key(|(id, obs)| (obs.captured_at_ms, *id));

    // Delete existing L1 buckets in the target range.
    db.execute(
        "DELETE FROM metric_rollups WHERE level = 1 AND bucket_start_ms >= ?1 AND bucket_start_ms <= ?2",
        params![min_bucket_ms as i64, max_bucket_ms as i64],
    )
    .map_err(|e| e.to_string())?;

    // Accumulate L1 buckets in memory for `[min_bucket_ms, max_bucket_ms]`.
    let mut l1: BTreeMap<(String, u64), RollupBucket> = BTreeMap::new();
    let target_end_ms = max_bucket_ms.saturating_add(L1_MS);

    let mut add_clipped = |key: &str, s: u64, e: u64, val: f64| {
        let cs = s.max(min_bucket_ms);
        let ce = e.min(target_end_ms);
        if cs >= ce || !val.is_finite() {
            return;
        }
        split_into_buckets(cs, ce, L1_MS, |bucket, dur| {
            l1.entry((key.to_string(), bucket))
                .or_default()
                .add(dur, val);
        });
    };

    // 1. Rate metrics: sort by (interval_start_ms, captured_at_ms, id) and union per metric_key.
    let mut rate_rows: Vec<(u64, u64, u64, usize)> = Vec::new();
    for (idx, (id, obs)) in rows.iter().enumerate() {
        if let Some((iv, cap)) = rate_support(obs) {
            rate_rows.push((iv, cap, *id, idx));
        }
    }
    rate_rows.sort();
    let mut prev_rate_end: HashMap<String, u64> = HashMap::new();
    for (iv, cap, _, idx) in rate_rows {
        for (key, val) in collect_rate_metrics(&rows[idx].1) {
            let last_end = prev_rate_end.get(&key).copied().unwrap_or(0);
            let start = iv.max(last_end);
            if start < cap {
                add_clipped(&key, start, cap, val);
                prev_rate_end.insert(key, cap);
            }
        }
    }

    // 2. Gauge metrics: ordered by (captured_at_ms, id); stop before global latest row.
    for i in 0..rows.len() {
        let (id, obs) = &rows[i];
        let is_global_last = max_row.is_some_and(|(mid, mts)| *id as i64 == mid && obs.captured_at_ms as i64 == mts);
        if is_global_last {
            continue;
        }
        let next = rows.get(i + 1).map(|(_, o)| o);
        if let Some((gs, ge)) = gauge_support(obs, next) {
            for (key, val) in collect_gauge_metrics(obs) {
                add_clipped(&key, gs, ge, val);
            }
        }
    }

    if !l1.is_empty() {
        let mut insert_l1 = db
            .prepare_cached(
                "INSERT INTO metric_rollups(level, metric_key, bucket_start_ms, weighted_sum, covered_ms, min_val, max_val)
                 VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)",
            )
            .map_err(|e| e.to_string())?;
        for ((key, bucket), b) in l1 {
            if b.covered_ms > 0 {
                insert_l1
                    .execute(params![
                        key,
                        bucket as i64,
                        b.weighted_sum,
                        b.covered_ms as i64,
                        b.min_val,
                        b.max_val
                    ])
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    // Cascade L1 -> L2 -> L3 for touched L2 and L3 buckets.
    let min_l2 = (min_bucket_ms / L2_MS) * L2_MS;
    let max_l2 = (max_bucket_ms / L2_MS) * L2_MS;
    cascade_metric_level(db, 1, 2, L2_MS, min_l2, max_l2)?;

    let min_l3 = (min_bucket_ms / L3_MS) * L3_MS;
    let max_l3 = (max_bucket_ms / L3_MS) * L3_MS;
    cascade_metric_level(db, 2, 3, L3_MS, min_l3, max_l3)?;

    Ok(())
}

fn cascade_metric_level(
    db: &Connection,
    src_level: u8,
    dst_level: u8,
    dst_ms: u64,
    min_bucket: u64,
    max_bucket: u64,
) -> Result<(), String> {
    let mut bucket = min_bucket;
    while bucket <= max_bucket {
        let next_bucket = bucket + dst_ms;
        db.execute(
            "DELETE FROM metric_rollups WHERE level = ?1 AND bucket_start_ms = ?2",
            params![dst_level as i64, bucket as i64],
        )
        .map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO metric_rollups(level, metric_key, bucket_start_ms, weighted_sum, covered_ms, min_val, max_val)
             SELECT ?1, metric_key, ?2, SUM(weighted_sum), SUM(covered_ms), MIN(min_val), MAX(max_val)
             FROM metric_rollups
             WHERE level = ?3 AND bucket_start_ms >= ?2 AND bucket_start_ms < ?4
             GROUP BY metric_key",
            params![dst_level as i64, bucket as i64, src_level as i64, next_bucket as i64],
        )
        .map_err(|e| e.to_string())?;
        bucket = next_bucket;
    }
    Ok(())
}

/// Load L0 observations in `[start_ms, end_ms]` using `system_samples_time` index,
/// decoding numeric values via `compact::Reader` (plus pre-v11 inline columns if needed).
pub(crate) fn load_observations_in_time_window(
    db: &Connection,
    start_ms: u64,
    end_ms: u64,
) -> Result<Vec<(u64, SystemObservation)>, String> {
    let version: u32 = db
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let (errors, join) = super::sqlite::error_columns(db)?;
    let sql = if version >= 11 {
        format!(
            "SELECT s.id,s.captured_at_ms,s.interval_start_ms,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,{errors},NULL,NULL,NULL,0,NULL,NULL,NULL,NULL
             FROM system_samples s INDEXED BY system_samples_time {join}
             WHERE s.captured_at_ms >= ?1 AND s.captured_at_ms <= ?2
             ORDER BY s.captured_at_ms, s.id"
        )
    } else {
        format!(
            "SELECT s.id,s.captured_at_ms,s.interval_start_ms,s.cpu_percent,s.memory_used_bytes,s.memory_total_bytes,s.network_receive,s.network_send,s.disk_read,s.disk_write,s.audio_peak,NULL,{errors},NULL,NULL,NULL,0,s.cpu_frequency_mhz,s.gpus_json,s.battery_json,s.audio_input_peak
             FROM system_samples s INDEXED BY system_samples_time {join}
             WHERE s.captured_at_ms >= ?1 AND s.captured_at_ms <= ?2
             ORDER BY s.captured_at_ms, s.id"
        )
    };
    let mut stmt = db.prepare_cached(&sql).map_err(|e| e.to_string())?;
    let mut rows: Vec<_> = stmt
        .query_map(params![start_ms as i64, end_ms.min(i64::MAX as u64) as i64], super::sqlite::decode)
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let mut reader = super::compact::Reader::new(db);
    for row in &mut rows {
        reader.restore(row)?;
    }
    Ok(rows.into_iter().map(|r| (r.id, r.sample)).collect())
}

pub(crate) fn latest_observation(db: &Connection) -> Result<Option<(u64, SystemObservation)>, String> {
    let version: u32 = db
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let (errors, join) = super::sqlite::error_columns(db)?;
    let sql = if version >= 11 {
        format!(
            "SELECT s.id,s.captured_at_ms,s.interval_start_ms,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,{errors},NULL,NULL,NULL,0,NULL,NULL,NULL,NULL
             FROM system_samples s {join}
             ORDER BY s.captured_at_ms DESC, s.id DESC LIMIT 1"
        )
    } else {
        format!(
            "SELECT s.id,s.captured_at_ms,s.interval_start_ms,s.cpu_percent,s.memory_used_bytes,s.memory_total_bytes,s.network_receive,s.network_send,s.disk_read,s.disk_write,s.audio_peak,NULL,{errors},NULL,NULL,NULL,0,s.cpu_frequency_mhz,s.gpus_json,s.battery_json,s.audio_input_peak
             FROM system_samples s {join}
             ORDER BY s.captured_at_ms DESC, s.id DESC LIMIT 1"
        )
    };
    let mut row = db
        .query_row(&sql, [], super::sqlite::decode)
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(ref mut r) = row {
        let mut reader = super::compact::Reader::new(db);
        reader.restore(r)?;
    }
    Ok(row.map(|r| (r.id, r.sample)))
}

/// Recompute L2 (900s) `app_activity_rollups` for a set of dirty L2 bucket starts,
/// then cascade affected L3 (3600s) buckets.
pub(crate) fn recompute_activity_buckets(
    db: &Connection,
    dirty_l2_buckets: &BTreeSet<u64>,
    tail_scan: bool,
) -> Result<(), String> {
    if dirty_l2_buckets.is_empty() {
        return Ok(());
    }
    let mut dirty_l3 = BTreeSet::new();
    for &bucket in dirty_l2_buckets {
        let bucket_end = bucket + L2_MS;
        dirty_l3.insert((bucket / L3_MS) * L3_MS);
        db.execute(
            "DELETE FROM app_activity_rollups WHERE level = 2 AND bucket_start_ms = ?1",
            [bucket as i64],
        )
        .map_err(|e| e.to_string())?;

        // Near the live tail, foreground_end index only touches recent intervals.
        let fg_sql = if tail_scan {
            "SELECT p.application_id, MAX(f.start_ms, ?1) AS s, MIN(f.end_ms, ?2) AS e
             FROM foreground_intervals f INDEXED BY foreground_end
             JOIN windows w ON w.id = f.window_id
             JOIN process_instances p ON p.id = w.process_instance_id
             WHERE f.end_ms > ?1 AND f.start_ms < ?2
             ORDER BY s"
        } else {
            "SELECT p.application_id, MAX(f.start_ms, ?1) AS s, MIN(f.end_ms, ?2) AS e
             FROM foreground_intervals f
             JOIN windows w ON w.id = f.window_id
             JOIN process_instances p ON p.id = w.process_instance_id
             WHERE f.start_ms < ?2 AND f.end_ms > ?1
             ORDER BY s"
        };
        let mut fg_stmt = db.prepare_cached(fg_sql).map_err(|e| e.to_string())?;
        let fg_rows: Vec<(i64, u64, u64)> = fg_stmt
            .query_map(params![bucket as i64, bucket_end as i64], |r| {
                Ok((r.get(0)?, r.get::<_, i64>(1)? as u64, r.get::<_, i64>(2)? as u64))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        if fg_rows.is_empty() {
            continue;
        }

        let idle_sql = if tail_scan {
            "SELECT MAX(start_ms, ?1) AS s, MIN(end_ms, ?2) AS e
             FROM idle_intervals INDEXED BY idle_end
             WHERE end_ms > ?1 AND start_ms < ?2
             ORDER BY s"
        } else {
            "SELECT MAX(start_ms, ?1) AS s, MIN(end_ms, ?2) AS e
             FROM idle_intervals
             WHERE start_ms < ?2 AND end_ms > ?1
             ORDER BY s"
        };
        let mut idle_stmt = db.prepare_cached(idle_sql).map_err(|e| e.to_string())?;
        let idle_rows: Vec<(u64, u64)> = idle_stmt
            .query_map(params![bucket as i64, bucket_end as i64], |r| {
                Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;

        let idle_merged = merge_spans(idle_rows);
        let mut per_app: HashMap<i64, (u64, u64)> = HashMap::new();
        let mut idle_idx = 0usize;
        for (app_id, fs, fe) in fg_rows {
            if fs >= fe {
                continue;
            }
            let fg_dur = fe - fs;
            let idle_dur = overlap_with_sorted(&idle_merged, &mut idle_idx, fs, fe);
            let active_dur = fg_dur.saturating_sub(idle_dur);
            let entry = per_app.entry(app_id).or_default();
            entry.0 += fg_dur;
            entry.1 += active_dur;
        }
        let mut insert_l2 = db
            .prepare_cached(
                "INSERT INTO app_activity_rollups(level, bucket_start_ms, application_id, foreground_ms, active_ms)
                 VALUES (2, ?1, ?2, ?3, ?4)",
            )
            .map_err(|e| e.to_string())?;
        for (app_id, (fg_ms, act_ms)) in per_app {
            if fg_ms > 0 || act_ms > 0 {
                insert_l2
                    .execute(params![bucket as i64, app_id, fg_ms as i64, act_ms as i64])
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    for l3_bucket in dirty_l3 {
        let next_l3 = l3_bucket + L3_MS;
        db.execute(
            "DELETE FROM app_activity_rollups WHERE level = 3 AND bucket_start_ms = ?1",
            [l3_bucket as i64],
        )
        .map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO app_activity_rollups(level, bucket_start_ms, application_id, foreground_ms, active_ms)
             SELECT 3, ?1, application_id, SUM(foreground_ms), SUM(active_ms)
             FROM app_activity_rollups
             WHERE level = 2 AND bucket_start_ms >= ?1 AND bucket_start_ms < ?2
             GROUP BY application_id",
            params![l3_bucket as i64, next_l3 as i64],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) fn merge_spans(mut spans: Vec<(u64, u64)>) -> Vec<(u64, u64)> {
    spans.sort_unstable();
    let mut merged: Vec<(u64, u64)> = Vec::with_capacity(spans.len());
    for (s, e) in spans {
        if s >= e {
            continue;
        }
        if let Some(last) = merged.last_mut() {
            if s <= last.1 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    merged
}

pub(crate) fn overlap_with_sorted(
    sorted_merged: &[(u64, u64)],
    cursor: &mut usize,
    start: u64,
    end: u64,
) -> u64 {
    while *cursor < sorted_merged.len() && sorted_merged[*cursor].1 <= start {
        *cursor += 1;
    }
    let mut idx = *cursor;
    let mut sum = 0u64;
    while idx < sorted_merged.len() && sorted_merged[idx].0 < end {
        let s = sorted_merged[idx].0.max(start);
        let e = sorted_merged[idx].1.min(end);
        if s < e {
            sum += e - s;
        }
        idx += 1;
    }
    sum
}

/// Migrate a Schema 10 database to Schema 11 inside the migration transaction:
/// 1. Backfill `metric_rollups` (L1/L2/L3) from existing L0 observations.
/// 2. Backfill `app_activity_rollups` (L2/L3) from `foreground_intervals` + `idle_intervals`.
/// 3. Rebuild slimmed `system_samples` and recreate `archived_observations`.
pub(crate) fn migrate_v11(db: &Connection) -> Result<(), String> {
    backfill_metric_rollups(db)?;
    backfill_activity_rollups(db)?;
    slim_system_samples_table(db)?;
    Ok(())
}

fn backfill_metric_rollups(db: &Connection) -> Result<(), String> {
    let mut all_samples: Vec<(u64, SystemObservation)> = Vec::new();
    let mut cursor = i64::MIN;
    let mut reader = super::compact::Reader::new(db);
    let (errors, join) = super::sqlite::error_columns(db)?;
    let sql = format!(
        "SELECT s.id,s.captured_at_ms,s.interval_start_ms,s.cpu_percent,s.memory_used_bytes,s.memory_total_bytes,s.network_receive,s.network_send,s.disk_read,s.disk_write,s.audio_peak,NULL,{errors},NULL,NULL,NULL,0,s.cpu_frequency_mhz,s.gpus_json,s.battery_json,s.audio_input_peak
         FROM system_samples s {join}
         WHERE s.id > ?1
         ORDER BY s.id LIMIT 4096"
    );
    loop {
        let mut stmt = db.prepare_cached(&sql).map_err(|e| e.to_string())?;
        let batch: Vec<_> = stmt
            .query_map([cursor], super::sqlite::decode)
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        if batch.is_empty() {
            break;
        }
        for mut row in batch {
            cursor = row.id as i64;
            reader.restore(&mut row)?;
            all_samples.push((row.id, row.sample));
        }
    }
    if all_samples.is_empty() {
        return Ok(());
    }
    all_samples.sort_by_key(|(id, s)| (s.captured_at_ms, *id));

    let mut l1: BTreeMap<(String, u64), RollupBucket> = BTreeMap::new();
    let mut rate_rows: Vec<(u64, u64, u64, usize)> = Vec::new();
    for (idx, (id, s)) in all_samples.iter().enumerate() {
        if let Some((iv, cap)) = rate_support(s) {
            rate_rows.push((iv, cap, *id, idx));
        }
    }
    rate_rows.sort();
    let mut prev_rate_end: HashMap<String, u64> = HashMap::new();
    for (iv, cap, _, idx) in rate_rows {
        for (key, val) in collect_rate_metrics(&all_samples[idx].1) {
            let start = iv.max(prev_rate_end.get(&key).copied().unwrap_or(0));
            if start < cap {
                split_into_buckets(start, cap, L1_MS, |bucket, dur| {
                    l1.entry((key.clone(), bucket)).or_default().add(dur, val);
                });
                prev_rate_end.insert(key, cap);
            }
        }
    }

    // Gauge intervals for 0..len-1 (leave latest sample open-tail).
    for i in 0..all_samples.len().saturating_sub(1) {
        let (_, obs) = &all_samples[i];
        let next = &all_samples[i + 1].1;
        if let Some((gs, ge)) = gauge_support(obs, Some(next)) {
            for (key, val) in collect_gauge_metrics(obs) {
                split_into_buckets(gs, ge, L1_MS, |bucket, dur| {
                    l1.entry((key.clone(), bucket)).or_default().add(dur, val);
                });
            }
        }
    }

    let mut l2: BTreeMap<(String, u64), RollupBucket> = BTreeMap::new();
    let mut l3: BTreeMap<(String, u64), RollupBucket> = BTreeMap::new();
    let mut insert = db
        .prepare_cached(
            "INSERT INTO metric_rollups(level, metric_key, bucket_start_ms, weighted_sum, covered_ms, min_val, max_val)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .map_err(|e| e.to_string())?;
    for ((key, bucket), b) in &l1 {
        if b.covered_ms == 0 {
            continue;
        }
        insert
            .execute(params![
                1i64,
                key,
                *bucket as i64,
                b.weighted_sum,
                b.covered_ms as i64,
                b.min_val,
                b.max_val
            ])
            .map_err(|e| e.to_string())?;
        l2.entry((key.clone(), (*bucket / L2_MS) * L2_MS))
            .or_default()
            .merge(b);
    }
    for ((key, bucket), b) in &l2 {
        if b.covered_ms == 0 {
            continue;
        }
        insert
            .execute(params![
                2i64,
                key,
                *bucket as i64,
                b.weighted_sum,
                b.covered_ms as i64,
                b.min_val,
                b.max_val
            ])
            .map_err(|e| e.to_string())?;
        l3.entry((key.clone(), (*bucket / L3_MS) * L3_MS))
            .or_default()
            .merge(b);
    }
    for ((key, bucket), b) in &l3 {
        if b.covered_ms == 0 {
            continue;
        }
        insert
            .execute(params![
                3i64,
                key,
                *bucket as i64,
                b.weighted_sum,
                b.covered_ms as i64,
                b.min_val,
                b.max_val
            ])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn backfill_activity_rollups(db: &Connection) -> Result<(), String> {
    let mut fg_stmt = db
        .prepare(
            "SELECT p.application_id, f.start_ms, f.end_ms
             FROM foreground_intervals f
             JOIN windows w ON w.id = f.window_id
             JOIN process_instances p ON p.id = w.process_instance_id
             ORDER BY f.start_ms, f.id",
        )
        .map_err(|e| e.to_string())?;
    let fg_rows: Vec<(i64, u64, u64)> = fg_stmt
        .query_map([], |r| {
            Ok((r.get(0)?, r.get::<_, i64>(1)? as u64, r.get::<_, i64>(2)? as u64))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    if fg_rows.is_empty() {
        return Ok(());
    }

    let mut idle_stmt = db
        .prepare("SELECT start_ms, end_ms FROM idle_intervals ORDER BY start_ms, id")
        .map_err(|e| e.to_string())?;
    let idle_rows: Vec<(u64, u64)> = idle_stmt
        .query_map([], |r| {
            Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let idle_merged = merge_spans(idle_rows);

    let mut l2: BTreeMap<(u64, i64), (u64, u64)> = BTreeMap::new();
    let mut l3: BTreeMap<(u64, i64), (u64, u64)> = BTreeMap::new();
    let mut idle_cursor = 0usize;

    for (app_id, fs, fe) in fg_rows {
        if fs >= fe {
            continue;
        }
        // Advance idle_cursor to first idle interval ending after fs.
        while idle_cursor < idle_merged.len() && idle_merged[idle_cursor].1 <= fs {
            idle_cursor += 1;
        }
        let mut slice_idle_cursor = idle_cursor;
        split_into_buckets(fs, fe, L2_MS, |bucket, dur| {
            let slice_start = fs.max(bucket);
            let slice_end = slice_start + dur;
            let idle_dur = overlap_with_sorted(&idle_merged, &mut slice_idle_cursor, slice_start, slice_end);
            let active_dur = dur.saturating_sub(idle_dur);
            let e2 = l2.entry((bucket, app_id)).or_default();
            e2.0 += dur;
            e2.1 += active_dur;
            let b3 = (bucket / L3_MS) * L3_MS;
            let e3 = l3.entry((b3, app_id)).or_default();
            e3.0 += dur;
            e3.1 += active_dur;
        });
    }

    let mut insert = db
        .prepare_cached(
            "INSERT INTO app_activity_rollups(level, bucket_start_ms, application_id, foreground_ms, active_ms)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )
        .map_err(|e| e.to_string())?;
    for ((bucket, app_id), (fg_ms, act_ms)) in l2 {
        if fg_ms > 0 || act_ms > 0 {
            insert
                .execute(params![2i64, bucket as i64, app_id, fg_ms as i64, act_ms as i64])
                .map_err(|e| e.to_string())?;
        }
    }
    for ((bucket, app_id), (fg_ms, act_ms)) in l3 {
        if fg_ms > 0 || act_ms > 0 {
            insert
                .execute(params![3i64, bucket as i64, app_id, fg_ms as i64, act_ms as i64])
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn slim_system_samples_table(db: &Connection) -> Result<(), String> {
    db.execute_batch(
        "CREATE TABLE system_samples_v11 (
            id INTEGER PRIMARY KEY,
            captured_at_ms INTEGER NOT NULL CHECK(captured_at_ms >= 0),
            interval_start_ms INTEGER CHECK(interval_start_ms >= 0 AND interval_start_ms < captured_at_ms),
            activity_present INTEGER NOT NULL CHECK(activity_present IN (0,1)),
            background_observed INTEGER NOT NULL CHECK(background_observed IN (0,1)),
            idle_ms INTEGER CHECK(idle_ms >= 0),
            error_set_id INTEGER REFERENCES collector_error_sets(id)
        );
        INSERT INTO system_samples_v11(id, captured_at_ms, interval_start_ms, activity_present, background_observed, idle_ms, error_set_id)
        SELECT id, captured_at_ms, interval_start_ms, activity_present, background_observed, idle_ms, error_set_id FROM system_samples;
        DROP VIEW IF EXISTS archived_observations;
        DROP TABLE system_samples;
        ALTER TABLE system_samples_v11 RENAME TO system_samples;
        CREATE INDEX system_samples_time ON system_samples(captured_at_ms);
        CREATE VIEW archived_observations AS SELECT
            s.id, s.captured_at_ms, s.interval_start_ms,
            NULL AS cpu_percent, NULL AS memory_used_bytes, NULL AS memory_total_bytes,
            NULL AS network_receive, NULL AS network_send, NULL AS disk_read, NULL AS disk_write, NULL AS audio_peak,
            (SELECT json_object('title',t.value,'artist',a.value,'application',src.value,'playbackStatus',i.playback_status)
             FROM media_intervals i JOIN media_items m ON m.id=i.media_item_id
             JOIN strings t ON t.id=m.title_id JOIN strings a ON a.id=m.artist_id JOIN strings src ON src.id=m.source_id
             WHERE i.first_sample_id<=s.id AND i.last_sample_id>=s.id LIMIT 1) AS media_json,
            CASE WHEN s.error_set_id IS NOT NULL THEN err.payload ELSE '[]' END AS errors_json,
            (SELECT json_object('process',json_object('instanceId',p.instance_key,'processId',p.process_id,'name',p.name,'executable',a.executable),
             'windowId',w.handle,'title',t.value)
             FROM foreground_intervals f JOIN windows w ON w.id=f.window_id JOIN process_instances p ON p.id=w.process_instance_id
             JOIN applications a ON a.id=p.application_id JOIN window_title_intervals ti ON ti.window_id=w.id
             JOIN strings t ON t.id=ti.title_id
             WHERE f.first_sample_id<=s.id AND f.last_sample_id>=s.id AND ti.first_sample_id<=s.id AND ti.last_sample_id>=s.id LIMIT 1) AS foreground_json,
            CASE WHEN s.background_observed=0 THEN NULL ELSE
            (SELECT json_group_array(json(item)) FROM (SELECT json_object('instanceId',p.instance_key,'processId',p.process_id,'name',p.name,'executable',a.executable) AS item
             FROM app_presence_intervals i JOIN process_instances p ON p.id=i.process_instance_id JOIN applications a ON a.id=p.application_id
             WHERE i.first_sample_id<=s.id AND i.last_sample_id>=s.id ORDER BY p.process_id,p.instance_key)) END AS background_json,
            s.idle_ms, s.activity_present,
            NULL AS cpu_frequency_mhz, NULL AS gpus_json, NULL AS battery_json, NULL AS audio_input_peak
        FROM system_samples s LEFT JOIN collector_error_sets err ON err.id=s.error_set_id;"
    )
    .map_err(|e| e.to_string())
}
