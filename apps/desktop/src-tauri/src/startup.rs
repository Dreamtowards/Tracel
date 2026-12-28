use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::Mutex;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub const PREVIEW_LABEL: &str = "splash-preview";

#[derive(Serialize)]
pub struct SplashStatus {
    pub percent: u8,
    pub stage: &'static str,
}

pub struct StartupState {
    main_revealed: AtomicBool,
    splash_revealed: AtomicBool,
    percent: AtomicU8,
    stage: Mutex<&'static str>,
}

impl Default for StartupState {
    fn default() -> Self {
        Self {
            main_revealed: AtomicBool::new(false),
            splash_revealed: AtomicBool::new(false),
            percent: AtomicU8::new(15),
            stage: Mutex::new("starting"),
        }
    }
}

pub fn set_stage(app: &tauri::AppHandle, percent: u8, stage: &'static str) {
    if let Some(state) = app.try_state::<StartupState>() {
        state.percent.store(percent.min(100), Ordering::Release);
        if let Ok(mut current) = state.stage.lock() {
            *current = stage;
        }
    }
}

#[tauri::command]
pub fn splash_status(app: tauri::AppHandle) -> SplashStatus {
    let Some(state) = app.try_state::<StartupState>() else {
        return SplashStatus {
            percent: 15,
            stage: "starting",
        };
    };
    let percent = state.percent.load(Ordering::Acquire);
    let stage = state.stage.lock().map(|s| *s).unwrap_or("starting");
    SplashStatus { percent, stage }
}

pub fn show_splash(app: &tauri::AppHandle) -> Result<(), String> {
    let Some(state) = app.try_state::<StartupState>() else {
        return Ok(());
    };
    if state.main_revealed.load(Ordering::Acquire) {
        return Ok(());
    }
    if state.splash_revealed.swap(true, Ordering::AcqRel) {
        return Ok(());
    }
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.center();
        splash.show().map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn show_preview(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(preview) = app.get_webview_window(PREVIEW_LABEL) {
        let _ = preview.center();
        preview.show().map_err(|error| error.to_string())?;
        let _ = preview.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn splash_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    match window.label() {
        "splash" => show_splash(window.app_handle()),
        PREVIEW_LABEL => show_preview(window.app_handle()),
        _ => Err("Only splash windows can signal splash readiness".into()),
    }
}

pub fn open_splash_preview(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(preview) = app.get_webview_window(PREVIEW_LABEL) {
        let _ = preview.center();
        preview.show().map_err(|error| error.to_string())?;
        let _ = preview.set_focus();
        return Ok(());
    }
    let preview = WebviewWindowBuilder::new(
        app,
        PREVIEW_LABEL,
        WebviewUrl::App("splash.html?preview=1".into()),
    )
    .title("Tracel — Splash Preview")
    .inner_size(520.0, 320.0)
    .center()
    .decorations(false)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .background_color(tauri::utils::config::Color(0x13, 0x13, 0x16, 0xff))
    .visible(false)
    .build()
    .map_err(|error| error.to_string())?;
    apply_dark_frame(&preview);
    Ok(())
}

#[tauri::command]
pub async fn preview_splash(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_splash_preview(&app))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn close_splash_preview(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != PREVIEW_LABEL {
        return Err("Only the splash preview window can be closed by this command".into());
    }
    let _ = window.close();
    Ok(())
}

fn reveal(app: &tauri::AppHandle) -> Result<(), String> {
    // A repeated React effect or watchdog must not steal focus later in the session.
    set_stage(app, 100, "ready");
    if let Some(state) = app.try_state::<StartupState>() {
        if state.main_revealed.swap(true, Ordering::AcqRel) {
            return Ok(());
        }
    }
    let main = app
        .get_webview_window("main")
        .ok_or("Main window unavailable")?;
    crate::page_windows::ensure_window_on_screen(&main);
    main.show().map_err(|error| error.to_string())?;
    // Focus restrictions should not leave a splash covering an already visible client.
    let _ = main.set_focus();
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.close();
    }
    crate::page_windows::restore_session(app);
    Ok(())
}

#[tauri::command]
pub fn frontend_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can complete startup".into());
    }
    reveal(window.app_handle())
}

fn apply_dark_frame(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Ok(raw) = window.hwnd() {
        use std::mem::size_of;
        use windows::Win32::{
            Foundation::HWND,
            Graphics::Dwm::{
                DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE,
                DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
            },
        };
        let hwnd = HWND(raw.0);
        let dark: i32 = 1;
        let corner = DWMWCP_ROUND;
        let border: u32 = 0x00262424; // COLORREF (BBGGRR) for subtle #242426 frame
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark as *const _ as *const _,
                size_of::<i32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner as *const _ as *const _,
                size_of::<i32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &border as *const _ as *const _,
                size_of::<u32>() as u32,
            );
        }
    }
    #[cfg(not(windows))]
    let _ = window;
}

pub fn configure_main_window(app: &tauri::AppHandle) {
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.set_decorations(false);
        apply_dark_frame(&splash);
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_decorations(false);
        apply_dark_frame(&main);
    }
}

pub fn start_watchdog(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        // A failed frontend must still expose its recovery view / allow normal closing.
        std::thread::sleep(std::time::Duration::from_secs(12));
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Err(error) = reveal(&handle) {
                eprintln!("Could not finish startup: {error}");
            }
        });
    });
}
