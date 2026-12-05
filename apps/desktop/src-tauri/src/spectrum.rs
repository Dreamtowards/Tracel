//! Ephemeral output FFT. No microphone, storage, network or playback writes.
use serde::Serialize;
use std::{
    sync::{Arc, Condvar, Mutex},
    thread::JoinHandle,
    time::{Duration, Instant},
};
#[cfg(windows)]
#[path = "spectrum_windows.rs"]
mod platform;
const N: usize = 2048;
const BANDS: usize = 8;
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    captured_at_ms: u64,
    bands: Option<[f32; BANDS]>,
    error: Option<String>,
}
#[derive(Default)]
struct State {
    lease: Option<Instant>,
    stopping: bool,
    frame: Frame,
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
            .name("output-spectrum".into())
            .spawn(move || {
                let (lock, wake) = &*worker_shared;
                #[cfg(windows)]
                let mut reader: Option<platform::Reader> = None;
                let mut state = lock.lock().unwrap_or_else(|e| e.into_inner());
                while !state.stopping {
                    if !state
                        .lease
                        .is_some_and(|at| at.elapsed() < Duration::from_millis(500))
                    {
                        #[cfg(windows)]
                        {
                            reader = None;
                        }
                        state.frame = Frame::default();
                        state = wake.wait(state).unwrap_or_else(|e| e.into_inner());
                        continue;
                    }
                    drop(state);
                    #[cfg(windows)]
                    let result = (|| {
                        if reader.is_none() {
                            reader = Some(platform::Reader::new()?);
                        }
                        reader.as_mut().unwrap().read()
                    })();
                    #[cfg(not(windows))]
                    let result: Result<[f32; BANDS], String> = Err("输出频谱需要 Windows".into());
                    state = lock.lock().unwrap_or_else(|e| e.into_inner());
                    let delay = match result {
                        Ok(bands) => {
                            state.frame = Frame {
                                captured_at_ms: crate::telemetry::now_ms(),
                                bands: Some(bands),
                                error: None,
                            };
                            Duration::from_millis(33)
                        }
                        Err(error) => {
                            #[cfg(windows)]
                            {
                                reader = None;
                            }
                            state.frame = Frame {
                                captured_at_ms: crate::telemetry::now_ms(),
                                bands: None,
                                error: Some(error),
                            };
                            Duration::from_millis(500)
                        }
                    };
                    state = wake
                        .wait_timeout(state, delay)
                        .unwrap_or_else(|e| e.into_inner())
                        .0;
                }
            })?;
        Ok(Self {
            shared,
            worker: Mutex::new(Some(worker)),
        })
    }
    fn frame(&self) -> Frame {
        let mut state = self.shared.0.lock().unwrap_or_else(|e| e.into_inner());
        let sleeping = state
            .lease
            .is_none_or(|at| at.elapsed() >= Duration::from_millis(500));
        state.lease = Some(Instant::now());
        if sleeping {
            self.shared.1.notify_one();
        }
        state.frame.clone()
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
}
impl Drop for Monitor {
    fn drop(&mut self) {
        self.stop();
    }
}
#[tauri::command]
pub fn output_spectrum(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Monitor>,
) -> Result<Frame, String> {
    if window.label() != "island" && !crate::page_windows::is_island_settings_window(window.label()) {
        return Err("Client window required".into());
    }
    Ok(state.frame())
}

// Radix-2 FFT with Hann window. Channel powers combine after FFT, so opposite-phase
// stereo cannot cancel as it would when samples are downmixed before analysis.
fn powers(samples: &[f32]) -> Vec<f32> {
    let mut re = vec![0.0f32; N];
    let mut im = vec![0.0f32; N];
    for (i, value) in samples.iter().take(N).enumerate() {
        re[i] = if value.is_finite() { *value } else { 0.0 }
            * (0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / (N - 1) as f32).cos());
    }
    let mut j = 0;
    for i in 1..N {
        let mut bit = N >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= N {
        let angle = -std::f32::consts::TAU / len as f32;
        for start in (0..N).step_by(len) {
            for k in 0..len / 2 {
                let (sin, cos) = (angle * k as f32).sin_cos();
                let a = start + k;
                let b = a + len / 2;
                let r = re[b] * cos - im[b] * sin;
                let v = re[b] * sin + im[b] * cos;
                re[b] = re[a] - r;
                im[b] = im[a] - v;
                re[a] += r;
                im[a] += v;
            }
        }
        len *= 2;
    }
    (0..N / 2)
        .map(|i| (re[i] * re[i] + im[i] * im[i]) * (4.0 / N as f32).powi(2))
        .collect()
}
fn bands(channels: &[Vec<f32>], rate: u32) -> [f32; BANDS] {
    if channels.is_empty() || rate == 0 {
        return [0.0; BANDS];
    }
    let mut energy = vec![0.0f32; N / 2];
    for channel in channels {
        for (sum, p) in energy.iter_mut().zip(powers(channel)) {
            *sum += p / channels.len() as f32;
        }
    }
    let edges = [
        50.0, 120.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
    ];
    std::array::from_fn(|band| {
        let low = (edges[band] * N as f32 / rate as f32).ceil() as usize;
        let high = ((edges[band + 1] * N as f32 / rate as f32).ceil() as usize).min(N / 2);
        let peak = energy
            .get(low.max(1)..high)
            .unwrap_or(&[])
            .iter()
            .copied()
            .fold(0.0f32, f32::max);
        if peak <= 1e-8 {
            0.0
        } else {
            ((10.0 * peak.log10() + 72.0) / 66.0).clamp(0.0, 1.0)
        }
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fft_separates_bass_and_treble_and_preserves_opposite_phase_stereo() {
        for (frequency, expected) in [(90.0, 0), (1500.0, 4), (6000.0, 6)] {
            let wave: Vec<f32> = (0..N)
                .map(|i| (std::f32::consts::TAU * frequency * i as f32 / 48000.0).sin() * 0.2)
                .collect();
            let opposite = wave.iter().map(|s| -s).collect();
            let spectrum = bands(&[wave, opposite], 48000);
            assert_eq!(
                spectrum
                    .iter()
                    .enumerate()
                    .max_by(|a, b| a.1.total_cmp(b.1))
                    .unwrap()
                    .0,
                expected
            );
            assert!(spectrum[expected] > 0.5);
        }
        assert_eq!(bands(&[vec![0.0; N]], 48000), [0.0; BANDS]);
        assert_eq!(bands(&[vec![f32::NAN; N]], 48000), [0.0; BANDS]);
    }
    #[test]
    fn spectrum_worker_releases_its_lease_and_joins_on_shutdown() {
        let monitor = Monitor::new().unwrap();
        monitor.frame();
        std::thread::sleep(Duration::from_millis(800));
        assert!(monitor.shared.0.lock().unwrap().frame.bands.is_none());
        monitor.stop();
        assert!(monitor.worker.lock().unwrap().is_none());
    }
    #[cfg(windows)]
    #[test]
    fn native_output_loopback_read_only_smoke() {
        let mut reader = match platform::Reader::new() {
            Ok(reader) => reader,
            Err(error) => {
                eprintln!("Loopback unavailable on test host: {error}");
                return;
            }
        };
        std::thread::sleep(Duration::from_millis(80));
        let result = reader.read().expect("loopback packet read");
        assert!(result
            .iter()
            .all(|v| v.is_finite() && (0.0..=1.0).contains(v)));
    }
}
