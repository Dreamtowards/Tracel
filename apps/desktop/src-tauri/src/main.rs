#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod app_icons;
mod audio;
mod autostart;
mod calendar;
mod categories;
mod file_usage;
mod instance;
mod island;
mod island_clipboard;
mod island_environment;
#[cfg(windows)]
mod island_glass;
mod island_performance;
#[cfg(windows)]
mod island_shadow;
mod island_shelf;
mod media;
mod media_lyrics;
mod microphone;
mod page_windows;
#[cfg(windows)]
mod netease_playback;
mod quota;
mod screen_timeout;
mod startup;
mod spectrum;
mod storage_tools;
mod system_tools;
mod tasks;
mod telemetry;
mod tools;
use tauri::Manager;
use tracel_agent::CollectionSettings;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    platform: &'static str,
    device_name: String,
}

#[tauri::command]
async fn developer_environment() -> Result<system_tools::EnvironmentReport, String> {
    tauri::async_runtime::spawn_blocking(system_tools::environment)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn windows_update_policy(action: String) -> Result<system_tools::UpdateStatus, String> {
    tauri::async_runtime::spawn_blocking(move || system_tools::updates(&action))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
fn open_system_shortcut(target: String) -> Result<(), String> {
    system_tools::open_shortcut(&target)
}

#[tauri::command]
fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS,
        device_name: std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "This device".into()),
    }
}

#[tauri::command]
fn autostart_status() -> Result<autostart::Status, String> {
    autostart::status()
}

#[tauri::command]
fn set_autostart(
    enabled: bool,
    replace_existing: Option<bool>,
) -> Result<autostart::Status, String> {
    autostart::set(enabled, replace_existing.unwrap_or(false))
}

#[tauri::command]
fn audio_status(state: tauri::State<'_, audio::Monitor>) -> audio::Snapshot {
    state.status()
}
#[tauri::command]
async fn open_database_folder(state: tauri::State<'_, telemetry::Telemetry>) -> Result<(), String> {
    let path = state.database_path();
    tauri::async_runtime::spawn_blocking(move || storage_tools::open_database_folder(&path))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn quota_database_size(
    state: tauri::State<'_, quota::Monitor>,
) -> Result<Option<u64>, String> {
    let path = state.path();
    tauri::async_runtime::spawn_blocking(move || storage_tools::database_size_bytes(&path))
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn media_sessions() -> Result<tracel_agent::MediaSessions, String> {
    tauri::async_runtime::spawn_blocking(|| {
        static SCAN: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = SCAN
            .try_lock()
            .map_err(|_| "A media scan is already in progress".to_string())?;
        tracel_agent::media_sessions()
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
fn set_audio_monitor(
    enabled: bool,
    state: tauri::State<'_, audio::Monitor>,
) -> Result<audio::Snapshot, String> {
    state.enable(enabled)
}
#[tauri::command]
fn open_sound_settings() -> Result<(), String> {
    audio::open_settings()
}

#[tauri::command]
fn collection_status(state: tauri::State<'_, telemetry::Telemetry>) -> telemetry::Status {
    state.status()
}
#[tauri::command]
fn set_collection_settings(
    settings: CollectionSettings,
    state: tauri::State<'_, telemetry::Telemetry>,
) -> Result<telemetry::Status, String> {
    state.set_settings(settings)
}
#[tauri::command]
fn system_history(
    state: tauri::State<'_, telemetry::Telemetry>,
) -> Vec<tracel_agent::SystemObservation> {
    state.history()
}
#[tauri::command]
async fn timeline_overview(
    start_ms: u64,
    end_ms: u64,
    state: tauri::State<'_, telemetry::Telemetry>,
) -> Result<tracel_storage::HistoryCpuPreview, String> {
    let path = state.database_path();
    tauri::async_runtime::spawn_blocking(move || {
        tracel_storage::history_cpu_preview_cached(&path, start_ms, end_ms)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn timeline_observations(
    start_ms: u64,
    end_ms: u64,
    after_id: u64,
    state: tauri::State<'_, telemetry::Telemetry>,
) -> Result<tauri::ipc::Response, String> {
    let path = state.database_path();
    tauri::async_runtime::spawn_blocking(move || {
        let page = tracel_storage::SqliteStore::query_timeline(&path, start_ms, end_ms, after_id)?;
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        serde_json::to_writer(&mut encoder, &page).map_err(|error| error.to_string())?;
        encoder
            .finish()
            .map(tauri::ipc::Response::new)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn load_timeline_tile(
    key: tracel_storage::HistoryTileKey,
    state: tauri::State<'_, telemetry::Telemetry>,
) -> Result<tauri::ipc::Response, String> {
    let path = state.database_path();
    tauri::async_runtime::spawn_blocking(move || {
        tracel_storage::SqliteStore::load_history_tile(&path, &key)
            .map(|payload| tauri::ipc::Response::new(payload.unwrap_or_default()))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn save_timeline_tile(
    key: tracel_storage::HistoryTileKey,
    cursor: i64,
    frame: String,
    state: tauri::State<'_, telemetry::Telemetry>,
) -> Result<(), String> {
    let path = state.database_path();
    tauri::async_runtime::spawn_blocking(move || {
        tracel_storage::SqliteStore::save_history_tile(&path, &key, cursor, &frame)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
fn set_keep_awake(
    enabled: bool,
    state: tauri::State<'_, telemetry::Telemetry>,
) -> Result<telemetry::Status, String> {
    state.request_awake(enabled)
}
#[tauri::command]
async fn inspect_foreground() -> Result<tracel_agent::ForegroundInfo, String> {
    tauri::async_runtime::spawn_blocking(|| {
        std::thread::sleep(std::time::Duration::from_secs(3));
        tracel_agent::foreground_info(telemetry::now_ms())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn inspect_file_usage(path: String) -> Result<file_usage::FileUsage, String> {
    tauri::async_runtime::spawn_blocking(move || file_usage::inspect(&path))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
fn display_off() -> Result<(), String> {
    // Keep old IPC callers harmless too. No timers, broadcasts, or power changes.
    Err("Display-off is disabled after a wake-up reliability issue.".into())
}

#[tauri::command]
async fn read_display_timeout() -> Result<screen_timeout::Timeout, String> {
    tauri::async_runtime::spawn_blocking(screen_timeout::read)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn set_display_timeout(
    expected: screen_timeout::Timeout,
    ac_seconds: u32,
    dc_seconds: u32,
) -> Result<screen_timeout::Timeout, String> {
    tauri::async_runtime::spawn_blocking(move || {
        screen_timeout::update(expected, ac_seconds, dc_seconds)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod safety_tests {
    #[test]
    fn display_off_is_rejected_even_for_repeated_native_calls() {
        for _ in 0..10 {
            assert!(super::display_off().is_err());
        }
    }
}

#[tauri::command]
async fn category_configuration(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let path = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("categories.json");
    tauri::async_runtime::spawn_blocking(move || {
        let config = categories::read(&path)?;
        Ok(serde_json::json!({ "path": path, "config": config }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn application_icon(
    executable: String,
    app: tauri::AppHandle,
) -> Result<Option<Vec<u8>>, String> {
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("icon-cache");
    tauri::async_runtime::spawn_blocking(move || app_icons::load(&executable, &folder))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_category_folder(app: tauri::AppHandle) -> Result<(), String> {
    let path = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("categories.json");
    tauri::async_runtime::spawn_blocking(move || storage_tools::open_database_folder(&path))
        .await
        .map_err(|e| e.to_string())?
}

fn main() {
    let splash_only = std::env::args().any(|arg| arg == "--splash");
    let _instance = if splash_only {
        None
    } else {
        match instance::acquire() {
            Ok(Some(guard)) => Some(guard),
            Ok(None) => return,
            Err(error) => panic!("{error}"),
        }
    };
    let mut builder = tauri::Builder::default()
        .manage(startup::StartupState::default())
        .manage(page_windows::Windows::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    if !splash_only {
        builder = builder.plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&["splash", "island", startup::PREVIEW_LABEL])
                // Geometry is restored while hidden; only startup controls visibility.
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::VISIBLE
                        & !tauri_plugin_window_state::StateFlags::DECORATIONS,
                )
                .build(),
        );
    }
    let app = builder
        .setup(move |app| {
            if splash_only {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    if startup::open_splash_preview(&handle).is_ok() {
                        if let Some(splash) = handle.get_webview_window("splash") {
                            let _ = splash.close();
                        }
                        if let Some(main) = handle.get_webview_window("main") {
                            let _ = main.close();
                        }
                    }
                });
                return Ok(());
            }
            app.manage(island::Controller::default());
            let local_data = app.path().app_local_data_dir()?;
            app.manage(island_shelf::ShelfStore::load(
                local_data.join("island-shelf.json"),
            ));
            app.manage(island_clipboard::ClipboardMonitor::start(
                local_data.join("island-clipboard.json"),
                app.handle().clone(),
            ));
            let path = app.path().app_config_dir()?.join("collection.json");
            let database_path = local_data.join("activity.sqlite3");
            app.manage(telemetry::Telemetry::with_database(path, database_path)?);
            app.manage(audio::Monitor::new()?);
            app.manage(spectrum::Monitor::new()?);
            app.manage(island_performance::Monitor::new()?);
            app.manage(quota::Monitor::new(
                app.path().app_local_data_dir()?.join("quota.sqlite3"),
            )?);
            app.manage(calendar::CalendarService::new(
                local_data.join("calendar.sqlite3"),
                app.handle().clone(),
            )?);
            app.manage(tasks::TasksService::new(
                local_data.join("tasks.sqlite3"),
                local_data.join("calendar.sqlite3"),
                app.handle().clone(),
            )?);
            startup::configure_main_window(app.handle());
            startup::set_stage(app.handle(), 45, "loading_ui");
            startup::start_watchdog(app.handle());
            Ok(())
        })
        .on_page_load(|window, payload| {
            let label = window.label().to_string();
            if label == "main" {
                match payload.event() {
                    tauri::webview::PageLoadEvent::Started => {
                        startup::set_stage(window.app_handle(), 65, "loading_modules");
                    }
                    tauri::webview::PageLoadEvent::Finished => {
                        startup::set_stage(window.app_handle(), 88, "initializing_workspace");
                    }
                }
                return;
            }
            if (label == "splash" || label == startup::PREVIEW_LABEL)
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
            {
                let app = window.app_handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(120));
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        if label == startup::PREVIEW_LABEL {
                            let _ = startup::show_preview(&handle);
                        } else {
                            let _ = startup::show_splash(&handle);
                        }
                    });
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            page_windows::open_page_window,
            page_windows::return_page_to_main,
            island::island_open,
            island_environment::island_environment,
            island::island_is_open,
            island::island_close,
            island::island_dock,
            island::island_locate,
            island::island_hit_region,
            island::island_snap,
            island::island_surface,
            island::island_open_main,
            island::island_snapshot,
            island::island_drag,
            island::island_resize,
            island_performance::island_performance,
            island_performance::island_cpu_frequency,
            island_shelf::shelf_list,
            island_shelf::shelf_add_paths,
            island_shelf::shelf_pick_files,
            island_shelf::shelf_remove,
            island_shelf::shelf_clear,
            island_shelf::shelf_open,
            island_shelf::shelf_reveal,
            island_clipboard::clipboard_list,
            island_clipboard::clipboard_set_enabled,
            island_clipboard::clipboard_copy,
            island_clipboard::clipboard_toggle_pin,
            island_clipboard::clipboard_remove,
            island_clipboard::clipboard_clear_recent,
            media::media_now_playing,
            media::media_control,
            media_lyrics::media_lyrics,
            startup::splash_ready,
            startup::splash_status,
            startup::preview_splash,
            startup::close_splash_preview,
            startup::frontend_ready,
            quota::quota_status,
            quota::quota_check,
            quota::quota_enable,
            quota::quota_history,
            quota::quota_detect_tools,
            quota::quota_open_tool_docs,
            calendar::calendar_bootstrap,
            calendar::calendar_list_events,
            calendar::calendar_list_conflicts,
            calendar::calendar_create_calendar,
            calendar::calendar_update_calendar,
            calendar::calendar_delete_calendar,
            calendar::calendar_create_event,
            calendar::calendar_update_event,
            calendar::calendar_delete_event,
            calendar::calendar_sync_now,
            calendar::calendar_set_sync_upload_delay,
            calendar::calendar_notify_online,
            calendar::calendar_resolve_conflict,
            calendar::calendar_google_oauth_config_save,
            calendar::calendar_google_oauth_config_clear,
            calendar::calendar_google_connect,
            calendar::calendar_google_cancel_connect,
            calendar::calendar_google_disconnect,
            tasks::tasks_bootstrap,
            tasks::tasks_create_list,
            tasks::tasks_update_list,
            tasks::tasks_delete_list,
            tasks::tasks_create_task,
            tasks::tasks_update_task,
            tasks::tasks_move_task,
            tasks::tasks_delete_task,
            tasks::tasks_clear_completed,
            tasks::tasks_sync_now,
            tasks::tasks_google_oauth_config_save,
            tasks::tasks_google_oauth_config_clear,
            tasks::tasks_google_connect,
            tasks::tasks_google_cancel_connect,
            tasks::tasks_google_disconnect,
            app_info,
            autostart_status,
            set_autostart,
            quota_database_size,
            application_icon,
            category_configuration,
            open_category_folder,
            developer_environment,
            windows_update_policy,
            open_system_shortcut,
            audio_status,
            spectrum::output_spectrum,
            spectrum::visualizer_spectrum,
            media_sessions,
            set_audio_monitor,
            open_sound_settings,
            collection_status,
            open_database_folder,
            set_collection_settings,
            system_history,
            timeline_observations,
            timeline_overview,
            load_timeline_tile,
            save_timeline_tile,
            set_keep_awake,
            inspect_foreground,
            inspect_file_usage,
            read_display_timeout,
            set_display_timeout,
            display_off
        ])
        .on_window_event(|window, event| {
            #[cfg(windows)]
            island::shadow_window_event(window, event);
            // Preserve the existing lifecycle: closing the main client still stops collection.
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                for (label, child) in window.app_handle().webview_windows() {
                    if page_windows::is_page_window(&label) { let _ = child.destroy(); }
                }
                if let Some(island) = window.app_handle().get_webview_window(island::LABEL) {
                    let _ = island.destroy();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build Tracel desktop client");
    app.run(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(controller) = app.try_state::<island::Controller>() {
                controller.environment.stop();
            }
            if let Some(clipboard) = app.try_state::<island_clipboard::ClipboardMonitor>() {
                clipboard.stop();
            }
            if let Some(telemetry) = app.try_state::<telemetry::Telemetry>() {
                telemetry.stop();
            }
            if let Some(audio) = app.try_state::<audio::Monitor>() {
                audio.stop();
            }
            if let Some(spectrum) = app.try_state::<spectrum::Monitor>() {
                spectrum.stop();
            }
            if let Some(perf) = app.try_state::<island_performance::Monitor>() {
                perf.stop();
            }
            if let Some(quota) = app.try_state::<quota::Monitor>() {
                quota.stop();
            }
            if let Some(cal) = app.try_state::<calendar::CalendarService>() {
                cal.stop();
            }
            if let Some(tasks_svc) = app.try_state::<tasks::TasksService>() {
                tasks_svc.stop();
            }
        }
    });
}
