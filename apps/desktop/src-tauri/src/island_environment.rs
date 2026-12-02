//! Display placement and foreground full-screen checks; no activity history or hooks.
use crate::island::{Attachment, Controller, Edge, HitRect, LABEL};
use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use tauri::{Emitter, Manager, PhysicalPosition, WebviewWindow};

#[derive(Default)]
pub struct Environment(std::sync::Mutex<Option<Watchdog>>);
struct Watchdog {
    signal: std::sync::Arc<(std::sync::Mutex<(bool, bool)>, std::sync::Condvar)>,
}
impl Environment {
    fn configure(&self, window: WebviewWindow, enabled: bool) -> Result<(), String> {
        let mut slot = self.0.lock().map_err(|_| "Display monitor unavailable")?;
        if let Some(worker) = slot.as_ref() {
            let mut state = worker
                .signal
                .0
                .lock()
                .map_err(|_| "Display monitor unavailable")?;
            state.1 = enabled;
            worker.signal.1.notify_all();
            return Ok(());
        }
        let signal = std::sync::Arc::new((
            std::sync::Mutex::new((false, enabled)),
            std::sync::Condvar::new(),
        ));
        let shared = signal.clone();
        std::thread::Builder::new()
            .name("island-display".into())
            .spawn(move || loop {
                let enabled = {
                    let Ok(state) = shared.0.lock() else { break };
                    if state.0 {
                        break;
                    }
                    state.1
                };
                let _ = update(&window, enabled);
                let Ok(state) = shared.0.lock() else { break };
                if state.0 {
                    break;
                }
                let Ok(_) = shared
                    .1
                    .wait_timeout(state, std::time::Duration::from_secs(1))
                else {
                    break;
                };
            })
            .map_err(|e| e.to_string())?;
        *slot = Some(Watchdog { signal });
        Ok(())
    }
    pub(crate) fn wake(&self) {
        if let Ok(slot) = self.0.lock() {
            if let Some(worker) = slot.as_ref() {
                worker.signal.1.notify_all();
            }
        }
    }
    pub fn stop(&self) {
        if let Ok(mut slot) = self.0.lock() {
            if let Some(worker) = slot.take() {
                if let Ok(mut state) = worker.signal.0.lock() {
                    state.0 = true;
                    worker.signal.1.notify_all();
                }
            }
        }
        // Do not join on the UI thread: an in-flight window operation may need its event loop.
    }
}

#[derive(Serialize, Deserialize)]
struct Placement {
    monitor: String,
    x: f64,
    y: f64,
    edge: Option<Edge>,
}
fn path(window: &WebviewWindow) -> Option<std::path::PathBuf> {
    window
        .app_handle()
        .path()
        .app_config_dir()
        .ok()
        .map(|p| p.join("island-placement.json"))
}
pub(crate) fn visible_center(window: &WebviewWindow, rect: HitRect) -> Option<(f64, f64)> {
    let p = window.outer_position().ok()?;
    let scale = window.scale_factor().ok()?;
    Some((
        p.x as f64 + (rect.x + rect.width / 2.0) * scale,
        p.y as f64 + (rect.y + rect.height / 2.0) * scale,
    ))
}
pub(crate) fn monitor_for(window: &WebviewWindow, rect: HitRect) -> Option<tauri::Monitor> {
    let (x, y) = visible_center(window, rect)?;
    window.available_monitors().ok()?.into_iter().find(|m| {
        let p = m.position();
        let s = m.size();
        x >= p.x as f64
            && y >= p.y as f64
            && x < p.x as f64 + s.width as f64
            && y < p.y as f64 + s.height as f64
    })
}
pub fn save(window: &WebviewWindow, rect: HitRect) {
    if window
        .state::<Controller>()
        .restore_pending
        .load(Ordering::SeqCst)
    {
        return;
    }
    let Some(monitor) = monitor_for(window, rect) else {
        return;
    };
    let Some((x, y)) = visible_center(window, rect) else {
        return;
    };
    let area = monitor.work_area();
    let edge = window
        .state::<Controller>()
        .attachment
        .lock()
        .ok()
        .and_then(|v| v.map(|a| a.edge));
    let placement = Placement {
        monitor: monitor.name().cloned().unwrap_or_default(),
        x: ((x - area.position.x as f64) / area.size.width.max(1) as f64).clamp(0.0, 1.0),
        y: ((y
            - rect.height * window.scale_factor().unwrap_or(1.0) / 2.0
            - area.position.y as f64)
            / area.size.height.max(1) as f64)
            .clamp(0.0, 1.0),
        edge,
    };
    if let (Some(path), Ok(bytes)) = (path(window), serde_json::to_vec(&placement)) {
        // Avoid disk writes from resize/move cascades with identical placement.
        if std::fs::read(&path).ok().as_deref() == Some(bytes.as_slice()) {
            return;
        }
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, bytes);
    }
}
pub fn restore(window: &WebviewWindow, rect: HitRect) -> Result<(), String> {
    if !window
        .state::<Controller>()
        .restore_pending
        .swap(false, Ordering::SeqCst)
    {
        return Ok(());
    }
    let Some(path) = path(window) else {
        return Ok(());
    };
    let Ok(meta) = std::fs::metadata(&path) else {
        return Ok(());
    };
    if meta.len() > 8192 {
        return Ok(());
    }
    let Some(saved) = std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<Placement>(&b).ok())
    else {
        return Ok(());
    };
    if !valid_fraction(saved.x) || !valid_fraction(saved.y) {
        return Ok(());
    }
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let monitor = monitors
        .iter()
        .find(|m| m.name().map(String::as_str) == Some(saved.monitor.as_str()))
        .cloned()
        .or(window.primary_monitor().map_err(|e| e.to_string())?);
    let Some(monitor) = monitor else {
        return Ok(());
    };
    // Move to the target display first so the host reports its DPI before positioning.
    window
        .set_position(*monitor.position())
        .map_err(|e| e.to_string())?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let x = area.position.x as f64 + saved.x * area.size.width as f64
        - (rect.x + rect.width / 2.0) * scale;
    let y = area.position.y as f64 + saved.y * area.size.height as f64 - rect.y * scale;
    window
        .set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))
        .map_err(|e| e.to_string())?;
    if let Some(edge) = saved.edge {
        *window
            .state::<Controller>()
            .attachment
            .lock()
            .map_err(|_| "Island state unavailable")? = Some(Attachment {
            edge,
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
        });
        window
            .emit("island:attachment", Some(edge))
            .map_err(|e| e.to_string())?;
    }
    recover(window, rect)
}
fn valid_fraction(value: f64) -> bool {
    value.is_finite() && (0.0..=1.0).contains(&value)
}
fn clamp_origin(origin: f64, extent: f64, start: f64, available: f64) -> f64 {
    origin.clamp(start, start + (available - extent).max(0.0))
}
pub fn recover(window: &WebviewWindow, rect: HitRect) -> Result<(), String> {
    let monitor =
        monitor_for(window, rect).or(window.primary_monitor().map_err(|e| e.to_string())?);
    let Some(monitor) = monitor else {
        return Ok(());
    };
    let area = monitor.work_area();
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let p = window.outer_position().map_err(|e| e.to_string())?;
    let x = clamp_origin(
        p.x as f64 + rect.x * scale,
        rect.width * scale,
        area.position.x as f64,
        area.size.width as f64,
    ) - rect.x * scale;
    let y = clamp_origin(
        p.y as f64 + rect.y * scale,
        rect.height * scale,
        area.position.y as f64,
        area.size.height as f64,
    ) - rect.y * scale;
    let next = PhysicalPosition::new(x.round() as i32, y.round() as i32);
    // Refresh cached attachment work areas after taskbar/display geometry changes.
    let mut area_changed = false;
    if let Ok(mut attachment) = window.state::<Controller>().attachment.lock() {
        if let Some(a) = attachment.as_mut() {
            area_changed = (a.x, a.y, a.width, a.height)
                != (
                    area.position.x,
                    area.position.y,
                    area.size.width,
                    area.size.height,
                );
            a.x = area.position.x;
            a.y = area.position.y;
            a.width = area.size.width;
            a.height = area.size.height;
        }
    }
    if next != p {
        window.set_position(next).map_err(|e| e.to_string())?;
    }
    if next != p || area_changed {
        window
            .emit("island:refresh", ())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[cfg(windows)]
fn fullscreen(window: &WebviewWindow, rect: HitRect) -> bool {
    use windows_sys::Win32::{Foundation::RECT, UI::WindowsAndMessaging::*};
    let Some(monitor) = monitor_for(window, rect) else {
        return false;
    };
    unsafe {
        let foreground = GetForegroundWindow();
        if foreground.is_null() || IsIconic(foreground) != 0 || IsWindowVisible(foreground) == 0 {
            return false;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(foreground, &mut pid);
        if pid == std::process::id() {
            return false;
        }
        let mut class = [0u16; 128];
        let length = GetClassNameW(foreground, class.as_mut_ptr(), class.len() as i32);
        let class = String::from_utf16_lossy(&class[..length.max(0) as usize]);
        if [
            "Progman",
            "WorkerW",
            "Shell_TrayWnd",
            "Shell_SecondaryTrayWnd",
        ]
        .contains(&class.as_str())
        {
            return false;
        }
        let mut bounds: RECT = std::mem::zeroed();
        if GetWindowRect(foreground, &mut bounds) == 0 {
            return false;
        }
        let p = monitor.position();
        let size = monitor.size();
        // Captioned maximized windows may geometrically cover the display when the taskbar auto-hides.
        if GetWindowLongW(foreground, GWL_STYLE) as u32 & WS_CAPTION != 0 {
            return false;
        }
        covers(
            (bounds.left, bounds.top, bounds.right, bounds.bottom),
            (p.x, p.y, size.width, size.height),
        )
    }
}
#[cfg(not(windows))]
fn fullscreen(_: &WebviewWindow, _: HitRect) -> bool {
    false
}
fn covers(rect: (i32, i32, i32, i32), area: (i32, i32, u32, u32)) -> bool {
    (rect.0 as i64 - area.0 as i64).abs() <= 2
        && (rect.1 as i64 - area.1 as i64).abs() <= 2
        && (rect.2 as i64 - area.0 as i64 - area.2 as i64).abs() <= 2
        && (rect.3 as i64 - area.1 as i64 - area.3 as i64).abs() <= 2
}
pub(crate) fn visibility(window: &WebviewWindow, visible: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        // Tauri's ordinary show can activate an already-created window. Keep its
        // visibility preference intact and use a non-activating temporary OS hide/show.
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
        unsafe {
            ShowWindow(hwnd, if visible { SW_SHOWNOACTIVATE } else { SW_HIDE });
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        if visible {
            window.show()
        } else {
            window.hide()
        }
        .map_err(|e| e.to_string())
    }
}
#[tauri::command]
pub fn island_environment(window: WebviewWindow, avoid_fullscreen: bool) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    let app = window.app_handle().clone();
    app.state::<Controller>()
        .environment
        .configure(window, avoid_fullscreen)
}
fn update(window: &WebviewWindow, avoid_fullscreen: bool) -> Result<(), String> {
    #[cfg(windows)]
    if unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(1) } < 0 {
        return Ok(());
    }
    let controller = window.state::<Controller>();
    let rect = *controller
        .last_rect
        .lock()
        .map_err(|_| "Island state unavailable")?;
    let Some(rect) = rect else { return Ok(()) };
    let hide = avoid_fullscreen && fullscreen(window, rect);
    let previous = controller.suppressed.load(Ordering::SeqCst);
    if hide && (!previous || window.is_visible().unwrap_or(false)) {
        controller.suppressed.store(true, Ordering::SeqCst);
        visibility(window, false)?;
        #[cfg(windows)]
        if let Ok(shadow) = controller.shadow.lock() {
            shadow.hide();
        }
    } else if !hide {
        recover(window, rect)?;
        if previous {
            visibility(window, true)?;
            controller.suppressed.store(false, Ordering::SeqCst);
            window
                .emit("island:refresh", ())
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn placement_clamps_negative_displays_and_oversized_surfaces() {
        assert_eq!(clamp_origin(-2200.0, 400.0, -1920.0, 1920.0), -1920.0);
        assert_eq!(clamp_origin(-100.0, 400.0, -1920.0, 1920.0), -400.0);
        assert_eq!(clamp_origin(90.0, 1800.0, 0.0, 1080.0), 0.0);
        assert!(!valid_fraction(f64::NAN));
        assert!(!valid_fraction(1.1));
        assert!(valid_fraction(0.0));
    }
    #[test]
    fn fullscreen_requires_the_same_display_and_all_four_edges() {
        assert!(covers((-1920, 0, 0, 1080), (-1920, 0, 1920, 1080)));
        assert!(!covers((0, 0, 1920, 1080), (-1920, 0, 1920, 1080)));
        assert!(!covers((-1920, 0, 0, 1040), (-1920, 0, 1920, 1080)));
    }
}
