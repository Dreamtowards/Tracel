//! Optional, first-party WebView overlay. No collector or database writer of its own.
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const LABEL: &str = "island";
#[derive(Default)]
pub struct Controller(Mutex<()>);

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dock {
    Top,
    Bottom,
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Only the main window can open the island".into())
    }
}

fn place(window: &WebviewWindow, dock: Dock) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(window.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or("Display unavailable")?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let width = (580.0 * scale).round().min(area.size.width as f64) as u32;
    let height = (360.0 * scale).round().min(area.size.height as f64) as u32;
    window
        .set_size(PhysicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    let x = area.position.x + ((area.size.width - width) / 2) as i32;
    let y = match dock {
        Dock::Top => area.position.y,
        Dock::Bottom => area.position.y + (area.size.height - height) as i32,
    };
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn island_open(
    app: tauri::AppHandle,
    window: WebviewWindow,
    dock: Dock,
) -> Result<(), String> {
    main_only(&window)?;
    // WebView2 creation must run outside synchronous commands and window event handlers.
    tauri::async_runtime::spawn_blocking(move || {
        let controller = app.state::<Controller>();
        let _guard = controller
            .0
            .lock()
            .map_err(|_| "Island window unavailable")?;
        if let Some(island) = app.get_webview_window(LABEL) {
            place(&island, dock)?;
            island.show().map_err(|e| e.to_string())?;
            return window.minimize().map_err(|e| e.to_string());
        }
        let island = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("island.html".into()))
            .title("Tracel 灵动岛")
            .inner_size(580.0, 360.0)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::utils::config::Color(0, 0, 0, 0))
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .visible(false)
            .build()
            .map_err(|e| e.to_string())?;
        let result = (|| {
            // Open on the display currently containing the main client.
            if let Some(monitor) = window.current_monitor().map_err(|e| e.to_string())? {
                island
                    .set_position(*monitor.position())
                    .map_err(|e| e.to_string())?;
            }
            place(&island, dock)?;
            // Keep it hidden until the frontend has installed its first hit region.
            Ok(())
        })();
        if result.is_err() {
            let _ = island.destroy();
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn island_is_open(app: tauri::AppHandle) -> bool {
    app.get_webview_window(LABEL).is_some()
}

#[tauri::command]
pub fn island_close(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        main.unminimize().map_err(|e| e.to_string())?;
        main.show().map_err(|e| e.to_string())?;
    }
    if let Some(window) = app.get_webview_window(LABEL) {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn island_dock(window: WebviewWindow, dock: Dock) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    place(&window, dock)
}

#[derive(Deserialize, Debug, Clone, Copy)]
pub struct HitRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    radius: f64,
}

impl HitRect {
    fn valid(self, width: f64, height: f64) -> bool {
        [self.x, self.y, self.width, self.height, self.radius]
            .iter()
            .all(|v| v.is_finite())
            && self.x >= 0.0
            && self.y >= 0.0
            && self.width >= 1.0
            && self.height >= 1.0
            && self.x + self.width <= width + 1.0
            && self.y + self.height <= height + 1.0
            && self.radius >= 0.0
            && self.radius <= self.width.min(self.height) / 2.0 + 1.0
    }
}

#[tauri::command]
pub fn island_hit_region(window: WebviewWindow, rect: HitRect) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if !rect.valid(size.width as f64 / scale, size.height as f64 / scale) {
        return Err("Invalid island hit region".into());
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn};
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
        // SetWindowRgn removes the transparent margin from OS hit testing, including WebView children.
        // The OS owns a region after success; on failure it remains ours to delete.
        let region = unsafe {
            CreateRoundRectRgn(
                (rect.x * scale).floor() as i32,
                (rect.y * scale).floor() as i32,
                ((rect.x + rect.width) * scale).ceil() as i32 + 1,
                ((rect.y + rect.height) * scale).ceil() as i32 + 1,
                (rect.radius * 2.0 * scale).round() as i32,
                (rect.radius * 2.0 * scale).round() as i32,
            )
        };
        if region.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        if unsafe { SetWindowRgn(hwnd, region, 1) } == 0 {
            unsafe {
                DeleteObject(region);
            }
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    if !window.is_visible().map_err(|e| e.to_string())? {
        window.show().map_err(|e| e.to_string())?;
        if let Some(main) = window.app_handle().get_webview_window("main") {
            main.minimize().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn island_open_main(app: tauri::AppHandle, page: String) -> Result<(), String> {
    if !["timeline", "quota", "metrics", "island"].contains(&page.as_str()) {
        return Err("Unknown page".into());
    }
    let main = app
        .get_webview_window("main")
        .ok_or("Main window unavailable")?;
    main.unminimize().map_err(|e| e.to_string())?;
    main.show().map_err(|e| e.to_string())?;
    main.set_focus().map_err(|e| e.to_string())?;
    app.emit_to("main", "island:navigate", page)
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct Snapshot {
    collection: crate::telemetry::IslandStatus,
    quota: crate::quota::Status,
}

#[tauri::command]
pub fn island_snapshot(
    telemetry: tauri::State<'_, crate::telemetry::Telemetry>,
    quota: tauri::State<'_, crate::quota::Monitor>,
) -> Snapshot {
    Snapshot {
        collection: telemetry.island_status(),
        quota: quota.status(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hit_regions_reject_nonfinite_and_out_of_window_coordinates() {
        let rect = HitRect {
            x: 140.0,
            y: 12.0,
            width: 300.0,
            height: 48.0,
            radius: 24.0,
        };
        assert!(rect.valid(580.0, 360.0));
        for invalid in [
            HitRect { x: -1.0, ..rect },
            HitRect {
                width: f64::NAN,
                ..rect
            },
            HitRect {
                height: 400.0,
                ..rect
            },
            HitRect {
                radius: 90.0,
                ..rect
            },
        ] {
            assert!(!invalid.valid(580.0, 360.0));
        }
    }
}
