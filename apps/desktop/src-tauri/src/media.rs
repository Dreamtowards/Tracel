//! Interactive media controls, separate from passive collectors and SQLite history.
use serde::{Deserialize, Serialize};
use std::{
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub(crate) captured_at_ms: u64,
    pub(crate) track: Option<Track>,
    pub(crate) volume_percent: Option<f64>,
    pub(crate) muted: Option<bool>,
    pub(crate) output_device: Option<OutputDevice>,
}
#[derive(Clone, Serialize)]
pub(crate) struct OutputDevice {
    pub(crate) id: String,
    pub(crate) name: String,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Track {
    pub(crate) key: String,
    pub(crate) source: String,
    pub(crate) song_id: Option<u64>,
    pub(crate) title: String,
    pub(crate) artist: String,
    pub(crate) album: String,
    pub(crate) playing: bool,
    pub(crate) rate: f64,
    pub(crate) position_ms: Option<f64>,
    pub(crate) duration_ms: Option<f64>,
    pub(crate) can_toggle: bool,
    pub(crate) can_previous: bool,
    pub(crate) can_next: bool,
    pub(crate) can_seek: bool,
    pub(crate) artwork: Option<Artwork>,
}
#[derive(Clone, Debug, Serialize)]
pub(crate) struct Artwork {
    pub(crate) mime: &'static str,
    pub(crate) bytes: Vec<u8>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Toggle,
    Previous,
    Next,
    Seek,
    Volume,
    Mute,
}

fn validate_action(action: Action, value: Option<f64>) -> Result<(), String> {
    match action {
        Action::Seek if !value.is_some_and(|v| v.is_finite() && v >= 0.0 && v <= 604_800_000.0) => {
            Err("Invalid playback position".into())
        }
        Action::Volume if !value.is_some_and(|v| v.is_finite() && (0.0..=100.0).contains(&v)) => {
            Err("Invalid volume".into())
        }
        Action::Mute if !matches!(value, Some(0.0 | 1.0)) => Err("Invalid mute state".into()),
        _ => Ok(()),
    }
}

#[derive(Default)]
struct Cache {
    at: Option<Instant>,
    snapshot: Snapshot,
}
fn cache() -> &'static Mutex<Cache> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

fn local_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "island" || crate::page_windows::is_island_settings_window(window.label()) {
        Ok(())
    } else {
        Err("Client window required".into())
    }
}

#[tauri::command]
pub async fn media_now_playing(
    window: tauri::WebviewWindow,
    artwork_for: Option<String>,
) -> Result<Snapshot, String> {
    local_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cache = cache().lock().map_err(|_| "Media unavailable")?;
        if cache
            .at
            .is_none_or(|at| at.elapsed() >= Duration::from_millis(400))
        {
            cache.snapshot = platform_read(&cache.snapshot)?;
            cache.at = Some(Instant::now());
        }
        let mut snapshot = cache.snapshot.clone();
        if let Some(track) = &mut snapshot.track {
            if artwork_for.as_deref() == Some(track.key.as_str()) {
                track.artwork = None;
            }
        }
        Ok(snapshot)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_control(
    window: tauri::WebviewWindow,
    action: Action,
    source: Option<String>,
    track_key: Option<String>,
    value: Option<f64>,
) -> Result<(), String> {
    local_window(&window)?;
    validate_action(action, value)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cache = cache().lock().map_err(|_| "Media unavailable")?;
        platform_control(action, source.as_deref(), track_key.as_deref(), value)?;
        cache.at = None;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
#[path = "media_windows.rs"]
mod platform;
#[cfg(windows)]
use platform::{control as platform_control, read as platform_read};
#[cfg(not(windows))]
fn platform_read(_: &Snapshot) -> Result<Snapshot, String> {
    Err("Media controls require Windows".into())
}
#[cfg(not(windows))]
fn platform_control(
    _: Action,
    _: Option<&str>,
    _: Option<&str>,
    _: Option<f64>,
) -> Result<(), String> {
    Err("Media controls require Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_control_values_are_rejected_before_os_access() {
        for value in [
            None,
            Some(f64::NAN),
            Some(f64::INFINITY),
            Some(-1.0),
            Some(101.0),
        ] {
            assert!(validate_action(Action::Volume, value).is_err());
        }
        assert!(validate_action(Action::Volume, Some(0.0)).is_ok());
        assert!(validate_action(Action::Volume, Some(100.0)).is_ok());
        assert!(validate_action(Action::Seek, Some(-1.0)).is_err());
        assert!(validate_action(Action::Mute, Some(2.0)).is_err());
    }
}
