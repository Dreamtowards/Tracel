use super::{Action, Artwork, Snapshot, Track};
use std::{
    hash::{DefaultHasher, Hash, Hasher},
    time::{Duration, Instant},
};
use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus,
    },
    Storage::Streams::DataReader,
    Win32::{
        Media::Audio::{Endpoints::IAudioEndpointVolume, *},
        System::{Com::*, WinRT::*},
    },
};

macro_rules! wait {
    ($request:expr, $deadline:expr) => {{
        let operation = $request.map_err(|e| e.to_string())?;
        while operation.Status().map_err(|e| e.to_string())?.0 == 0 {
            if Instant::now() >= $deadline {
                let _ = operation.Cancel();
                return Err("媒体请求超时".into());
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        operation.GetResults().map_err(|e| e.to_string())
    }};
}
struct Apartment;
impl Apartment {
    fn new() -> Result<Self, String> {
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED).map_err(|e| e.to_string())?;
        }
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe {
            RoUninitialize();
        }
    }
}

fn current(deadline: Instant) -> Result<Option<Session>, String> {
    let manager = wait!(Manager::RequestAsync(), deadline)?;
    match manager.GetCurrentSession() {
        Ok(session) => Ok(Some(session)),
        Err(error) if error.code().0 == 0x80004003u32 as i32 => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}
fn key(source: &str, title: &str, artist: &str) -> String {
    let mut hash = DefaultHasher::new();
    (source, title, artist).hash(&mut hash);
    format!("{:016x}", hash.finish())
}
fn endpoint() -> windows::core::Result<IAudioEndpointVolume> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        devices
            .GetDefaultAudioEndpoint(eRender, eMultimedia)?
            .Activate(CLSCTX_ALL, None)
    }
}
fn output_device() -> Option<super::OutputDevice> {
    unsafe {
        let devices: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
        let raw = device.GetId().ok()?;
        let id = raw.to_string().unwrap_or_default();
        CoTaskMemFree(Some(raw.0.cast()));
        if id.is_empty() {
            return None;
        }
        const NAME: windows::Win32::Foundation::PROPERTYKEY =
            windows::Win32::Foundation::PROPERTYKEY {
                fmtid: windows::core::GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
                pid: 14,
            };
        let name = device
            .OpenPropertyStore(STGM_READ)
            .and_then(|p| p.GetValue(&NAME))
            .and_then(|p| StructuredStorage::PropVariantToStringAlloc(&p))
            .map(|raw| {
                let text = raw.to_string().unwrap_or_default();
                CoTaskMemFree(Some(raw.0.cast()));
                text
            })
            .unwrap_or_default();
        Some(super::OutputDevice { id, name })
    }
}
fn artwork(
    properties: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
    deadline: Instant,
) -> Result<Artwork, String> {
    let thumbnail = properties.Thumbnail().map_err(|e| e.to_string())?;
    let stream = wait!(thumbnail.OpenReadAsync(), deadline)?;
    let size = stream.Size().map_err(|e| e.to_string())?;
    if size == 0 || size > 262_144 {
        return Err("封面大小不支持".into());
    }
    let input = stream.GetInputStreamAt(0).map_err(|e| e.to_string())?;
    let reader = DataReader::CreateDataReader(&input).map_err(|e| e.to_string())?;
    let loaded = wait!(reader.LoadAsync(size as u32), deadline)?;
    if loaded as u64 != size {
        return Err("封面未完整读取".into());
    }
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes).map_err(|e| e.to_string())?;
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return Err("封面格式不支持".into());
    };
    Ok(Artwork { mime, bytes })
}

fn timeline(start: i64, end: i64, position: i64) -> Option<(f64, f64)> {
    let duration = end.checked_sub(start)?;
    if duration <= 0 {
        return None;
    }
    let offset = position.saturating_sub(start).clamp(0, duration);
    Some((offset as f64 / 10_000.0, duration as f64 / 10_000.0))
}

pub fn read(previous: &Snapshot) -> Result<Snapshot, String> {
    let _apartment = Apartment::new()?;
    let mut result = Snapshot {
        captured_at_ms: crate::telemetry::now_ms(),
        output_device: output_device(),
        ..Default::default()
    };
    if let Ok(volume) = endpoint() {
        result.volume_percent =
            unsafe { volume.GetMasterVolumeLevelScalar().ok() }.map(|v| v as f64 * 100.0);
        result.muted = unsafe { volume.GetMute().ok() }.map(|v| v.as_bool());
    }
    let deadline = Instant::now() + Duration::from_millis(1800);
    let Some(session) = current(deadline)? else {
        return Ok(result);
    };
    let properties = wait!(session.TryGetMediaPropertiesAsync(), deadline)?;
    let source = session
        .SourceAppUserModelId()
        .map_err(|e| e.to_string())?
        .to_string();
    let title = properties.Title().map_err(|e| e.to_string())?.to_string();
    let artist = properties.Artist().map_err(|e| e.to_string())?.to_string();
    let track_key = key(&source, &title, &artist);
    let playback = session.GetPlaybackInfo().map_err(|e| e.to_string())?;
    let playing = playback.PlaybackStatus().map_err(|e| e.to_string())? == PlaybackStatus::Playing;
    let rate = playback
        .PlaybackRate()
        .ok()
        .and_then(|v| v.Value().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(1.0);
    let controls = playback.Controls().map_err(|e| e.to_string())?;
    let mut position_ms = None;
    let mut duration_ms = None;
    result.captured_at_ms = crate::telemetry::now_ms();
    if let Ok(info) = session.GetTimelineProperties() {
        if let (Ok(start), Ok(end), Ok(position)) =
            (info.StartTime(), info.EndTime(), info.Position())
        {
            if let Some((position, duration)) =
                timeline(start.Duration, end.Duration, position.Duration)
            {
                let elapsed = if playing {
                    info.LastUpdatedTime()
                        .ok()
                        .and_then(|t| {
                            let at = t.UniversalTime.checked_sub(116_444_736_000_000_000)? / 10_000;
                            let now = crate::telemetry::now_ms() as i64;
                            (at > 0 && at <= now).then_some((now - at) as f64)
                        })
                        .unwrap_or(0.0)
                } else {
                    0.0
                };
                position_ms = Some((position + elapsed * rate).min(duration));
                duration_ms = Some(duration);
            }
        }
    }
    let cover = match previous
        .track
        .as_ref()
        .filter(|track| track.key == track_key)
    {
        Some(track) => track.artwork.clone(),
        None => artwork(&properties, deadline).ok(),
    };
    result.track = Some(Track {
        key: track_key,
        source,
        title,
        artist,
        album: properties
            .AlbumTitle()
            .map(|v| v.to_string())
            .unwrap_or_default(),
        playing,
        rate,
        position_ms,
        duration_ms,
        can_toggle: controls.IsPlayPauseToggleEnabled().unwrap_or(false)
            || if playing {
                controls.IsPauseEnabled().unwrap_or(false)
            } else {
                controls.IsPlayEnabled().unwrap_or(false)
            },
        can_previous: controls.IsPreviousEnabled().unwrap_or(false),
        can_next: controls.IsNextEnabled().unwrap_or(false),
        can_seek: duration_ms.is_some() && controls.IsPlaybackPositionEnabled().unwrap_or(false),
        artwork: cover,
    });
    Ok(result)
}

pub fn control(
    action: Action,
    source: Option<&str>,
    track_key: Option<&str>,
    value: Option<f64>,
) -> Result<(), String> {
    let _apartment = Apartment::new()?;
    if matches!(action, Action::Volume | Action::Mute) {
        let endpoint = endpoint().map_err(|e| e.to_string())?;
        unsafe {
            return match action {
                Action::Volume => endpoint
                    .SetMasterVolumeLevelScalar((value.unwrap() / 100.0) as f32, std::ptr::null()),
                Action::Mute => endpoint.SetMute(value.unwrap() == 1.0, std::ptr::null()),
                _ => unreachable!(),
            }
            .map_err(|e| e.to_string());
        }
    }
    let deadline = Instant::now() + Duration::from_millis(1800);
    let session = current(deadline)?.ok_or("没有可控制的媒体")?;
    let actual_source = session
        .SourceAppUserModelId()
        .map_err(|e| e.to_string())?
        .to_string();
    let props = wait!(session.TryGetMediaPropertiesAsync(), deadline)?;
    let actual_key = key(
        &actual_source,
        &props.Title().map_err(|e| e.to_string())?.to_string(),
        &props.Artist().map_err(|e| e.to_string())?.to_string(),
    );
    if source != Some(actual_source.as_str()) || track_key != Some(actual_key.as_str()) {
        return Err("媒体已切换，请重试".into());
    }
    let playback = session.GetPlaybackInfo().map_err(|e| e.to_string())?;
    let controls = playback.Controls().map_err(|e| e.to_string())?;
    let request = match action {
        Action::Toggle if controls.IsPlayPauseToggleEnabled().unwrap_or(false) => {
            session.TryTogglePlayPauseAsync()
        }
        Action::Toggle
            if playback.PlaybackStatus().ok() == Some(PlaybackStatus::Playing)
                && controls.IsPauseEnabled().unwrap_or(false) =>
        {
            session.TryPauseAsync()
        }
        Action::Toggle
            if playback.PlaybackStatus().ok() != Some(PlaybackStatus::Playing)
                && controls.IsPlayEnabled().unwrap_or(false) =>
        {
            session.TryPlayAsync()
        }
        Action::Previous if controls.IsPreviousEnabled().unwrap_or(false) => {
            session.TrySkipPreviousAsync()
        }
        Action::Next if controls.IsNextEnabled().unwrap_or(false) => session.TrySkipNextAsync(),
        Action::Seek if controls.IsPlaybackPositionEnabled().unwrap_or(false) => {
            let info = session.GetTimelineProperties().map_err(|e| e.to_string())?;
            let start = info.StartTime().map_err(|e| e.to_string())?.Duration;
            let end = info.EndTime().map_err(|e| e.to_string())?.Duration;
            let (_, duration) = timeline(start, end, start).ok_or("播放进度不可用")?;
            if value.unwrap() > duration {
                return Err("播放位置超出范围".into());
            }
            let offset = (value.unwrap() * 10_000.0).round() as i64;
            session.TryChangePlaybackPositionAsync(start.checked_add(offset).ok_or("播放位置无效")?)
        }
        _ => return Err("播放器不支持此操作".into()),
    };
    if !wait!(request, deadline)? {
        return Err("播放器未接受此操作".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn timeline_keeps_zero_valid_and_handles_offsets_invalid_durations_and_overflow() {
        assert_eq!(timeline(10_000, 110_000, 10_000), Some((0.0, 10.0)));
        assert_eq!(timeline(10_000, 110_000, 500_000), Some((10.0, 10.0)));
        assert_eq!(timeline(0, 0, 0), None);
        assert_eq!(timeline(i64::MIN, i64::MAX, 0), None);
    }
    #[test]
    fn media_snapshot_read_only_smoke() {
        let result = read(&Snapshot::default()).expect("Read-only Windows media query");
        assert!(result
            .volume_percent
            .is_none_or(|v| (0.0..=100.0).contains(&v)));
    }
}
