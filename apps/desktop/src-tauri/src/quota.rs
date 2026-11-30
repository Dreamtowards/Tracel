use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};
use tracel_quota::{HistoryPage, Reading, Snapshot, Store, PERIOD_MS, PROVIDERS};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviousReading {
    at: u64,
    reading: Reading,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    database_path: String,
    enabled: Vec<String>,
    busy: Vec<String>,
    latest: Vec<Snapshot>,
    previous_readings: HashMap<String, PreviousReading>,
    storage_error: Option<String>,
    revision: u64,
    history_cursor: u64,
    next_check_at: HashMap<String, u64>,
}

impl Status {
    fn record_attempt(&mut self, snapshot: Snapshot) {
        let provider = &snapshot.provider;
        if snapshot.reading.is_some() {
            self.previous_readings.remove(provider);
        } else if let Some(previous) = self
            .latest
            .iter()
            .find(|attempt| &attempt.provider == provider)
        {
            if let Some(reading) = &previous.reading {
                self.previous_readings.insert(
                    provider.clone(),
                    PreviousReading {
                        at: previous.at,
                        reading: reading.clone(),
                    },
                );
            }
        }
        self.latest.retain(|attempt| &attempt.provider != provider);
        self.latest.push(snapshot);
    }
}
enum Action {
    Check(String),
    Enable(String, bool, mpsc::Sender<Result<(), String>>),
    Stop,
}
pub struct Monitor {
    shared: Arc<Mutex<Status>>,
    actions: mpsc::Sender<Action>,
    cancelled: Arc<AtomicBool>,
    worker: Mutex<Option<JoinHandle<()>>>,
    path: PathBuf,
}
impl Monitor {
    pub fn new(path: PathBuf) -> std::io::Result<Self> {
        Self::with_probe(path, probe)
    }
    fn with_probe(
        path: PathBuf,
        query: fn(&str, Arc<AtomicBool>) -> Snapshot,
    ) -> std::io::Result<Self> {
        let store = Store::open(&path);
        let mut status = Status {
            database_path: path.to_string_lossy().into(),
            enabled: vec![],
            busy: vec![],
            latest: vec![],
            previous_readings: HashMap::new(),
            storage_error: None,
            revision: 0,
            history_cursor: 0,
            next_check_at: HashMap::new(),
        };
        if let Ok(db) = &store {
            match db.enabled() {
                Ok(enabled) => {
                    status.enabled = enabled
                        .into_iter()
                        .filter(|p| PROVIDERS.contains(&p.as_str()))
                        .collect()
                }
                Err(e) => status.storage_error = Some(e),
            }
            match db.history_cursor() {
                Ok(cursor) => status.history_cursor = cursor,
                Err(e) => status.storage_error = Some(e),
            }
            for provider in PROVIDERS {
                let latest = match db.latest(provider, false) {
                    Ok(Some(latest)) => latest,
                    Ok(None) => continue,
                    Err(e) => {
                        status.storage_error = Some(e);
                        continue;
                    }
                };
                if latest.reading.is_none() {
                    match db.latest(provider, true) {
                        Ok(Some(previous)) => status.record_attempt(previous),
                        Ok(None) => (),
                        Err(e) => status.storage_error = Some(e),
                    }
                }
                status.record_attempt(latest);
            }
        } else {
            status.storage_error = store.as_ref().err().cloned();
        }
        let shared = Arc::new(Mutex::new(status));
        let current = shared.clone();
        let cancelled = Arc::new(AtomicBool::new(false));
        let cancellation = cancelled.clone();
        let (actions, receive) = mpsc::channel();
        let worker = std::thread::Builder::new()
            .name("tracel-quota".into())
            .spawn(move || {
                let mut due: HashMap<String, Instant> = HashMap::new();
                loop {
                    if cancellation.load(Ordering::Relaxed) {
                        break;
                    }
                    let enabled = current.lock().unwrap().enabled.clone();
                    let pending = enabled
                        .iter()
                        .find(|p| due.get(*p).is_none_or(|at| *at <= Instant::now()))
                        .cloned();
                    let action = match receive.recv_timeout(if pending.is_some() {
                        Duration::ZERO
                    } else {
                        Duration::from_millis(500)
                    }) {
                        Ok(action) => Some(action),
                        Err(mpsc::RecvTimeoutError::Timeout) => pending.map(Action::Check),
                        Err(_) => break,
                    };
                    match action {
                        Some(Action::Stop) => break,
                        Some(Action::Enable(provider, enabled, reply)) => {
                            let result = store
                                .as_ref()
                                .map_err(Clone::clone)
                                .and_then(|db| db.set_enabled(&provider, enabled));
                            if result.is_ok() {
                                let mut state = current.lock().unwrap();
                                state.enabled.retain(|p| p != &provider);
                                state.next_check_at.remove(&provider);
                                due.remove(&provider);
                                if enabled {
                                    state.enabled.push(provider.clone());
                                }
                                state.revision += 1;
                            }
                            let _ = reply.send(result);
                        }
                        Some(Action::Check(provider)) => {
                            {
                                let mut s = current.lock().unwrap();
                                if !s.busy.contains(&provider) {
                                    s.busy.push(provider.clone());
                                }
                            }
                            let snapshot = query(&provider, cancellation.clone());
                            if cancellation.load(Ordering::Relaxed) {
                                break;
                            }
                            let stored = store
                                .as_ref()
                                .map_err(Clone::clone)
                                .and_then(|db| db.append(&snapshot));
                            let mut s = current.lock().unwrap();
                            match stored {
                                Ok(id) => {
                                    s.history_cursor = id;
                                    s.storage_error = None;
                                }
                                Err(error) => s.storage_error = Some(error),
                            }
                            s.busy.retain(|p| p != &provider);
                            s.record_attempt(snapshot);
                            s.revision += 1;
                            if s.enabled.contains(&provider) {
                                due.insert(
                                    provider.clone(),
                                    Instant::now() + Duration::from_millis(PERIOD_MS),
                                );
                                s.next_check_at.insert(
                                    provider,
                                    super::telemetry::now_ms().saturating_add(PERIOD_MS),
                                );
                            }
                        }
                        None => {}
                    }
                }
            })?;
        Ok(Self {
            shared,
            actions,
            cancelled,
            worker: Mutex::new(Some(worker)),
            path,
        })
    }
    pub fn status(&self) -> Status {
        self.shared.lock().unwrap().clone()
    }
    pub fn check(&self, provider: String) -> Result<Status, String> {
        if !PROVIDERS.contains(&provider.as_str()) {
            return Err("未知的额度来源".into());
        }
        {
            let mut s = self.shared.lock().unwrap();
            if s.busy.contains(&provider) {
                return Ok(s.clone());
            }
            s.busy.push(provider.clone());
        }
        if self.actions.send(Action::Check(provider.clone())).is_err() {
            self.shared.lock().unwrap().busy.retain(|p| p != &provider);
            return Err("额度采集器已停止".into());
        }
        Ok(self.status())
    }
    pub fn path(&self) -> PathBuf {
        self.path.clone()
    }
    pub fn stop(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
        let _ = self.actions.send(Action::Stop);
        if let Some(w) = self.worker.lock().unwrap().take() {
            let _ = w.join();
        }
    }
}
impl Drop for Monitor {
    fn drop(&mut self) {
        self.stop();
    }
}

fn probe(provider: &str, cancelled: Arc<AtomicBool>) -> Snapshot {
    let start = Instant::now();
    let executable = match provider {
        "opencode-go" => None,
        "qoder" => tracel_quota::qoder::executable(),
        "antigravity" => tracel_quota::process::executable("agy"),
        _ => tracel_quota::process::executable(provider),
    };
    let result = match (provider, executable.as_deref()) {
        ("opencode-go", _) => tracel_quota::opencode::read(),
        ("qoder", Some(path)) => tracel_quota::qoder::read(path, cancelled),
        ("qoder", None) => Err(("cli_not_found", "未找到原生 Qoder CLI，请安装并登录，或用 TRACEL_QODER_CLI_PATH 指定 CLI 的绝对路径".into())),
        ("codex", Some(path)) => tracel_quota::codex::read(path, cancelled).map_err(|e| ("query_failed", e)),
        ("cursor", Some(_)) => tracel_quota::cursor::read().map_err(|e| ("query_failed", e)),
        ("antigravity", Some(path)) => tracel_quota::antigravity::read(path, cancelled).map_err(|e| ("query_failed", e)),
        ("antigravity", None) =>
        Err((
            "cli_not_found",
            "未找到 agy CLI。当前版本通过 CLI 获取额度，桌面 App 的本机接口尚未适配。请参考官方文档安装并登录 agy 1.1.11+，或用 ANTIGRAVITY_CLI_PATH 指定 agy.exe，重启 Tracel 后重试"
                .to_string(),
        )),
        ("codex" | "cursor", None) => Err(("not_found", "未找到可用的本地 CLI".into())),
        _ => Err(("unsupported", "额度采集暂未接入".into())),
    };
    let (reading, error_code, error) = match result {
        Ok(reading) => (Some(reading), None, None),
        Err((code, error)) => (None, Some(code.into()), Some(error)),
    };
    Snapshot {
        provider: provider.into(),
        at: super::telemetry::now_ms(),
        duration_ms: start.elapsed().as_millis() as u64,
        executable: executable.map(|p| p.to_string_lossy().into()),
        reading,
        error_code,
        error,
    }
}

#[tauri::command]
pub fn quota_status(state: tauri::State<'_, Monitor>) -> Status {
    state.status()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SourceTool {
    id: String,
    docs_url: String,
    usage_url: Option<String>,
    #[cfg(test)]
    #[serde(default)]
    collects_quota: bool,
    executables: Vec<String>,
    paths: Vec<String>,
}

fn source_tools() -> Vec<SourceTool> {
    serde_json::from_str(include_str!("../../src/quotaSources.json"))
        .expect("invalid built-in quota tool catalog")
}

#[tauri::command]
pub async fn quota_detect_tools() -> Result<HashMap<String, bool>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let home = std::env::var_os("USERPROFILE").map(PathBuf::from);
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        let mut cli_folders = Vec::new();
        cli_folders.extend(home.iter().map(|path| path.join(".local/bin")));
        cli_folders.extend(local.iter().map(|path| path.join("Microsoft/WinGet/Links")));
        source_tools()
            .into_iter()
            .map(|tool| {
                let installed = (tool.id == "qoder" && tracel_quota::qoder::executable().is_some())
                    || tool.executables.iter().any(|name| {
                        tracel_quota::process::executable(name).is_some()
                            || cli_folders
                                .iter()
                                .any(|folder| folder.join(format!("{name}.exe")).is_file())
                    })
                    || local.iter().any(|directory| {
                        tool.paths.iter().any(|path| directory.join(path).is_file())
                    });
                (tool.id, installed)
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

/// Resolve a built-in tool ID to its official documentation.
#[tauri::command]
pub fn quota_open_tool_docs(provider: String, usage: Option<bool>) -> Result<(), String> {
    let tool = source_tools()
        .into_iter()
        .find(|tool| tool.id == provider)
        .ok_or("未知的额度工具")?;
    let url = if usage == Some(true) {
        tool.usage_url.ok_or("暂未配置官方用量入口")?
    } else {
        tool.docs_url
    };
    #[cfg(windows)]
    {
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let result = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                wide("open").as_ptr(),
                wide(&url).as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result as isize <= 32 {
            return Err("无法打开浏览器，请复制官方文档链接".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Err("此平台尚未实现外部浏览器打开".into())
    }
}
#[tauri::command]
pub fn quota_check(provider: String, state: tauri::State<'_, Monitor>) -> Result<Status, String> {
    state.check(provider)
}
#[tauri::command]
pub async fn quota_enable(
    provider: String,
    enabled: bool,
    state: tauri::State<'_, Monitor>,
) -> Result<Status, String> {
    let (actions, current) = (state.actions.clone(), state.shared.clone());
    if !PROVIDERS.contains(&provider.as_str()) {
        return Err("未知的额度来源".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let (tx, rx) = mpsc::channel();
        actions
            .send(Action::Enable(provider, enabled, tx))
            .map_err(|_| "额度采集器已停止")?;
        rx.recv_timeout(Duration::from_secs(60))
            .map_err(|_| "保存采集设置超时")??;
        Ok(current.lock().unwrap().clone())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn quota_history(
    since: u64,
    after: u64,
    through: u64,
    state: tauri::State<'_, Monitor>,
) -> Result<HistoryPage, String> {
    let path = state.path();
    tauri::async_runtime::spawn_blocking(move || {
        Store::read_only(&path)?.history_page(since, after, through)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tracel_quota::Window;

    #[test]
    fn failed_attempts_keep_the_last_reading_across_restart_until_recovery() {
        fn successful_reading(remaining: f64) -> Reading {
            Reading {
                account_id: "fixture".into(),
                account_name: String::new(),
                plan: "pro".into(),
                windows: vec![Window {
                    id: "weekly".into(),
                    name: "每周".into(),
                    remaining,
                    resets_at: None,
                    cycle_ms: None,
                }],
                reset_credits: None,
            }
        }

        let path = std::env::temp_dir().join(format!(
            "tracel-quota-fallback-{}-{}.sqlite3",
            std::process::id(),
            super::super::telemetry::now_ms()
        ));
        {
            let db = Store::open(&path).unwrap();
            let mut snapshot = Snapshot {
                provider: "opencode-go".into(),
                at: 1,
                duration_ms: 0,
                executable: None,
                reading: Some(successful_reading(34.)),
                error_code: None,
                error: None,
            };
            db.append(&snapshot).unwrap();
            snapshot.reading = None;
            snapshot.error_code = Some("query_failed".into());
            snapshot.error = Some("fixture".into());
            for at in [2, 3] {
                snapshot.at = at;
                db.append(&snapshot).unwrap();
            }
        }
        {
            let monitor = Monitor::with_probe(path.clone(), |provider, _| Snapshot {
                provider: provider.into(),
                at: 4,
                duration_ms: 0,
                executable: None,
                reading: Some(successful_reading(75.)),
                error_code: None,
                error: None,
            })
            .unwrap();
            let status = monitor.status();
            assert_eq!(status.latest[0].at, 3);
            assert_eq!(status.latest[0].error_code.as_deref(), Some("query_failed"));
            let fallback = &status.previous_readings["opencode-go"];
            assert_eq!(fallback.at, 1);
            assert_eq!(fallback.reading.windows[0].remaining, 34.);
            monitor.check("opencode-go".into()).unwrap();
            let deadline = Instant::now() + Duration::from_secs(2);
            while !monitor.status().busy.is_empty() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(10));
            }
            let recovered = monitor.status();
            assert!(recovered.previous_readings.is_empty());
            assert_eq!(
                recovered.latest[0].reading.as_ref().unwrap().windows[0].remaining,
                75.
            );
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn catalog_and_native_collectors_agree() {
        let catalog = source_tools();
        let supported: Vec<_> = catalog
            .iter()
            .filter(|tool| tool.collects_quota)
            .map(|tool| tool.id.as_str())
            .collect();
        assert_eq!(supported.len(), PROVIDERS.len());
        assert!(PROVIDERS
            .iter()
            .all(|provider| supported.contains(provider)));
    }

    #[test]
    fn idle_monitor_never_queries_and_manual_diagnostics_preserve_activity_archive() {
        let folder = std::env::temp_dir().join(format!(
            "tracel-quota-test-{}-{}",
            std::process::id(),
            super::super::telemetry::now_ms()
        ));
        std::fs::create_dir_all(&folder).unwrap();
        let activity = folder.join("activity.sqlite3");
        std::fs::write(&activity, b"unrelated activity archive").unwrap();
        // Tests never invoke installed tools or touch real credentials.
        let monitor = Monitor::with_probe(folder.join("quota.sqlite3"), |provider, _| Snapshot {
            provider: provider.into(),
            at: 1,
            duration_ms: 0,
            executable: None,
            reading: None,
            error_code: Some("fixture".into()),
            error: Some("synthetic diagnostic".into()),
        })
        .unwrap();
        std::thread::sleep(Duration::from_millis(30));
        assert!(monitor.status().latest.is_empty());
        assert!(monitor.status().enabled.is_empty());
        assert!(monitor.check("unknown".into()).is_err());
        monitor.check("antigravity".into()).unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while !monitor.status().busy.is_empty() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(monitor.status().busy.is_empty());
        assert_eq!(monitor.status().latest.len(), 1);
        assert!(monitor.status().latest[0].reading.is_none());
        assert!(monitor.status().enabled.is_empty());
        assert_eq!(monitor.status().history_cursor, 1);
        let (tx, rx) = mpsc::channel();
        monitor
            .actions
            .send(Action::Enable("antigravity".into(), true, tx))
            .unwrap();
        rx.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
        assert!(monitor.status().enabled.contains(&"antigravity".into()));
        let deadline = Instant::now() + Duration::from_secs(2);
        while monitor.status().revision < 3 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        let status = monitor.status();
        let next = status.next_check_at["antigravity"];
        assert!(next > super::super::telemetry::now_ms());
        let (tx, rx) = mpsc::channel();
        monitor
            .actions
            .send(Action::Enable("antigravity".into(), false, tx))
            .unwrap();
        rx.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
        assert!(!monitor.status().next_check_at.contains_key("antigravity"));
        monitor.stop();
        let db = Store::read_only(&folder.join("quota.sqlite3")).unwrap();
        assert_eq!(
            db.history_page(0, 0, db.history_cursor().unwrap())
                .unwrap()
                .snapshots
                .len(),
            2
        );
        assert!(db.enabled().unwrap().is_empty());
        assert_eq!(
            std::fs::read(&activity).unwrap(),
            b"unrelated activity archive"
        );
        drop(db);
        drop(monitor);
        // Only this test's explicitly created temporary directory is removed.
        std::fs::remove_dir_all(folder).unwrap();
    }
}
