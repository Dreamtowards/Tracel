//! Optional, first-party WebView overlay. No collector or database writer of its own.
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const LABEL: &str = "island";
#[derive(Default)]
pub struct Controller {
    creation: Mutex<()>,
    pub(crate) attachment: Mutex<Option<Attachment>>,
    pub(crate) last_rect: Mutex<Option<HitRect>>,
    pub(crate) restore_pending: std::sync::atomic::AtomicBool,
    pub(crate) suppressed: std::sync::atomic::AtomicBool,
    pub(crate) environment: crate::island_environment::Environment,
    #[cfg(windows)]
    pub(crate) shadow: Mutex<crate::island_shadow::Shadow>,
}

#[cfg(windows)]
pub fn shadow_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != LABEL {
        return;
    }
    let controller = window.state::<Controller>();
    if let Ok(mut shadow) = controller.shadow.lock() {
        match event {
            tauri::WindowEvent::Moved(position) => shadow.follow(position.x, position.y),
            tauri::WindowEvent::Destroyed => {
                controller.environment.stop();
                shadow.clear();
                crate::island_glass::clear();
            }
            _ => {}
        }
    };
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Edge {
    Top,
    Bottom,
    Left,
    Right,
}

#[derive(Clone, Copy)]
pub(crate) struct Attachment {
    pub(crate) edge: Edge,
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

fn detach(window: &WebviewWindow) -> Result<(), String> {
    *window
        .state::<Controller>()
        .attachment
        .lock()
        .map_err(|_| "Island state unavailable")? = None;
    window
        .emit("island:attachment", Option::<Edge>::None)
        .map_err(|e| e.to_string())
}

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

fn resolve_monitor_id(monitor: &tauri::Monitor, index: usize) -> String {
    monitor
        .name()
        .cloned()
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| format!("display-{index}"))
}

fn same_monitor(a: &tauri::Monitor, b: &tauri::Monitor) -> bool {
    a.position() == b.position() && a.size() == b.size() && a.name() == b.name()
}

fn monitor_label(index: usize) -> String {
    format!("显示器 {}", index + 1)
}

fn place_on_monitor(
    window: &WebviewWindow,
    monitor: &tauri::Monitor,
    dock: Dock,
) -> Result<(), String> {
    let already_on_monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .is_some_and(|current| same_monitor(&current, monitor));
    if !already_on_monitor {
        // Move to the target display first so the host updates DPI before positioning.
        window
            .set_position(*monitor.position())
            .map_err(|e| e.to_string())?;
    }
    let area = monitor.work_area();
    let current = window.inner_size().map_err(|e| e.to_string())?;
    let width = current.width.min(area.size.width);
    let height = current.height.min(area.size.height);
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

fn place(window: &WebviewWindow, dock: Dock) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(window.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or("Display unavailable")?;
    place_on_monitor(window, &monitor, dock)
}

#[tauri::command]
pub async fn island_open(
    app: tauri::AppHandle,
    window: WebviewWindow,
    dock: Dock,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    main_only(&window)?;
    let (width, height) = checked_size(width.unwrap_or(460.0), height.unwrap_or(320.0))?;
    // WebView2 creation must run outside synchronous commands and window event handlers.
    tauri::async_runtime::spawn_blocking(move || {
        let controller = app.state::<Controller>();
        let _guard = controller
            .creation
            .lock()
            .map_err(|_| "Island window unavailable")?;
        if let Some(island) = app.get_webview_window(LABEL) {
            detach(&island)?;
            place(&island, dock)?;
            island.show().map_err(|e| e.to_string())?;
            return Ok(());
        }
        let island = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("island.html".into()))
            .title("")
            .inner_size(width + 56.0, height + 48.0)
            .decorations(false)
            .transparent(true)
            .no_redirection_bitmap(true)
            // CSS owns the visible surface. Keep the WebView exterior and
            // antialiased edge pixels transparent in every material/theme.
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
        controller
            .restore_pending
            .store(true, std::sync::atomic::Ordering::SeqCst);
        controller
            .suppressed
            .store(false, std::sync::atomic::Ordering::SeqCst);
        *controller
            .last_rect
            .lock()
            .map_err(|_| "Island state unavailable")? = None;
        detach(&island)?;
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

fn checked_size(width: f64, height: f64) -> Result<(f64, f64), String> {
    if !width.is_finite()
        || !height.is_finite()
        || !(340.0..=800.0).contains(&width)
        // Height is measured from content by the frontend, not a user-selected size.
        || !(64.0..=1400.0).contains(&height)
    {
        return Err("Invalid island size".into());
    }
    Ok((width, height))
}

#[tauri::command]
pub fn island_drag(window: WebviewWindow) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    detach(&window)?;
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn island_resize(
    window: WebviewWindow,
    width: f64,
    height: f64,
    edge: String,
) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    let (width, height) = checked_size(width, height)?;
    if !["n", "s", "e", "w", "ne", "nw", "se", "sw"].contains(&edge.as_str()) {
        return Err("Invalid resize edge".into());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let old = window.inner_size().map_err(|e| e.to_string())?;
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = PhysicalSize::new(
        ((width + 56.0) * scale).round() as u32,
        ((height + 48.0) * scale).round() as u32,
    );
    let x = position.x
        + if edge.contains('w') {
            old.width as i32 - size.width as i32
        } else {
            0
        };
    let y = position.y
        + if edge.contains('n') {
            old.height as i32 - size.height as i32
        } else {
            0
        };
    window.set_size(size).map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())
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
    detach(&window)?;
    place(&window, dock)
}

#[tauri::command]
pub fn island_surface(
    window: WebviewWindow,
    theme: String,
    glass: Option<bool>,
) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    let native_theme = match theme.as_str() {
        "midnight" => tauri::Theme::Dark,
        "cream" => tauri::Theme::Light,
        _ => return Err("Unknown island theme".into()),
    };
    #[cfg(windows)]
    if glass.unwrap_or(false) {
        // A vector-clipped host backdrop samples outside the WebView without
        // applying an unbounded whole-HWND Acrylic material.
        window
            .set_theme(Some(native_theme))
            .map_err(|e| e.to_string())?;
        window.set_effects(None).map_err(|e| e.to_string())?;
        crate::island_glass::enable(
            windows::Win32::Foundation::HWND(window.hwnd().map_err(|e| e.to_string())?.0),
            true,
        )
        .map_err(|e| e.to_string())?;
        return window
            .set_background_color(Some(tauri::utils::config::Color(0, 0, 0, 0)))
            .map_err(|e| e.to_string());
    }
    #[cfg(windows)]
    {
        window.set_effects(None).map_err(|e| e.to_string())?;
        crate::island_glass::enable(
            windows::Win32::Foundation::HWND(window.hwnd().map_err(|e| e.to_string())?.0),
            false,
        )
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = (glass, native_theme);
    window
        .set_background_color(Some(tauri::utils::config::Color(0, 0, 0, 0)))
        .map_err(|e| e.to_string())
}

fn nearest_edge(rect: (f64, f64, f64, f64), area: Attachment, threshold: f64) -> Option<Edge> {
    let (x, y, width, height) = rect;
    let candidates = [
        (Edge::Top, (y - area.y as f64).abs()),
        (
            Edge::Bottom,
            (y + height - area.y as f64 - area.height as f64).abs(),
        ),
        (Edge::Left, (x - area.x as f64).abs()),
        (
            Edge::Right,
            (x + width - area.x as f64 - area.width as f64).abs(),
        ),
    ];
    candidates
        .into_iter()
        .filter(|(_, d)| *d <= threshold)
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(edge, _)| edge)
}

fn align(
    window: &WebviewWindow,
    rect: HitRect,
    scale: f64,
    attachment: Attachment,
) -> Result<(), String> {
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let mut next = position;
    match attachment.edge {
        Edge::Top => next.y = attachment.y - (rect.y * scale).round() as i32,
        Edge::Bottom => {
            next.y = attachment.y + attachment.height as i32
                - ((rect.y + rect.height) * scale).round() as i32
        }
        Edge::Left => next.x = attachment.x - (rect.x * scale).round() as i32,
        Edge::Right => {
            next.x = attachment.x + attachment.width as i32
                - ((rect.x + rect.width) * scale).round() as i32
        }
    }
    if position != next {
        window.set_position(next).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn island_snap(window: WebviewWindow, rect: HitRect) -> Result<bool, String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
        // Moved events arrive while the native move loop owns pointer capture.
        if unsafe { GetAsyncKeyState(VK_LBUTTON as i32) } < 0 {
            return Ok(false);
        }
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if !rect.valid(size.width as f64 / scale, size.height as f64 / scale) {
        return Err("Invalid island hit region".into());
    }
    let controller = window.state::<Controller>();
    if controller
        .attachment
        .lock()
        .map_err(|_| "Island state unavailable")?
        .is_some()
    {
        crate::island_environment::save(&window, rect);
        return Ok(true);
    }
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let x = position.x as f64 + rect.x * scale;
    let y = position.y as f64 + rect.y * scale;
    let cx = x + rect.width * scale / 2.0;
    let cy = y + rect.height * scale / 2.0;
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let monitor = monitors.iter().find(|monitor| {
        let p = monitor.position();
        let s = monitor.size();
        cx >= p.x as f64
            && cy >= p.y as f64
            && cx < p.x as f64 + s.width as f64
            && cy < p.y as f64 + s.height as f64
    });
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let mut attachment = Attachment {
            edge: Edge::Top,
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
        };
        if let Some(edge) = nearest_edge(
            (x, y, rect.width * scale, rect.height * scale),
            attachment,
            18.0 * scale,
        ) {
            attachment.edge = edge;
            *controller
                .attachment
                .lock()
                .map_err(|_| "Island state unavailable")? = Some(attachment);
            align(&window, rect, scale, attachment)?;
            window
                .emit("island:attachment", Some(edge))
                .map_err(|e| e.to_string())?;
        }
    }
    crate::island_environment::save(&window, rect);
    Ok(true)
}

#[derive(Deserialize, Debug, Clone, Copy)]
pub struct HitRect {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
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
pub fn island_hit_region(
    window: WebviewWindow,
    rect: HitRect,
    outline: Option<Vec<[f64; 2]>>,
) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Island window required".into());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if !rect.valid(size.width as f64 / scale, size.height as f64 / scale) {
        return Err("Invalid island hit region".into());
    }
    if let Some(points) = &outline {
        if !(3..=128).contains(&points.len())
            || points.iter().any(|[x, y]| {
                !x.is_finite()
                    || !y.is_finite()
                    || *x < 0.0
                    || *y < 0.0
                    || *x > rect.width + 0.01
                    || *y > rect.height + 0.01
            })
        {
            return Err("Invalid island outline".into());
        }
    }
    crate::island_environment::restore(&window, rect)?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    *window
        .state::<Controller>()
        .last_rect
        .lock()
        .map_err(|_| "Island state unavailable")? = Some(rect);
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            Foundation::POINT,
            Graphics::Gdi::{
                CreatePolygonRgn, CreateRoundRectRgn, DeleteObject, SetWindowRgn, WINDING,
            },
        };
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
        // The OS region is only an input/exterior guard. Its binary raster must
        // sit outside the CSS/Composition antialiased silhouette, otherwise it
        // cuts partially covered corner pixels into visible stairs.
        let region = if let Some(points) = &outline {
            let points: Vec<POINT> = points
                .iter()
                .map(|[x, y]| POINT {
                    x: ((rect.x + x) * scale).round() as i32,
                    y: ((rect.y + y) * scale).round() as i32,
                })
                .collect();
            unsafe { CreatePolygonRgn(points.as_ptr(), points.len() as i32, WINDING) }
        } else {
            unsafe {
                CreateRoundRectRgn(
                    (rect.x * scale).floor() as i32,
                    (rect.y * scale).floor() as i32,
                    ((rect.x + rect.width) * scale).ceil() as i32,
                    ((rect.y + rect.height) * scale).ceil() as i32,
                    (rect.radius * 2.0 * scale).round() as i32,
                    (rect.radius * 2.0 * scale).round() as i32,
                )
            }
        };
        if region.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let guarded = unsafe { antialias_guard_region(region, 2) };
        unsafe {
            DeleteObject(region);
        }
        let region = guarded?;
        // The OS owns a region after success; on failure it remains ours to delete.
        if unsafe { SetWindowRgn(hwnd, region, 1) } == 0 {
            unsafe {
                DeleteObject(region);
            }
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    let attachment = *window
        .state::<Controller>()
        .attachment
        .lock()
        .map_err(|_| "Island state unavailable")?;
    if let Some(attachment) = attachment {
        align(&window, rect, scale, attachment)?;
    }
    #[cfg(windows)]
    crate::island_glass::update(
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        rect.radius,
        outline.as_deref(),
        scale,
    )
    .map_err(|e| e.to_string())?;
    if !window
        .state::<Controller>()
        .suppressed
        .load(std::sync::atomic::Ordering::SeqCst)
        && !window.is_visible().map_err(|e| e.to_string())?
    {
        window.show().map_err(|e| e.to_string())?;
    }
    #[cfg(windows)]
    {
        if window
            .state::<Controller>()
            .suppressed
            .load(std::sync::atomic::Ordering::SeqCst)
        {
            return Ok(());
        }
        let position = window.outer_position().map_err(|e| e.to_string())?;
        let controller = window.state::<Controller>();
        if let Ok(mut shadow) = controller.shadow.lock() {
            let _ = shadow.update(
                window.hwnd().map_err(|e| e.to_string())?.0,
                (position.x, position.y),
                (rect.x, rect.y, rect.width, rect.height, rect.radius),
                outline.as_deref(),
                scale,
            );
        };
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) unsafe fn antialias_guard_region(
    region: windows_sys::Win32::Graphics::Gdi::HRGN,
    fringe: i32,
) -> Result<windows_sys::Win32::Graphics::Gdi::HRGN, String> {
    use windows_sys::Win32::Graphics::Gdi::*;
    // A two-physical-pixel dilation covers raster rounding plus the soft edge,
    // including fractional monitor DPI. The rest of the backing surface remains
    // outside the HWND region and cannot intercept desktop input.
    let expanded = unsafe { CreateRectRgn(0, 0, 0, 0) };
    let shifted = unsafe { CreateRectRgn(0, 0, 0, 0) };
    if expanded.is_null() || shifted.is_null() {
        if !expanded.is_null() {
            unsafe {
                DeleteObject(expanded);
            }
        }
        if !shifted.is_null() {
            unsafe {
                DeleteObject(shifted);
            }
        }
        return Err(std::io::Error::last_os_error().to_string());
    }
    let result = (|| {
        for dy in -fringe..=fringe {
            for dx in -fringe..=fringe {
                if dx * dx + dy * dy > fringe * fringe {
                    continue;
                }
                if unsafe { CombineRgn(shifted, region, region, RGN_COPY) } == 0
                    || unsafe { OffsetRgn(shifted, dx, dy) } == 0
                    || unsafe { CombineRgn(expanded, expanded, shifted, RGN_OR) } == 0
                {
                    return Err(std::io::Error::last_os_error().to_string());
                }
            }
        }
        Ok(expanded)
    })();
    unsafe {
        DeleteObject(shifted);
    }
    if result.is_err() {
        unsafe {
            DeleteObject(expanded);
        }
    }
    result
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    id: String,
    label: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
    is_primary: bool,
    has_main: bool,
    has_island: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayStatus {
    open: bool,
    suppressed: bool,
    edge: Option<Edge>,
    island_x: Option<f64>,
    island_y: Option<f64>,
    monitors: Vec<MonitorInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocateOutcome {
    suppressed: bool,
    monitor_label: Option<String>,
}

fn island_monitor(
    island: &WebviewWindow,
    rect: Option<HitRect>,
) -> Result<Option<tauri::Monitor>, String> {
    if let Some(rect) = rect {
        if let Some(monitor) = crate::island_environment::monitor_for(island, rect) {
            return Ok(Some(monitor));
        }
    }
    island.current_monitor().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn island_display_status(
    app: tauri::AppHandle,
    window: WebviewWindow,
) -> Result<DisplayStatus, String> {
    main_only(&window)?;
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let primary = window.primary_monitor().map_err(|e| e.to_string())?;
    let main_monitor = window.current_monitor().map_err(|e| e.to_string())?;
    let controller = app.state::<Controller>();
    let island = app.get_webview_window(LABEL);
    let last_rect = *controller
        .last_rect
        .lock()
        .map_err(|_| "Island state unavailable")?;
    let suppressed = island.is_some()
        && controller
            .suppressed
            .load(std::sync::atomic::Ordering::SeqCst);
    let edge = if island.is_some() {
        controller
            .attachment
            .lock()
            .map_err(|_| "Island state unavailable")?
            .map(|a| a.edge)
    } else {
        None
    };
    let current_island_monitor = match &island {
        Some(island_win) => island_monitor(island_win, last_rect)?,
        None => None,
    };
    let (island_x, island_y) = match (&island, last_rect, &current_island_monitor) {
        (Some(island_win), Some(rect), Some(monitor)) => {
            if let Some((cx, cy)) = crate::island_environment::visible_center(island_win, rect) {
                let area = monitor.work_area();
                let scale = island_win.scale_factor().unwrap_or(1.0);
                let top = cy - rect.height * scale / 2.0;
                (
                    Some(
                        ((cx - area.position.x as f64) / area.size.width.max(1) as f64)
                            .clamp(0.0, 1.0),
                    ),
                    Some(
                        ((top - area.position.y as f64) / area.size.height.max(1) as f64)
                            .clamp(0.0, 1.0),
                    ),
                )
            } else {
                (None, None)
            }
        }
        _ => (None, None),
    };
    let items = monitors
        .iter()
        .enumerate()
        .map(|(index, monitor)| {
            let pos = monitor.position();
            let size = monitor.size();
            MonitorInfo {
                id: resolve_monitor_id(monitor, index),
                label: monitor_label(index),
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                scale_factor: monitor.scale_factor(),
                is_primary: primary
                    .as_ref()
                    .is_some_and(|item| same_monitor(item, monitor)),
                has_main: main_monitor
                    .as_ref()
                    .is_some_and(|item| same_monitor(item, monitor)),
                has_island: current_island_monitor
                    .as_ref()
                    .is_some_and(|item| same_monitor(item, monitor)),
            }
        })
        .collect();
    Ok(DisplayStatus {
        open: island.is_some(),
        suppressed,
        edge,
        island_x,
        island_y,
        monitors: items,
    })
}

#[tauri::command]
pub fn island_locate(
    app: tauri::AppHandle,
    window: WebviewWindow,
) -> Result<LocateOutcome, String> {
    main_only(&window)?;
    let island = app
        .get_webview_window(LABEL)
        .ok_or("灵动岛尚未开启")?;
    let controller = app.state::<Controller>();
    let suppressed = controller
        .suppressed
        .load(std::sync::atomic::Ordering::SeqCst);
    let last_rect = *controller
        .last_rect
        .lock()
        .map_err(|_| "Island state unavailable")?;
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let target_monitor = island_monitor(&island, last_rect)?;
    let label = target_monitor.as_ref().and_then(|target| {
        monitors
            .iter()
            .position(|m| same_monitor(m, target))
            .map(monitor_label)
    });
    if !suppressed {
        crate::island_environment::visibility(&island, true)?;
        #[cfg(windows)]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            };
            let hwnd = island.hwnd().map_err(|e| e.to_string())?.0;
            unsafe {
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
        island.emit("island:locate", ()).map_err(|e| e.to_string())?;
    }
    Ok(LocateOutcome {
        suppressed,
        monitor_label: label,
    })
}

#[tauri::command]
pub fn island_move_to_monitor(
    app: tauri::AppHandle,
    window: WebviewWindow,
    monitor_id: String,
    dock: Dock,
) -> Result<(), String> {
    main_only(&window)?;
    let island = app
        .get_webview_window(LABEL)
        .ok_or("灵动岛尚未开启")?;
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let target = monitors
        .iter()
        .enumerate()
        .find(|(index, monitor)| resolve_monitor_id(monitor, *index) == monitor_id)
        .map(|(_, monitor)| monitor)
        .ok_or("找不到目标显示器")?;
    let controller = app.state::<Controller>();
    controller
        .restore_pending
        .store(false, std::sync::atomic::Ordering::SeqCst);
    detach(&island)?;
    place_on_monitor(&island, target, dock)?;
    if let Some(rect) = *controller
        .last_rect
        .lock()
        .map_err(|_| "Island state unavailable")?
    {
        crate::island_environment::save(&island, rect);
    }
    controller.environment.wake();
    island.emit("island:refresh", ()).map_err(|e| e.to_string())?;
    if !controller
        .suppressed
        .load(std::sync::atomic::Ordering::SeqCst)
    {
        crate::island_environment::visibility(&island, true)?;
        island.emit("island:locate", ()).map_err(|e| e.to_string())?;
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
    microphone: crate::microphone::Usage,
    collection: crate::telemetry::IslandStatus,
    quota: crate::quota::Status,
}

#[tauri::command]
pub fn island_snapshot(
    telemetry: tauri::State<'_, crate::telemetry::Telemetry>,
    quota: tauri::State<'_, crate::quota::Monitor>,
) -> Snapshot {
    Snapshot {
        microphone: crate::microphone::read(),
        collection: telemetry.island_status(),
        quota: quota.status(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snap_uses_nearest_work_area_edge_and_scaled_threshold() {
        let area = Attachment {
            edge: Edge::Top,
            x: -1920,
            y: 0,
            width: 1920,
            height: 1040,
        };
        assert_eq!(
            nearest_edge((-1500.0, 12.0, 460.0, 48.0), area, 18.0),
            Some(Edge::Top)
        );
        assert_eq!(
            nearest_edge((-1500.0, 980.0, 460.0, 48.0), area, 18.0),
            Some(Edge::Bottom)
        );
        assert_eq!(
            nearest_edge((-1910.0, 200.0, 460.0, 320.0), area, 18.0),
            Some(Edge::Left)
        );
        assert_eq!(
            nearest_edge((-470.0, 200.0, 460.0, 320.0), area, 18.0),
            Some(Edge::Right)
        );
        assert_eq!(
            nearest_edge((-1500.0, 100.0, 460.0, 320.0), area, 18.0),
            None
        );
        assert_eq!(
            nearest_edge((-1500.0, 26.0, 460.0, 320.0), area, 18.0),
            None
        );
        assert_eq!(
            nearest_edge((-1500.0, 26.0, 460.0, 320.0), area, 27.0),
            Some(Edge::Top)
        );
    }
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
    #[test]
    fn resize_values_stay_within_supported_dimensions() {
        assert!(checked_size(460.0, 320.0).is_ok());
        assert!(checked_size(340.0, 112.0).is_ok());
        assert!(checked_size(800.0, 1400.0).is_ok());
        assert!(checked_size(f64::NAN, 320.0).is_err());
        assert!(checked_size(100.0, 320.0).is_err());
        assert!(checked_size(460.0, 63.0).is_err());
        assert!(checked_size(460.0, 1401.0).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn native_guard_preserves_soft_corner_pixels_without_covering_backing_rectangle() {
        use windows_sys::Win32::Graphics::Gdi::*;
        unsafe {
            for scale in [1.0, 1.25, 1.5, 2.0] {
                let width = (104.0 * scale) as i32;
                let height = (48.0 * scale) as i32;
                let original = CreateRoundRectRgn(16, 12, 16 + width, 12 + height, height, height);
                assert!(!original.is_null());
                let guard = antialias_guard_region(original, 2).unwrap();
                for y in 9..height + 16 {
                    for x in 13..width + 20 {
                        if PtInRegion(original, x, y) != 0 {
                            assert_ne!(PtInRegion(guard, x, y), 0);
                        }
                    }
                }
                assert_eq!(PtInRegion(guard, 0, 0), 0);
                assert_eq!(PtInRegion(guard, 16, 12), 0);
                assert_ne!(PtInRegion(guard, 16 + width / 2, 11), 0);
                DeleteObject(original);
                DeleteObject(guard);
            }
        }
    }
}
