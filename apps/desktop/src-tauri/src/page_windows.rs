use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Page {
    Timeline,
    Calendar,
    Tasks,
    Worldtime,
    Quota,
    Island,
    Visualizer,
    Metrics,
    Utilities,
    Audio,
    Settings,
}

impl Page {
    fn name(self) -> &'static str {
        match self {
            Self::Timeline => "timeline",
            Self::Calendar => "calendar",
            Self::Tasks => "tasks",
            Self::Worldtime => "worldtime",
            Self::Quota => "quota",
            Self::Island => "island",
            Self::Visualizer => "visualizer",
            Self::Metrics => "metrics",
            Self::Utilities => "utilities",
            Self::Audio => "audio",
            Self::Settings => "settings",
        }
    }

    fn from_label(label: &str) -> Option<Self> {
        let name = label.strip_prefix("page-")?;
        serde_json::from_value::<Page>(serde_json::Value::String(name.into())).ok()
    }

    fn label(self) -> String {
        format!("page-{}", self.name())
    }

    fn title(self) -> &'static str {
        match self {
            Self::Timeline => "Timeline",
            Self::Calendar => "Calendar",
            Self::Tasks => "Tasks",
            Self::Worldtime => "World time",
            Self::Quota => "AI quota",
            Self::Island => "Island",
            Self::Visualizer => "Music visualizer",
            Self::Metrics => "Data sources",
            Self::Utilities => "Utilities",
            Self::Audio => "Audio",
            Self::Settings => "Settings",
        }
    }
}

pub fn is_page_window(label: &str) -> bool {
    Page::from_label(label).is_some()
}

pub fn is_island_settings_window(label: &str) -> bool {
    label == "main" || label == Page::Island.label()
}

pub fn is_media_client_window(label: &str) -> bool {
    label == "island"
        || is_island_settings_window(label)
        || label == Page::Visualizer.label()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ScreenRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl ScreenRect {
    fn overlap_area(self, other: Self) -> i64 {
        let left = self.x.max(other.x) as i64;
        let top = self.y.max(other.y) as i64;
        let right = (self.x as i64 + self.width as i64).min(other.x as i64 + other.width as i64);
        let bottom = (self.y as i64 + self.height as i64).min(other.y as i64 + other.height as i64);
        if right <= left || bottom <= top {
            0
        } else {
            (right - left) * (bottom - top)
        }
    }
}

/// Pure clamping helper: picks the monitor with the largest overlap (or the primary monitor if
/// completely off-screen) and ensures the entire window fits inside that monitor's work area.
pub fn clamp_window_rect(rect: ScreenRect, monitors: &[ScreenRect], primary_index: usize) -> Option<ScreenRect> {
    if monitors.is_empty() {
        return None;
    }
    let best = monitors
        .iter()
        .enumerate()
        .map(|(idx, m)| (idx, rect.overlap_area(*m)))
        .max_by_key(|&(_, area)| area);
    let target = match best {
        Some((idx, area)) if area > 0 => monitors[idx],
        _ => monitors[primary_index.min(monitors.len() - 1)],
    };
    let width = rect.width.max(1).min(target.width.max(1));
    let height = rect.height.max(1).min(target.height.max(1));
    let max_x = target.x + (target.width - width).max(0);
    let max_y = target.y + (target.height - height).max(0);
    let (x, y) = if rect.overlap_area(target) > 0 {
        (rect.x.clamp(target.x, max_x), rect.y.clamp(target.y, max_y))
    } else {
        (
            target.x + (target.width - width).max(0) / 2,
            target.y + (target.height - height).max(0) / 2,
        )
    };
    Some(ScreenRect { x, y, width, height })
}

fn available_work_areas(window: &WebviewWindow) -> (Vec<ScreenRect>, usize) {
    let Ok(monitors) = window.available_monitors() else {
        return (Vec::new(), 0);
    };
    let primary = window.primary_monitor().ok().flatten();
    let mut primary_index = 0;
    let rects = monitors
        .into_iter()
        .enumerate()
        .map(|(idx, m)| {
            if let Some(ref p) = primary {
                if p.position() == m.position() && p.size() == m.size() {
                    primary_index = idx;
                }
            }
            let area = m.work_area();
            ScreenRect {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width as i32,
                height: area.size.height as i32,
            }
        })
        .collect();
    (rects, primary_index)
}

pub fn ensure_window_on_screen(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) else {
        return;
    };
    if size.width == 0 || size.height == 0 {
        return;
    }
    let (monitors, primary_index) = available_work_areas(window);
    let current = ScreenRect {
        x: pos.x,
        y: pos.y,
        width: size.width as i32,
        height: size.height as i32,
    };
    if let Some(clamped) = clamp_window_rect(current, &monitors, primary_index) {
        if clamped.width != current.width || clamped.height != current.height {
            let _ = window.set_size(PhysicalSize::new(clamped.width as u32, clamped.height as u32));
        }
        if clamped.x != current.x || clamped.y != current.y {
            let _ = window.set_position(PhysicalPosition::new(clamped.x, clamped.y));
        }
    } else if monitors.is_empty() {
        let _ = window.center();
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowPlacement {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default)]
    maximized: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PersistedSession {
    #[serde(default)]
    open_pages: Vec<Page>,
    #[serde(default)]
    placements: HashMap<String, WindowPlacement>,
}

struct RuntimeSession {
    path: Option<PathBuf>,
    state: PersistedSession,
    shutting_down: bool,
}

pub struct Windows {
    creation: Mutex<()>,
    session: Mutex<RuntimeSession>,
}

impl Default for Windows {
    fn default() -> Self {
        Self {
            creation: Mutex::new(()),
            session: Mutex::new(RuntimeSession {
                path: None,
                state: PersistedSession::default(),
                shutting_down: false,
            }),
        }
    }
}

impl Windows {
    pub fn load(path: PathBuf) -> Self {
        let state = read_session(&path);
        Self {
            creation: Mutex::new(()),
            session: Mutex::new(RuntimeSession {
                path: Some(path),
                state,
                shutting_down: false,
            }),
        }
    }
}

fn read_session(path: &Path) -> PersistedSession {
    let Ok(bytes) = std::fs::read(path) else {
        return PersistedSession::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn write_session(path: &Path, state: &PersistedSession) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(json) = serde_json::to_vec_pretty(state) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, &json).is_ok() {
        if std::fs::rename(&tmp, path).is_err() {
            let _ = std::fs::write(path, &json);
            let _ = std::fs::remove_file(&tmp);
        }
    }
}

fn capture_placement(window: &WebviewWindow) -> Option<WindowPlacement> {
    if window.is_minimized().unwrap_or(false) {
        return None;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let pos = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    if size.width < 200 || size.height < 150 {
        return None;
    }
    Some(WindowPlacement {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized,
    })
}

fn activate(window: &WebviewWindow) -> Result<(), String> {
    window.unminimize().map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

fn apply_placement(window: &WebviewWindow, placement: Option<&WindowPlacement>) {
    if let Some(saved) = placement {
        let (monitors, primary_index) = available_work_areas(window);
        let rect = ScreenRect {
            x: saved.x,
            y: saved.y,
            width: saved.width as i32,
            height: saved.height as i32,
        };
        if let Some(clamped) = clamp_window_rect(rect, &monitors, primary_index) {
            let _ = window.set_size(PhysicalSize::new(clamped.width as u32, clamped.height as u32));
            let _ = window.set_position(PhysicalPosition::new(clamped.x, clamped.y));
        } else {
            let _ = window.set_size(PhysicalSize::new(saved.width, saved.height));
            let _ = window.center();
        }
        if saved.maximized {
            let _ = window.maximize();
        }
    } else {
        ensure_window_on_screen(window);
    }
}

fn build_page_window(app: &tauri::AppHandle, page: Page, focus: bool) -> Result<(), String> {
    let windows = app.state::<Windows>();
    let _creation = windows.creation.lock().map_err(|e| e.to_string())?;
    if let Some(existing) = app.get_webview_window(&page.label()) {
        return if focus { activate(&existing) } else { existing.show().map_err(|e| e.to_string()) };
    }
    let placement = windows
        .session
        .lock()
        .ok()
        .and_then(|s| s.state.placements.get(page.name()).cloned());
    let child = WebviewWindowBuilder::new(
        app,
        page.label(),
        WebviewUrl::App(format!("index.html?windowPage={}", page.name()).into()),
    )
    .title(format!("Tracel — {}", page.title()))
    .inner_size(1100.0, 800.0)
    .min_inner_size(800.0, 600.0)
    .decorations(false)
    .visible(false)
    .theme(Some(tauri::Theme::Dark))
    .disable_drag_drop_handler()
    .background_color(tauri::utils::config::Color(17, 17, 20, 255))
    .build()
    .map_err(|e| e.to_string())?;
    apply_placement(&child, placement.as_ref());
    if focus {
        activate(&child)?;
    } else {
        child.show().map_err(|e| e.to_string())?;
    }
    if let Ok(mut session) = windows.session.lock() {
        if !session.state.open_pages.contains(&page) {
            session.state.open_pages.push(page);
            if let Some(ref path) = session.path {
                write_session(path, &session.state);
            }
        }
    }
    Ok(())
}

pub fn restore_session(app: &tauri::AppHandle) {
    let pages: Vec<Page> = app
        .try_state::<Windows>()
        .and_then(|w| w.session.lock().ok().map(|s| s.state.open_pages.clone()))
        .unwrap_or_default();
    if pages.is_empty() {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        for page in pages {
            if let Err(error) = build_page_window(&handle, page, false) {
                eprintln!("Could not restore page window {}: {error}", page.name());
            }
        }
    });
}

pub fn record_page_window_bounds(app: &tauri::AppHandle, label: &str) {
    let Some(page) = Page::from_label(label) else {
        return;
    };
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let Some(placement) = capture_placement(&window) else {
        return;
    };
    if let Some(windows) = app.try_state::<Windows>() {
        if let Ok(mut session) = windows.session.lock() {
            // Keep the last non-maximized normal bounds if maximizing.
            if placement.maximized {
                if let Some(existing) = session.state.placements.get_mut(page.name()) {
                    existing.maximized = true;
                    return;
                }
            }
            session.state.placements.insert(page.name().into(), placement);
        }
    }
}

pub fn on_page_window_closed(app: &tauri::AppHandle, label: &str) {
    let Some(page) = Page::from_label(label) else {
        return;
    };
    let placement = app.get_webview_window(label).and_then(|w| capture_placement(&w));
    if let Some(windows) = app.try_state::<Windows>() {
        if let Ok(mut session) = windows.session.lock() {
            if let Some(p) = placement {
                if p.maximized {
                    if let Some(existing) = session.state.placements.get_mut(page.name()) {
                        existing.maximized = true;
                    } else {
                        session.state.placements.insert(page.name().into(), p);
                    }
                } else {
                    session.state.placements.insert(page.name().into(), p);
                }
            }
            if !session.shutting_down {
                session.state.open_pages.retain(|item| *item != page);
                if let Some(ref path) = session.path {
                    write_session(path, &session.state);
                }
            }
        }
    }
}

pub fn begin_shutdown(app: &tauri::AppHandle) {
    let Some(windows) = app.try_state::<Windows>() else {
        return;
    };
    let mut open_pages = Vec::new();
    let mut snapshots = Vec::new();
    for (label, child) in app.webview_windows() {
        if let Some(page) = Page::from_label(&label) {
            open_pages.push(page);
            if let Some(placement) = capture_placement(&child) {
                snapshots.push((page, placement));
            }
        }
    }
    if let Ok(mut session) = windows.session.lock() {
        session.shutting_down = true;
        session.state.open_pages = open_pages;
        for (page, placement) in snapshots {
            if placement.maximized {
                if let Some(existing) = session.state.placements.get_mut(page.name()) {
                    existing.maximized = true;
                } else {
                    session.state.placements.insert(page.name().into(), placement);
                }
            } else {
                session.state.placements.insert(page.name().into(), placement);
            }
        }
        if let Some(ref path) = session.path {
            write_session(path, &session.state);
        }
    };
}

#[tauri::command]
pub async fn open_page_window(
    app: tauri::AppHandle,
    window: WebviewWindow,
    page: Page,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    // WebView2 creation must not block the UI thread on Windows.
    tauri::async_runtime::spawn_blocking(move || build_page_window(&app, page, true))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn return_page_to_main(
    app: tauri::AppHandle,
    window: WebviewWindow,
    page: Page,
) -> Result<(), String> {
    if !is_page_window(window.label()) {
        return Err("Page window required".into());
    }
    let main = app
        .get_webview_window("main")
        .ok_or("Main window is closed")?;
    main.emit("page-window:navigate", page)
        .map_err(|e| e.to_string())?;
    activate(&main)?;
    if let Some(windows) = app.try_state::<Windows>() {
        if let Ok(mut session) = windows.session.lock() {
            session.state.open_pages.retain(|item| *item != page);
            if let Some(placement) = capture_placement(&window) {
                session.state.placements.insert(page.name().into(), placement);
            }
            if let Some(ref path) = session.path {
                write_session(path, &session.state);
            }
        }
    }
    window.close().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_pages_can_create_windows() {
        for name in [
            "timeline",
            "calendar",
            "tasks",
            "worldtime",
            "quota",
            "island",
            "visualizer",
            "metrics",
            "utilities",
            "audio",
            "settings",
        ] {
            let page: Page = serde_json::from_value(serde_json::json!(name)).unwrap();
            assert_eq!(page.name(), name);
            assert!(is_page_window(&page.label()));
        }
        for name in [
            "main",
            "splash",
            "page-unknown",
            "page-calendar?url=https://example.com",
            "island",
        ] {
            assert!(!is_page_window(name));
        }
        assert!(serde_json::from_str::<Page>("\"calendar&url=external\"").is_err());
    }

    #[test]
    fn island_preview_permissions_are_limited_to_settings() {
        assert!(is_island_settings_window("main"));
        assert!(is_island_settings_window("page-island"));
        assert!(!is_island_settings_window("page-calendar"));
        assert!(!is_island_settings_window("page-island-other"));
        assert!(is_media_client_window("island"));
        assert!(is_media_client_window("main"));
        assert!(is_media_client_window("page-island"));
        assert!(is_media_client_window("page-visualizer"));
        assert!(!is_media_client_window("page-calendar"));
    }

    #[test]
    fn clamp_window_rect_keeps_visible_windows_and_rescues_offscreen_ones() {
        let primary = ScreenRect { x: 0, y: 0, width: 1920, height: 1040 };
        let secondary = ScreenRect { x: 1920, y: 0, width: 2560, height: 1400 };
        let monitors = [primary, secondary];

        // Fits cleanly on primary monitor — untouched.
        let inside = ScreenRect { x: 100, y: 120, width: 1100, height: 800 };
        assert_eq!(clamp_window_rect(inside, &monitors, 0), Some(inside));

        // Fits cleanly on secondary monitor — untouched.
        let on_second = ScreenRect { x: 2100, y: 100, width: 1100, height: 800 };
        assert_eq!(clamp_window_rect(on_second, &monitors, 0), Some(on_second));

        // Secondary monitor unplugged — centered on primary monitor.
        let rescued = clamp_window_rect(on_second, &[primary], 0).unwrap();
        assert_eq!(rescued, ScreenRect { x: 410, y: 120, width: 1100, height: 800 });

        // Partially overhanging top/left edge — clamped back inside monitor.
        let overhanging = ScreenRect { x: -120, y: -50, width: 1100, height: 800 };
        assert_eq!(
            clamp_window_rect(overhanging, &[primary], 0),
            Some(ScreenRect { x: 0, y: 0, width: 1100, height: 800 })
        );

        // Oversized window on smaller laptop display — shrunk to fit work area.
        let laptop = ScreenRect { x: 0, y: 0, width: 1280, height: 680 };
        let big = ScreenRect { x: 100, y: 100, width: 1800, height: 1000 };
        assert_eq!(
            clamp_window_rect(big, &[laptop], 0),
            Some(ScreenRect { x: 0, y: 0, width: 1280, height: 680 })
        );

        // No monitors reported — returns None.
        assert_eq!(clamp_window_rect(inside, &[], 0), None);
    }
}
