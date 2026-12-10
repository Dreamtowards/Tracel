use rusqlite::{params, Connection, OpenFlags, TransactionBehavior};
use serde::Serialize;
use std::{cmp::Reverse, collections::BinaryHeap, path::Path, time::Duration};

pub(crate) const CPU_MINUTE_MS: u64 = 60_000;
pub(crate) const CPU_SUPPORT_MS: u64 = 6_000;
const BIN_COUNT: u64 = 320;
const WARM_LIMIT: usize = 8_192;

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
        // Start-ordered intervals may overlap. Count only newly covered time;
        // overlapping archived observations are not missing-data boundaries.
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

fn raw_cpu(
    db: &Connection,
    reader: &mut Option<super::compact::Reader<'_>>,
    start: u64,
    end: u64,
    mut sample: impl FnMut(u64, u64, f64),
) -> Result<(), String> {
    if start >= end {
        return Ok(());
    }
    // Stream the time index. Six seconds of lookahead restores the original order
    // by support start, even when archived observations overlap or arrive late.
    let mut statement = db
        .prepare_cached(
            "SELECT captured_at_ms,interval_start_ms,cpu_percent,id
             FROM system_samples INDEXED BY system_samples_time
             WHERE captured_at_ms>?1 AND captured_at_ms<?2
               AND interval_start_ms>=MAX(0,captured_at_ms-6000)
               AND interval_start_ms<captured_at_ms
             ORDER BY captured_at_ms,id",
        )
        .map_err(|e| e.to_string())?;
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

type CpuMinute = (u64, f64);

#[derive(Default)]
struct MinuteRollups {
    next_uncovered: u64,
    current: CpuBin,
    ready: Vec<CpuMinute>,
}

impl MinuteRollups {
    fn finish(&mut self) {
        self.current.finish();
        if self.current.best.covered == CPU_MINUTE_MS {
            self.ready
                .push((self.current.best.start, self.current.best.weighted));
        }
        self.current = CpuBin::default();
    }

    fn add(&mut self, start: u64, end: u64, value: f64) {
        // raw_cpu visits support starts in order. Trim the already-covered
        // portion before advancing to a new minute.
        let mut left = start.max(self.next_uncovered);
        while left < end && self.ready.len() < WARM_LIMIT {
            let minute = left / CPU_MINUTE_MS * CPU_MINUTE_MS;
            let last_minute = self.next_uncovered.saturating_sub(1) / CPU_MINUTE_MS;
            if minute / CPU_MINUTE_MS > last_minute {
                self.finish();
                if self.ready.len() >= WARM_LIMIT {
                    break;
                }
            }
            let right = end.min(minute + CPU_MINUTE_MS);
            self.current.add(left, right, value);
            self.next_uncovered = right;
            left = right;
        }
    }
}

fn rollups(db: &Connection, start: u64, end: u64, step: u64) -> Result<Vec<CpuMinute>, String> {
    if end - start < CPU_MINUTE_MS || step < CPU_MINUTE_MS {
        return Ok(Vec::new());
    }
    let mut statement = db
        .prepare(
            "SELECT start_ms,weighted_percent_ms FROM cpu_overview_minutes
             WHERE start_ms>=?1 AND start_ms<=?2 ORDER BY start_ms",
        )
        .map_err(|e| e.to_string())?;
    let rows = statement
        .query_map(params![start as i64, (end - CPU_MINUTE_MS) as i64], |row| {
            Ok((row.get::<_, i64>(0)? as u64, row.get::<_, f64>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut result = Vec::new();
    for row in rows {
        let (minute, weighted) = row.map_err(|e| e.to_string())?;
        if (minute - start) % step <= step - CPU_MINUTE_MS {
            result.push((minute, weighted));
        }
    }
    Ok(result)
}

fn cpu_preview(
    db: &Connection,
    start: u64,
    end: u64,
    warm: bool,
) -> Result<(Vec<HistoryCpuBucket>, Vec<CpuMinute>), String> {
    let step = (end - start).div_ceil(BIN_COUNT).max(1);
    let version: u32 = db
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| e.to_string())?;
    let rollups = if version >= 9 {
        rollups(db, start, end, step)?
    } else {
        Vec::new()
    };
    let mut reader = (version >= 7).then(|| super::compact::Reader::new(db));
    let mut bins: Vec<CpuBin> = (0..BIN_COUNT).map(|_| CpuBin::default()).collect();
    let mut warming = (warm && version >= 9 && step >= CPU_MINUTE_MS).then(MinuteRollups::default);
    let mut start_raw = start;
    for (minute, weighted) in rollups.into_iter().chain(std::iter::once((end, 0.0))) {
        if start_raw < minute {
            raw_cpu(db, &mut reader, start_raw, minute, |left, right, value| {
                add_to_bins(&mut bins, start, step, left, right, value);
                if let Some(warming) = &mut warming {
                    warming.add(left, right, value);
                }
            })?;
        }
        if minute < end {
            add_to_bins(
                &mut bins,
                start,
                step,
                minute,
                minute + CPU_MINUTE_MS,
                weighted / CPU_MINUTE_MS as f64,
            );
            start_raw = minute + CPU_MINUTE_MS;
        }
    }
    let result = bins
        .into_iter()
        .filter_map(|mut bin| {
            bin.finish();
            (bin.best.covered > 0).then(|| HistoryCpuBucket {
                start_ms: bin.best.start,
                end_ms: bin.best.end,
                value: bin.best.weighted / bin.best.covered as f64,
            })
        })
        .collect();
    let warmed = warming.map_or_else(Vec::new, |mut warming| {
        warming.finish();
        warming.ready
    });
    Ok((result, warmed))
}

pub(crate) fn store_recent_minutes(db: &Connection, minutes: &[u64]) -> Result<(), String> {
    let mut reader = Some(super::compact::Reader::new(db));
    for &start in minutes {
        let mut bin = CpuBin::default();
        raw_cpu(
            db,
            &mut reader,
            start,
            start + CPU_MINUTE_MS,
            |left, right, value| bin.add(left, right, value),
        )?;
        bin.finish();
        if bin.best.covered == CPU_MINUTE_MS {
            db.execute(
                "INSERT OR REPLACE INTO cpu_overview_minutes VALUES (?1,?2)",
                params![start as i64, bin.best.weighted],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn latest_id(db: &Connection) -> rusqlite::Result<Option<i64>> {
    db.query_row("SELECT MAX(id) FROM system_samples", [], |row| row.get(0))
}

fn store_warmed_minutes(path: &Path, snapshot_id: i64, minutes: &[CpuMinute]) -> rusqlite::Result<()> {
    let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    // The collector owns the archive. Under contention it can finish without waiting
    // for a preview to acquire the writer lock, and the preview stays usable.
    db.busy_timeout(Duration::ZERO)?;
    let db = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let changed = latest_id(&db)? != Some(snapshot_id);
    {
        let mut statement = db.prepare(
            "INSERT OR IGNORE INTO cpu_overview_minutes
             SELECT ?1,?2 WHERE NOT ?3 OR NOT EXISTS (
                 SELECT 1 FROM system_samples WHERE id>?4
                     AND captured_at_ms>?1 AND captured_at_ms<?1+66000
                     AND interval_start_ms<?1+60000
             )",
        )?;
        for &(minute, weighted) in minutes {
            statement.execute(params![minute as i64, weighted, changed, snapshot_id])?;
        }
    }
    db.commit()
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
    preview_mode(path, start, end, false)
}

/// Preserve summaries derived while first reading older sections of the local archive.
pub fn preview_cached(path: &Path, start: u64, end: u64) -> Result<HistoryCpuPreview, String> {
    preview_mode(path, start, end, true)
}

fn preview_mode(path: &Path, start: u64, end: u64, warm: bool) -> Result<HistoryCpuPreview, String> {
    if start >= end || end > i64::MAX as u64 {
        return Err("Invalid CPU preview range".into());
    }
    let db = open_reader(path)?;
    let transaction = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let (first_at_ms, last_at_ms) = archive_bounds(&transaction)?;
    let (cpu, warmed) = cpu_preview(&transaction, start, end, warm)?;
    if !warmed.is_empty() {
        let snapshot = latest_id(&transaction).map_err(|e| e.to_string())?;
        drop(transaction);
        if let Some(snapshot_id) = snapshot {
            let _ = store_warmed_minutes(path, snapshot_id, &warmed);
        }
    }
    Ok(HistoryCpuPreview {
        cpu,
        first_at_ms,
        last_at_ms,
    })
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
        let foreground: i64 = db.query_row("SELECT COALESCE(SUM(MIN(end_ms,?2)-MAX(start_ms,?1)),0) FROM foreground_intervals WHERE start_ms<?2 AND end_ms>?1",params![start as i64,end as i64],|r|r.get(0)).map_err(|e|e.to_string())?;
        let idle: i64 = db.query_row("SELECT COALESCE(SUM(MAX(0,MIN(f.end_ms,i.end_ms,?2)-MAX(f.start_ms,i.start_ms,?1))),0) FROM foreground_intervals f JOIN idle_intervals i ON i.start_ms<f.end_ms AND i.end_ms>f.start_ms WHERE f.start_ms<?2 AND f.end_ms>?1 AND i.start_ms<?2 AND i.end_ms>?1",params![start as i64,end as i64],|r|r.get(0)).map_err(|e|e.to_string())?;
        let sample_count: i64 = db.query_row("SELECT COUNT(*) FROM system_samples WHERE captured_at_ms>=?1 AND captured_at_ms<?2",params![start as i64,end as i64],|r|r.get(0)).map_err(|e|e.to_string())?;
        result.push(HistoryDay {
            start_ms: start,
            end_ms: end,
            foreground_ms: foreground.max(0) as u64,
            active_ms: (foreground - idle).max(0) as u64,
            sample_count: sample_count as u64,
        });
    }
    Ok(HistoryOverview {
        cpu: cpu_preview(&db, days[0].0, days.last().unwrap().1, false)?.0,
        days: result,
        first_at_ms,
        last_at_ms,
    })
}
