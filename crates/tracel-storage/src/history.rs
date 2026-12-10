use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use std::{cmp::Reverse, collections::BinaryHeap, path::Path, time::Duration};

pub(crate) const CPU_MINUTE_MS: u64 = super::rollups::L1_MS;
pub(crate) const CPU_SUPPORT_MS: u64 = super::rollups::MAX_SUPPORT_MS;
const BIN_COUNT: u64 = 320;
const MAX_PARTIAL_L0_MINUTES: usize = 64;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryDay {
    pub start_ms: u64,
    pub end_ms: u64,
    pub active_ms: u64,
    pub foreground_ms: u64,
    pub sample_count: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryOverview {
    pub days: Vec<HistoryDay>,
    pub cpu: Vec<HistoryCpuBucket>,
    pub first_at_ms: Option<u64>,
    pub last_at_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryCpuPreview {
    pub cpu: Vec<HistoryCpuBucket>,
    pub first_at_ms: Option<u64>,
    pub last_at_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryCpuBucket {
    pub start_ms: u64,
    pub end_ms: u64,
    pub value: f64,
}

#[derive(Default)]
struct CpuRun {
    start: u64,
    end: u64,
    weighted: f64,
    covered: u64,
}

// Retain the longest observed run in a display bin; never join across missing data.
#[derive(Default)]
struct CpuBin {
    run: CpuRun,
    best: CpuRun,
}

impl CpuBin {
    fn finish(&mut self) {
        let run = std::mem::take(&mut self.run);
        if run.covered > self.best.covered {
            self.best = run;
        }
    }

    fn add(&mut self, start: u64, end: u64, value: f64) {
        let start = start.max(self.run.end);
        if start >= end {
            return;
        }
        if self.run.end < start {
            self.finish();
        }
        if self.run.covered == 0 {
            self.run.start = start;
        }
        self.run.end = end;
        self.run.weighted += value * (end - start) as f64;
        self.run.covered += end - start;
    }
}

pub(crate) fn raw_cpu(
    db: &Connection,
    reader: &mut Option<super::compact::Reader<'_>>,
    start: u64,
    end: u64,
    mut sample: impl FnMut(u64, u64, f64),
) -> Result<(), String> {
    if start >= end {
        return Ok(());
    }
    let version: u32 = db
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| e.to_string())?;
    let sql = if version >= 11 {
        "SELECT captured_at_ms,interval_start_ms,NULL,id
         FROM system_samples INDEXED BY system_samples_time
         WHERE captured_at_ms>?1 AND captured_at_ms<?2
           AND interval_start_ms>=MAX(0,captured_at_ms-6000)
           AND interval_start_ms<captured_at_ms
         ORDER BY captured_at_ms,id"
    } else {
        "SELECT captured_at_ms,interval_start_ms,cpu_percent,id
         FROM system_samples INDEXED BY system_samples_time
         WHERE captured_at_ms>?1 AND captured_at_ms<?2
           AND interval_start_ms>=MAX(0,captured_at_ms-6000)
           AND interval_start_ms<captured_at_ms
         ORDER BY captured_at_ms,id"
    };
    let mut statement = db.prepare_cached(sql).map_err(|e| e.to_string())?;
    let mut rows = statement
        .query(params![
            start as i64,
            end.saturating_add(CPU_SUPPORT_MS).min(i64::MAX as u64) as i64
        ])
        .map_err(|e| e.to_string())?;
    let mut pending = BinaryHeap::<Reverse<(u64, u64, u64, u64)>>::new();
    let mut visit = |(interval, captured, _, bits): (u64, u64, u64, u64)| {
        let left = interval.max(start);
        let right = captured.min(end);
        if left < right {
            sample(left, right, f64::from_bits(bits));
        }
    };
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let captured = row.get::<_, i64>(0).map_err(|e| e.to_string())? as u64;
        while pending.peek().is_some_and(|Reverse((interval, ..))| {
            *interval <= captured.saturating_sub(CPU_SUPPORT_MS)
        }) {
            visit(pending.pop().unwrap().0);
        }
        let interval = row.get::<_, i64>(1).map_err(|e| e.to_string())? as u64;
        let id = row.get::<_, i64>(3).map_err(|e| e.to_string())? as u64;
        let legacy = row.get(2).map_err(|e| e.to_string())?;
        let value = match reader {
            Some(reader) => reader.cpu(id, legacy)?,
            None => legacy,
        };
        if let Some(value) = value.filter(|v| v.is_finite()) {
            pending.push(Reverse((
                interval,
                captured,
                id,
                value.clamp(0.0, 100.0).to_bits(),
            )));
        }
    }
    while let Some(Reverse(item)) = pending.pop() {
        visit(item);
    }
    Ok(())
}

fn add_to_bins(bins: &mut [CpuBin], origin: u64, step: u64, start: u64, end: u64, value: f64) {
    let mut left = origin.max(start);
    let right = end.min(origin.saturating_add(step.saturating_mul(bins.len() as u64)));
    while left < right {
        let index = ((left - origin) / step) as usize;
        let boundary = (origin + (index as u64 + 1) * step).min(right);
        bins[index].add(left, boundary, value);
        left = boundary;
    }
}

fn query_cpu_rollup_level(
    db: &Connection,
    level: u8,
    bucket_ms: u64,
    start: u64,
    end: u64,
) -> Result<Vec<(u64, f64, u64)>, String> {
    let first_bucket = (start / bucket_ms) * bucket_ms;
    let last_bucket = (end.saturating_sub(1) / bucket_ms) * bucket_ms;
    let mut stmt = db
        .prepare_cached(
            "SELECT bucket_start_ms, weighted_sum, covered_ms
             FROM metric_rollups
             WHERE level = ?1 AND metric_key = 'cpu'
               AND bucket_start_ms >= ?2 AND bucket_start_ms <= ?3
             ORDER BY bucket_start_ms",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            params![level as i64, first_bucket as i64, last_bucket as i64],
            |r| {
                Ok((
                    r.get::<_, i64>(0)? as u64,
                    r.get::<_, f64>(1)?,
                    r.get::<_, i64>(2)? as u64,
                ))
            },
        )
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn collect_rollup_runs(
    db: &Connection,
    level: u8,
    bucket_ms: u64,
    start: u64,
    end: u64,
    full_spans: &mut Vec<(u64, u64, f64)>,
    partial_l1: &mut Vec<(u64, f64, u64)>,
) -> Result<(), String> {
    let rows = query_cpu_rollup_level(db, level, bucket_ms, start, end)?;
    for (bucket, weighted, covered) in rows {
        let bucket_end = bucket + bucket_ms;
        let fully_inside = bucket >= start && bucket_end <= end;
        if covered == bucket_ms && fully_inside {
            let val = (weighted / covered as f64).clamp(0.0, 100.0);
            full_spans.push((bucket, bucket_end, val));
        } else if level == 3 {
            collect_rollup_runs(
                db,
                2,
                super::rollups::L2_MS,
                bucket.max(start),
                bucket_end.min(end),
                full_spans,
                partial_l1,
            )?;
        } else if level == 2 {
            collect_rollup_runs(
                db,
                1,
                CPU_MINUTE_MS,
                bucket.max(start),
                bucket_end.min(end),
                full_spans,
                partial_l1,
            )?;
        } else {
            partial_l1.push((bucket, weighted, covered));
        }
    }
    Ok(())
}

fn cpu_preview(db: &Connection, start: u64, end: u64) -> Result<Vec<HistoryCpuBucket>, String> {
    let step = (end - start).div_ceil(BIN_COUNT).max(1);
    let version: u32 = db
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| e.to_string())?;
    let mut reader = (version >= 7).then(|| super::compact::Reader::new(db));
    let mut bins: Vec<CpuBin> = (0..BIN_COUNT).map(|_| CpuBin::default()).collect();

    if version < 11 || step < CPU_MINUTE_MS {
        raw_cpu(db, &mut reader, start, end, |left, right, value| {
            add_to_bins(&mut bins, start, step, left, right, value);
        })?;
    } else {
        let (level, bucket_ms) = if step >= super::rollups::L3_MS {
            (3, super::rollups::L3_MS)
        } else if step >= super::rollups::L2_MS {
            (2, super::rollups::L2_MS)
        } else {
            (1, CPU_MINUTE_MS)
        };
        let mut full_spans = Vec::new();
        let mut partial_l1 = Vec::new();
        collect_rollup_runs(
            db,
            level,
            bucket_ms,
            start,
            end,
            &mut full_spans,
            &mut partial_l1,
        )?;
        let mut intervals: Vec<(u64, u64, f64)> = full_spans;
        if partial_l1.len() <= MAX_PARTIAL_L0_MINUTES {
            for (minute, _, _) in partial_l1 {
                let left = minute.max(start);
                let right = (minute + CPU_MINUTE_MS).min(end);
                raw_cpu(db, &mut reader, left, right, |l, r, v| {
                    intervals.push((l, r, v));
                })?;
            }
        } else {
            for (minute, weighted, covered) in partial_l1 {
                if covered > 0 {
                    let left = minute.max(start);
                    let right = (minute + covered).min(end);
                    if left < right {
                        intervals.push((left, right, (weighted / covered as f64).clamp(0.0, 100.0)));
                    }
                }
            }
        }
        intervals.sort_by_key(|(s, e, _)| (*s, *e));
        for (left, right, value) in intervals {
            add_to_bins(&mut bins, start, step, left, right, value);
        }
    }

    Ok(bins
        .into_iter()
        .filter_map(|mut bin| {
            bin.finish();
            (bin.best.covered > 0).then(|| HistoryCpuBucket {
                start_ms: bin.best.start,
                end_ms: bin.best.end,
                value: bin.best.weighted / bin.best.covered as f64,
            })
        })
        .collect())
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
            Ok((start.map(|value| value as u64), end.map(|value| value as u64)))
        },
    )
    .map_err(|e| e.to_string())
}

/// The interactive overview only needs the CPU curve and archive bounds.
pub fn preview(path: &Path, start: u64, end: u64) -> Result<HistoryCpuPreview, String> {
    if start >= end || end > i64::MAX as u64 {
        return Err("Invalid CPU preview range".into());
    }
    let db = open_reader(path)?;
    let transaction = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let (first_at_ms, last_at_ms) = archive_bounds(&transaction)?;
    let cpu = cpu_preview(&transaction, start, end)?;
    Ok(HistoryCpuPreview {
        cpu,
        first_at_ms,
        last_at_ms,
    })
}

/// Compatibility alias; rollups are maintained eagerly at write time.
pub fn preview_cached(path: &Path, start: u64, end: u64) -> Result<HistoryCpuPreview, String> {
    preview(path, start, end)
}

pub fn overview(path: &Path, days: &[(u64, u64)]) -> Result<HistoryOverview, String> {
    if days.is_empty()
        || days.len() > 31
        || days.iter().any(|(s, e)| s >= e || *e > i64::MAX as u64)
        || days.windows(2).any(|pair| pair[0].1 > pair[1].0)
    {
        return Err("Overview requires up to 31 ordered time ranges".into());
    }
    let db = open_reader(path)?;
    let db = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let (first_at_ms, last_at_ms) = archive_bounds(&db)?;
    let mut result = Vec::new();
    for &(start, end) in days {
        let foreground: i64 = db
            .query_row(
                "SELECT COALESCE(SUM(MIN(end_ms,?2)-MAX(start_ms,?1)),0) FROM foreground_intervals WHERE start_ms<?2 AND end_ms>?1",
                params![start as i64, end as i64],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let idle: i64 = db
            .query_row(
                "SELECT COALESCE(SUM(MAX(0,MIN(f.end_ms,i.end_ms,?2)-MAX(f.start_ms,i.start_ms,?1))),0) FROM foreground_intervals f JOIN idle_intervals i ON i.start_ms<f.end_ms AND i.end_ms>f.start_ms WHERE f.start_ms<?2 AND f.end_ms>?1 AND i.start_ms<?2 AND i.end_ms>?1",
                params![start as i64, end as i64],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let sample_count: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM system_samples WHERE captured_at_ms>=?1 AND captured_at_ms<?2",
                params![start as i64, end as i64],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        result.push(HistoryDay {
            start_ms: start,
            end_ms: end,
            foreground_ms: foreground.max(0) as u64,
            active_ms: (foreground - idle).max(0) as u64,
            sample_count: sample_count as u64,
        });
    }
    Ok(HistoryOverview {
        cpu: cpu_preview(&db, days[0].0, days.last().unwrap().1)?,
        days: result,
        first_at_ms,
        last_at_ms,
    })
}
