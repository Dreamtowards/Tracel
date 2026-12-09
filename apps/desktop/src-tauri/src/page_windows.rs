use std::sync::Mutex;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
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

    fn label(self) -> String {
        format!("page-{}", self.name())
    }

    fn title(self) -> &'static str {
        match self {
            Self::Timeline => "Timeline",
            Self::Calendar => "Calendar",
            Self::Tasks => "Google Tasks",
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
    label.strip_prefix("page-").is_some_and(|name| {
        serde_json::from_value::<Page>(serde_json::Value::String(name.into())).is_ok()
    })
}

pub fn is_island_settings_window(label: &str) -> bool {
    label == "main" || label == Page::Island.label()
}

pub fn is_media_client_window(label: &str) -> bool {
    label == "island"
        || is_island_settings_window(label)
        || label == Page::Visualizer.label()
}

#[derive(Default)]
pub struct Windows(Mutex<()>);

fn activate(window: &WebviewWindow) -> Result<(), String> {
    window.unminimize().map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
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
    tauri::async_runtime::spawn_blocking(move || {
        let windows = app.state::<Windows>();
        let _creation = windows.0.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = app.get_webview_window(&page.label()) {
            return activate(&existing);
        }
        let child = WebviewWindowBuilder::new(
            &app,
            page.label(),
            WebviewUrl::App(format!("index.html?windowPage={}", page.name()).into()),
        )
        .title(format!("Tracel — {}", page.title()))
        .inner_size(1100.0, 800.0)
        .min_inner_size(800.0, 600.0)
        .decorations(false)
        .theme(Some(tauri::Theme::Dark))
        .disable_drag_drop_handler()
        .background_color(tauri::utils::config::Color(17, 17, 20, 255))
        .build()
        .map_err(|e| e.to_string())?;
        activate(&child)
    })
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
}
