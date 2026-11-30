use serde_json::Value;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};

pub fn executable(name: &str) -> Option<PathBuf> {
    if name == "agy" {
        if let Some(path) = std::env::var_os("ANTIGRAVITY_CLI_PATH").map(PathBuf::from) {
            if path.is_absolute() && path.is_file() {
                return Some(path);
            }
        }
    }
    let mut folders: Vec<PathBuf> =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let local = PathBuf::from(local);
        if name == "antigravity" {
            let app = local.join("Programs/Antigravity/Antigravity.exe");
            if app.is_file() {
                return Some(app);
            }
        }
        folders.extend([
            local.join("agy/bin"),
            local.join("Programs/OpenAI/Codex/bin"),
            local.join("Programs/cursor/resources/app/bin"),
        ]);
    }
    let suffixes = if cfg!(windows) {
        vec![".exe", ".cmd"]
    } else {
        vec![""]
    };
    if name == "agy" {
        if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
            folders.extend([
                PathBuf::from(&home).join(".local/bin"),
                PathBuf::from(home).join(".antigravity/bin"),
            ]);
        }
    }
    folders
        .into_iter()
        .filter(|p| p.is_absolute())
        .flat_map(|folder| {
            suffixes
                .iter()
                .map(move |ext| folder.join(format!("{name}{ext}")))
        })
        .find(|p| p.is_file())
}

/// Fixed, non-interactive Antigravity operations. Never accepts prompts from callers.
#[derive(Clone, Copy)]
pub enum AgyOperation {
    Version,
    Usage,
}
pub fn agy_output(
    path: &std::path::Path,
    operation: AgyOperation,
    cancelled: Arc<AtomicBool>,
) -> Result<Vec<u8>, String> {
    if cancelled.load(Ordering::Relaxed) {
        return Err("查询已取消".into());
    }
    if cfg!(windows)
        && !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    {
        return Err(
            "需要原生 agy.exe；可通过 ANTIGRAVITY_CLI_PATH 指定，不能执行 shell 包装脚本".into(),
        );
    }
    let mut command = Command::new(path);
    command
        .args(match operation {
            AgyOperation::Version => vec!["--version"],
            AgyOperation::Usage => vec!["-p", "/usage", "--output-format", "json"],
        })
        .env("AGY_CLI_DISABLE_AUTO_UPDATE", "true")
        .env("CI", "true");
    for key in [
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "GOOGLE_API_KEY",
        "GEMINI_API_KEY",
    ] {
        command.env_remove(key);
    }
    #[cfg(windows)]
    {
        // A failing, harmless browser handler; no login command is ever requested.
        if let Some(root) = std::env::var_os("SystemRoot") {
            command.env("BROWSER", PathBuf::from(root).join("System32/where.exe"));
        }
    }
    #[cfg(not(windows))]
    {
        command.env("BROWSER", "/usr/bin/false");
    }
    let timeout = match operation {
        AgyOperation::Version => 8,
        AgyOperation::Usage => 30,
    };
    bounded_output(command, "Antigravity CLI", Duration::from_secs(timeout), cancelled)
        .map_err(|error| if error == "Antigravity CLI 查询失败" {
            "Antigravity CLI 查询失败；请在终端运行 agy -p /usage --output-format json 检查认证与版本".into()
        } else { error })
}

/// Run a fixed collector command in an empty workspace with bounded output and cleanup.
pub(crate) fn bounded_output(
    mut command: Command,
    name: &str,
    timeout: Duration,
    cancelled: Arc<AtomicBool>,
) -> Result<Vec<u8>, String> {
    if cancelled.load(Ordering::Relaxed) {
        return Err("查询已取消".into());
    }
    struct Folder(PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir(&self.0);
        }
    }
    let path = std::env::temp_dir().join(format!(
        "tracel-quota-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    std::fs::create_dir(&path).map_err(|_| "无法创建额度查询临时目录")?;
    let folder = Folder(path);
    command
        .current_dir(&folder.0)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(|_| format!("{name} 启动失败"))?;
    #[cfg(windows)]
    let job = match Job::attach(&child) {
        Ok(job) => job,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    };
    let output = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = output.take(1_048_577).read_to_end(&mut bytes);
        let _ = tx.send((result, bytes));
    });
    let deadline = Instant::now() + timeout;
    let result = loop {
        if cancelled.load(Ordering::Relaxed) {
            break Err("查询已取消".into());
        }
        if Instant::now() >= deadline {
            break Err(format!("{name} 查询超时"));
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok((result, bytes)) => {
                if result.is_err() || bytes.len() > 1_048_576 {
                    break Err(format!("{name} 输出超过限制或读取失败"));
                }
                // stdout can close before a process exits; keep exit waiting bounded too.
                loop {
                    match child.try_wait() {
                        Ok(Some(_)) => break,
                        Ok(None)
                            if Instant::now() < deadline && !cancelled.load(Ordering::Relaxed) =>
                        {
                            std::thread::sleep(Duration::from_millis(20))
                        }
                        _ => break,
                    }
                }
                break match child.try_wait() {
                    Ok(Some(status)) if status.success() => Ok(bytes),
                    _ => Err(format!("{name} 查询失败")),
                };
            }
            Err(mpsc::RecvTimeoutError::Timeout) => (),
            Err(_) => break Err(format!("{name} 输出读取失败")),
        }
    };
    #[cfg(windows)]
    drop(job);
    let _ = child.kill();
    let _ = child.wait();
    result
}

/// Private read-only RPC process: no shell, no model turns, bounded output and wall time.
pub struct Rpc {
    child: Child,
    input: ChildStdin,
    lines: mpsc::Receiver<String>,
    deadline: Instant,
    cancelled: Arc<AtomicBool>,
    #[cfg(windows)]
    job: Option<Job>,
}
impl Rpc {
    pub fn start(path: &std::path::Path, cancelled: Arc<AtomicBool>) -> Result<Self, String> {
        if path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("cmd"))
        {
            return Err("当前适配器需要原生 Codex 可执行文件，不能执行 shell 包装脚本".into());
        }
        let mut cmd = Command::new(path);
        cmd.args(["app-server", "--stdio"])
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd.spawn().map_err(|_| "Codex 进程启动失败".to_string())?;
        #[cfg(windows)]
        let job = match Job::attach(&child) {
            Ok(job) => job,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        let input = child.stdin.take().unwrap();
        let output = child.stdout.take().unwrap();
        let (send, lines) = mpsc::sync_channel(32);
        std::thread::spawn(move || {
            let mut reader = BufReader::new(output.take(1_048_576));
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if send.send(line).is_err() {
                            break;
                        }
                    }
                }
            }
        });
        Ok(Self {
            child,
            input,
            lines,
            deadline: Instant::now() + Duration::from_secs(25),
            cancelled,
            #[cfg(windows)]
            job: Some(job),
        })
    }
    pub fn send(&mut self, value: Value) -> Result<(), String> {
        writeln!(self.input, "{value}").map_err(|_| "Codex RPC 连接已关闭".to_string())
    }
    pub fn request(&mut self, id: u64, method: &str, params: Value) -> Result<Value, String> {
        self.send(serde_json::json!({"id":id,"method":method,"params":params}))?;
        loop {
            if self.cancelled.load(Ordering::Relaxed) {
                return Err("查询已取消".into());
            }
            let remaining = self
                .deadline
                .checked_duration_since(Instant::now())
                .ok_or("Codex 查询超时（25 秒）")?;
            let line = match self
                .lines
                .recv_timeout(remaining.min(Duration::from_millis(200)))
            {
                Ok(line) => line,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(_) => return Err("Codex 进程提前退出或输出超过限制".into()),
            };
            let Ok(value) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if value.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if let Some(error) = value.get("error") {
                // Never return raw service messages: they can contain credentials or URLs.
                let text = error.to_string().to_ascii_lowercase();
                return Err(if text.contains("401")
                    || text.contains("unauthor")
                    || text.contains("authent")
                    || text.contains("sign in")
                {
                    "Codex 认证不可用或已失效"
                } else {
                    "Codex RPC 返回错误，无法读取额度"
                }
                .into());
            }
            return value
                .get("result")
                .cloned()
                .ok_or("Codex RPC 返回格式无法识别".into());
        }
    }
}
impl Drop for Rpc {
    fn drop(&mut self) {
        #[cfg(windows)]
        {
            self.job.take();
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(windows)]
struct Job(windows_sys::Win32::Foundation::HANDLE);
#[cfg(windows)]
impl Job {
    fn attach(child: &Child) -> Result<Self, String> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::*;
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return Err("无法建立 CLI 子进程清理边界".into());
            }
            let job = Self(handle);
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&limits) as u32,
            ) == 0
                || AssignProcessToJobObject(handle, child.as_raw_handle()) == 0
            {
                return Err("无法将 CLI 加入子进程清理边界".into());
            }
            Ok(job)
        }
    }
}
#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.0);
        }
    }
}
