use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    time::Duration,
};
use tracel_core::SystemObservation;

use crate::rollups::{
    collect_gauge_metrics, collect_rate_metrics, gauge_support, gpu_identity,
    latest_observation, load_observations_in_time_window, merge_spans, overlap_with_sorted,
    rate_support, RollupBucket, L1_MS, L2_MS, L3_MS, MAX_SUPPORT_MS,
};

const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
const MIB: f64 = 1024.0 * 1024.0;
const RAW_SPAN_LIMIT_MS: u64 = 2 * 3_600_000;
const FINE_STATE_SPAN_LIMIT_MS: u64 = 6 * 3_600_000;
const PIXEL_FG_SPAN_LIMIT_MS: u64 = 72 * 3_600_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineViewRequest {
    pub start_ms: u64,
    pub end_ms: u64,
    pub pixel_width: u32,
    pub now_ms: u64,
    #[serde(default = "default_true")]
    pub simplify_gpu_names: bool,
    #[serde(default)]
    pub show_software_gpus: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineAnalysisRequest {
    pub start_ms: u64,
    pub end_ms: u64,
    pub now_ms: u64,
    #[serde(default = "default_true")]
    pub simplify_gpu_names: bool,
    #[serde(default)]
    pub show_software_gpus: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineApp {
    pub id: String,
    pub name: String,
    pub exe: String,
    pub executable_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineGpuTrack {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineMetricExtrema {
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineMetricBucket {
    pub start_ms: u64,
    pub end_ms: u64,
    pub values: HashMap<String, f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coverage_sec: Option<HashMap<String, f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extrema: Option<HashMap<String, TimelineMetricExtrema>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineContextSpan {
    pub start_ms: u64,
    pub end_ms: u64,
    pub kind: String,
    pub title: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineForegroundBar {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub app_id: String,
    pub window_title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub process_instance_id: Option<String>,
    pub contexts: Vec<TimelineContextSpan>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelinePresenceBar {
    pub start_ms: u64,
    pub end_ms: u64,
    pub app_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineSpan {
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineMediaBar {
    pub start_ms: u64,
    pub end_ms: u64,
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineMetricMaxima {
    pub ram_gib: f64,
    pub net_mibs: f64,
    pub disk_mibs: f64,
    pub gpu_mem_gib: HashMap<String, f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineAppAnalysis {
    pub id: String,
    pub name: String,
    pub exe: String,
    pub executable_path: Option<String>,
    pub foreground_sec: f64,
    pub active_sec: f64,
    pub contexts: Vec<TimelineContextSpan>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineMetricStats {
    pub average: Option<f64>,
    pub peak: Option<f64>,
    pub total: f64,
    pub coverage: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineMediaAnalysis {
    pub start_ms: u64,
    pub end_ms: u64,
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub state: String,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineAnalysisResponse {
    pub apps: Vec<TimelineAppAnalysis>,
    pub metrics: HashMap<String, TimelineMetricStats>,
    pub active_sec: f64,
    pub foreground_sec: f64,
    pub afk_sec: f64,
    pub switches: u64,
    pub media: Vec<TimelineMediaAnalysis>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineViewResponse {
    pub detail_level: String,
    pub max_sample_span_ms: u64,
    pub first_at_ms: Option<u64>,
    pub last_at_ms: Option<u64>,
    pub apps: Vec<TimelineApp>,
    pub gpu_tracks: Vec<TimelineGpuTrack>,
    pub has_battery: bool,
    pub has_power: bool,
    pub has_audio_input: bool,
    pub metric_maxima: TimelineMetricMaxima,
    pub metrics: Vec<TimelineMetricBucket>,
    pub foreground: Vec<TimelineForegroundBar>,
    pub background: Vec<TimelinePresenceBar>,
    pub afk: Vec<TimelineSpan>,
    pub media: Vec<TimelineMediaBar>,
    pub analysis: TimelineAnalysisResponse,
}

fn open_reader(path: &Path) -> Result<Connection, String> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    db.busy_timeout(Duration::from_secs(2))
        .map_err(|e| e.to_string())?;
    Ok(db)
}

fn archive_bounds(db: &Connection) -> Result<(Option<u64>, Option<u64>), String> {
    db.query_row(
        "SELECT (SELECT MIN(captured_at_ms) FROM system_samples),(SELECT MAX(captured_at_ms) FROM system_samples)",
        [],
        |row| {
            let start: Option<i64> = row.get(0)?;
            let end: Option<i64> = row.get(1)?;
            Ok((start.map(|v| v as u64), end.map(|v| v as u64)))
        },
    )
    .map_err(|e| e.to_string())
}

fn is_gpu_fallback_name(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("luid_") || lower.starts_with("gpu luid_") {
        return true;
    }
    if lower == "gpu" {
        return true;
    }
    if let Some(rest) = lower.strip_prefix("gpu ") {
        if rest.trim().chars().all(|c| c.is_ascii_digit()) {
            return true;
        }
    }
    false
}

fn is_software_gpu_name(name: &str) -> bool {
    name.trim().eq_ignore_ascii_case("Microsoft Basic Render Driver")
}

fn simplify_gpu_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for word in name.split_whitespace() {
        if word.eq_ignore_ascii_case("GeForce") {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    let trimmed = out.trim();
    let lower = trimmed.to_ascii_lowercase();
    let stripped = if lower.ends_with(" graphics") {
        &trimmed[..trimmed.len() - " graphics".len()]
    } else if lower.ends_with(" gpu") {
        &trimmed[..trimmed.len() - " gpu".len()]
    } else {
        trimmed
    };
    stripped.trim().to_string()
}

fn resolve_gpu_tracks(
    db: &Connection,
    observed_ids: &HashSet<String>,
    simplify: bool,
    show_software: bool,
) -> Result<(Vec<TimelineGpuTrack>, HashSet<String>), String> {
    let mut stmt = db
        .prepare_cached("SELECT identity, name FROM gpu_adapters ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;

    let mut order: Vec<String> = Vec::new();
    let mut resolved: HashMap<String, String> = HashMap::new();
    for row in rows {
        let (raw_id, raw_name) = row.map_err(|e| e.to_string())?;
        let id = gpu_identity(&raw_id);
        if !observed_ids.contains(&id) {
            continue;
        }
        if !resolved.contains_key(&id) {
            order.push(id.clone());
            resolved.insert(id.clone(), String::new());
        }
        if !is_gpu_fallback_name(&raw_name) {
            resolved.insert(id, raw_name.trim().to_string());
        }
    }
    // Include any observed IDs not in gpu_adapters (e.g. if synthetic/unregistered).
    let mut extra: Vec<String> = observed_ids
        .iter()
        .filter(|id| !resolved.contains_key(*id))
        .cloned()
        .collect();
    extra.sort();
    for id in extra {
        order.push(id.clone());
        resolved.insert(id, String::new());
    }

    let mut tracks = Vec::new();
    let mut visible_ids = HashSet::new();
    for id in order {
        let full = resolved.get(&id).map(String::as_str).unwrap_or("");
        if !show_software && is_software_gpu_name(full) {
            continue;
        }
        let display = if full.is_empty() {
            format!("GPU {}", tracks.len() + 1)
        } else if simplify {
            simplify_gpu_name(full)
        } else {
            full.to_string()
        };
        visible_ids.insert(id.clone());
        tracks.push(TimelineGpuTrack { id, name: display });
    }
    Ok((tracks, visible_ids))
}

fn to_ui_key_and_scale(db_key: &str) -> Option<(String, f64)> {
    match db_key {
        "cpu" => Some(("cpu".into(), 1.0)),
        "ram" => Some(("ram".into(), 1.0 / GIB)),
        "download" => Some(("download".into(), 1.0 / MIB)),
        "upload" => Some(("upload".into(), 1.0 / MIB)),
        "read" => Some(("read".into(), 1.0 / MIB)),
        "write" => Some(("write".into(), 1.0 / MIB)),
        "audio" => Some(("audio".into(), 1.0)),
        "audio_input" => Some(("audioInput".into(), 1.0)),
        "battery" => Some(("battery".into(), 1.0)),
        "plugged_in" => Some(("pluggedIn".into(), 1.0)),
        "charging" => Some(("charging".into(), 1.0)),
        _ if db_key.starts_with("gpu:") => {
            if db_key.ends_with(":total") {
                Some((db_key.to_string(), 1.0))
            } else if db_key.ends_with(":dedicated") || db_key.ends_with(":shared") {
                Some((db_key.to_string(), 1.0 / GIB))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn gpu_id_from_key(key: &str) -> Option<&str> {
    let rest = key.strip_prefix("gpu:")?;
    let (id, _) = rest.rsplit_once(':')?;
    Some(id)
}

fn app_id_from_identity_key(identity_key: &str, executable: Option<&str>) -> String {
    if let Some(exe) = executable {
        format!("app:{}", exe.to_lowercase())
    } else if let Some(rest) = identity_key.strip_prefix("instance:") {
        format!("app:{rest}")
    } else if let Some(rest) = identity_key.strip_prefix("exe:") {
        format!("app:{rest}")
    } else {
        format!("app:{identity_key}")
    }
}

fn exe_basename(executable: Option<&str>) -> String {
    executable
        .and_then(|p| p.rsplit(['/', '\\']).next())
        .unwrap_or("")
        .to_string()
}

fn load_app_catalog(db: &Connection) -> Result<HashMap<i64, TimelineApp>, String> {
    let mut stmt = db
        .prepare_cached(
            "SELECT a.id, a.identity_key, a.executable,
                    COALESCE((SELECT p.name FROM process_instances p WHERE p.application_id = a.id ORDER BY p.id DESC LIMIT 1), '')
             FROM applications a",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let db_id: i64 = r.get(0)?;
            let identity_key: String = r.get(1)?;
            let executable: Option<String> = r.get(2)?;
            let name: String = r.get(3)?;
            let id = app_id_from_identity_key(&identity_key, executable.as_deref());
            let exe = exe_basename(executable.as_deref());
            Ok((
                db_id,
                TimelineApp {
                    id,
                    name: if name.is_empty() { exe.clone() } else { name },
                    exe,
                    executable_path: executable,
                },
            ))
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<HashMap<_, _>, _>>()
        .map_err(|e| e.to_string())
}

/// Evaluate exact L0 rate & gauge intervals clipped to `[clip_start, clip_end)` (rates)
/// and `[clip_start, gauge_clip_end)` (gauges), invoking `on_slice` per clipped slice.
fn eval_l0_window(
    db: &Connection,
    clip_start: u64,
    clip_end: u64,
    gauge_clip_end: u64,
    global_last: Option<(u64, u64)>,
    mut on_slice: impl FnMut(&str, u64, u64, f64),
) -> Result<(), String> {
    if clip_start >= clip_end && clip_start >= gauge_clip_end {
        return Ok(());
    }
    let q_start = clip_start.saturating_sub(MAX_SUPPORT_MS);
    let q_end = clip_end.max(gauge_clip_end).saturating_add(MAX_SUPPORT_MS);
    let mut rows = load_observations_in_time_window(db, q_start, q_end)?;
    if rows.is_empty() {
        return Ok(());
    }
    rows.sort_by_key(|(id, obs)| (obs.captured_at_ms, *id));

    // Rates: union newly covered tail in (interval_start, captured_at, id) order.
    if clip_start < clip_end {
        let mut rate_rows: Vec<(u64, u64, u64, usize)> = Vec::new();
        for (idx, (id, obs)) in rows.iter().enumerate() {
            if let Some((iv, cap)) = rate_support(obs) {
                rate_rows.push((iv, cap, *id, idx));
            }
        }
        rate_rows.sort();
        let mut prev_end: HashMap<String, u64> = HashMap::new();
        for (iv, cap, _, idx) in rate_rows {
            for (key, val) in collect_rate_metrics(&rows[idx].1) {
                let last_end = prev_end.get(&key).copied().unwrap_or(0);
                let s = iv.max(last_end);
                if s < cap {
                    let cs = s.max(clip_start);
                    let ce = cap.min(clip_end);
                    if cs < ce {
                        on_slice(&key, cs, ce, val);
                    }
                    prev_end.insert(key, cap);
                }
            }
        }
    }

    // Gauges: sample-and-hold using adjacent sample or global latest sample.
    if clip_start < gauge_clip_end {
        for i in 0..rows.len() {
            let (id, obs) = &rows[i];
            let next = rows.get(i + 1).map(|(_, o)| o).or_else(|| {
                let _ = (id, global_last);
                None
            });
            if let Some((gs, ge)) = gauge_support(obs, next) {
                let cs = gs.max(clip_start);
                let ce = ge.min(gauge_clip_end);
                if cs < ce {
                    for (key, val) in collect_gauge_metrics(obs) {
                        on_slice(&key, cs, ce, val);
                    }
                }
            }
        }
    }
    Ok(())
}

fn all_metric_keys(db: &Connection) -> Result<Vec<String>, String> {
    let mut keys: Vec<String> = vec![
        "cpu".into(),
        "ram".into(),
        "ram_total".into(),
        "download".into(),
        "upload".into(),
        "read".into(),
        "write".into(),
        "audio".into(),
        "audio_input".into(),
        "battery_present".into(),
        "battery".into(),
        "plugged_in".into(),
        "charging".into(),
    ];
    let mut stmt = db
        .prepare_cached("SELECT DISTINCT lower(identity) FROM gpu_adapters")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    for row in rows {
        let id = row.map_err(|e| e.to_string())?;
        keys.push(format!("gpu:{id}:total"));
        keys.push(format!("gpu:{id}:dedicated"));
        keys.push(format!("gpu:{id}:shared"));
    }
    Ok(keys)
}

fn query_metric_rollup_span(
    db: &Connection,
    level: u8,
    start_ms: u64,
    end_ms: u64,
    mut on_bucket: impl FnMut(&str, u64, u64, RollupBucket),
) -> Result<(), String> {
    if start_ms >= end_ms {
        return Ok(());
    }
    let bucket_ms = match level {
        1 => L1_MS,
        2 => L2_MS,
        _ => L3_MS,
    };
    let keys = all_metric_keys(db)?;
    let mut stmt = db
        .prepare_cached(
            "SELECT bucket_start_ms, weighted_sum, covered_ms, min_val, max_val
             FROM metric_rollups
             WHERE level = ?1 AND metric_key = ?2 AND bucket_start_ms >= ?3 AND bucket_start_ms < ?4",
        )
        .map_err(|e| e.to_string())?;
    for key in &keys {
        let mut rows = stmt
            .query(params![level as i64, key.as_str(), start_ms as i64, end_ms as i64])
            .map_err(|e| e.to_string())?;
        while let Some(r) = rows.next().map_err(|e| e.to_string())? {
            let bucket_start = r.get::<_, i64>(0).map_err(|e| e.to_string())? as u64;
            let bucket = RollupBucket {
                weighted_sum: r.get(1).map_err(|e| e.to_string())?,
                covered_ms: r.get::<_, i64>(2).map_err(|e| e.to_string())? as u64,
                min_val: r.get(3).map_err(|e| e.to_string())?,
                max_val: r.get(4).map_err(|e| e.to_string())?,
            };
            on_bucket(key, bucket_start, bucket_start + bucket_ms, bucket);
        }
    }
    Ok(())
}

/// Apply the open-tail latest sample's gauge intervals clipped to `[clip_start, clip_end)`.
fn fold_open_tail_gauge(
    tail: Option<&(u64, SystemObservation)>,
    clip_start: u64,
    clip_end: u64,
    mut on_gauge: impl FnMut(&str, u64, u64, f64),
) {
    let Some((_, obs)) = tail else {
        return;
    };
    if let Some((gs, ge)) = gauge_support(obs, None) {
        let cs = gs.max(clip_start);
        let ce = ge.min(clip_end);
        if cs < ce {
            for (key, val) in collect_gauge_metrics(obs) {
                on_gauge(&key, cs, ce, val);
            }
        }
    }
}

fn greedy_aligned_segments(start_ms: u64, end_ms: u64) -> Vec<(u8, u64, u64)> {
    let mut out = Vec::new();
    let mut cur = start_ms;
    while cur < end_ms {
        let rem = end_ms - cur;
        if cur % L3_MS == 0 && rem >= L3_MS {
            let next = cur + (rem / L3_MS) * L3_MS;
            out.push((3, cur, next));
            cur = next;
        } else if cur % L2_MS == 0 && rem >= L2_MS {
            let next_l3 = ((cur / L3_MS) + 1) * L3_MS;
            let limit = end_ms.min(next_l3);
            let next = cur + ((limit - cur) / L2_MS) * L2_MS;
            if next > cur {
                out.push((2, cur, next));
                cur = next;
                continue;
            }
            let next_l1 = (cur + L1_MS).min(end_ms);
            out.push((1, cur, next_l1));
            cur = next_l1;
        } else {
            let next_l2 = ((cur / L2_MS) + 1) * L2_MS;
            let limit = end_ms.min(next_l2);
            let next = cur + ((limit - cur) / L1_MS) * L1_MS;
            if next > cur {
                out.push((1, cur, next));
                cur = next;
            } else {
                break;
            }
        }
    }
    out
}

fn accumulate_metric_stats(
    db: &Connection,
    start_ms: u64,
    end_ms: u64,
    now_ms: u64,
    tail: Option<&(u64, SystemObservation)>,
) -> Result<HashMap<String, RollupBucket>, String> {
    let mut stats: HashMap<String, RollupBucket> = HashMap::new();
    let gauge_end = end_ms.min(now_ms);
    let global_last = tail.map(|(id, o)| (*id, o.captured_at_ms));
    let left_l1 = start_ms.div_ceil(L1_MS) * L1_MS;
    let right_l1 = (gauge_end / L1_MS) * L1_MS;

    if left_l1 >= right_l1 {
        eval_l0_window(db, start_ms, end_ms, gauge_end, global_last, |key, s, e, val| {
            stats.entry(key.to_string()).or_default().add(e - s, val);
        })?;
        return Ok(stats);
    }

    // Left partial edge [start_ms, left_l1)
    if start_ms < left_l1 {
        eval_l0_window(db, start_ms, left_l1, left_l1, global_last, |key, s, e, val| {
            stats.entry(key.to_string()).or_default().add(e - s, val);
        })?;
    }

    // Interior aligned segments [left_l1, right_l1)
    for (level, seg_s, seg_e) in greedy_aligned_segments(left_l1, right_l1) {
        query_metric_rollup_span(db, level, seg_s, seg_e, |key, _, _, bucket| {
            stats.entry(key.to_string()).or_default().merge(&bucket);
        })?;
    }
    // Open-tail gauge clipped to interior [left_l1, right_l1)
    fold_open_tail_gauge(tail, left_l1, right_l1, |key, s, e, val| {
        stats.entry(key.to_string()).or_default().add(e - s, val);
    });

    // Right partial edge [right_l1, end_ms/gauge_end)
    if right_l1 < end_ms || right_l1 < gauge_end {
        eval_l0_window(db, right_l1, end_ms, gauge_end, global_last, |key, s, e, val| {
            stats.entry(key.to_string()).or_default().add(e - s, val);
        })?;
    }

    Ok(stats)
}

#[derive(Clone)]
struct RawForegroundRow {
    id: i64,
    start_ms: u64,
    end_ms: u64,
    app_db_id: i64,
    instance_key: String,
    window_handle: String,
    title: String,
}

fn query_raw_foreground(
    db: &Connection,
    start_ms: u64,
    end_ms: u64,
) -> Result<Vec<RawForegroundRow>, String> {
    let mut stmt = db
        .prepare_cached(
            "SELECT t.id, MAX(f.start_ms, t.start_ms) AS s, MIN(f.end_ms, t.end_ms) AS e,
                    p.application_id, p.instance_key, w.handle, st.value
             FROM foreground_intervals f
             JOIN windows w ON w.id = f.window_id
             JOIN process_instances p ON p.id = w.process_instance_id
             JOIN window_title_intervals t ON t.window_id = w.id
                  AND t.start_ms < f.end_ms AND t.end_ms > f.start_ms
                  AND t.first_sample_id <= f.last_sample_id
                  AND t.last_sample_id >= f.first_sample_id
             JOIN strings st ON st.id = t.title_id
             WHERE f.start_ms < ?2 AND f.end_ms > ?1
               AND t.start_ms < ?2 AND t.end_ms > ?1
             ORDER BY f.start_ms, t.start_ms, t.id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![start_ms as i64, end_ms as i64], |r| {
            let s = (r.get::<_, i64>(1)? as u64).max(start_ms);
            let e = (r.get::<_, i64>(2)? as u64).min(end_ms);
            Ok(RawForegroundRow {
                id: r.get(0)?,
                start_ms: s,
                end_ms: e,
                app_db_id: r.get(3)?,
                instance_key: r.get(4)?,
                window_handle: r.get(5)?,
                title: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        let item = row.map_err(|e| e.to_string())?;
        if item.start_ms < item.end_ms {
            out.push(item);
        }
    }
    Ok(out)
}

fn query_foreground_app_spans(
    db: &Connection,
    start_ms: u64,
    end_ms: u64,
) -> Result<Vec<(i64, u64, u64)>, String> {
    let mut stmt = db
        .prepare_cached(
            "SELECT p.application_id, MAX(f.start_ms, ?1) AS s, MIN(f.end_ms, ?2) AS e
             FROM foreground_intervals f
             JOIN windows w ON w.id = f.window_id
             JOIN process_instances p ON p.id = w.process_instance_id
             WHERE f.start_ms < ?2 AND f.end_ms > ?1
             ORDER BY f.start_ms, f.id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![start_ms as i64, end_ms as i64], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)? as u64,
                r.get::<_, i64>(2)? as u64,
            ))
        })
        .map_err(|e| e.to_string())?;
    Ok(rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|(_, s, e)| s < e)
        .collect())
}

fn query_idle_spans(db: &Connection, start_ms: u64, end_ms: u64) -> Result<Vec<(u64, u64)>, String> {
    let mut stmt = db
        .prepare_cached(
            "SELECT MAX(start_ms, ?1) AS s, MIN(end_ms, ?2) AS e
             FROM idle_intervals
             WHERE start_ms < ?2 AND end_ms > ?1
             ORDER BY start_ms, id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![start_ms as i64, end_ms as i64], |r| {
            Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64))
        })
        .map_err(|e| e.to_string())?;
    Ok(rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|(s, e)| s < e)
        .collect())
}

fn query_media_bars(
    db: &Connection,
    start_ms: u64,
    end_ms: u64,
) -> Result<Vec<TimelineMediaBar>, String> {
    let mut stmt = db
        .prepare_cached(
            "SELECT MAX(i.start_ms, ?1) AS s, MIN(i.end_ms, ?2) AS e,
                    s_str.value, t_str.value, a_str.value, i.playback_status
             FROM media_intervals i
             JOIN media_items m ON m.id = i.media_item_id
             JOIN strings t_str ON t_str.id = m.title_id
             JOIN strings a_str ON a_str.id = m.artist_id
             JOIN strings s_str ON s_str.id = m.source_id
             WHERE i.start_ms < ?2 AND i.end_ms > ?1
               AND i.playback_status IN ('Playing', 'Paused')
             ORDER BY i.start_ms, i.id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![start_ms as i64, end_ms as i64], |r| {
            let status: String = r.get(5)?;
            Ok(TimelineMediaBar {
                start_ms: r.get::<_, i64>(0)? as u64,
                end_ms: r.get::<_, i64>(1)? as u64,
                app_id: r.get(2)?,
                title: r.get(3)?,
                artist: r.get(4)?,
                state: if status == "Playing" {
                    "playing".into()
                } else {
                    "paused".into()
                },
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|m| m.start_ms < m.end_ms)
        .collect())
}

fn compute_analysis_from_parts(
    db: &Connection,
    app_catalog: &HashMap<i64, TimelineApp>,
    start_ms: u64,
    end_ms: u64,
    now_ms: u64,
    simplify_gpu_names: bool,
    show_software_gpus: bool,
    tail: Option<&(u64, SystemObservation)>,
) -> Result<(TimelineAnalysisResponse, Vec<TimelineGpuTrack>, HashSet<String>, bool, bool, bool), String> {
    let eff_end = end_ms.min(now_ms);
    let raw_stats = accumulate_metric_stats(db, start_ms, end_ms, now_ms, tail)?;

    let mut observed_gpu_ids = HashSet::new();
    let mut has_battery = false;
    let mut has_power = false;
    let mut has_audio_input = false;
    for (db_key, bucket) in &raw_stats {
        if bucket.covered_ms == 0 {
            continue;
        }
        if db_key == "battery_present" && bucket.max_val >= 1.0 {
            has_battery = true;
        }
        if db_key == "plugged_in" {
            has_power = true;
        }
        if db_key == "audio_input" {
            has_audio_input = true;
        }
        if let Some(id) = gpu_id_from_key(db_key) {
            observed_gpu_ids.insert(id.to_string());
        }
    }

    let (gpu_tracks, visible_gpu_ids) =
        resolve_gpu_tracks(db, &observed_gpu_ids, simplify_gpu_names, show_software_gpus)?;

    let mut metrics_out: HashMap<String, TimelineMetricStats> = HashMap::new();
    let mut gpu_overall_covered = 0u64;
    let mut gpu_overall_weighted = 0.0f64;
    let mut gpu_overall_peak: Option<f64> = None;

    for (db_key, bucket) in &raw_stats {
        if bucket.covered_ms == 0 {
            continue;
        }
        let Some((ui_key, scale)) = to_ui_key_and_scale(db_key) else {
            continue;
        };
        if let Some(gid) = gpu_id_from_key(&ui_key) {
            if !visible_gpu_ids.contains(gid) {
                continue;
            }
            if ui_key.ends_with(":total") {
                gpu_overall_covered = gpu_overall_covered.max(bucket.covered_ms);
                gpu_overall_weighted = gpu_overall_weighted.max(bucket.weighted_sum);
                gpu_overall_peak = Some(
                    gpu_overall_peak
                        .map_or(bucket.max_val, |p| p.max(bucket.max_val)),
                );
            }
        }
        let cov_sec = bucket.covered_ms as f64 / 1000.0;
        let total = (bucket.weighted_sum / 1000.0) * scale;
        let avg = total / cov_sec;
        let peak = bucket.max_val * scale;
        metrics_out.insert(
            ui_key,
            TimelineMetricStats {
                average: Some(avg),
                peak: Some(peak),
                total,
                coverage: cov_sec,
            },
        );
    }
    if gpu_overall_covered > 0 {
        let cov_sec = gpu_overall_covered as f64 / 1000.0;
        let total = gpu_overall_weighted / 1000.0;
        metrics_out.insert(
            "gpu".into(),
            TimelineMetricStats {
                average: Some(total / cov_sec),
                peak: gpu_overall_peak,
                total,
                coverage: cov_sec,
            },
        );
    }

    // Activity & AFK & switches
    let span = end_ms.saturating_sub(start_ms);
    let idle_spans = merge_spans(query_idle_spans(db, start_ms, eff_end)?);
    let afk_ms: u64 = idle_spans.iter().map(|(s, e)| e - s).sum();

    let mut per_app_ms: HashMap<String, (TimelineApp, u64, u64, Vec<TimelineContextSpan>)> =
        HashMap::new();
    let mut switches = 0u64;

    if span <= FINE_STATE_SPAN_LIMIT_MS {
        let fg_rows = query_raw_foreground(db, start_ms, eff_end)?;
        let mut idle_idx = 0usize;
        let mut prev_fg: Option<(String, u64)> = None;
        for row in fg_rows {
            let Some(app) = app_catalog.get(&row.app_db_id) else {
                continue;
            };
            let dur = row.end_ms - row.start_ms;
            let idle_dur = overlap_with_sorted(&idle_spans, &mut idle_idx, row.start_ms, row.end_ms);
            let active_dur = dur.saturating_sub(idle_dur);
            if let Some((ref prev_app, prev_end)) = prev_fg {
                if row.start_ms > start_ms && row.start_ms < eff_end && prev_end == row.start_ms && prev_app != &app.id {
                    switches += 1;
                }
            }
            prev_fg = Some((app.id.clone(), row.end_ms));
            let entry = per_app_ms
                .entry(app.id.clone())
                .or_insert_with(|| (app.clone(), 0, 0, Vec::new()));
            entry.1 += dur;
            entry.2 += active_dur;
            if !row.title.is_empty() {
                if let Some(last_ctx) = entry.3.last_mut() {
                    if last_ctx.end_ms == row.start_ms && last_ctx.title == row.title {
                        last_ctx.end_ms = row.end_ms;
                        continue;
                    }
                }
                entry.3.push(TimelineContextSpan {
                    start_ms: row.start_ms,
                    end_ms: row.end_ms,
                    kind: "window".into(),
                    title: row.title.clone(),
                    value: row.title,
                });
            }
        }
    } else {
        // Hybrid rollup + boundary edge exact app foreground/active aggregation.
        let left_l2 = start_ms.div_ceil(L2_MS) * L2_MS;
        let right_l2 = (eff_end / L2_MS) * L2_MS;
        let add_fg_spans = |per_app_ms: &mut HashMap<String, (TimelineApp, u64, u64, Vec<TimelineContextSpan>)>,
                            spans: Vec<(i64, u64, u64)>| {
            let mut idle_idx = 0usize;
            for (app_db_id, fs, fe) in spans {
                let Some(app) = app_catalog.get(&app_db_id) else {
                    continue;
                };
                let dur = fe - fs;
                let idle_dur = overlap_with_sorted(&idle_spans, &mut idle_idx, fs, fe);
                let active_dur = dur.saturating_sub(idle_dur);
                let entry = per_app_ms
                    .entry(app.id.clone())
                    .or_insert_with(|| (app.clone(), 0, 0, Vec::new()));
                entry.1 += dur;
                entry.2 += active_dur;
            }
        };
        let query_act_rollup = |per_app_ms: &mut HashMap<String, (TimelineApp, u64, u64, Vec<TimelineContextSpan>)>,
                                level: u8,
                                s: u64,
                                e: u64| -> Result<(), String> {
            if s >= e {
                return Ok(());
            }
            let mut stmt = db
                .prepare_cached(
                    "SELECT application_id, SUM(foreground_ms), SUM(active_ms)
                     FROM app_activity_rollups
                     WHERE level = ?1 AND bucket_start_ms >= ?2 AND bucket_start_ms < ?3
                     GROUP BY application_id",
                )
                .map_err(|err| err.to_string())?;
            let rows = stmt
                .query_map(params![level as i64, s as i64, e as i64], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)? as u64,
                        r.get::<_, i64>(2)? as u64,
                    ))
                })
                .map_err(|err| err.to_string())?;
            for row in rows {
                let (app_db_id, fg_ms, act_ms) = row.map_err(|err| err.to_string())?;
                if let Some(app) = app_catalog.get(&app_db_id) {
                    let entry = per_app_ms
                        .entry(app.id.clone())
                        .or_insert_with(|| (app.clone(), 0, 0, Vec::new()));
                    entry.1 += fg_ms;
                    entry.2 += act_ms;
                }
            }
            Ok(())
        };

        if left_l2 >= right_l2 {
            add_fg_spans(&mut per_app_ms, query_foreground_app_spans(db, start_ms, eff_end)?);
        } else {
            if start_ms < left_l2 {
                add_fg_spans(&mut per_app_ms, query_foreground_app_spans(db, start_ms, left_l2)?);
            }
            // Query L3 & L2 interior buckets in app_activity_rollups
            let left_l3 = left_l2.div_ceil(L3_MS) * L3_MS;
            let right_l3 = (right_l2 / L3_MS) * L3_MS;
            if left_l3 >= right_l3 {
                query_act_rollup(&mut per_app_ms, 2, left_l2, right_l2)?;
            } else {
                query_act_rollup(&mut per_app_ms, 2, left_l2, left_l3)?;
                query_act_rollup(&mut per_app_ms, 3, left_l3, right_l3)?;
                query_act_rollup(&mut per_app_ms, 2, right_l3, right_l2)?;
            }
            if right_l2 < eff_end {
                add_fg_spans(&mut per_app_ms, query_foreground_app_spans(db, right_l2, eff_end)?);
            }
        }

        // Fast SQL switch count over foreground_intervals (only adjacent app transitions)
        let mut sw_stmt = db
            .prepare_cached(
                "SELECT p.application_id, f.start_ms, f.end_ms
                 FROM foreground_intervals f
                 JOIN windows w ON w.id = f.window_id
                 JOIN process_instances p ON p.id = w.process_instance_id
                 WHERE f.start_ms < ?2 AND f.end_ms > ?1
                 ORDER BY f.start_ms, f.id",
            )
            .map_err(|e| e.to_string())?;
        let sw_rows = sw_stmt
            .query_map(params![start_ms as i64, eff_end as i64], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)? as u64,
                    r.get::<_, i64>(2)? as u64,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut prev: Option<(String, u64)> = None;
        for row in sw_rows {
            let (app_db_id, fs, fe) = row.map_err(|e| e.to_string())?;
            let app_id = app_catalog
                .get(&app_db_id)
                .map(|a| a.id.as_str())
                .unwrap_or("");
            if let Some((ref prev_app, prev_end)) = prev {
                if fs > start_ms && fs < eff_end && prev_end == fs && prev_app != app_id {
                    switches += 1;
                }
            }
            prev = Some((app_id.to_string(), fe));
        }
    }

    let mut apps_out: Vec<TimelineAppAnalysis> = per_app_ms
        .into_values()
        .map(|(app, fg_ms, act_ms, contexts)| TimelineAppAnalysis {
            id: app.id,
            name: app.name,
            exe: app.exe,
            executable_path: app.executable_path,
            foreground_sec: fg_ms as f64 / 1000.0,
            active_sec: act_ms as f64 / 1000.0,
            contexts,
        })
        .collect();
    apps_out.sort_by(|a, b| {
        b.active_sec
            .partial_cmp(&a.active_sec)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.id.cmp(&b.id))
    });

    let active_sec: f64 = apps_out.iter().map(|a| a.active_sec).sum();
    let foreground_sec: f64 = apps_out.iter().map(|a| a.foreground_sec).sum();
    let media_bars = query_media_bars(db, start_ms, eff_end)?;
    let media_out: Vec<TimelineMediaAnalysis> = media_bars
        .into_iter()
        .map(|m| TimelineMediaAnalysis {
            duration_sec: (m.end_ms - m.start_ms) as f64 / 1000.0,
            start_ms: m.start_ms,
            end_ms: m.end_ms,
            app_id: m.app_id,
            title: m.title,
            artist: m.artist,
            state: m.state,
        })
        .collect();

    Ok((
        TimelineAnalysisResponse {
            apps: apps_out,
            metrics: metrics_out,
            active_sec,
            foreground_sec,
            afk_sec: afk_ms as f64 / 1000.0,
            switches,
            media: media_out,
        },
        gpu_tracks,
        visible_gpu_ids,
        has_battery,
        has_power,
        has_audio_input,
    ))
}

pub fn timeline_analysis(
    path: &Path,
    request: &TimelineAnalysisRequest,
) -> Result<TimelineAnalysisResponse, String> {
    if request.start_ms >= request.end_ms || request.end_ms > i64::MAX as u64 - MAX_SUPPORT_MS {
        return Err("Invalid timeline analysis range".into());
    }
    let db = open_reader(path)?;
    let db = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let app_catalog = load_app_catalog(&db)?;
    let tail = latest_observation(&db)?;
    let (analysis, ..) = compute_analysis_from_parts(
        &db,
        &app_catalog,
        request.start_ms,
        request.end_ms,
        request.now_ms,
        request.simplify_gpu_names,
        request.show_software_gpus,
        tail.as_ref(),
    )?;
    Ok(analysis)
}

fn build_raw_metric_buckets(
    db: &Connection,
    start_ms: u64,
    end_ms: u64,
    now_ms: u64,
    visible_gpu_ids: &HashSet<String>,
) -> Result<(Vec<TimelineMetricBucket>, TimelineMetricMaxima), String> {
    let eff_end = end_ms.min(now_ms);
    let q_start = start_ms.saturating_sub(MAX_SUPPORT_MS);
    let q_end = end_ms.saturating_add(MAX_SUPPORT_MS);
    let mut rows = load_observations_in_time_window(db, q_start, q_end)?;
    rows.sort_by_key(|(id, o)| (o.captured_at_ms, *id));

    let mut buckets: Vec<TimelineMetricBucket> = Vec::new();
    let mut maxima = TimelineMetricMaxima {
        ram_gib: 1.0,
        net_mibs: 32.0,
        disk_mibs: 160.0,
        gpu_mem_gib: HashMap::new(),
    };

    for i in 0..rows.len() {
        let (_, obs) = &rows[i];
        let next = rows.get(i + 1).map(|(_, o)| o);
        if let Some(total_mem) = obs.memory_total_bytes {
            maxima.ram_gib = maxima.ram_gib.max(total_mem as f64 / GIB);
        }

        if let Some((iv, cap)) = rate_support(obs) {
            let cs = iv.max(start_ms);
            let ce = cap.min(end_ms);
            if cs < ce {
                let mut vals = HashMap::new();
                for (key, val) in collect_rate_metrics(obs) {
                    if let Some(gid) = gpu_id_from_key(&key) {
                        if !visible_gpu_ids.contains(gid) {
                            continue;
                        }
                    }
                    if let Some((ui_key, scale)) = to_ui_key_and_scale(&key) {
                        let scaled = val * scale;
                        if ui_key == "download" || ui_key == "upload" {
                            maxima.net_mibs = maxima.net_mibs.max(scaled);
                        } else if ui_key == "read" || ui_key == "write" {
                            maxima.disk_mibs = maxima.disk_mibs.max(scaled);
                        }
                        vals.insert(ui_key, scaled);
                    }
                }
                let gpu_max = vals
                    .iter()
                    .filter(|(k, _)| k.starts_with("gpu:") && k.ends_with(":total"))
                    .map(|(_, &v)| v)
                    .reduce(f64::max);
                if let Some(m) = gpu_max {
                    vals.insert("gpu".into(), m);
                }
                if !vals.is_empty() {
                    buckets.push(TimelineMetricBucket {
                        start_ms: cs,
                        end_ms: ce,
                        values: vals,
                        coverage_sec: None,
                        extrema: None,
                    });
                }
            }
        }

        if let Some((gs, ge)) = gauge_support(obs, next) {
            let cs = gs.max(start_ms);
            let ce = ge.min(eff_end);
            if cs < ce {
                let mut vals = HashMap::new();
                for (key, val) in collect_gauge_metrics(obs) {
                    if let Some(gid) = gpu_id_from_key(&key) {
                        if !visible_gpu_ids.contains(gid) {
                            continue;
                        }
                    }
                    if let Some((ui_key, scale)) = to_ui_key_and_scale(&key) {
                        let scaled = val * scale;
                        if let Some(gid) = gpu_id_from_key(&ui_key) {
                            if ui_key.ends_with(":dedicated") || ui_key.ends_with(":shared") {
                                let entry = maxima.gpu_mem_gib.entry(gid.to_string()).or_insert(1.0);
                                *entry = (*entry).max(scaled);
                            }
                        }
                        vals.insert(ui_key, scaled);
                    }
                }
                if !vals.is_empty() {
                    buckets.push(TimelineMetricBucket {
                        start_ms: cs,
                        end_ms: ce,
                        values: vals,
                        coverage_sec: None,
                        extrema: None,
                    });
                }
            }
        }
    }
    buckets.sort_by_key(|b| (b.start_ms, b.end_ms));
    Ok((buckets, maxima))
}

fn build_aggregate_metric_buckets(
    db: &Connection,
    start_ms: u64,
    end_ms: u64,
    now_ms: u64,
    pixel_width: u32,
    visible_gpu_ids: &HashSet<String>,
    tail: Option<&(u64, SystemObservation)>,
) -> Result<(Vec<TimelineMetricBucket>, TimelineMetricMaxima, u64), String> {
    let span = end_ms - start_ms;
    let level: u8 = if span <= 48 * 3_600_000 {
        1
    } else if span <= 14 * 86_400_000 {
        2
    } else {
        3
    };
    let native_step = match level {
        1 => L1_MS,
        2 => L2_MS,
        _ => L3_MS,
    };
    let target_buckets = (pixel_width as u64).clamp(200, 1800);
    let display_step = span.div_ceil(target_buckets).max(native_step);
    let bin_count = (span.div_ceil(display_step) as usize).max(1);

    let first_bucket = (start_ms / native_step) * native_step;
    let last_bucket = (end_ms.saturating_sub(1) / native_step) * native_step;

    let mut ui_keys: Vec<String> = Vec::new();
    let mut ui_key_ids: HashMap<String, usize> = HashMap::new();
    let mut bins: Vec<Vec<RollupBucket>> = vec![Vec::new(); bin_count];
    let mut maxima = TimelineMetricMaxima {
        ram_gib: 1.0,
        net_mibs: 32.0,
        disk_mibs: 160.0,
        gpu_mem_gib: HashMap::new(),
    };

    let mut fold_slice = |key: &str, s: u64, e: u64, bucket: &RollupBucket| {
        if key == "ram_total" {
            maxima.ram_gib = maxima.ram_gib.max(bucket.max_val / GIB);
            return;
        }
        let Some((ui_key, scale)) = to_ui_key_and_scale(key) else {
            return;
        };
        if let Some(gid) = gpu_id_from_key(&ui_key) {
            if !visible_gpu_ids.contains(gid) {
                return;
            }
        }
        let cs = s.max(start_ms);
        let ce = e.min(end_ms);
        if cs >= ce || bucket.covered_ms == 0 {
            return;
        }
        let avg = (bucket.weighted_sum / bucket.covered_ms as f64) * scale;
        let min_v = bucket.min_val * scale;
        let max_v = bucket.max_val * scale;
        if ui_key == "download" || ui_key == "upload" {
            maxima.net_mibs = maxima.net_mibs.max(max_v);
        } else if ui_key == "read" || ui_key == "write" {
            maxima.disk_mibs = maxima.disk_mibs.max(max_v);
        } else if let Some(gid) = gpu_id_from_key(&ui_key) {
            if ui_key.ends_with(":dedicated") || ui_key.ends_with(":shared") {
                let entry = maxima.gpu_mem_gib.entry(gid.to_string()).or_insert(1.0);
                *entry = (*entry).max(max_v);
            }
        }

        let key_idx = if let Some(&id) = ui_key_ids.get(&ui_key) {
            id
        } else {
            let id = ui_keys.len();
            ui_keys.push(ui_key.clone());
            ui_key_ids.insert(ui_key, id);
            id
        };

        let mut left = cs;
        let total_span = (e - s) as f64;
        while left < ce {
            let idx = ((left - start_ms) / display_step) as usize;
            if idx >= bin_count {
                break;
            }
            let bin_end = (start_ms + (idx as u64 + 1) * display_step).min(ce);
            let frac = (bin_end - left) as f64 / total_span;
            let cov = ((bucket.covered_ms as f64) * frac).round().max(1.0) as u64;
            let scaled_bucket = RollupBucket {
                weighted_sum: avg * cov as f64,
                covered_ms: cov,
                min_val: min_v,
                max_val: max_v,
            };
            let row = &mut bins[idx];
            if row.len() <= key_idx {
                row.resize(key_idx + 1, RollupBucket::default());
            }
            row[key_idx].merge(&scaled_bucket);
            left = bin_end;
        }
    };

    query_metric_rollup_span(
        db,
        level,
        first_bucket,
        last_bucket.saturating_add(native_step),
        |key, s, e, bucket| {
            fold_slice(key, s, e, &bucket);
        },
    )?;

    // Merge un-finalized latest sample gauge tail.
    let eff_end = end_ms.min(now_ms);
    fold_open_tail_gauge(tail, start_ms, eff_end, |key, s, e, val| {
        let mut b = RollupBucket::default();
        b.add(e - s, val);
        fold_slice(key, s, e, &b);
    });

    let gpu_total_indices: Vec<usize> = ui_keys
        .iter()
        .enumerate()
        .filter(|(_, k)| k.starts_with("gpu:") && k.ends_with(":total"))
        .map(|(i, _)| i)
        .collect();

    let mut out = Vec::with_capacity(bin_count);
    for (idx, row) in bins.into_iter().enumerate() {
        if row.iter().all(|b| b.covered_ms == 0) {
            continue;
        }
        let b_start = start_ms + idx as u64 * display_step;
        let b_end = (b_start + display_step).min(end_ms);

        let mut values = HashMap::with_capacity(row.len() + 1);
        let mut coverage_sec = HashMap::with_capacity(row.len() + 1);
        let mut extrema = HashMap::with_capacity(row.len() + 1);

        for (k_idx, b) in row.iter().enumerate() {
            if b.covered_ms == 0 {
                continue;
            }
            let k = &ui_keys[k_idx];
            values.insert(k.clone(), b.weighted_sum / b.covered_ms as f64);
            coverage_sec.insert(k.clone(), b.covered_ms as f64 / 1000.0);
            extrema.insert(
                k.clone(),
                TimelineMetricExtrema {
                    min: b.min_val,
                    max: b.max_val,
                },
            );
        }

        if !gpu_total_indices.is_empty() {
            let mut gpu_bucket = RollupBucket::default();
            let mut any_gpu = false;
            for &g_idx in &gpu_total_indices {
                if let Some(b) = row.get(g_idx).filter(|b| b.covered_ms > 0) {
                    if !any_gpu {
                        gpu_bucket = *b;
                        any_gpu = true;
                    } else {
                        let cur_avg = gpu_bucket.weighted_sum / gpu_bucket.covered_ms as f64;
                        let b_avg = b.weighted_sum / b.covered_ms as f64;
                        if b_avg > cur_avg {
                            gpu_bucket.weighted_sum = b.weighted_sum;
                            gpu_bucket.covered_ms = b.covered_ms;
                        }
                        gpu_bucket.min_val = gpu_bucket.min_val.min(b.min_val);
                        gpu_bucket.max_val = gpu_bucket.max_val.max(b.max_val);
                    }
                }
            }
            if any_gpu {
                values.insert("gpu".into(), gpu_bucket.weighted_sum / gpu_bucket.covered_ms as f64);
                coverage_sec.insert("gpu".into(), gpu_bucket.covered_ms as f64 / 1000.0);
                extrema.insert(
                    "gpu".into(),
                    TimelineMetricExtrema {
                        min: gpu_bucket.min_val,
                        max: gpu_bucket.max_val,
                    },
                );
            }
        }

        if !values.is_empty() {
            out.push(TimelineMetricBucket {
                start_ms: b_start,
                end_ms: b_end,
                values,
                coverage_sec: Some(coverage_sec),
                extrema: Some(extrema),
            });
        }
    }
    Ok((out, maxima, display_step))
}

fn query_background_bars(
    db: &Connection,
    app_catalog: &HashMap<i64, TimelineApp>,
    start_ms: u64,
    end_ms: u64,
    merge_gap_ms: u64,
) -> Result<(Vec<TimelinePresenceBar>, Vec<TimelineApp>), String> {
    let mut stmt = db
        .prepare_cached(
            "SELECT p.application_id, MAX(i.start_ms, ?1) AS s, MIN(i.end_ms, ?2) AS e
             FROM app_presence_intervals i
             JOIN process_instances p ON p.id = i.process_instance_id
             JOIN applications a ON a.id = p.application_id
             WHERE i.start_ms < ?2 AND i.end_ms > ?1 AND trim(COALESCE(a.executable, '')) <> ''
             ORDER BY p.application_id, s, e",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![start_ms as i64, end_ms as i64], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)? as u64,
                r.get::<_, i64>(2)? as u64,
            ))
        })
        .map_err(|e| e.to_string())?;

    let mut per_app: HashMap<i64, Vec<(u64, u64)>> = HashMap::new();
    for row in rows {
        let (app_db_id, s, e) = row.map_err(|err| err.to_string())?;
        if s < e {
            per_app.entry(app_db_id).or_default().push((s, e));
        }
    }

    let mut bars = Vec::new();
    let mut apps = Vec::new();
    for (app_db_id, spans) in per_app {
        let Some(app) = app_catalog.get(&app_db_id) else {
            continue;
        };
        apps.push(app.clone());
        let merged = merge_spans(spans);
        let mut coalesced: Vec<(u64, u64)> = Vec::with_capacity(merged.len());
        for (s, e) in merged {
            if let Some(last) = coalesced.last_mut() {
                if s <= last.1.saturating_add(merge_gap_ms) {
                    last.1 = last.1.max(e);
                    continue;
                }
            }
            coalesced.push((s, e));
        }
        for (s, e) in coalesced {
            bars.push(TimelinePresenceBar {
                start_ms: s,
                end_ms: e,
                app_id: app.id.clone(),
            });
        }
    }
    Ok((bars, apps))
}

fn build_coarse_foreground(
    db: &Connection,
    app_catalog: &HashMap<i64, TimelineApp>,
    start_ms: u64,
    end_ms: u64,
    pixel_width: u32,
) -> Result<(Vec<TimelineForegroundBar>, Vec<TimelineApp>), String> {
    let span = end_ms - start_ms;
    let slot_count = (pixel_width / 4).clamp(60, 600) as u64;
    let slot_ms = span.div_ceil(slot_count).max(1);
    let mut slot_apps: Vec<HashMap<i64, u64>> = vec![HashMap::new(); slot_count as usize];

    if span <= PIXEL_FG_SPAN_LIMIT_MS {
        for (app_db_id, fs, fe) in query_foreground_app_spans(db, start_ms, end_ms)? {
            let mut left = fs;
            while left < fe {
                let idx = ((left - start_ms) / slot_ms) as usize;
                if idx >= slot_apps.len() {
                    break;
                }
                let right = fe.min(start_ms + (idx as u64 + 1) * slot_ms);
                *slot_apps[idx].entry(app_db_id).or_default() += right - left;
                left = right;
            }
        }
    } else {
        let (level, bucket_ms) = if span <= 30 * 86_400_000 {
            (2i64, L2_MS)
        } else {
            (3i64, L3_MS)
        };
        let first_b = (start_ms / bucket_ms) * bucket_ms;
        let last_b = (end_ms.saturating_sub(1) / bucket_ms) * bucket_ms;
        let mut stmt = db
            .prepare_cached(
                "SELECT bucket_start_ms, application_id, foreground_ms
                 FROM app_activity_rollups
                 WHERE level = ?1 AND bucket_start_ms >= ?2 AND bucket_start_ms <= ?3",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![level, first_b as i64, last_b as i64], |r| {
                Ok((
                    r.get::<_, i64>(0)? as u64,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)? as u64,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (b_start, app_db_id, fg_ms) = row.map_err(|e| e.to_string())?;
            let b_end = b_start + bucket_ms;
            let cs = b_start.max(start_ms);
            let ce = b_end.min(end_ms);
            if cs >= ce || fg_ms == 0 {
                continue;
            }
            let total_bucket = (b_end - b_start) as f64;
            let mut left = cs;
            while left < ce {
                let idx = ((left - start_ms) / slot_ms) as usize;
                if idx >= slot_apps.len() {
                    break;
                }
                let right = ce.min(start_ms + (idx as u64 + 1) * slot_ms);
                let weight = ((fg_ms as f64) * ((right - left) as f64 / total_bucket)).round() as u64;
                *slot_apps[idx].entry(app_db_id).or_default() += weight.max(1);
                left = right;
            }
        }
    }

    let mut bars: Vec<TimelineForegroundBar> = Vec::new();
    let mut apps_used: HashMap<String, TimelineApp> = HashMap::new();
    for (idx, map) in slot_apps.into_iter().enumerate() {
        let Some((best_app_id, _)) = map
            .into_iter()
            .max_by(|(id_a, w_a), (id_b, w_b)| w_a.cmp(w_b).then_with(|| id_b.cmp(id_a)))
        else {
            continue;
        };
        let Some(app) = app_catalog.get(&best_app_id) else {
            continue;
        };
        apps_used.insert(app.id.clone(), app.clone());
        let s = start_ms + idx as u64 * slot_ms;
        let e = (s + slot_ms).min(end_ms);
        if let Some(prev) = bars.last_mut() {
            if prev.app_id == app.id && prev.end_ms == s {
                prev.end_ms = e;
                continue;
            }
        }
        bars.push(TimelineForegroundBar {
            id: format!("lod:{start_ms}:{idx}"),
            start_ms: s,
            end_ms: e,
            app_id: app.id.clone(),
            window_title: String::new(),
            window_id: None,
            process_instance_id: None,
            contexts: Vec::new(),
        });
    }
    Ok((bars, apps_used.into_values().collect()))
}

pub fn timeline_view(
    path: &Path,
    request: &TimelineViewRequest,
) -> Result<TimelineViewResponse, String> {
    if request.start_ms >= request.end_ms || request.end_ms > i64::MAX as u64 - MAX_SUPPORT_MS {
        return Err("Invalid timeline view range".into());
    }
    let db = open_reader(path)?;
    let db = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let (first_at_ms, last_at_ms) = archive_bounds(&db)?;
    let app_catalog = load_app_catalog(&db)?;
    let tail = latest_observation(&db)?;

    let (analysis, gpu_tracks, visible_gpu_ids, has_battery, has_power, has_audio_input) =
        compute_analysis_from_parts(
            &db,
            &app_catalog,
            request.start_ms,
            request.end_ms,
            request.now_ms,
            request.simplify_gpu_names,
            request.show_software_gpus,
            tail.as_ref(),
        )?;

    let span = request.end_ms - request.start_ms;
    let is_raw_metrics = span <= RAW_SPAN_LIMIT_MS;
    let (metrics, metric_maxima, max_sample_span_ms) = if is_raw_metrics {
        let (m, max) = build_raw_metric_buckets(
            &db,
            request.start_ms,
            request.end_ms,
            request.now_ms,
            &visible_gpu_ids,
        )?;
        (m, max, MAX_SUPPORT_MS)
    } else {
        build_aggregate_metric_buckets(
            &db,
            request.start_ms,
            request.end_ms,
            request.now_ms,
            request.pixel_width,
            &visible_gpu_ids,
            tail.as_ref(),
        )?
    };

    let eff_end = request.end_ms.min(request.now_ms);
    let mut apps_map: HashMap<String, TimelineApp> = HashMap::new();
    for a in &analysis.apps {
        apps_map.insert(
            a.id.clone(),
            TimelineApp {
                id: a.id.clone(),
                name: a.name.clone(),
                exe: a.exe.clone(),
                executable_path: a.executable_path.clone(),
            },
        );
    }

    let ms_per_px = (span / request.pixel_width.clamp(200, 4096) as u64).max(1);
    let (foreground, fg_apps) = if span <= FINE_STATE_SPAN_LIMIT_MS {
        let rows = query_raw_foreground(&db, request.start_ms, eff_end)?;
        let mut bars: Vec<TimelineForegroundBar> = Vec::new();
        let mut used = Vec::new();
        for row in rows {
            let Some(app) = app_catalog.get(&row.app_db_id) else {
                continue;
            };
            used.push(app.clone());
            if let Some(prev) = bars.last_mut() {
                if prev.end_ms == row.start_ms
                    && prev.app_id == app.id
                    && prev.window_id.as_deref() == Some(row.window_handle.as_str())
                    && prev.process_instance_id.as_deref() == Some(row.instance_key.as_str())
                    && prev.window_title == row.title
                {
                    prev.end_ms = row.end_ms;
                    if let Some(last_ctx) = prev.contexts.last_mut() {
                        last_ctx.end_ms = row.end_ms;
                    }
                    continue;
                }
            }
            let contexts = if row.title.is_empty() {
                Vec::new()
            } else {
                vec![TimelineContextSpan {
                    start_ms: row.start_ms,
                    end_ms: row.end_ms,
                    kind: "window".into(),
                    title: row.title.clone(),
                    value: row.title.clone(),
                }]
            };
            bars.push(TimelineForegroundBar {
                id: format!("interval-{}", row.id),
                start_ms: row.start_ms,
                end_ms: row.end_ms,
                app_id: app.id.clone(),
                window_title: row.title,
                window_id: Some(row.window_handle),
                process_instance_id: Some(row.instance_key),
                contexts,
            });
        }
        (bars, used)
    } else {
        build_coarse_foreground(
            &db,
            &app_catalog,
            request.start_ms,
            eff_end,
            request.pixel_width,
        )?
    };
    for app in fg_apps {
        apps_map.entry(app.id.clone()).or_insert(app);
    }

    let bg_merge_gap = if span <= FINE_STATE_SPAN_LIMIT_MS {
        0
    } else {
        ms_per_px.saturating_mul(2)
    };
    let (background, bg_apps) =
        query_background_bars(&db, &app_catalog, request.start_ms, eff_end, bg_merge_gap)?;
    for app in bg_apps {
        apps_map.entry(app.id.clone()).or_insert(app);
    }

    let afk_merge_gap = if span <= FINE_STATE_SPAN_LIMIT_MS {
        0
    } else {
        ms_per_px.saturating_mul(2)
    };
    let raw_afk = merge_spans(query_idle_spans(&db, request.start_ms, eff_end)?);
    let mut afk: Vec<TimelineSpan> = Vec::with_capacity(raw_afk.len());
    for (s, e) in raw_afk {
        if let Some(last) = afk.last_mut() {
            if s <= last.end_ms.saturating_add(afk_merge_gap) {
                last.end_ms = last.end_ms.max(e);
                continue;
            }
        }
        afk.push(TimelineSpan {
            start_ms: s,
            end_ms: e,
        });
    }

    let media_raw = query_media_bars(&db, request.start_ms, eff_end)?;
    let mut media: Vec<TimelineMediaBar> = Vec::with_capacity(media_raw.len());
    for m in media_raw {
        if span > FINE_STATE_SPAN_LIMIT_MS {
            if let Some(last) = media.last_mut() {
                if last.app_id == m.app_id
                    && last.title == m.title
                    && last.artist == m.artist
                    && last.state == m.state
                    && m.start_ms <= last.end_ms.saturating_add(afk_merge_gap)
                {
                    last.end_ms = last.end_ms.max(m.end_ms);
                    continue;
                }
            }
        }
        media.push(m);
    }

    let mut apps: Vec<TimelineApp> = apps_map.into_values().collect();
    apps.sort_by(|a, b| a.id.cmp(&b.id));

    Ok(TimelineViewResponse {
        detail_level: if is_raw_metrics {
            "raw".into()
        } else {
            "aggregate".into()
        },
        max_sample_span_ms,
        first_at_ms,
        last_at_ms,
        apps,
        gpu_tracks,
        has_battery,
        has_power,
        has_audio_input,
        metric_maxima,
        metrics,
        foreground,
        background,
        afk,
        media,
        analysis,
    })
}
