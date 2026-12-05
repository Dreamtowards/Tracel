//! Ephemeral on-demand system performance reader for the Dynamic Island Status view.
//! Runs only while leased by a visible Status view; never writes to SQLite or alters passive collectors.

use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{Arc, Condvar, Mutex},
    thread::JoinHandle,
    time::{Duration, Instant},
};

#[cfg(windows)]
#[path = "island_performance_windows.rs"]
mod platform;

const HISTORY_LIMIT: usize = 60;
const LEASE_DURATION: Duration = Duration::from_secs(4);
const CADENCE: Duration = Duration::from_secs(1);
const CORE_PEAK_WINDOW: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceProcess {
    pub name: String,
    pub executable: Option<String>,
    pub pid: u32,
    pub cpu_percent: f32,
    pub memory_bytes: u64,
    pub io_bytes_per_sec: f32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceVolume {
    pub letter: String,
    pub used_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceGpuEngine {
    pub name: String,
    pub utilization_percent: f32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceGpu {
    pub name: String,
    pub utilization_percent: Option<f32>,
    pub temperature_c: Option<f32>,
    pub dedicated_used_bytes: Option<u64>,
    pub dedicated_total_bytes: Option<u64>,
    pub shared_used_bytes: Option<u64>,
    pub shared_total_bytes: Option<u64>,
    pub engines: Vec<PerformanceGpuEngine>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceHistoryPoint {
    pub at_ms: u64,
    pub cpu_percent: Option<f32>,
    pub gpu_percent: Option<f32>,
    pub ram_percent: Option<f32>,
    pub disk_read_bps: Option<f32>,
    pub disk_write_bps: Option<f32>,
    pub net_rx_bps: Option<f32>,
    pub net_tx_bps: Option<f32>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceSnapshot {
    pub captured_at_ms: u64,
    pub cpu_percent: Option<f32>,
    pub cpu_kernel_percent: Option<f32>,
    /// Windows Actual Frequency (_Total), MHz; transient interval measurement.
    pub cpu_frequency_mhz: Option<f32>,
    pub logical_cores: usize,
    pub cores: Vec<f32>,
    pub core_peaks: Vec<f32>,
    pub memory_used_bytes: Option<u64>,
    pub memory_total_bytes: Option<u64>,
    pub memory_cache_bytes: Option<u64>,
    pub memory_kernel_bytes: Option<u64>,
    pub memory_free_bytes: Option<u64>,
    pub gpu: Option<PerformanceGpu>,
    pub disk_read_bps: Option<f32>,
    pub disk_write_bps: Option<f32>,
    pub disk_active_percent: Option<f32>,
    pub volumes: Vec<PerformanceVolume>,
    pub net_rx_bps: Option<f32>,
    pub net_tx_bps: Option<f32>,
    pub net_link_speed_bps: Option<u64>,
    pub net_total_rx_bytes: Option<u64>,
    pub net_total_tx_bytes: Option<u64>,
    pub by_cpu: Vec<PerformanceProcess>,
    pub by_memory: Vec<PerformanceProcess>,
    pub by_io: Vec<PerformanceProcess>,
    pub history: Vec<PerformanceHistoryPoint>,
}

#[derive(Clone)]
pub(crate) struct RawReading {
    pub snapshot: PerformanceSnapshot,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CpuFrequencySnapshot {
    pub captured_at_ms: u64,
    pub cpu_frequency_mhz: Option<f32>,
}

struct State {
    lease: Option<Instant>,
    frequency_lease: Option<Instant>,
    latest_frequency: CpuFrequencySnapshot,
    stopping: bool,
    latest: PerformanceSnapshot,
    history: VecDeque<PerformanceHistoryPoint>,
    core_history: VecDeque<(Instant, Vec<f32>)>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            lease: None,
            frequency_lease: None,
            latest_frequency: CpuFrequencySnapshot::default(),
            stopping: false,
            latest: PerformanceSnapshot::default(),
            history: VecDeque::with_capacity(HISTORY_LIMIT),
            core_history: VecDeque::with_capacity(12),
        }
    }
}

pub struct Monitor {
    shared: Arc<(Mutex<State>, Condvar)>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl Monitor {
    pub fn new() -> std::io::Result<Self> {
        let shared = Arc::new((Mutex::new(State::default()), Condvar::new()));
        let worker_shared = shared.clone();
        let worker = std::thread::Builder::new()
            .name("island-performance".into())
            .spawn(move || {
                let (lock, wake) = &*worker_shared;
                #[cfg(windows)]
                let mut sampler: Option<platform::Sampler> = None;
                let mut warm_start = false;
                let mut state = lock.lock().unwrap_or_else(|e| e.into_inner());
                while !state.stopping {
                    let full = lease_active(state.lease);
                    if !full && !lease_active(state.frequency_lease) {
                        #[cfg(windows)]
                        {
                            sampler = None;
                        }
                        warm_start = false;
                        state.latest = PerformanceSnapshot::default();
                        state.latest_frequency = CpuFrequencySnapshot::default();
                        state.history.clear();
                        state.core_history.clear();
                        state = wake.wait(state).unwrap_or_else(|e| e.into_inner());
                        continue;
                    }
                    if !full {
                        state.latest = PerformanceSnapshot::default();
                        state.history.clear();
                        state.core_history.clear();
                    }
                    let first_wake = !warm_start;
                    warm_start = true;
                    drop(state);
                    let started = Instant::now();
                    #[cfg(windows)]
                    let (reading, frequency) = {
                        let active = sampler.get_or_insert_with(platform::Sampler::default);
                        let now_ms = crate::telemetry::now_ms();
                        if full {
                            let raw = active.read(started, now_ms);
                            let frequency = CpuFrequencySnapshot {
                                captured_at_ms: now_ms,
                                cpu_frequency_mhz: raw.snapshot.cpu_frequency_mhz,
                            };
                            (Some(raw), frequency)
                        } else {
                            (None, active.read_frequency_only(now_ms))
                        }
                    };
                    #[cfg(not(windows))]
                    let (reading, frequency): (Option<RawReading>, CpuFrequencySnapshot) =
                        (None, CpuFrequencySnapshot::default());
                    state = lock.lock().unwrap_or_else(|e| e.into_inner());
                    if state.stopping {
                        break;
                    }
                    state.latest_frequency = frequency;
                    if let Some(raw) = reading {
                        apply_reading(&mut state, started, raw);
                    }
                    let cadence = if first_wake {
                        Duration::from_millis(320)
                    } else {
                        CADENCE
                    };
                    let wait = cadence.saturating_sub(started.elapsed());
                    state = wake
                        .wait_timeout(state, wait)
                        .unwrap_or_else(|e| e.into_inner())
                        .0;
                }
            })?;
        Ok(Self {
            shared,
            worker: Mutex::new(Some(worker)),
        })
    }

    pub fn snapshot(&self) -> PerformanceSnapshot {
        let mut state = self.shared.0.lock().unwrap_or_else(|e| e.into_inner());
        let sleeping = state
            .lease
            .is_none_or(|at| at.elapsed() >= LEASE_DURATION);
        state.lease = Some(Instant::now());
        if sleeping {
            self.shared.1.notify_one();
        }
        let mut out = state.latest.clone();
        out.history = state.history.iter().cloned().collect();
        out
    }

    pub fn stop(&self) {
        if let Ok(mut state) = self.shared.0.lock() {
            state.stopping = true;
            self.shared.1.notify_one();
        }
        if let Ok(mut worker) = self.worker.lock() {
            if let Some(worker) = worker.take() {
                let _ = worker.join();
            }
        }
    }

    pub fn frequency_snapshot(&self) -> CpuFrequencySnapshot {
        let mut state = self.shared.0.lock().unwrap_or_else(|e| e.into_inner());
        let sleeping = !lease_active(state.lease) && !lease_active(state.frequency_lease);
        state.frequency_lease = Some(Instant::now());
        if sleeping {
            self.shared.1.notify_one();
        }
        state.latest_frequency.clone()
    }
}

fn lease_active(lease: Option<Instant>) -> bool {
    lease.is_some_and(|at| at.elapsed() < LEASE_DURATION)
}

impl Drop for Monitor {
    fn drop(&mut self) {
        self.stop();
    }
}

fn apply_reading(state: &mut State, at: Instant, mut raw: RawReading) {
    let previous = std::mem::take(&mut state.latest);
    keep_warm_lists(&mut raw.snapshot, previous);
    if !raw.snapshot.cores.is_empty() {
        state
            .core_history
            .push_back((at, raw.snapshot.cores.clone()));
    }
    while state
        .core_history
        .front()
        .is_some_and(|(t, _)| at.saturating_duration_since(*t) > CORE_PEAK_WINDOW)
    {
        state.core_history.pop_front();
    }
    let core_len = raw.snapshot.cores.len();
    let mut core_peaks = raw.snapshot.cores.clone();
    for (_, past) in &state.core_history {
        if past.len() == core_len {
            for (peak, &value) in core_peaks.iter_mut().zip(past.iter()) {
                *peak = peak.max(value);
            }
        }
    }
    raw.snapshot.core_peaks = core_peaks;

    let ram_percent = match (
        raw.snapshot.memory_used_bytes,
        raw.snapshot.memory_total_bytes,
    ) {
        (Some(used), Some(total)) if total > 0 => {
            Some((100.0 * used as f64 / total as f64) as f32)
        }
        _ => None,
    };
    let point = PerformanceHistoryPoint {
        at_ms: raw.snapshot.captured_at_ms,
        cpu_percent: raw.snapshot.cpu_percent,
        gpu_percent: raw.snapshot.gpu.as_ref().and_then(|g| g.utilization_percent),
        ram_percent,
        disk_read_bps: raw.snapshot.disk_read_bps,
        disk_write_bps: raw.snapshot.disk_write_bps,
        net_rx_bps: raw.snapshot.net_rx_bps,
        net_tx_bps: raw.snapshot.net_tx_bps,
    };
    if state.history.len() == HISTORY_LIMIT {
        state.history.pop_front();
    }
    state.history.push_back(point);
    state.latest = raw.snapshot;
}

/// Preserve top-process lists across the first warm-up tick so the UI does not flash empty.
pub(crate) fn keep_warm_lists(next: &mut PerformanceSnapshot, previous: PerformanceSnapshot) {
    if next.by_memory.is_empty() {
        next.by_memory = previous.by_memory;
        next.by_cpu = previous.by_cpu;
        next.by_io = previous.by_io;
        next.memory_cache_bytes = next.memory_cache_bytes.or(previous.memory_cache_bytes);
        next.memory_kernel_bytes = next.memory_kernel_bytes.or(previous.memory_kernel_bytes);
        if next.volumes.is_empty() {
            next.volumes = previous.volumes;
        }
    } else if next.by_cpu.is_empty() && next.by_io.is_empty() {
        next.by_cpu = previous.by_cpu;
        next.by_io = previous.by_io;
    }
}

#[tauri::command]
pub fn island_performance(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Monitor>,
) -> Result<PerformanceSnapshot, String> {
    if window.label() != "island" && !crate::page_windows::is_island_settings_window(window.label()) {
        return Err("Client window required".into());
    }
    Ok(state.snapshot())
}

#[tauri::command]
pub fn island_cpu_frequency(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Monitor>,
) -> Result<CpuFrequencySnapshot, String> {
    if window.label() != "island" && !crate::page_windows::is_island_settings_window(window.label()) {
        return Err("Client window required".into());
    }
    Ok(state.frequency_snapshot())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn compact_frequency_lease_does_not_start_full_sampling_and_expires() {
        let monitor = Monitor::new().unwrap();
        monitor.frequency_snapshot();
        let until = Instant::now() + Duration::from_secs(3);
        loop {
            let state = monitor.shared.0.lock().unwrap();
            if state.latest_frequency.captured_at_ms > 0 {
                assert!(state.lease.is_none());
                assert_eq!(state.latest.captured_at_ms, 0);
                assert!(state.history.is_empty() && state.core_history.is_empty());
                break;
            }
            drop(state);
            assert!(Instant::now() < until, "frequency-only worker did not publish");
            std::thread::sleep(Duration::from_millis(20));
        }
        {
            let mut state = monitor.shared.0.lock().unwrap();
            state.frequency_lease = Some(Instant::now() - LEASE_DURATION);
            monitor.shared.1.notify_one();
        }
        loop {
            if monitor.shared.0.lock().unwrap().latest_frequency.captured_at_ms == 0 { break; }
            assert!(Instant::now() < until, "expired frequency lease retained live data");
            std::thread::sleep(Duration::from_millis(20));
        }
        monitor.stop();
    }

    #[test]
    fn keep_warm_lists_retains_previous_rankings_until_deltas_warm() {
        let proc_a = PerformanceProcess {
            name: "Code".into(),
            pid: 100,
            cpu_percent: 4.5,
            memory_bytes: 512,
            ..Default::default()
        };
        let prev = PerformanceSnapshot {
            by_cpu: vec![proc_a.clone()],
            by_memory: vec![proc_a.clone()],
            memory_cache_bytes: Some(1024),
            ..Default::default()
        };
        let mut warming = PerformanceSnapshot {
            by_memory: vec![PerformanceProcess {
                name: "Chrome".into(),
                pid: 200,
                memory_bytes: 1024,
                ..Default::default()
            }],
            ..Default::default()
        };
        keep_warm_lists(&mut warming, prev);
        assert_eq!(warming.by_memory[0].name, "Chrome");
        assert_eq!(warming.by_cpu[0].name, "Code");
    }

    #[test]
    fn history_ring_caps_at_sixty_and_tracks_core_peaks() {
        let mut state = State::default();
        let start = Instant::now();
        for i in 0..70 {
            let at = start + Duration::from_secs(i as u64);
            let load = if i == 65 { 92.0 } else { 15.0 };
            apply_reading(
                &mut state,
                at,
                RawReading {
                    snapshot: PerformanceSnapshot {
                        captured_at_ms: 1000 + i as u64 * 1000,
                        cpu_percent: Some(load),
                        cores: vec![load, 10.0],
                        memory_used_bytes: Some(4),
                        memory_total_bytes: Some(8),
                        ..Default::default()
                    },
                },
            );
        }
        assert_eq!(state.history.len(), HISTORY_LIMIT);
        assert_eq!(state.latest.core_peaks, vec![92.0, 10.0]);
    }
}
