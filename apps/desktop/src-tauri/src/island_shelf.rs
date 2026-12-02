//! Persistent Dynamic Island file shelf (`island-shelf.json`).
//! Stores file/folder references (paths only, never copies or deletes user files).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

pub const MAX_SHELF_ITEMS: usize = 64;
const EVENT_CHANGED: &str = "island:shelf-changed";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShelfRecord {
    pub path: String,
    pub added_at_ms: u64,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShelfItem {
    pub path: String,
    pub name: String,
    pub dir: String,
    pub ext: String,
    pub kind: String,
    pub size_bytes: Option<u64>,
    pub exists: bool,
    pub added_at_ms: u64,
}

pub struct ShelfStore {
    storage_path: PathBuf,
    records: Mutex<Vec<ShelfRecord>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn normalize_key(path: &str) -> String {
    let trimmed = path.trim().trim_matches('"');
    #[cfg(windows)]
    {
        trimmed.replace('/', "\\").to_lowercase()
    }
    #[cfg(not(windows))]
    {
        trimmed.to_string()
    }
}

pub fn classify_kind(ext: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "folder";
    }
    match ext.to_ascii_lowercase().as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" | "heic" | "avif" => {
            "image"
        }
        "mp4" | "mov" | "mkv" | "webm" | "avi" => "video",
        "mp3" | "flac" | "wav" | "aac" | "ogg" | "m4a" => "audio",
        "zip" | "7z" | "rar" | "tar" | "gz" | "xz" => "archive",
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "c" | "cpp" | "h" | "java"
        | "json" | "toml" | "yaml" | "yml" | "md" | "html" | "css" | "sql" | "sh" | "ps1" => {
            "code"
        }
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "csv" | "rtf" => "doc",
        "exe" | "msi" | "lnk" | "bat" | "cmd" => "app",
        _ => "file",
    }
}

fn build_item(record: &ShelfRecord) -> ShelfItem {
    let path = Path::new(&record.path);
    let meta = std::fs::metadata(path).ok();
    let exists = meta.is_some();
    let is_dir = meta.as_ref().is_some_and(|m| m.is_dir());
    let size_bytes = meta.and_then(|m| if m.is_dir() { None } else { Some(m.len()) });
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| record.path.clone());
    let dir = path
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = if is_dir {
        String::new()
    } else {
        path.extension()
            .map(|e| e.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default()
    };
    let kind = classify_kind(&ext, is_dir).to_string();
    ShelfItem {
        path: record.path.clone(),
        name,
        dir,
        ext,
        kind,
        size_bytes,
        exists,
        added_at_ms: record.added_at_ms,
    }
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

impl ShelfStore {
    pub fn load(storage_path: PathBuf) -> Self {
        let mut records = Vec::<ShelfRecord>::new();
        if let Ok(raw) = std::fs::read(&storage_path) {
            if let Ok(parsed) = serde_json::from_slice::<Vec<ShelfRecord>>(&raw) {
                for record in parsed {
                    let trimmed = record.path.trim().trim_matches('"');
                    if trimmed.is_empty() {
                        continue;
                    }
                    let key = normalize_key(trimmed);
                    if records.iter().any(|existing| normalize_key(&existing.path) == key) {
                        continue;
                    }
                    records.push(ShelfRecord {
                        path: trimmed.to_string(),
                        added_at_ms: record.added_at_ms,
                    });
                    if records.len() >= MAX_SHELF_ITEMS {
                        break;
                    }
                }
            }
        }
        Self {
            storage_path,
            records: Mutex::new(records),
        }
    }

    fn save(&self, records: &[ShelfRecord]) {
        if let Ok(bytes) = serde_json::to_vec_pretty(records) {
            atomic_write(&self.storage_path, &bytes);
        }
    }

    pub fn list(&self) -> Vec<ShelfItem> {
        let guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
        guard.iter().map(build_item).collect()
    }

    pub fn add_paths(&self, paths: &[String]) -> Vec<ShelfItem> {
        let mut guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
        let stamp = now_ms();
        let mut changed = false;
        for raw in paths.iter().rev() {
            let trimmed = raw.trim().trim_matches('"');
            if trimmed.is_empty() || !Path::new(trimmed).exists() {
                continue;
            }
            let key = normalize_key(trimmed);
            let canonical = guard
                .iter()
                .find(|existing| normalize_key(&existing.path) == key)
                .map(|existing| existing.path.clone())
                .unwrap_or_else(|| trimmed.to_string());
            guard.retain(|existing| normalize_key(&existing.path) != key);
            guard.insert(
                0,
                ShelfRecord {
                    path: canonical,
                    added_at_ms: stamp,
                },
            );
            changed = true;
        }
        if guard.len() > MAX_SHELF_ITEMS {
            guard.truncate(MAX_SHELF_ITEMS);
        }
        if changed {
            self.save(&guard);
        }
        guard.iter().map(build_item).collect()
    }

    pub fn remove(&self, path: &str) -> Vec<ShelfItem> {
        let mut guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
        let key = normalize_key(path);
        let before = guard.len();
        guard.retain(|existing| normalize_key(&existing.path) != key);
        if guard.len() != before {
            self.save(&guard);
        }
        guard.iter().map(build_item).collect()
    }

    pub fn clear(&self) -> Vec<ShelfItem> {
        let mut guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.is_empty() {
            guard.clear();
            self.save(&guard);
        }
        Vec::new()
    }

    pub fn contains(&self, path: &str) -> bool {
        let key = normalize_key(path);
        let guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
        guard.iter().any(|existing| normalize_key(&existing.path) == key)
    }
}

fn emit_changed(app: &tauri::AppHandle, items: &[ShelfItem]) {
    let _ = app.emit(EVENT_CHANGED, items);
}

#[tauri::command]
pub fn shelf_list(state: tauri::State<'_, ShelfStore>) -> Vec<ShelfItem> {
    state.list()
}

#[tauri::command]
pub fn shelf_add_paths(
    app: tauri::AppHandle,
    paths: Vec<String>,
    state: tauri::State<'_, ShelfStore>,
) -> Vec<ShelfItem> {
    let items = state.add_paths(&paths);
    emit_changed(&app, &items);
    items
}

#[tauri::command]
pub async fn shelf_pick_files(app: tauri::AppHandle) -> Result<Vec<ShelfItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        let selected = app.dialog().file().blocking_pick_files();
        let store = app.state::<ShelfStore>();
        let Some(files) = selected else {
            return Ok(store.list());
        };
        let paths: Vec<String> = files
            .into_iter()
            .filter_map(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        let items = store.add_paths(&paths);
        emit_changed(&app, &items);
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn shelf_remove(
    app: tauri::AppHandle,
    path: String,
    state: tauri::State<'_, ShelfStore>,
) -> Vec<ShelfItem> {
    let items = state.remove(&path);
    emit_changed(&app, &items);
    items
}

#[tauri::command]
pub fn shelf_clear(app: tauri::AppHandle, state: tauri::State<'_, ShelfStore>) -> Vec<ShelfItem> {
    let items = state.clear();
    emit_changed(&app, &items);
    items
}

#[tauri::command]
pub fn shelf_open(path: String, state: tauri::State<'_, ShelfStore>) -> Result<(), String> {
    if !state.contains(&path) {
        return Err("文件不在置物架中".into());
    }
    let target = Path::new(&path);
    if !target.exists() {
        return Err("文件已移动或删除".into());
    }
    open_with_shell(target)
}

#[tauri::command]
pub fn shelf_reveal(path: String, state: tauri::State<'_, ShelfStore>) -> Result<(), String> {
    if !state.contains(&path) {
        return Err("文件不在置物架中".into());
    }
    reveal_in_explorer(Path::new(&path))
}

#[cfg(windows)]
fn open_with_shell(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::{core::w, Win32::UI::Shell::ShellExecuteW};
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            w!("open"),
            wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if result as isize <= 32 {
        return Err(format!("无法打开项目：{}", result as isize));
    }
    Ok(())
}

#[cfg(not(windows))]
fn open_with_shell(_path: &Path) -> Result<(), String> {
    Err("Windows only".into())
}

#[cfg(windows)]
fn reveal_in_explorer(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    if path.exists() {
        let safe = path.to_string_lossy().replace('"', "");
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{safe}\""))
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开资源管理器：{e}"))
    } else if let Some(parent) = path.parent().filter(|p| p.is_dir()) {
        open_with_shell(parent)
    } else {
        Err("文件与所在目录均已不存在".into())
    }
}

#[cfg(not(windows))]
fn reveal_in_explorer(_path: &Path) -> Result<(), String> {
    Err("Windows only".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tracel-shelf-{name}-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let _ = std::fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn shelf_add_dedupe_persist_remove_clear_and_keep_real_files() {
        let root = temp_dir("persist");
        let storage = root.join("island-shelf.json");
        let file_a = root.join("Notes.MD");
        let file_b = root.join("Photo.png");
        let folder = root.join("SubFolder");
        std::fs::write(&file_a, b"hello").unwrap();
        std::fs::write(&file_b, b"png").unwrap();
        std::fs::create_dir_all(&folder).unwrap();

        let store = ShelfStore::load(storage.clone());
        let items = store.add_paths(&[
            file_a.to_string_lossy().into_owned(),
            file_b.to_string_lossy().into_owned(),
            folder.to_string_lossy().into_owned(),
            root.join("missing.txt").to_string_lossy().into_owned(),
        ]);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].name, "Notes.MD");
        assert_eq!(items[0].kind, "code");
        assert_eq!(items[1].kind, "image");
        assert_eq!(items[2].kind, "folder");
        assert_eq!(items[2].size_bytes, None);
        assert!(store.contains(&file_a.to_string_lossy()));

        // Re-adding file_b promotes it to the front without duplication.
        #[cfg(windows)]
        let dup_path = file_b.to_string_lossy().to_uppercase();
        #[cfg(not(windows))]
        let dup_path = file_b.to_string_lossy().into_owned();
        let promoted = store.add_paths(&[dup_path]);
        assert_eq!(promoted.len(), 3);
        assert_eq!(promoted[0].name, "Photo.png");

        // Reloading from disk preserves order and contents across restarts.
        let reloaded = ShelfStore::load(storage.clone());
        assert_eq!(reloaded.list().len(), 3);
        assert_eq!(reloaded.list()[0].name, "Photo.png");

        // Removing or clearing never deletes actual files on disk.
        let after_remove = reloaded.remove(&file_a.to_string_lossy());
        assert_eq!(after_remove.len(), 2);
        assert!(file_a.exists());

        let after_clear = reloaded.clear();
        assert!(after_clear.is_empty());
        assert!(file_b.exists());
        assert!(folder.exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn shelf_caps_at_max_items_and_classifies_extensions() {
        let root = temp_dir("cap");
        let storage = root.join("island-shelf.json");
        let mut created = Vec::new();
        for i in 0..(MAX_SHELF_ITEMS + 6) {
            let p = root.join(format!("item-{i}.txt"));
            std::fs::write(&p, b"x").unwrap();
            created.push(p.to_string_lossy().into_owned());
        }
        let store = ShelfStore::load(storage.clone());
        let items = store.add_paths(&created);
        assert_eq!(items.len(), MAX_SHELF_ITEMS);
        assert_eq!(classify_kind("PDF", false), "doc");
        assert_eq!(classify_kind("mp4", false), "video");
        assert_eq!(classify_kind("flac", false), "audio");
        assert_eq!(classify_kind("zip", false), "archive");
        assert_eq!(classify_kind("exe", false), "app");
        assert_eq!(classify_kind("unknown", false), "file");
        assert_eq!(classify_kind("txt", true), "folder");

        let _ = std::fs::remove_dir_all(&root);
    }
}
