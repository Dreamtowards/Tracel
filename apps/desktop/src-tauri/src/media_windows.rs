use super::{Action, Artwork, Snapshot, Track};
use crate::{
    media_lyrics::song_relation,
    netease_playback::{control_hotkey, CoverSearch, NativeMedia, NetEaseReader},
};
use std::{
    hash::{DefaultHasher, Hash, Hasher},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProperties,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus,
    },
    Storage::Streams::DataReader,
    Win32::{
        Media::Audio::{Endpoints::IAudioEndpointVolume, *},
        System::{Com::*, WinRT::*},
    },
};

#[derive(Default)]
struct NativeMediaState {
    netease: NetEaseReader,
    cover_search: CoverSearch,
}

fn native_state() -> &'static Mutex<NativeMediaState> {
    static STATE: OnceLock<Mutex<NativeMediaState>> = OnceLock::new();
    STATE.get_or_init(Mutex::default)
}

macro_rules! wait {
    ($request:expr, $deadline:expr) => {{
        (|| -> Result<_, String> {
            let operation = $request.map_err(|e| e.to_string())?;
            while operation.Status().map_err(|e| e.to_string())?.0 == 0 {
                if Instant::now() >= $deadline {
                    let _ = operation.Cancel();
                    return Err("媒体请求超时".into());
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            operation.GetResults().map_err(|e| e.to_string())
        })()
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

fn sessions_list(deadline: Instant) -> Result<Vec<Session>, String> {
    let manager = wait!(Manager::RequestAsync(), deadline)?;
    let mut sessions = Vec::new();
    if let Ok(current) = manager.GetCurrentSession() {
        sessions.push(current);
    }
    if let Ok(all) = manager.GetSessions() {
        for session in all {
            if !sessions.contains(&session) {
                sessions.push(session);
            }
        }
    }
    Ok(sessions)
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

fn artwork(properties: &MediaProperties, deadline: Instant) -> Result<Artwork, String> {
    let thumbnail = properties.Thumbnail().map_err(|e| e.to_string())?;
    let stream = wait!(thumbnail.OpenReadAsync(), deadline)?;
    let size = stream.Size().map_err(|e| e.to_string())?;
    if size == 0 || size > 2_097_152 {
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
    crate::netease_playback::decode_cover_bytes(&bytes).ok_or_else(|| "封面格式不支持".into())
}

fn timeline(start: i64, end: i64, position: i64) -> Option<(f64, f64)> {
    let duration = end.checked_sub(start)?;
    if duration <= 0 {
        return None;
    }
    let offset = position.saturating_sub(start).clamp(0, duration);
    Some((offset as f64 / 10_000.0, duration as f64 / 10_000.0))
}

fn is_music_media(source: &str, title: &str, artist: &str, album: &str, playback_kind: Option<i32>) -> bool {
    if title.trim().is_empty() {
        return false;
    }
    if playback_kind == Some(2) {
        return false;
    }
    let lower_title = title.trim().to_lowercase();
    if [" - 抖音", " - youtube", "_哔哩哔哩_bilibili", " - 哔哩哔哩"]
        .iter()
        .any(|suffix| lower_title.ends_with(suffix))
    {
        return false;
    }
    let lower_source = source.to_lowercase();
    let known_music = matches!(
        lower_source.as_str(),
        "kugou"
            | "kugou.exe"
            | "cloudmusic.exe"
            | "汽水音乐"
            | "sodamusic.exe"
            | "spotify"
            | "spotify.exe"
            | "kwmusic.exe"
            | "bodian_pc.exe"
            | "qqmusic"
            | "qqmusic.exe"
            | "tencent.qqmusic"
    ) || lower_source.contains("applemusic")
        || lower_source.contains("music.ui");
    if known_music {
        return true;
    }
    if ["chrome", "msedge", "firefox", "brave", "opera"]
        .iter()
        .any(|browser| lower_source.contains(browser))
    {
        let lower_album = album.trim().to_lowercase();
        if ["youtube", "bilibili", "抖音", "哔哩哔哩"].contains(&lower_album.as_str())
            || lower_album.is_empty()
        {
            return false;
        }
    }
    !artist.trim().is_empty()
}

#[derive(Clone)]
struct SystemCandidate {
    track: Track,
    is_music: bool,
    last_updated_ms: Option<u64>,
    session_index: usize,
}

fn media_rank(is_music: bool, playing: bool) -> u8 {
    match (is_music, playing) {
        (true, true) => 0,
        (true, false) => 1,
        (false, true) => 2,
        (false, false) => 3,
    }
}

fn read_session_candidate(
    session: &Session,
    session_index: usize,
    deadline: Instant,
) -> Option<(SystemCandidate, MediaProperties)> {
    let properties = wait!(session.TryGetMediaPropertiesAsync(), deadline).ok()?;
    let source = session.SourceAppUserModelId().ok()?.to_string();
    let title = properties.Title().ok()?.to_string();
    if title.trim().is_empty() {
        return None;
    }
    let artist = properties.Artist().ok().map(|v| v.to_string()).unwrap_or_default();
    let album = properties
        .AlbumTitle()
        .ok()
        .map(|v| v.to_string())
        .unwrap_or_default();
    let playback = session.GetPlaybackInfo().ok()?;
    let playing = playback.PlaybackStatus().ok()? == PlaybackStatus::Playing;
    let rate = playback
        .PlaybackRate()
        .ok()
        .and_then(|v| v.Value().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(1.0);
    let controls = playback.Controls().ok()?;
    let mut playback_kind = properties
        .PlaybackType()
        .ok()
        .and_then(|k| k.Value().ok())
        .map(|k| k.0);
    if let Some(info_kind) = playback
        .PlaybackType()
        .ok()
        .and_then(|k| k.Value().ok())
        .map(|k| k.0)
    {
        if playback_kind.is_none() || info_kind == 2 {
            playback_kind = Some(info_kind);
        }
    }
    let is_music = is_music_media(&source, &title, &artist, &album, playback_kind);

    let mut position_ms = None;
    let mut duration_ms = None;
    let mut last_updated_ms = None;
    if let Ok(info) = session.GetTimelineProperties() {
        last_updated_ms = info
            .LastUpdatedTime()
            .ok()
            .and_then(|t| t.UniversalTime.checked_sub(116_444_736_000_000_000))
            .filter(|at| *at > 0)
            .map(|at| at as u64 / 10_000);
        if let (Ok(start), Ok(end), Ok(position)) =
            (info.StartTime(), info.EndTime(), info.Position())
        {
            if let Some((position, duration)) =
                timeline(start.Duration, end.Duration, position.Duration)
            {
                let elapsed = if playing {
                    last_updated_ms
                        .and_then(|at| {
                            let now = crate::telemetry::now_ms();
                            (at <= now).then_some((now - at) as f64)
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

    let track_key = key(&source, &title, &artist);
    let can_toggle = controls.IsPlayPauseToggleEnabled().unwrap_or(false)
        || if playing {
            controls.IsPauseEnabled().unwrap_or(false)
        } else {
            controls.IsPlayEnabled().unwrap_or(false)
        };
    let track = Track {
        key: track_key,
        source,
        song_id: None,
        title,
        artist,
        album,
        playing,
        rate,
        position_ms,
        duration_ms,
        can_toggle,
        can_previous: controls.IsPreviousEnabled().unwrap_or(false),
        can_next: controls.IsNextEnabled().unwrap_or(false),
        can_seek: duration_ms.is_some() && controls.IsPlaybackPositionEnabled().unwrap_or(false),
        artwork: None,
    };
    Some((
        SystemCandidate {
            track,
            is_music,
            last_updated_ms,
            session_index,
        },
        properties,
    ))
}

fn native_to_track(native: NativeMedia) -> Track {
    let track_key = key(&native.source, &native.title, &native.artist);
    Track {
        key: track_key,
        source: native.source,
        song_id: native.song_id,
        title: native.title,
        artist: native.artist,
        album: native.album,
        playing: native.playing,
        rate: 1.0,
        position_ms: Some(native.position_ms),
        duration_ms: (native.duration_ms > 0.0).then_some(native.duration_ms),
        can_toggle: true,
        can_previous: true,
        can_next: true,
        can_seek: false,
        artwork: native.artwork,
    }
}

fn merge_media(
    system: Option<SystemCandidate>,
    native: Option<NativeMedia>,
) -> Option<(Track, bool, Option<usize>)> {
    match (system, native) {
        (Some(sys), Some(nat)) if sys.track.source.eq_ignore_ascii_case("cloudmusic.exe") => {
            let same = song_relation(&sys.track.title, &sys.track.artist, &nat.title, &nat.artist)
                .is_some();
            if same {
                let mut merged = sys.track;
                merged.song_id = nat.song_id;
                if merged.artist.is_empty() && !nat.artist.is_empty() {
                    merged.artist = nat.artist;
                }
                if merged.album.is_empty() && !nat.album.is_empty() {
                    merged.album = nat.album;
                }
                if merged.duration_ms.is_none() && nat.duration_ms > 0.0 {
                    merged.duration_ms = Some(nat.duration_ms);
                }
                let native_newer = sys
                    .last_updated_ms
                    .is_none_or(|sys_at| nat.observed_at_ms > sys_at);
                if merged.position_ms.is_none() || (native_newer && nat.duration_ms > 0.0) {
                    merged.position_ms = Some(nat.position_ms);
                    merged.playing = nat.playing;
                }
                if merged.artwork.is_none() {
                    merged.artwork = nat.artwork;
                }
                Some((merged, true, Some(sys.session_index)))
            } else if nat.playing && !sys.track.playing {
                Some((native_to_track(nat), true, None))
            } else {
                Some((sys.track, sys.is_music, Some(sys.session_index)))
            }
        }
        (Some(sys), Some(nat)) => {
            if sys.is_music && sys.track.playing {
                Some((sys.track, true, Some(sys.session_index)))
            } else if nat.playing {
                Some((native_to_track(nat), true, None))
            } else if sys.is_music {
                Some((sys.track, true, Some(sys.session_index)))
            } else {
                Some((native_to_track(nat), true, None))
            }
        }
        (Some(sys), None) => Some((sys.track, sys.is_music, Some(sys.session_index))),
        (None, Some(nat)) => Some((native_to_track(nat), true, None)),
        (None, None) => None,
    }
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
    let sessions = sessions_list(deadline)?;
    let mut candidates = Vec::new();
    for (idx, session) in sessions.iter().enumerate() {
        if let Some(pair) = read_session_candidate(session, idx, deadline) {
            candidates.push(pair);
        }
    }
    let best_system = candidates
        .into_iter()
        .min_by_key(|(c, _)| media_rank(c.is_music, c.track.playing));
    let (system_candidate, system_props) = match best_system {
        Some((candidate, props)) => (Some(candidate), Some(props)),
        None => (None, None),
    };

    let mut state = native_state().lock().map_err(|_| "Media unavailable")?;
    let native = state.netease.poll();
    result.captured_at_ms = crate::telemetry::now_ms();
    let Some((mut track, is_music, props_idx)) = merge_media(system_candidate, native) else {
        return Ok(result);
    };

    if let Some(prev) = previous.track.as_ref().filter(|t| t.key == track.key) {
        if track.artwork.is_none() {
            track.artwork = prev.artwork.clone();
        }
    }
    if track.artwork.is_none() {
        if let (Some(_), Some(props)) = (props_idx, system_props.as_ref()) {
            track.artwork = artwork(props, deadline).ok();
        }
    }
    if track.artwork.is_none() {
        state
            .netease
            .fill_artwork(&track.source, track.song_id, &mut track.artwork);
    }
    if track.artwork.is_none() && is_music {
        track.artwork = state.cover_search.fill(
            &track.title,
            &track.artist,
            track.duration_ms,
            true,
            false,
        );
    }

    result.track = Some(track);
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

    let is_netease = source.is_some_and(|s| s.eq_ignore_ascii_case("cloudmusic.exe"));
    let deadline = Instant::now() + Duration::from_millis(1800);
    let sessions = sessions_list(deadline).unwrap_or_default();

    let mut matched_session: Option<Session> = None;
    for session in sessions {
        let Ok(actual_source) = session.SourceAppUserModelId().map(|s| s.to_string()) else {
            continue;
        };
        if source.is_some_and(|expected| !expected.eq_ignore_ascii_case(&actual_source)) {
            continue;
        }
        let Ok(props) = wait!(session.TryGetMediaPropertiesAsync(), deadline) else {
            continue;
        };
        let actual_title = props.Title().map(|t| t.to_string()).unwrap_or_default();
        let actual_artist = props.Artist().map(|a| a.to_string()).unwrap_or_default();
        let actual_key = key(&actual_source, &actual_title, &actual_artist);
        if track_key.is_none_or(|expected| expected == actual_key) {
            matched_session = Some(session);
            break;
        }
    }

    let Some(session) = matched_session else {
        if is_netease && control_hotkey(action) {
            return Ok(());
        }
        return Err("没有可控制的媒体".into());
    };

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
            session.TryChangePlaybackPositionAsync(
                start.checked_add(offset).ok_or("播放位置无效")?,
            )
        }
        _ => {
            if is_netease && control_hotkey(action) {
                return Ok(());
            }
            return Err("播放器不支持此操作".into());
        }
    };
    if !wait!(request, deadline)? {
        if is_netease && control_hotkey(action) {
            return Ok(());
        }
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

    #[test]
    fn merge_media_completes_netease_song_id_and_timeline() {
        let sys = SystemCandidate {
            track: Track {
                key: "k1".into(),
                source: "cloudmusic.exe".into(),
                song_id: None,
                title: "有点甜".into(),
                artist: "汪苏泷".into(),
                album: String::new(),
                playing: true,
                rate: 1.0,
                position_ms: None,
                duration_ms: None,
                can_toggle: true,
                can_previous: true,
                can_next: true,
                can_seek: false,
                artwork: None,
            },
            is_music: true,
            last_updated_ms: Some(1000),
            session_index: 0,
        };
        let nat = NativeMedia {
            song_id: Some(165005),
            title: "有点甜".into(),
            artist: "汪苏泷/BY2".into(),
            album: "万有引力".into(),
            source: "cloudmusic.exe".into(),
            playing: true,
            position_ms: 42_000.0,
            duration_ms: 235_000.0,
            observed_at_ms: 2000,
            artwork: None,
        };
        let (merged, is_music, idx) = merge_media(Some(sys), Some(nat)).unwrap();
        assert!(is_music);
        assert_eq!(idx, Some(0));
        assert_eq!(merged.song_id, Some(165005));
        assert_eq!(merged.album, "万有引力");
        assert_eq!(merged.position_ms, Some(42_000.0));
        assert_eq!(merged.duration_ms, Some(235_000.0));
    }

    #[test]
    fn session_ranking_prioritizes_playing_music_over_paused_and_video() {
        assert!(media_rank(true, true) < media_rank(true, false));
        assert!(media_rank(true, false) < media_rank(false, true));
        assert!(media_rank(false, true) < media_rank(false, false));
        assert!(!is_music_media("msedge.exe", "Demo - bilibili", "Up", "", None));
        assert!(is_music_media("cloudmusic.exe", "晴天", "", "", None));
    }
}
