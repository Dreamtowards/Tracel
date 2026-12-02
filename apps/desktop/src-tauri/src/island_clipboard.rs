//! Persistent event-driven Dynamic Island clipboard history (`island-clipboard.json`).
//! Records text snippets locally on Windows clipboard updates (excluding sensitive/password flags).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Emitter;

pub const MAX_RECENT: usize = 30;
pub const MAX_PINNED: usize = 20;
pub const MAX_CHARS: usize = 20_000;
const EVENT_CHANGED: &str = "island:clipboard-changed";

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClipItem {
    #[serde(default)]
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub at: String,
    #[serde(default)]
    pub at_ms: u64,
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardSnapshot {
    pub enabled: bool,
    pub items: Vec<ClipItem>,
}

impl Default for ClipboardSnapshot {
    fn default() -> Self {
        Self {
            enabled: true,
            items: Vec::new(),
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn next_clip_id(at_ms: u64) -> String {
    let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    format!("clip-{at_ms}-{seq}")
}

fn atomic_write(path: &Path, bytes: &[u8]) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, bytes).is_ok() {
        if std::fs::rename(&tmp, path).is_ok() {
            return;
        }
        let _ = std::fs::remove_file(&tmp);
    }
    let _ = std::fs::write(path, bytes);
}

#[derive(Debug, Default)]
pub struct ClipboardHistory {
    pub enabled: bool,
    pub items: Vec<ClipItem>,
    path: Option<PathBuf>,
}

impl ClipboardHistory {
    pub fn load_from(path: PathBuf) -> Self {
        let snapshot = std::fs::read(&path)
            .ok()
            .and_then(|raw| serde_json::from_slice::<ClipboardSnapshot>(&raw).ok())
            .unwrap_or_default();
        let mut items: Vec<ClipItem> = snapshot
            .items
            .into_iter()
            .filter(|c| !c.text.trim().is_empty() && c.text.chars().count() <= MAX_CHARS)
            .take(MAX_PINNED + MAX_RECENT)
            .collect();
        for (idx, item) in items.iter_mut().enumerate() {
            if item.id.is_empty() {
                item.id = format!("clip-legacy-{idx}");
            }
        }
        Self {
            enabled: snapshot.enabled,
            items,
            path: Some(path),
        }
    }

    pub fn snapshot(&self) -> ClipboardSnapshot {
        ClipboardSnapshot {
            enabled: self.enabled,
            items: self.items.clone(),
        }
    }

    fn save(&self) {
        if let Some(path) = &self.path {
            if let Ok(bytes) = serde_json::to_vec_pretty(&self.snapshot()) {
                atomic_write(path, &bytes);
            }
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        if self.enabled != enabled {
            self.enabled = enabled;
            self.save();
        }
    }

    /// Inserts newly copied text at index 0. Duplicates move to index 0 while preserving `pinned`.
    pub fn push(&mut self, text: &str, at: &str, at_ms: u64) -> bool {
        if text.trim().is_empty() || text.chars().count() > MAX_CHARS {
            return false;
        }
        let (id, pinned) = match self.items.iter().position(|c| c.text == text) {
            Some(0) => return false,
            Some(idx) => {
                let existing = self.items.remove(idx);
                (existing.id, existing.pinned)
            }
            None => (next_clip_id(at_ms), false),
        };
        self.items.insert(
            0,
            ClipItem {
                id,
                text: text.to_string(),
                at: at.to_string(),
                at_ms,
                pinned,
            },
        );
        let mut recent = 0usize;
        self.items.retain(|c| {
            c.pinned || {
                recent += 1;
                recent <= MAX_RECENT
            }
        });
        self.save();
        true
    }

    pub fn toggle_pin(&mut self, id: &str) -> Result<bool, String> {
        let pinned_count = self.items.iter().filter(|c| c.pinned).count();
        let Some(item) = self.items.iter_mut().find(|c| c.id == id) else {
            return Err("记录不存在".into());
        };
        if !item.pinned && pinned_count >= MAX_PINNED {
            return Err(format!("最多固定 {MAX_PINNED} 条记录"));
        }
        item.pinned = !item.pinned;
        let next = item.pinned;
        self.save();
        Ok(next)
    }

    pub fn remove(&mut self, id: &str) -> bool {
        let before = self.items.len();
        self.items.retain(|c| c.id != id);
        if self.items.len() != before {
            self.save();
            true
        } else {
            false
        }
    }

    pub fn clear_recent(&mut self) -> bool {
        let before = self.items.len();
        self.items.retain(|c| c.pinned);
        if self.items.len() != before {
            self.save();
            true
        } else {
            false
        }
    }
}

#[derive(Clone)]
pub struct ClipboardShared {
    history: Arc<Mutex<ClipboardHistory>>,
    enabled: Arc<AtomicBool>,
}

impl ClipboardShared {
    pub fn load(path: PathBuf) -> Self {
        let history = ClipboardHistory::load_from(path);
        let enabled = history.enabled;
        Self {
            history: Arc::new(Mutex::new(history)),
            enabled: Arc::new(AtomicBool::new(enabled)),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn snapshot(&self) -> ClipboardSnapshot {
        self.history
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .snapshot()
    }

    pub fn set_enabled(&self, enabled: bool) -> ClipboardSnapshot {
        self.enabled.store(enabled, Ordering::Relaxed);
        let mut guard = self.history.lock().unwrap_or_else(|e| e.into_inner());
        guard.set_enabled(enabled);
        guard.snapshot()
    }

    pub fn record_update(&self, text: &str, from_history: bool) -> Option<ClipboardSnapshot> {
        if from_history || !self.is_enabled() {
            return None;
        }
        let at = chrono::Local::now().format("%H:%M").to_string();
        let at_ms = now_ms();
        let mut guard = self.history.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .push(text, &at, at_ms)
            .then(|| guard.snapshot())
    }

    pub fn toggle_pin(&self, id: &str) -> Result<ClipboardSnapshot, String> {
        let mut guard = self.history.lock().unwrap_or_else(|e| e.into_inner());
        guard.toggle_pin(id)?;
        Ok(guard.snapshot())
    }

    pub fn remove(&self, id: &str) -> ClipboardSnapshot {
        let mut guard = self.history.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(id);
        guard.snapshot()
    }

    pub fn clear_recent(&self) -> ClipboardSnapshot {
        let mut guard = self.history.lock().unwrap_or_else(|e| e.into_inner());
        guard.clear_recent();
        guard.snapshot()
    }
}

pub struct ClipboardMonitor {
    shared: ClipboardShared,
    #[cfg(windows)]
    stop: Arc<win::Stop>,
}

impl ClipboardMonitor {
    pub fn start(path: PathBuf, app: tauri::AppHandle) -> Self {
        let shared = ClipboardShared::load(path);
        #[cfg(windows)]
        let stop = {
            let stop = Arc::new(win::Stop::default());
            let thread_stop = stop.clone();
            let thread_shared = shared.clone();
            let _ = std::thread::Builder::new()
                .name("tracel-clipboard".into())
                .spawn(move || {
                    win::run(
                        thread_shared,
                        Box::new(move |snap| {
                            let _ = app.emit(EVENT_CHANGED, snap);
                        }),
                        &thread_stop,
                    );
                });
            stop
        };
        #[cfg(not(windows))]
        let _ = app;
        Self {
            shared,
            #[cfg(windows)]
            stop,
        }
    }

    pub fn stop(&self) {
        #[cfg(windows)]
        self.stop.request();
    }
}

#[cfg(windows)]
impl Drop for ClipboardMonitor {
    fn drop(&mut self) {
        self.stop.request();
    }
}

fn emit_changed(app: &tauri::AppHandle, snap: &ClipboardSnapshot) {
    let _ = app.emit(EVENT_CHANGED, snap);
}

#[tauri::command]
pub fn clipboard_list(state: tauri::State<'_, ClipboardMonitor>) -> ClipboardSnapshot {
    state.shared.snapshot()
}

#[tauri::command]
pub fn clipboard_set_enabled(
    app: tauri::AppHandle,
    enabled: bool,
    state: tauri::State<'_, ClipboardMonitor>,
) -> ClipboardSnapshot {
    let snap = state.shared.set_enabled(enabled);
    emit_changed(&app, &snap);
    snap
}

#[tauri::command]
pub fn clipboard_copy(text: String) -> Result<(), String> {
    copy_text(&text, true)
}

#[tauri::command]
pub fn clipboard_toggle_pin(
    app: tauri::AppHandle,
    id: String,
    state: tauri::State<'_, ClipboardMonitor>,
) -> Result<ClipboardSnapshot, String> {
    let snap = state.shared.toggle_pin(&id)?;
    emit_changed(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn clipboard_remove(
    app: tauri::AppHandle,
    id: String,
    state: tauri::State<'_, ClipboardMonitor>,
) -> ClipboardSnapshot {
    let snap = state.shared.remove(&id);
    emit_changed(&app, &snap);
    snap
}

#[tauri::command]
pub fn clipboard_clear_recent(
    app: tauri::AppHandle,
    state: tauri::State<'_, ClipboardMonitor>,
) -> ClipboardSnapshot {
    let snap = state.shared.clear_recent();
    emit_changed(&app, &snap);
    snap
}

#[cfg(windows)]
pub fn copy_text(text: &str, mark_from_history: bool) -> Result<(), String> {
    win::write_text(text, mark_from_history)
}

#[cfg(not(windows))]
pub fn copy_text(_text: &str, _mark_from_history: bool) -> Result<(), String> {
    Err("Windows only".into())
}

#[cfg(windows)]
mod win {
    use super::{ClipboardShared, ClipboardSnapshot, MAX_CHARS};
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
    use windows_sys::core::w;
    use windows_sys::Win32::Foundation::{GlobalFree, HGLOBAL, HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::DataExchange::{
        AddClipboardFormatListener, CloseClipboard, EmptyClipboard, GetClipboardData,
        IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW,
        RemoveClipboardFormatListener, SetClipboardData,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
    };
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        PostThreadMessageW, RegisterClassW, TranslateMessage, HWND_MESSAGE, MSG, WM_QUIT,
        WNDCLASSW,
    };

    const WM_CLIPBOARDUPDATE: u32 = 0x031D;
    const CF_UNICODETEXT_U32: u32 = 13;

    type OnChange = Box<dyn Fn(ClipboardSnapshot) + Send>;

    struct ListenerState {
        shared: ClipboardShared,
        on_change: OnChange,
        history_format: u32,
    }

    #[derive(Default)]
    pub struct Stop {
        requested: AtomicBool,
        thread: AtomicU32,
    }

    impl Stop {
        pub fn request(&self) {
            self.requested.store(true, SeqCst);
            let thread = self.thread.load(SeqCst);
            if thread != 0 {
                unsafe {
                    PostThreadMessageW(thread, WM_QUIT, 0, 0);
                }
            }
        }

        fn register(&self) -> bool {
            self.thread.store(unsafe { GetCurrentThreadId() }, SeqCst);
            !self.requested.load(SeqCst)
        }
    }

    thread_local! {
        static STATE: RefCell<Option<ListenerState>> = const { RefCell::new(None) };
    }

    unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        if msg == WM_CLIPBOARDUPDATE {
            STATE.with(|cell| {
                if let Some(state) = cell.borrow().as_ref() {
                    if state.shared.is_enabled() {
                        if let Some((text, from_history)) = read_text(hwnd, state.history_format) {
                            if let Some(snap) = state.shared.record_update(&text, from_history) {
                                (state.on_change)(snap);
                            }
                        }
                    }
                }
            });
            return 0;
        }
        DefWindowProcW(hwnd, msg, wp, lp)
    }

    unsafe fn is_excluded() -> bool {
        let exclude = RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
        let ignore = RegisterClipboardFormatW(w!("Clipboard Viewer Ignore"));
        if (exclude != 0 && IsClipboardFormatAvailable(exclude) != 0)
            || (ignore != 0 && IsClipboardFormatAvailable(ignore) != 0)
        {
            return true;
        }
        let history = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
        if history == 0 || IsClipboardFormatAvailable(history) == 0 {
            return false;
        }
        let handle = GetClipboardData(history);
        if handle.is_null() {
            return true;
        }
        let memory = handle as HGLOBAL;
        let ptr = GlobalLock(memory) as *const u32;
        if ptr.is_null() {
            return true;
        }
        let allowed = GlobalSize(memory) >= 4 && *ptr != 0;
        GlobalUnlock(memory);
        !allowed
    }

    unsafe fn read_text(hwnd: HWND, history_format: u32) -> Option<(String, bool)> {
        if IsClipboardFormatAvailable(CF_UNICODETEXT_U32) == 0 {
            return None;
        }
        let mut opened = false;
        for _ in 0..5 {
            if OpenClipboard(hwnd) != 0 {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if !opened {
            return None;
        }
        let result = (|| {
            if is_excluded() {
                return None;
            }
            let handle = GetClipboardData(CF_UNICODETEXT_U32);
            if handle.is_null() {
                return None;
            }
            let memory = handle as HGLOBAL;
            let ptr = GlobalLock(memory) as *const u16;
            if ptr.is_null() {
                return None;
            }
            let max = (GlobalSize(memory) / 2).min(MAX_CHARS * 2 + 1);
            let mut len = 0usize;
            while len < max && *ptr.add(len) != 0 {
                len += 1;
            }
            let text = (len <= MAX_CHARS * 2)
                .then(|| String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len)));
            GlobalUnlock(memory);
            let from_history =
                history_format != 0 && IsClipboardFormatAvailable(history_format) != 0;
            text.map(|t| (t, from_history))
        })();
        CloseClipboard();
        result
    }

    pub fn write_text(text: &str, mark_from_history: bool) -> Result<(), String> {
        let wide: Vec<u16> = text.encode_utf16().chain(Some(0)).collect();
        let byte_len = wide.len().saturating_mul(std::mem::size_of::<u16>());
        unsafe {
            let mut opened = false;
            for _ in 0..10 {
                if OpenClipboard(std::ptr::null_mut()) != 0 {
                    opened = true;
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(12));
            }
            if !opened {
                return Err("无法打开系统剪贴板".into());
            }
            let write_result = (|| -> Result<(), String> {
                if EmptyClipboard() == 0 {
                    return Err("无法清空系统剪贴板".into());
                }
                let hmem = GlobalAlloc(GMEM_MOVEABLE, byte_len);
                if hmem.is_null() {
                    return Err("内存分配失败".into());
                }
                let ptr = GlobalLock(hmem) as *mut u16;
                if ptr.is_null() {
                    GlobalFree(hmem);
                    return Err("无法锁定剪贴板内存".into());
                }
                std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
                GlobalUnlock(hmem);
                if SetClipboardData(CF_UNICODETEXT_U32, hmem as _).is_null() {
                    GlobalFree(hmem);
                    return Err("写入剪贴板失败".into());
                }
                if mark_from_history {
                    let marker_fmt = RegisterClipboardFormatW(w!("Tracel.ClipboardHistoryCopy"));
                    if marker_fmt != 0 {
                        let marker = GlobalAlloc(GMEM_MOVEABLE, 1);
                        if !marker.is_null() {
                            let mptr = GlobalLock(marker) as *mut u8;
                            if !mptr.is_null() {
                                *mptr = 1;
                                GlobalUnlock(marker);
                                if SetClipboardData(marker_fmt, marker as _).is_null() {
                                    GlobalFree(marker);
                                }
                            } else {
                                GlobalFree(marker);
                            }
                        }
                    }
                }
                Ok(())
            })();
            CloseClipboard();
            write_result
        }
    }

    pub fn run(shared: ClipboardShared, on_change: OnChange, stop: &Stop) {
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            if instance.is_null() {
                return;
            }
            let class = w!("TracelClipboardWatcher");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wnd_proc),
                hInstance: instance,
                lpszClassName: class,
                ..std::mem::zeroed()
            };
            RegisterClassW(&wc);
            let hwnd = CreateWindowExW(
                0,
                class,
                std::ptr::null(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                std::ptr::null_mut(),
                instance,
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return;
            }
            if !stop.register() {
                DestroyWindow(hwnd);
                return;
            }
            let history_format = RegisterClipboardFormatW(w!("Tracel.ClipboardHistoryCopy"));
            STATE.with(|cell| {
                *cell.borrow_mut() = Some(ListenerState {
                    shared,
                    on_change,
                    history_format,
                });
            });
            if AddClipboardFormatListener(hwnd) != 0 {
                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                RemoveClipboardFormatListener(hwnd);
            }
            DestroyWindow(hwnd);
            STATE.with(|cell| {
                *cell.borrow_mut() = None;
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tracel-clip-{name}-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let _ = std::fs::create_dir_all(&dir);
        dir.join("island-clipboard.json")
    }

    #[test]
    fn history_dedupes_caps_respects_pins_and_rejects_oversized() {
        let path = temp_file("dedupe");
        let shared = ClipboardShared::load(path.clone());
        assert!(shared.is_enabled());
        assert!(shared.record_update("   \n ", false).is_none());

        assert!(shared.record_update("alpha", false).is_some());
        assert!(shared.record_update("beta", false).is_some());
        // Duplicate at top does not re-emit or change order.
        assert!(shared.record_update("beta", false).is_none());
        // Copying from our own history does not promote or re-record.
        assert!(shared.record_update("alpha", true).is_none());
        // External copy of an older entry promotes it to index 0.
        let promoted = shared.record_update("alpha", false).unwrap();
        assert_eq!(promoted.items[0].text, "alpha");

        // Pin beta and flood with more than MAX_RECENT items: beta must stay.
        let beta_id = promoted.items[1].id.clone();
        shared.toggle_pin(&beta_id).unwrap();
        for i in 0..(MAX_RECENT + 5) {
            shared.record_update(&format!("entry-{i}"), false);
        }
        let snap = shared.snapshot();
        assert_eq!(snap.items.iter().filter(|c| !c.pinned).count(), MAX_RECENT);
        assert!(snap.items.iter().any(|c| c.text == "beta" && c.pinned));

        // Oversized text (> MAX_CHARS) is skipped.
        assert!(shared
            .record_update(&"x".repeat(MAX_CHARS + 1), false)
            .is_none());

        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn history_enforces_pin_limit_and_persists_across_reopen() {
        let path = temp_file("persist");
        let shared = ClipboardShared::load(path.clone());
        for i in 0..(MAX_PINNED + 2) {
            shared.record_update(&format!("clip-{i}"), false);
        }
        let ids: Vec<String> = shared
            .snapshot()
            .items
            .iter()
            .map(|c| c.id.clone())
            .collect();
        for id in ids.iter().take(MAX_PINNED) {
            shared.toggle_pin(id).unwrap();
        }
        assert!(shared.toggle_pin(&ids[MAX_PINNED]).is_err());

        shared.set_enabled(false);
        let cleared = shared.clear_recent();
        assert_eq!(cleared.items.len(), MAX_PINNED);

        // Reloading restores pinned items and disabled setting.
        let reopened = ClipboardShared::load(path.clone());
        let reopened_snap = reopened.snapshot();
        assert!(!reopened_snap.enabled);
        assert_eq!(reopened_snap.items.len(), MAX_PINNED);
        assert!(reopened.record_update("ignored while disabled", false).is_none());

        reopened.set_enabled(true);
        reopened.remove(&ids[0]);
        let after_remove = ClipboardShared::load(path.clone()).snapshot();
        assert!(after_remove.enabled);
        assert_eq!(after_remove.items.len(), MAX_PINNED - 1);

        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[cfg(windows)]
    #[test]
    fn watcher_thread_stops_cleanly_in_both_orders() {
        for stop_first in [true, false] {
            let path = temp_file("watch");
            let shared = ClipboardShared::load(path.clone());
            let stop = Arc::new(win::Stop::default());
            let thread_stop = stop.clone();
            if stop_first {
                stop.request();
            }
            let (done, finished) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                win::run(shared, Box::new(|_| {}), &thread_stop);
                let _ = done.send(());
            });
            if !stop_first {
                std::thread::sleep(std::time::Duration::from_millis(120));
                stop.request();
            }
            finished
                .recv_timeout(std::time::Duration::from_secs(3))
                .expect("clipboard watcher thread should exit promptly");
            let _ = std::fs::remove_dir_all(path.parent().unwrap());
        }
    }
}
