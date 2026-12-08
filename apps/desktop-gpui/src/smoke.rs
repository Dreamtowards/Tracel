//! Explicit test-only CLI fixture; normal launches never create an archive.
use std::path::PathBuf;
use tracel_core::{ActivityObservation, ProcessObservation, SystemObservation, WindowObservation};
use tracel_storage::SqliteStore;

pub struct Fixture(pub PathBuf);
impl Fixture {
    pub fn new() -> Self {
        let now = crate::source::now_ms();
        let path = std::env::temp_dir().join(format!(
            "tracel-gpui-smoke-{}-{now}.sqlite3",
            std::process::id()
        ));
        let mut db = SqliteStore::open(&path).expect("Create isolated smoke archive");
        let process = ProcessObservation {
            instance_id: "smoke-editor-1".into(),
            process_id: 1,
            name: "Smoke fixture editor".into(),
            executable: Some(r"C:\TracelFixture\editor.exe".into()),
        };
        let samples = (0..3600)
            .filter(|i| !(1500..1560).contains(i))
            .map(|i| SystemObservation {
                captured_at_ms: now - 7_200_000 + i * 2000,
                interval_start_ms: if i == 0 || i == 1560 {
                    None
                } else {
                    Some(now - 7_200_000 + (i - 1) * 2000)
                },
                cpu_percent: Some((i % 101) as f64),
                memory_used_bytes: Some(3_000_000_000 + i * 1000),
                memory_total_bytes: Some(8_000_000_000),
                activity: Some(ActivityObservation {
                    foreground: Some(WindowObservation {
                        process: process.clone(),
                        window_id: "smoke-window".into(),
                        title: "Explicit GPUI test fixture".into(),
                    }),
                    background: Some(vec![process.clone()]),
                    idle_ms: Some(0),
                }),
                ..Default::default()
            })
            .collect::<Vec<_>>();
        db.append(&samples).expect("Write smoke fixture");
        drop(db);
        Self(path)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", self.0.display()));
        }
    }
}
