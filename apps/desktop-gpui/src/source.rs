use std::{
    path::PathBuf,
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tracel_core::SystemObservation;
use tracel_storage::SqliteStore;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Default)]
pub struct Snapshot {
    pub sample: Option<SystemObservation>,
    pub error: Option<String>,
}

/// No migrations, writer, collector, or credentials. A failed read clears old values.
fn read(path: &std::path::Path) -> Snapshot {
    let now = now_ms();
    match SqliteStore::query(path, now.saturating_sub(6000), now + 1, 0) {
        Ok(page) => Snapshot {
            sample: page
                .observations
                .into_iter()
                .max_by_key(|row| row.sample.captured_at_ms)
                .map(|row| row.sample),
            error: None,
        },
        Err(error) => Snapshot {
            sample: None,
            error: Some(error),
        },
    }
}

pub struct Source {
    pub snapshot: Arc<Mutex<Snapshot>>,
    stop: mpsc::Sender<()>,
    worker: Option<thread::JoinHandle<()>>,
}

impl Source {
    pub fn start(path: PathBuf) -> Self {
        let snapshot = Arc::new(Mutex::new(Snapshot::default()));
        let output = snapshot.clone();
        let (stop, receiver) = mpsc::channel();
        let worker = thread::spawn(move || loop {
            let next = read(&path);
            if let Ok(mut value) = output.lock() {
                *value = next;
            }
            match receiver.recv_timeout(Duration::from_secs(2)) {
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                _ => break,
            }
        });
        Self {
            snapshot,
            stop,
            worker: Some(worker),
        }
    }
}

impl Drop for Source {
    fn drop(&mut self) {
        let _ = self.stop.send(());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

pub fn percent(value: Option<f64>) -> String {
    value
        .filter(|v| v.is_finite() && (0.0..=100.0).contains(v))
        .map(|v| format!("{v:.0}%"))
        .unwrap_or_else(|| "—".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_committed_compacted_values_and_excludes_old_and_future_samples() {
        let path = std::env::temp_dir().join(format!(
            "tracel-gpui-read-{}-{}.sqlite3",
            std::process::id(),
            now_ms()
        ));
        let now = now_ms();
        let mut store = SqliteStore::open(&path).unwrap();
        store
            .append(&[
                SystemObservation {
                    captured_at_ms: now - 20_000,
                    cpu_percent: Some(90.0),
                    ..Default::default()
                },
                SystemObservation {
                    captured_at_ms: now - 1000,
                    cpu_percent: Some(0.0),
                    memory_used_bytes: Some(42),
                    ..Default::default()
                },
                SystemObservation {
                    captured_at_ms: now + 60_000,
                    cpu_percent: Some(50.0),
                    ..Default::default()
                },
            ])
            .unwrap();
        let snapshot = read(&path);
        assert!(snapshot.error.is_none());
        let sample = snapshot.sample.unwrap();
        assert_eq!(sample.captured_at_ms, now - 1000);
        assert_eq!(sample.cpu_percent, Some(0.0));
        assert_eq!(sample.memory_used_bytes, Some(42));
        drop(store);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn zero_is_a_reading_and_invalid_is_unknown() {
        assert_eq!(percent(Some(0.0)), "0%");
        for value in [None, Some(f64::NAN), Some(-1.0), Some(101.0)] {
            assert_eq!(percent(value), "—");
        }
    }
    #[test]
    fn missing_archive_is_not_created() {
        let path = std::env::temp_dir().join(format!(
            "tracel-gpui-absent-{}-{}.sqlite3",
            std::process::id(),
            now_ms()
        ));
        let snapshot = read(&path);
        assert!(snapshot.error.is_some());
        assert!(snapshot.sample.is_none());
        assert!(!path.exists());
    }
}
