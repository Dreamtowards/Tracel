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
use tracel_quota::{Snapshot, Store, PERIOD_MS, PROVIDERS};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    database_path: String,
    enabled: Vec<String>,
    busy: Vec<String>,
    latest: Vec<Snapshot>,
    storage_error: Option<String>,
    revision: u64,
    next_check_at: HashMap<String, u64>,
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
            storage_error: None,
            revision: 0,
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
            match db.history(super::telemetry::now_ms().saturating_sub(30 * 86400000)) {
                Ok(rows) => {
                    for row in rows {
                        status.latest.retain(|s| s.provider != row.provider);
                        status.latest.push(row);
                    }
                }
                Err(e) => status.storage_error = Some(e),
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
                            s.storage_error = stored.err();
                            s.busy.retain(|p| p != &provider);
                            s.latest.retain(|v| v.provider != provider);
                            s.latest.push(snapshot);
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
        self.actions
            .send(Action::Check(provider))
            .map_err(|_| "额度采集器已停止")?;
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
    let executable = tracel_quota::process::executable(match provider {
        "antigravity" => "agy",
        _ => provider,
    });
    let result = if provider == "antigravity" && executable.is_none() {
        Err((
            "cli_not_found",
            "未找到 agy CLI。当前版本通过 CLI 获取额度，桌面 App 的本机接口尚未适配。请参考官方文档安装并登录 agy 1.1.11+，或用 ANTIGRAVITY_CLI_PATH 指定 agy.exe，重启 Tracel 后重试"
                .to_string(),
        ))
    } else {
        match &executable {
            None => Err(("not_found", "未找到可用的本地 CLI".to_string())),
            Some(path) if provider == "codex" => {
                tracel_quota::codex::read(path, cancelled).map_err(|e| ("query_failed", e))
            }
            Some(_) if provider == "cursor" => {
                tracel_quota::cursor::read().map_err(|e| ("query_failed", e))
            }
            Some(path) if provider == "antigravity" => {
                tracel_quota::antigravity::read(path, cancelled).map_err(|e| ("query_failed", e))
            }
            Some(_) => Err((
                "unsupported",
                "已检测到工具；此版本尚未实现可靠的只读额度适配器".to_string(),
            )),
        }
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
                let installed = tool.executables.iter().any(|name| {
                    tracel_quota::process::executable(name).is_some()
                        || cli_folders
                            .iter()
                            .any(|folder| folder.join(format!("{name}.exe")).is_file())
                }) || local
                    .iter()
                    .any(|directory| tool.paths.iter().any(|path| directory.join(path).is_file()));
                (tool.id, installed)
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

/// Resolve a built-in tool ID to its official documentation.
#[tauri::command]
pub fn quota_open_tool_docs(provider: String) -> Result<(), String> {
    let tool = source_tools()
        .into_iter()
        .find(|tool| tool.id == provider)
        .ok_or("未知的额度工具")?;
    #[cfg(windows)]
    {
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let result = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                wide("open").as_ptr(),
                wide(&tool.docs_url).as_ptr(),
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
        let _ = tool;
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
    state: tauri::State<'_, Monitor>,
) -> Result<Vec<Snapshot>, String> {
    let path = state.path();
    tauri::async_runtime::spawn_blocking(move || Store::open(&path)?.history(since))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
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
        let db = Store::open(&folder.join("quota.sqlite3")).unwrap();
        assert_eq!(db.history(0).unwrap().len(), 2); // enabling schedules an immediate attempt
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
