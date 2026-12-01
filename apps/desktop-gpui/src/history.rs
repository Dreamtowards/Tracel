use std::{
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex},
    thread,
};
use tracel_storage::{ArchivePage, SqliteStore};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Range {
    pub start: u64,
    pub end: u64,
}
impl Range {
    pub fn ending(end: u64, duration: u64) -> Self {
        Self {
            start: end.saturating_sub(duration),
            end,
        }
    }
    pub fn duration(self) -> u64 {
        self.end - self.start
    }
    pub fn zoom(self, factor: f64, anchor: f64, now: u64) -> Self {
        let duration = (self.duration() as f64 * factor).clamp(60_000.0, 86_400_000.0) as u64;
        let anchor = anchor.clamp(0.0, 1.0);
        let at = self.start as f64 + self.duration() as f64 * anchor;
        let end = (at + duration as f64 * (1.0 - anchor))
            .max(duration as f64)
            .min(now as f64) as u64;
        Self::ending(end, duration)
    }
    pub fn pan(self, fraction: f64, now: u64) -> Self {
        let end = (self.end as f64 + self.duration() as f64 * fraction)
            .clamp(self.duration() as f64, now as f64) as u64;
        Self::ending(end, self.duration())
    }
}
#[derive(Clone, Debug)]
pub struct Span {
    pub start: u64,
    pub end: u64,
    pub value: Option<f64>,
    pub label: String,
}
#[derive(Clone, Debug)]
pub struct Lane {
    pub name: String,
    pub color: u32,
    pub numeric: bool,
    pub spans: Vec<Span>,
    pub bins: Vec<(f64, f64, f64, f64)>,
    pub covered_ms: u64,
    mean: Option<f64>,
}
impl Lane {
    fn new(name: &str, color: u32, numeric: bool) -> Self {
        Self {
            name: name.into(),
            color,
            numeric,
            spans: vec![],
            bins: vec![],
            covered_ms: 0,
            mean: None,
        }
    }
    pub fn at(&self, at: u64) -> Option<&Span> {
        self.spans.iter().find(|s| s.start <= at && at < s.end)
    }
    pub fn mean(&self) -> Option<f64> {
        self.mean
    }
}
pub struct History {
    pub range: Range,
    pub lanes: Vec<Lane>,
    pub samples: usize,
    pub first: Option<u64>,
    pub last: Option<u64>,
    pub app_count: usize,
}
fn push(lane: &mut Lane, range: Range, start: u64, end: u64, value: Option<f64>, label: String) {
    let mut start = start.max(range.start);
    let end = end.min(range.end);
    if lane.numeric {
        if let Some(last) = lane.spans.last() {
            start = start.max(last.end);
        }
    }
    if start < end {
        lane.spans.push(Span {
            start,
            end,
            value,
            label,
        });
    }
}
pub fn project(mut page: ArchivePage, range: Range) -> History {
    page.observations.sort_by_key(|s| s.sample.captured_at_ms);
    let mut lanes = vec![
        Lane::new("CPU", 0x8ba4ff, true),
        Lane::new("RAM", 0x6ed6b0, true),
        Lane::new("前台应用", 0xa794ee, false),
        Lane::new("离开 / AFK", 0xe3b776, false),
        Lane::new("媒体", 0x74bedb, false),
    ];
    for (i, row) in page.observations.iter().enumerate() {
        let s = &row.sample;
        let next = page
            .observations
            .get(i + 1)
            .map_or(u64::MAX, |r| r.sample.captured_at_ms);
        // CPU describes the confirmed preceding interval. Never infer it after a reset/gap.
        if let (Some(start), Some(value)) = (s.interval_start_ms, s.cpu_percent) {
            if s.captured_at_ms > start
                && s.captured_at_ms - start <= 6000
                && value.is_finite()
                && (0.0..=100.0).contains(&value)
            {
                push(
                    &mut lanes[0],
                    range,
                    start,
                    s.captured_at_ms,
                    Some(value),
                    format!("CPU  {value:.1}%"),
                );
            }
        }
        if let Some((used, total)) = s
            .memory_used_bytes
            .zip(s.memory_total_bytes)
            .filter(|(u, t)| *t > 0 && u <= t)
        {
            let value = used as f64 / total as f64 * 100.0;
            push(
                &mut lanes[1],
                range,
                s.captured_at_ms,
                next.min(s.captured_at_ms.saturating_add(6000)),
                Some(value),
                format!(
                    "RAM  {value:.1}% · {:.2} / {:.2} GiB",
                    used as f64 / 1073741824.0,
                    total as f64 / 1073741824.0
                ),
            );
        }
    }
    for s in page.intervals.foreground {
        push(
            &mut lanes[2],
            range,
            s.start_ms,
            s.end_ms,
            None,
            format!("{} · {}", s.value.process.name, s.value.title),
        );
    }
    for s in page.intervals.idle {
        push(
            &mut lanes[3],
            range,
            s.start_ms,
            s.end_ms,
            None,
            "离开 / AFK".into(),
        );
    }
    for s in page.intervals.media {
        push(
            &mut lanes[4],
            range,
            s.start_ms,
            s.end_ms,
            None,
            format!(
                "{} · {} · {}",
                s.value.title, s.value.artist, s.value.playback_status
            ),
        );
    }
    let mut apps = std::collections::BTreeMap::<String, Lane>::new();
    for s in page.intervals.apps {
        let key = s
            .value
            .executable
            .as_deref()
            .unwrap_or(&s.value.instance_id)
            .to_lowercase();
        let lane = apps
            .entry(key)
            .or_insert_with(|| Lane::new(&s.value.name, 0x78869e, false));
        push(lane, range, s.start_ms, s.end_ms, None, s.value.name);
    }
    let app_count = apps.len();
    // Rows scroll vertically; every application remains available.
    lanes.extend(apps.into_values());
    // Cache display-only bins on the reader worker. Pointer movement reuses raw
    // observations and never copies/reduces an entire day on the UI thread.
    for lane in lanes.iter_mut().filter(|l| l.numeric) {
        lane.covered_ms = lane.spans.iter().map(|s| s.end - s.start).sum();
        lane.mean = (lane.covered_ms > 0).then(|| {
            lane.spans
                .iter()
                .map(|s| s.value.unwrap_or(0.0) * (s.end - s.start) as f64)
                .sum::<f64>()
                / lane.covered_ms as f64
        });
        let columns = 1200;
        lane.bins = vec![(0.0, 0.0, f64::INFINITY, f64::NEG_INFINITY); columns];
        for span in &lane.spans {
            let Some(v) = span.value else {
                continue;
            };
            let first = ((span.start - range.start) as f64 / range.duration() as f64
                * columns as f64)
                .floor() as usize;
            let last = ((span.end - range.start) as f64 / range.duration() as f64 * columns as f64)
                .ceil() as usize;
            for (i, bin) in lane
                .bins
                .iter_mut()
                .enumerate()
                .take(last.min(columns))
                .skip(first.min(columns))
            {
                let a = range.start as f64 + range.duration() as f64 * i as f64 / columns as f64;
                let z =
                    range.start as f64 + range.duration() as f64 * (i + 1) as f64 / columns as f64;
                let duration = (z.min(span.end as f64) - a.max(span.start as f64)).max(0.0);
                if duration > 0.0 {
                    bin.0 += v * duration;
                    bin.1 += duration;
                    bin.2 = bin.2.min(v);
                    bin.3 = bin.3.max(v);
                }
            }
        }
    }
    History {
        range,
        lanes,
        samples: page
            .observations
            .iter()
            .filter(|r| {
                r.sample.captured_at_ms >= range.start && r.sample.captured_at_ms < range.end
            })
            .count(),
        first: page.first_at_ms,
        last: page.last_at_ms,
        app_count,
    }
}
pub fn load(path: &Path, range: Range) -> Result<Arc<History>, String> {
    SqliteStore::query_timeline(path, range.start, range.end, 0)
        .map(|page| Arc::new(project(page, range)))
}

type Reply = (u64, Result<Arc<History>, String>);
#[derive(Default)]
struct State {
    generation: u64,
    pending: Option<(u64, Range)>,
    reply: Option<Reply>,
    stop: bool,
}
pub struct HistorySource {
    shared: Arc<(Mutex<State>, Condvar)>,
    worker: Option<thread::JoinHandle<()>>,
}
impl HistorySource {
    pub fn new(path: PathBuf) -> Self {
        let shared = Arc::new((Mutex::new(State::default()), Condvar::new()));
        let work = shared.clone();
        let worker = thread::spawn(move || loop {
            let (id, range) = {
                let (lock, wake) = &*work;
                let mut state = lock.lock().unwrap();
                while state.pending.is_none() && !state.stop {
                    state = wake.wait(state).unwrap();
                }
                if state.stop {
                    break;
                }
                state.pending.take().unwrap()
            };
            let result = load(&path, range);
            let mut state = work.0.lock().unwrap();
            if !state.stop && state.generation == id {
                state.reply = Some((id, result));
            }
        });
        Self {
            shared,
            worker: Some(worker),
        }
    }
    pub fn request(&self, range: Range) {
        let mut state = self.shared.0.lock().unwrap();
        state.generation += 1;
        state.pending = Some((state.generation, range));
        state.reply = None;
        self.shared.1.notify_one();
    }
    pub fn take(&self) -> Option<Result<Arc<History>, String>> {
        self.shared.0.lock().unwrap().reply.take().map(|(_, r)| r)
    }
}
impl Drop for HistorySource {
    fn drop(&mut self) {
        {
            let mut state = self.shared.0.lock().unwrap();
            state.stop = true;
            self.shared.1.notify_one();
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tracel_core::SystemObservation;
    use tracel_storage::{StateIntervals, StoredObservation};
    #[test]
    fn rapid_queries_publish_only_the_latest_range() {
        let fixture = crate::smoke::Fixture::new();
        let source = HistorySource::new(fixture.0.clone());
        let now = crate::source::now_ms();
        for i in 1..=20 {
            source.request(Range::ending(now, i * 60_000));
        }
        let began = std::time::Instant::now();
        let result = loop {
            if let Some(result) = source.take() {
                break result.unwrap();
            }
            assert!(began.elapsed() < std::time::Duration::from_secs(5));
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        assert_eq!(result.range, Range::ending(now, 20 * 60_000));
        assert!(result.samples > 0);
        assert!(result.app_count > 0);
        drop(source);
    }
    #[test]
    fn projection_preserves_zero_and_gaps_and_clips_support() {
        let samples = vec![
            SystemObservation {
                captured_at_ms: 10_000,
                interval_start_ms: Some(8_000),
                cpu_percent: Some(0.0),
                memory_used_bytes: Some(0),
                memory_total_bytes: Some(100),
                ..Default::default()
            },
            SystemObservation {
                captured_at_ms: 30_000,
                interval_start_ms: Some(10_000),
                cpu_percent: Some(80.0),
                ..Default::default()
            },
        ];
        let h = project(
            ArchivePage {
                observations: samples
                    .into_iter()
                    .enumerate()
                    .map(|(id, sample)| StoredObservation {
                        id: id as u64,
                        sample,
                    })
                    .collect(),
                next_cursor: 1,
                first_at_ms: Some(10_000),
                last_at_ms: Some(30_000),
                intervals: StateIntervals {
                    apps: vec![],
                    foreground: vec![],
                    idle: vec![],
                    media: vec![],
                },
            },
            Range {
                start: 9_000,
                end: 40_000,
            },
        );
        assert_eq!(h.lanes[0].spans.len(), 1);
        assert_eq!(h.lanes[0].at(9_500).unwrap().value, Some(0.0));
        assert!(h.lanes[0].at(10_000).is_none());
        assert!(h.lanes[1].at(16_000).is_none());
        assert_eq!(h.lanes[0].mean(), Some(0.0));
        assert_eq!(h.lanes[0].covered_ms, 1000);
        assert!(h.lanes[0]
            .bins
            .iter()
            .any(|b| b.1 > 0.0 && b.2 == 0.0 && b.3 == 0.0));
        assert!(h.lanes[0].bins.iter().any(|b| b.1 == 0.0));
    }
    #[test]
    fn viewport_limits_span_and_does_not_enter_future() {
        let r = Range::ending(1_000_000_000, 3_600_000);
        assert_eq!(r.pan(1.0, 1_000_000_000), r);
        assert_eq!(r.zoom(0.001, 0.0, 1_000_000_000).duration(), 60_000);
        assert_eq!(r.zoom(100.0, 1.0, 1_000_000_000).duration(), 86_400_000);
    }
}
