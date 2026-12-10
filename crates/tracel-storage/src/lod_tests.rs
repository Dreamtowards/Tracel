use crate::{
    history_cpu_preview, timeline_analysis, timeline_view, SqliteStore, TimelineAnalysisRequest,
    TimelineViewRequest, MIGRATIONS,
};
use rusqlite::{params, Connection};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tracel_core::{
    ActivityObservation, BatteryObservation, GpuObservation, MediaObservation, ProcessObservation,
    SystemObservation, WindowObservation,
};

struct Fixture(std::path::PathBuf);
impl Fixture {
    fn new(tag: &str) -> Self {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "tracel-lod-{tag}-{}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn db_path(&self) -> std::path::PathBuf {
        self.0.join("activity.sqlite3")
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn make_sample(i: u64, base_ms: u64) -> SystemObservation {
    let t = base_ms + i * 2_000;
    let gap = i > 0 && i % 250 == 0;
    let proc_a = ProcessObservation {
        instance_id: "10:1".into(),
        process_id: 10,
        name: "Code.exe".into(),
        executable: Some("C:\\Apps\\Code.exe".into()),
    };
    let proc_b = ProcessObservation {
        instance_id: "20:1".into(),
        process_id: 20,
        name: "Browser.exe".into(),
        executable: Some("C:\\Apps\\Browser.exe".into()),
    };
    let fg_proc = if (i / 15) % 2 == 0 { &proc_a } else { &proc_b };
    let title = if (i / 5) % 3 == 0 {
        "main.rs"
    } else {
        "docs.md"
    };
    SystemObservation {
        captured_at_ms: t,
        interval_start_ms: if i == 0 || gap { None } else { Some(t - 2_000) },
        cpu_percent: if i % 47 == 0 {
            None
        } else if i % 19 == 0 {
            Some(0.0)
        } else {
            Some(((i * 7) % 100) as f64 + 0.25)
        },
        memory_used_bytes: Some(8 * 1024 * 1024 * 1024 + (i % 50) * 10 * 1024 * 1024),
        memory_total_bytes: Some(32 * 1024 * 1024 * 1024),
        network_receive_bytes_per_second: Some(if i % 3 == 0 { 0.0 } else { 1_048_576.0 * ((i % 10) as f64) }),
        network_send_bytes_per_second: Some(256_000.0),
        disk_read_bytes_per_second: Some(2_097_152.0),
        disk_write_bytes_per_second: Some(524_288.0),
        audio_peak_percent: Some((i % 80) as f64),
        audio_input_peak_percent: Some(0.0),
        battery: Some(BatteryObservation {
            present: Some(true),
            percent: Some(80),
            plugged_in: Some(i < 300),
            charging: Some(false),
        }),
        gpus: Some(vec![
            GpuObservation {
                id: "LUID_1_0".into(),
                name: "NVIDIA GeForce RTX 4080 Laptop GPU".into(),
                utilization_percent: Some(((i * 3) % 95) as f64),
                engines: vec![],
                dedicated_used_bytes: Some(2 * 1024 * 1024 * 1024),
                shared_used_bytes: Some(512 * 1024 * 1024),
            },
            GpuObservation {
                id: "luid_2_0".into(),
                name: "Microsoft Basic Render Driver".into(),
                utilization_percent: Some(99.0),
                engines: vec![],
                dedicated_used_bytes: Some(0),
                shared_used_bytes: Some(128 * 1024 * 1024),
            },
        ]),
        media: if i % 40 < 30 {
            Some(MediaObservation {
                title: "Track A".into(),
                artist: "Artist A".into(),
                application: "MusicApp".into(),
                playback_status: if i % 40 < 20 { "Playing" } else { "Paused" }.into(),
            })
        } else {
            None
        },
        activity: Some(ActivityObservation {
            foreground: Some(WindowObservation {
                process: fg_proc.clone(),
                window_id: format!("hwnd-{}", fg_proc.process_id),
                title: title.into(),
            }),
            background: Some(vec![proc_a, proc_b]),
            idle_ms: Some(if i % 60 >= 45 { 350_000 } else { 0 }),
        }),
        errors: vec![],
        ..Default::default()
    }
}

#[test]
fn schema_ten_migrates_losslessly_to_eleven_with_backup_and_backfills_rollups() {
    let fixture = Fixture::new("v10-migrate");
    let path = fixture.db_path();
    let base_ms = 1_760_000_000_000u64;
    let rows: Vec<_> = (0..120).map(|i| make_sample(i, base_ms)).collect();

    // Build a Schema 10 database using migrations 1..=10.
    {
        let db = Connection::open(&path).unwrap();
        for m in MIGRATIONS.iter().take(10) {
            db.execute_batch(m.sql).unwrap();
        }
        db.pragma_update(None, "user_version", 10).unwrap();
        db.execute_batch("BEGIN").unwrap();
        for (idx, s) in rows.iter().enumerate() {
            crate::intervals::write(&db, s, None, idx > 0, false).unwrap();
        }
        crate::compact::migrate(&db).unwrap();
        db.execute(
            "INSERT INTO cpu_overview_minutes VALUES (?1, 1234.0)",
            [(base_ms / 60_000 * 60_000) as i64],
        )
        .unwrap();
        db.execute_batch("COMMIT").unwrap();
    }

    let store = SqliteStore::open(&path).unwrap();
    let backup = std::fs::read_dir(&fixture.0)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.to_string_lossy().contains(".schema-10-"))
        .expect("pre-upgrade schema-10 backup must exist");
    assert!(backup.exists());

    assert_eq!(store.recent().unwrap().len(), rows.len());
    assert_eq!(store.recent().unwrap(), rows);
    drop(store);

    let raw_db = Connection::open(&path).unwrap();
    let version: u32 = raw_db
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(version, 11);
    let legacy_tables: i64 = raw_db
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE name IN ('cpu_overview_minutes','history_display_tiles')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(legacy_tables, 0);
    let metric_count: i64 = raw_db
        .query_row("SELECT COUNT(*) FROM metric_rollups", [], |r| r.get(0))
        .unwrap();
    assert!(metric_count > 0);
    let act_count: i64 = raw_db
        .query_row("SELECT COUNT(*) FROM app_activity_rollups", [], |r| r.get(0))
        .unwrap();
    assert!(act_count > 0);
}

#[test]
fn lod_analysis_and_views_match_raw_ground_truth_and_gpu_preferences() {
    let fixture = Fixture::new("parity");
    let path = fixture.db_path();
    let base_ms = 1_760_000_000_000u64;
    // 2,500 samples = 5,000 seconds (> 83 minutes, crosses L1, L2, L3 boundaries)
    let rows: Vec<_> = (0..2500).map(|i| make_sample(i, base_ms)).collect();
    let mut store = SqliteStore::open(&path).unwrap();
    store.append(&rows[..1200]).unwrap();
    drop(store);
    let mut store = SqliteStore::open(&path).unwrap();
    store.append(&rows[1200..]).unwrap();
    drop(store);

    // Unaligned range straddling L1/L2/L3 + partial left & right edges + open tail!
    let start_ms = base_ms + 37_500;
    let end_ms = base_ms + 2499 * 2_000 + 1_500;
    let now_ms = end_ms + 10_000;

    // Ground truth from L0 `SqliteStore::query_timeline` style raw computation:
    let raw_page = SqliteStore::query_timeline(&path, start_ms, end_ms, 0).unwrap();
    assert_eq!(raw_page.observations.len(), 2484);

    let analysis = timeline_analysis(
        &path,
        &TimelineAnalysisRequest {
            start_ms,
            end_ms,
            now_ms,
            simplify_gpu_names: true,
            show_software_gpus: false,
        },
    )
    .unwrap();

    // Compute exact brute-force L0 CPU, RAM, Download, AudioInput averages and peaks:
    let mut cpu_sum = 0.0;
    let mut cpu_cov = 0u64;
    let mut cpu_peak = 0.0f64;
    let mut ram_sum = 0.0;
    let mut ram_cov = 0u64;
    let mut dl_sum = 0.0;
    let mut dl_cov = 0u64;
    for idx in 0..rows.len() {
        let obs = &rows[idx];
        if let Some(iv) = obs.interval_start_ms {
            if iv < obs.captured_at_ms && obs.captured_at_ms - iv <= 6000 {
                let s = iv.max(start_ms);
                let e = obs.captured_at_ms.min(end_ms);
                if s < e {
                    if let Some(cpu) = obs.cpu_percent {
                        cpu_sum += cpu * (e - s) as f64;
                        cpu_cov += e - s;
                        cpu_peak = cpu_peak.max(cpu);
                    }
                    if let Some(dl) = obs.network_receive_bytes_per_second {
                        dl_sum += (dl / (1024.0 * 1024.0)) * (e - s) as f64;
                        dl_cov += e - s;
                    }
                }
            }
        }
        let next = rows.get(idx + 1);
        let ge = match next {
            Some(n) if n.interval_start_ms == Some(obs.captured_at_ms) && n.captured_at_ms - obs.captured_at_ms <= 6000 => {
                n.captured_at_ms
            }
            Some(n) => (obs.captured_at_ms + 2000).min(n.captured_at_ms),
            None => obs.captured_at_ms + 2000,
        };
        let s = obs.captured_at_ms.max(start_ms);
        let e = ge.min(end_ms).min(now_ms);
        if s < e {
            if let Some(ram) = obs.memory_used_bytes {
                ram_sum += (ram as f64 / (1024.0 * 1024.0 * 1024.0)) * (e - s) as f64;
                ram_cov += e - s;
            }
        }
    }
    let cpu_stat = &analysis.metrics["cpu"];
    assert!((cpu_stat.coverage - cpu_cov as f64 / 1000.0).abs() < 1e-6);
    assert!((cpu_stat.average.unwrap() - cpu_sum / cpu_cov as f64).abs() < 1e-6);
    assert!((cpu_stat.peak.unwrap() - cpu_peak).abs() < 1e-6);

    let ram_stat = &analysis.metrics["ram"];
    assert!((ram_stat.coverage - ram_cov as f64 / 1000.0).abs() < 1e-6);
    assert!((ram_stat.average.unwrap() - ram_sum / ram_cov as f64).abs() < 1e-6);

    let dl_stat = &analysis.metrics["download"];
    assert!((dl_stat.coverage - dl_cov as f64 / 1000.0).abs() < 1e-6);
    assert!((dl_stat.average.unwrap() - dl_sum / dl_cov as f64).abs() < 1e-6);

    // Software GPU is hidden -> overall GPU peak comes from LUID_1_0 (<= 94), not 99!
    assert!(!analysis.metrics.contains_key("gpu:luid_2_0:total"));
    assert!(analysis.metrics["gpu"].peak.unwrap() < 96.0);

    // Enabling show_software_gpus reveals luid_2_0 and raises overall GPU peak to 99.0!
    let view_sw = timeline_view(
        &path,
        &TimelineViewRequest {
            start_ms,
            end_ms: start_ms + 3 * 3_600_000, // forces L1 aggregate mode (>2h)
            pixel_width: 1200,
            now_ms,
            simplify_gpu_names: true,
            show_software_gpus: true,
        },
    )
    .unwrap();
    assert_eq!(view_sw.detail_level, "aggregate");
    assert_eq!(view_sw.gpu_tracks.len(), 2);
    assert_eq!(view_sw.gpu_tracks[0].name, "NVIDIA RTX 4080 Laptop");
    assert_eq!(view_sw.gpu_tracks[1].name, "Microsoft Basic Render Driver");
    assert_eq!(view_sw.analysis.metrics["gpu"].peak, Some(99.0));
}

#[test]
fn open_tail_sample_is_neither_dropped_nor_double_counted_across_reopen() {
    let fixture = Fixture::new("open-tail");
    let path = fixture.db_path();
    let t0 = 1_760_000_040_000u64;
    let s1 = SystemObservation {
        captured_at_ms: t0,
        interval_start_ms: None,
        memory_used_bytes: Some(4 * 1024 * 1024 * 1024),
        memory_total_bytes: Some(16 * 1024 * 1024 * 1024),
        ..Default::default()
    };
    let mut store = SqliteStore::open(&path).unwrap();
    store.append(&[s1]).unwrap();
    drop(store);

    // Query at now = t0 + 1000 -> 1s coverage of 4 GiB
    let a1 = timeline_analysis(
        &path,
        &TimelineAnalysisRequest {
            start_ms: t0 - 60_000,
            end_ms: t0 + 300_000,
            now_ms: t0 + 1_000,
            simplify_gpu_names: true,
            show_software_gpus: false,
        },
    )
    .unwrap();
    assert!((a1.metrics["ram"].coverage - 1.0).abs() < 1e-6);

    // Reopen and append s2 continuous at t0 + 4000 -> s1 finalizes [t0, t0+4000) and s2 holds [t0+4000, t0+6000)
    let s2 = SystemObservation {
        captured_at_ms: t0 + 4_000,
        interval_start_ms: Some(t0),
        memory_used_bytes: Some(8 * 1024 * 1024 * 1024),
        memory_total_bytes: Some(16 * 1024 * 1024 * 1024),
        ..Default::default()
    };
    let mut store = SqliteStore::open(&path).unwrap();
    store.append(&[s2]).unwrap();
    drop(store);

    let a2 = timeline_analysis(
        &path,
        &TimelineAnalysisRequest {
            start_ms: t0 - 60_000,
            end_ms: t0 + 300_000,
            now_ms: t0 + 10_000,
            simplify_gpu_names: true,
            show_software_gpus: false,
        },
    )
    .unwrap();
    assert!((a2.metrics["ram"].coverage - 6.0).abs() < 1e-6);
    // 4s * 4 GiB + 2s * 8 GiB = 32 GiB*s -> avg 32/6
    assert!((a2.metrics["ram"].average.unwrap() - (32.0 / 6.0)).abs() < 1e-6);
}

#[test]
fn thirty_day_lod_query_and_analysis_complete_within_budget() {
    let fixture = Fixture::new("30d-bench");
    let path = fixture.db_path();
    let store = SqliteStore::open(&path).unwrap();
    drop(store);

    let base_ms = 1_760_000_000_000u64;
    let days = 30u64;
    let end_ms = base_ms + days * 86_400_000;

    // Populate a realistic 30-day rollup pyramid (L1=43,200/metric, L2=2,880/metric, L3=720/metric)
    // plus 5 applications in app_activity_rollups and 5,000 foreground intervals.
    let db = Connection::open(&path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    for app_i in 1..=5i64 {
        db.execute(
            "INSERT INTO applications(id, identity_key, executable) VALUES(?1, ?2, ?3)",
            params![app_i, format!("exe:c:\\app{app_i}.exe"), format!("C:\\app{app_i}.exe")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO process_instances(id, application_id, instance_key, process_id, name) VALUES(?1, ?1, '1:1', ?1, ?2)",
            params![app_i, format!("App{app_i}.exe")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO windows(id, process_instance_id, handle) VALUES(?1, ?1, '100')",
            [app_i],
        )
        .unwrap();
    }
    let keys = ["cpu", "ram", "ram_total", "download", "upload", "read", "write", "audio"];
    {
        let mut stmt = db
            .prepare(
                "INSERT INTO metric_rollups(level, metric_key, bucket_start_ms, weighted_sum, covered_ms, min_val, max_val)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .unwrap();
        for (level, step) in [(1i64, 60_000u64), (2i64, 900_000u64), (3i64, 3_600_000u64)] {
            let count = (days * 86_400_000) / step;
            let b0 = (base_ms / step) * step;
            for key in keys {
                for i in 0..count {
                    let b = b0 + i * step;
                    let val = if key == "ram_total" {
                        32.0 * 1024.0 * 1024.0 * 1024.0
                    } else {
                        ((i % 80) + 10) as f64
                    };
                    stmt.execute(params![level, key, b as i64, val * step as f64, step as i64, val, val + 5.0])
                        .unwrap();
                }
            }
        }
    }
    {
        let mut act = db
            .prepare(
                "INSERT INTO app_activity_rollups(level, bucket_start_ms, application_id, foreground_ms, active_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .unwrap();
        for (level, step) in [(2i64, 900_000u64), (3i64, 3_600_000u64)] {
            let count = (days * 86_400_000) / step;
            let b0 = (base_ms / step) * step;
            for i in 0..count {
                let b = b0 + i * step;
                let app_id = ((i % 5) + 1) as i64;
                act.execute(params![level, b as i64, app_id, (step / 2) as i64, (step / 2) as i64])
                    .unwrap();
            }
        }
    }
    {
        let mut fg = db
            .prepare(
                "INSERT INTO foreground_intervals(window_id, start_ms, end_ms, first_sample_id, last_sample_id)
                 VALUES (?1, ?2, ?3, 1, 1)",
            )
            .unwrap();
        for i in 0..5000u64 {
            let s = base_ms + i * 500_000;
            fg.execute(params![((i % 5) + 1) as i64, s as i64, (s + 400_000) as i64])
                .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    drop(db);

    let t_view = Instant::now();
    let view = timeline_view(
        &path,
        &TimelineViewRequest {
            start_ms: base_ms,
            end_ms,
            pixel_width: 1400,
            now_ms: end_ms,
            simplify_gpu_names: true,
            show_software_gpus: false,
        },
    )
    .unwrap();
    let view_elapsed = t_view.elapsed();

    let t_ana = Instant::now();
    let ana = timeline_analysis(
        &path,
        &TimelineAnalysisRequest {
            start_ms: base_ms + 12_345,
            end_ms: end_ms - 12_345,
            now_ms: end_ms,
            simplify_gpu_names: true,
            show_software_gpus: false,
        },
    )
    .unwrap();
    let ana_elapsed = t_ana.elapsed();

    let t_ov = Instant::now();
    let ov = history_cpu_preview(&path, base_ms, end_ms).unwrap();
    let ov_elapsed = t_ov.elapsed();

    assert_eq!(view.detail_level, "aggregate");
    assert!(!view.metrics.is_empty());
    assert!(view.metrics.len() <= 1800);
    assert_eq!(ana.apps.len(), 5);
    assert!(!ov.cpu.is_empty());
    assert!(
        view_elapsed.as_millis() < 100,
        "30d timeline_view took {}ms",
        view_elapsed.as_millis()
    );
    assert!(
        ana_elapsed.as_millis() < 50,
        "30d timeline_analysis took {}ms",
        ana_elapsed.as_millis()
    );
    assert!(
        ov_elapsed.as_millis() < 30,
        "30d history_cpu_preview took {}ms",
        ov_elapsed.as_millis()
    );
}
