//! Native NetEase Cloud Music (`cloudmusic.elog`) reader, queue/online metadata
//! completion, background cover download, online cover fallback, and hotkey controls.
use super::media::{Action, Artwork};
use crate::media_lyrics::same_song;
use chrono::{Datelike, Local, NaiveDateTime, TimeZone};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    sync::{mpsc, OnceLock},
    time::{Duration, Instant, SystemTime},
};

const MAX_READ: u64 = 4 * 1024 * 1024;
const MAX_LINE: usize = 256 * 1024;
const QUEUE_LIMIT: u64 = 256 * 1024 * 1024;
const QUEUE_FILES: [(&str, &str); 2] = [("playingList", "list"), ("fmPlay", "queue")];
const DETAIL_RETRY: [Duration; 2] = [Duration::from_secs(10), Duration::from_secs(60)];
const COVER_SEARCH_WAIT: Duration = Duration::from_millis(2500);
const COVER_SEARCH_RETRY: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, Default)]
pub(crate) struct NativeMedia {
    pub(crate) song_id: Option<u64>,
    pub(crate) title: String,
    pub(crate) artist: String,
    pub(crate) album: String,
    pub(crate) source: String,
    pub(crate) playing: bool,
    pub(crate) position_ms: f64,
    pub(crate) duration_ms: f64,
    pub(crate) observed_at_ms: u64,
    pub(crate) artwork: Option<Artwork>,
}

impl NativeMedia {
    pub(crate) fn is_valid(&self) -> bool {
        !self.title.trim().is_empty()
    }
}

fn monotonic_millis() -> u64 {
    static CLOCK: OnceLock<(Instant, u64)> = OnceLock::new();
    let (start, epoch) = CLOCK.get_or_init(|| (Instant::now(), crate::telemetry::now_ms()));
    epoch.saturating_add(start.elapsed().as_millis() as u64)
}

fn historical_millis(line: &str, now: u64) -> Option<u64> {
    let date = line.strip_prefix('[')?.split(':').nth(2)?;
    let current = Local.timestamp_millis_opt(i64::try_from(now).ok()?).single()?;
    for year in [current.year(), current.year() - 1] {
        if year < current.year() && !(current.month() == 1 && date.starts_with("12")) {
            break;
        }
        let Some(time) = NaiveDateTime::parse_from_str(&format!("{year}/{date}"), "%Y/%m%d/%H%M%S")
            .ok()
            .and_then(|dt| Local.from_local_datetime(&dt).single())
        else {
            continue;
        };
        let Ok(millis) = u64::try_from(time.timestamp_millis()) else {
            continue;
        };
        if millis <= now.saturating_add(1000) {
            return Some(millis.min(now));
        }
    }
    None
}

pub(crate) fn decode(byte: u8) -> u8 {
    let high = byte >> 4;
    let low = byte & 15;
    ((high ^ ((low + 8) & 15)) << 4) | ((byte >> 6) << 2) | (!high & 3)
}

fn song_id(value: &serde_json::Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|id| *id > 0)
}

fn cover_url(value: &str) -> Option<String> {
    if value.len() > 4096 {
        return None;
    }
    let mut parsed = url::Url::parse(value).ok()?;
    let host = parsed.host_str()?;
    if !matches!(parsed.scheme(), "http" | "https")
        || !(host == "music.126.net" || host.ends_with(".music.126.net"))
    {
        return None;
    }
    parsed.set_scheme("https").ok()?;
    parsed.set_query(Some("param=256y256"));
    parsed.set_fragment(None);
    Some(parsed.into())
}

pub(crate) fn decode_cover_bytes(bytes: &[u8]) -> Option<Artwork> {
    if bytes.is_empty() || bytes.len() > 2 * 1024 * 1024 {
        return None;
    }
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return None;
    };
    Some(Artwork {
        mime,
        bytes: bytes.to_vec(),
    })
}

fn parse_track(value: &serde_json::Value) -> Option<(NativeMedia, String)> {
    let t = value.get("track").unwrap_or(value);
    let id = song_id(t.get("id")?)?;
    let title = t.get("name")?.as_str()?.trim().to_owned();
    let artist = t
        .get("artists")
        .or_else(|| t.get("ar"))
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|item| item.get("name")?.as_str())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default();
    let album = t
        .pointer("/album/name")
        .or_else(|| t.pointer("/al/name"))
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_owned();
    if title.is_empty() || [title.len(), artist.len(), album.len()].into_iter().any(|len| len > 4096) {
        return None;
    }
    let duration_ms = t
        .get("duration")
        .or_else(|| t.get("dt"))
        .and_then(|v| v.as_f64())
        .unwrap_or_default();
    if !duration_ms.is_finite() || !(0.0..86_400_000.0).contains(&duration_ms) {
        return None;
    }
    let cover = t
        .pointer("/album/picUrl")
        .or_else(|| t.pointer("/al/picUrl"))
        .and_then(|v| v.as_str())
        .and_then(cover_url)
        .unwrap_or_default();
    Some((
        NativeMedia {
            song_id: Some(id),
            title,
            artist,
            album,
            source: "cloudmusic.exe".into(),
            duration_ms,
            ..Default::default()
        },
        cover,
    ))
}

#[derive(Default)]
struct Playback {
    media: NativeMedia,
    artwork_url: String,
    at: u64,
    observed_at: u64,
    ready: bool,
}

impl Playback {
    fn position_ms(&self, now: u64) -> f64 {
        let elapsed = if self.media.playing {
            now.saturating_sub(self.observed_at) as f64
        } else {
            0.0
        };
        let pos = self.media.position_ms + elapsed;
        if self.media.duration_ms > 0.0 {
            pos.min(self.media.duration_ms)
        } else {
            pos
        }
    }

    fn apply_metadata(&mut self, (metadata, cover): (NativeMedia, String)) {
        self.media.title = metadata.title;
        if !metadata.artist.is_empty() {
            self.media.artist = metadata.artist;
        }
        if !metadata.album.is_empty() {
            self.media.album = metadata.album;
        }
        if metadata.duration_ms > 0.0 {
            self.media.duration_ms = metadata.duration_ms;
        }
        self.media.source = metadata.source;
        if !cover.is_empty() {
            self.artwork_url = cover;
        }
    }

    fn line(&mut self, line: &str, pid: u32, now: u64) {
        let Some((header, body)) = line.strip_prefix('[').and_then(|s| s.split_once(']')) else {
            return;
        };
        let mut parts = header.split(':');
        if parts.next().and_then(|s| s.parse::<u32>().ok()) != Some(pid) {
            return;
        }
        let Some(at) = parts
            .nth(2)
            .and_then(|s| s.parse::<u64>().ok())
            .filter(|at| *at >= self.at)
        else {
            return;
        };
        if body.contains("\"exitApp\"") {
            *self = Self::default();
            return;
        }
        let Some((_, body)) = body.split_once("【playing】,") else {
            return;
        };
        let Some((event, args)) = body
            .trim()
            .strip_prefix('"')
            .and_then(|s| s.split_once("\","))
        else {
            return;
        };
        if matches!(event, "playOneTrackInPlayingList" | "checkPlayPrivilege") {
            let Some(metadata) = serde_json::from_str(args).ok().as_ref().and_then(parse_track)
            else {
                return;
            };
            if self.media.song_id != metadata.0.song_id {
                if event == "checkPlayPrivilege" && self.media.song_id.is_some() {
                    return;
                }
                *self = Self {
                    media: metadata.0,
                    artwork_url: metadata.1,
                    at,
                    observed_at: now,
                    ready: false,
                };
            } else {
                self.apply_metadata(metadata);
            }
        } else if event.starts_with("native") && event.contains("load完成") {
            let Some(id) = serde_json::from_str::<serde_json::Value>(args)
                .ok()
                .and_then(|v| song_id(v.get("songId")?))
            else {
                return;
            };
            if self.media.song_id != Some(id) {
                *self = Self::default();
                self.media.song_id = Some(id);
            }
            self.media.position_ms = 0.0;
            self.media.playing = true;
            self.at = at;
            self.observed_at = now;
            self.ready = true;
        } else if event == "setPlayingPosition" && self.media.song_id.is_some() {
            let Some(position_secs) = args
                .split(',')
                .next()
                .and_then(|s| s.trim().parse::<f64>().ok())
                .filter(|p| p.is_finite() && (0.0..86400.0).contains(p))
            else {
                return;
            };
            self.media.position_ms = position_secs * 1000.0;
            self.at = at;
            self.observed_at = now;
            self.ready = true;
        } else if event.starts_with("native")
            && event.ends_with("state")
            && self.media.song_id.is_some()
        {
            let Some(status) = args
                .split(',')
                .next()
                .and_then(|s| s.trim().parse::<u8>().ok())
                .filter(|s| matches!(s, 1 | 2))
            else {
                return;
            };
            self.media.position_ms = self.position_ms(now);
            self.media.playing = status == 1;
            self.at = at;
            self.observed_at = now;
            self.ready = true;
        }
    }

    fn snapshot(&self, now: u64) -> Option<NativeMedia> {
        if !self.ready || !self.media.is_valid() {
            return None;
        }
        let mut media = self.media.clone();
        media.position_ms = self.position_ms(now);
        media.observed_at_ms = crate::telemetry::now_ms().saturating_sub(now.saturating_sub(self.observed_at));
        Some(media)
    }
}

fn http_client(timeout: Duration) -> Option<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .user_agent(concat!("Tracel/", env!("CARGO_PKG_VERSION"), " (Windows)"))
        .build()
        .ok()
}

pub(crate) fn fetch_cover(url: &str) -> Option<Artwork> {
    let url = cover_url(url)?;
    let client = http_client(Duration::from_secs(5))?;
    let response = client.get(&url).send().ok()?;
    if !response.status().is_success() {
        return None;
    }
    let limit = 2 * 1024 * 1024u64;
    let mut bytes = Vec::new();
    response.take(limit + 1).read_to_end(&mut bytes).ok()?;
    decode_cover_bytes(&bytes)
}

#[derive(Default)]
struct CoverCache {
    url: String,
    image: Option<Artwork>,
    pending: Option<mpsc::Receiver<Option<Artwork>>>,
    retry_at: Option<Instant>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl CoverCache {
    fn get(&mut self, url: &str) -> Option<Artwork> {
        self.get_with(url, fetch_cover)
    }

    fn get_with(
        &mut self,
        url: &str,
        load: impl FnOnce(&str) -> Option<Artwork> + Send + 'static,
    ) -> Option<Artwork> {
        if self.url != url {
            *self = Self {
                url: url.into(),
                worker: self.worker.take(),
                ..Default::default()
            };
        }
        if self.url.is_empty() {
            return None;
        }
        if let Some(receiver) = &self.pending {
            match receiver.try_recv() {
                Ok(image) => {
                    self.image = image;
                    self.pending = None;
                }
                Err(mpsc::TryRecvError::Disconnected) => self.pending = None,
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }
        if self.image.is_none()
            && self.pending.is_none()
            && self.worker.as_ref().is_none_or(|w| w.is_finished())
            && self.retry_at.is_none_or(|at| Instant::now() >= at)
        {
            let (tx, rx) = mpsc::channel();
            let target = self.url.clone();
            self.pending = Some(rx);
            self.retry_at = Some(Instant::now() + Duration::from_secs(3));
            self.worker = Some(std::thread::spawn(move || {
                let _ = tx.send(load(&target));
            }));
        }
        self.image.clone()
    }
}

#[derive(Default)]
struct DetailCache {
    id: Option<u64>,
    value: Option<(NativeMedia, String)>,
    failures: usize,
    retry_at: Option<Instant>,
    pending: Option<mpsc::Receiver<Option<(NativeMedia, String)>>>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl DetailCache {
    fn get_with(
        &mut self,
        id: u64,
        load: impl FnOnce(u64) -> Option<(NativeMedia, String)> + Send + 'static,
    ) -> Option<(NativeMedia, String)> {
        if self.id != Some(id) {
            *self = Self {
                id: Some(id),
                worker: self.worker.take(),
                ..Default::default()
            };
        }
        if let Some(receiver) = &self.pending {
            match receiver.try_recv() {
                Ok(value) => {
                    self.pending = None;
                    match value.filter(|(media, _)| media.song_id == Some(id)) {
                        Some(value) => self.value = Some(value),
                        None => {
                            self.failures += 1;
                            self.retry_at = DETAIL_RETRY
                                .get(self.failures - 1)
                                .map(|wait| Instant::now() + *wait);
                        }
                    }
                }
                Err(mpsc::TryRecvError::Disconnected) => self.pending = None,
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }
        let due = self.failures == 0 || self.retry_at.is_some_and(|at| Instant::now() >= at);
        if self.value.is_none()
            && self.pending.is_none()
            && due
            && self.worker.as_ref().is_none_or(|w| w.is_finished())
        {
            let (tx, rx) = mpsc::channel();
            self.pending = Some(rx);
            self.retry_at = None;
            self.worker = Some(std::thread::spawn(move || {
                let _ = tx.send(load(id));
            }));
        }
        self.value.clone()
    }
}

fn fetch_detail(id: u64) -> Option<(NativeMedia, String)> {
    let url = format!("https://music.163.com/api/song/detail/?ids=%5B{id}%5D");
    let client = http_client(Duration::from_secs(5))?;
    let response = client
        .get(&url)
        .header(reqwest::header::REFERER, "https://music.163.com")
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let limit = 256 * 1024u64;
    let mut bytes = Vec::new();
    response.take(limit + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() > limit as usize {
        return None;
    }
    detail_from(&serde_json::from_slice(&bytes).ok()?, id)
}

fn detail_from(value: &serde_json::Value, id: u64) -> Option<(NativeMedia, String)> {
    if value.get("code").and_then(|v| v.as_i64()) != Some(200) {
        return None;
    }
    value
        .get("songs")?
        .as_array()?
        .iter()
        .filter_map(parse_track)
        .find(|(media, _)| media.song_id == Some(id))
}

#[derive(Default)]
pub(crate) struct NetEaseReader {
    pid: u32,
    offset: u64,
    prefix: Vec<u8>,
    carry: Vec<u8>,
    skip_line: bool,
    playback: Playback,
    lookup: (Option<u64>, u64),
    cover: CoverCache,
    queue_print: Vec<Option<(SystemTime, u64)>>,
    queue_missed: Option<u64>,
    detail: DetailCache,
}

impl NetEaseReader {
    fn ingest(&mut self, bytes: &[u8], now: u64, replay: bool) {
        for byte in bytes.iter().copied().map(decode) {
            if byte == b'\n' {
                if !self.skip_line {
                    if let Ok(line) = std::str::from_utf8(&self.carry) {
                        let observed = if replay {
                            historical_millis(line, now).unwrap_or(now)
                        } else {
                            now
                        };
                        self.playback.line(line, self.pid, observed);
                    }
                }
                self.carry.clear();
                self.skip_line = false;
            } else if !self.skip_line {
                if self.carry.len() < MAX_LINE {
                    self.carry.push(byte);
                } else {
                    self.carry.clear();
                    self.skip_line = true;
                }
            }
        }
    }

    fn read(&mut self, path: &Path, pid: Option<u32>, now: u64) -> Option<NativeMedia> {
        let Some(pid) = pid else {
            *self = Self::default();
            return None;
        };
        if self.pid != pid {
            *self = Self {
                pid,
                ..Self::default()
            };
        }
        let mut file = match File::open(path) {
            Ok(file) => file,
            Err(_) => {
                *self = Self {
                    pid,
                    ..Self::default()
                };
                return None;
            }
        };
        let size = file.metadata().ok()?.len();
        let mut prefix = vec![0; 64.min(size as usize)];
        file.read_exact(&mut prefix).ok()?;
        if size < self.offset || !prefix.starts_with(&self.prefix) {
            *self = Self {
                pid,
                ..Self::default()
            };
        }
        self.prefix = prefix;
        if size > self.offset {
            let start = self.offset.max(size.saturating_sub(MAX_READ));
            if start > self.offset {
                self.carry.clear();
                self.skip_line = true;
            }
            file.seek(SeekFrom::Start(start)).ok()?;
            let mut bytes = vec![0; (size - start) as usize];
            file.read_exact(&mut bytes).ok()?;
            let replay = self.offset == 0;
            self.offset = size;
            self.ingest(&bytes, now, replay);
        }

        let id = self.playback.media.song_id;
        if id.is_some()
            && (!self.playback.media.is_valid()
                || self.playback.media.artist.is_empty()
                || self.playback.media.duration_ms <= 0.0
                || self.playback.artwork_url.is_empty())
            && (self.lookup.0 != id || now.saturating_sub(self.lookup.1) >= 5000)
        {
            let root = path.parent()?;
            let print = queue_fingerprint(root);
            if self.lookup.0 != id || self.queue_print != print {
                match queue_lookup(root, id?) {
                    QueueLookup::Found(metadata) => {
                        self.playback.apply_metadata(metadata);
                        self.queue_print = print;
                        self.queue_missed = None;
                    }
                    QueueLookup::Absent => {
                        self.queue_print = print;
                        self.queue_missed = id;
                    }
                    QueueLookup::Unreadable => {
                        self.queue_print.clear();
                        self.queue_missed = id;
                    }
                }
            }
            self.lookup = (id, now);
        }

        if let Some(id) = id.filter(|id| self.queue_missed == Some(*id)) {
            if !self.playback.media.is_valid()
                || self.playback.media.artist.is_empty()
                || self.playback.media.duration_ms <= 0.0
                || self.playback.artwork_url.is_empty()
            {
                let load: fn(u64) -> Option<(NativeMedia, String)> = if cfg!(test) {
                    |_| None
                } else {
                    fetch_detail
                };
                if let Some(metadata) = self.detail.get_with(id, load) {
                    self.playback.apply_metadata(metadata);
                }
            }
        }
        self.playback.snapshot(now)
    }

    pub(crate) fn poll(&mut self) -> Option<NativeMedia> {
        let path = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
            .join("NetEase/CloudMusic/cloudmusic.elog");
        let mut media = self.read(&path, process_id(), monotonic_millis())?;
        if self.cover.url == self.playback.artwork_url {
            media.artwork = self.cover.image.clone();
        }
        Some(media)
    }

    pub(crate) fn fill_artwork(
        &mut self,
        source: &str,
        song_id: Option<u64>,
        artwork: &mut Option<Artwork>,
    ) {
        if source.eq_ignore_ascii_case("cloudmusic.exe")
            && song_id == self.playback.media.song_id
            && artwork.is_none()
        {
            *artwork = self.cover.get(&self.playback.artwork_url);
        }
    }
}

fn queue_fingerprint(root: &Path) -> Vec<Option<(SystemTime, u64)>> {
    QUEUE_FILES
        .iter()
        .map(|(file, _)| {
            std::fs::metadata(root.join("webdata/file").join(file))
                .ok()
                .and_then(|meta| Some((meta.modified().ok()?, meta.len())))
        })
        .collect()
}

#[derive(Debug)]
enum QueueLookup {
    Found((NativeMedia, String)),
    Absent,
    Unreadable,
}

fn queue_lookup(root: &Path, id: u64) -> QueueLookup {
    let (mut partial, mut unreadable) = (None, false);
    for (file, key) in QUEUE_FILES {
        let found = (|| {
            let file = match File::open(root.join("webdata/file").join(file)) {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(_) => return Err(()),
            };
            if file.metadata().map_err(|_| ())?.len() > QUEUE_LIMIT {
                return Ok(None);
            }
            search_queue(std::io::BufReader::new(file), key, id)
        })();
        let found = match found {
            Ok(Some(found)) => found,
            Ok(None) => continue,
            Err(()) => {
                unreadable = true;
                continue;
            }
        };
        if found.0.duration_ms > 0.0 {
            return QueueLookup::Found(found);
        }
        if partial.is_none() {
            partial = Some(found);
        }
    }
    match (partial, unreadable) {
        (Some(found), _) => QueueLookup::Found(found),
        (None, true) => QueueLookup::Unreadable,
        (None, false) => QueueLookup::Absent,
    }
}

fn search_queue<R: Read>(
    reader: R,
    key: &str,
    id: u64,
) -> Result<Option<(NativeMedia, String)>, ()> {
    use serde::de::{Deserializer as _, DeserializeSeed, Error as _, IgnoredAny, MapAccess, SeqAccess, Visitor};
    const FOUND: &str = "tracel:found";
    struct List<'a> {
        id: u64,
        found: &'a mut Option<(NativeMedia, String)>,
    }
    impl<'de> DeserializeSeed<'de> for List<'_> {
        type Value = ();
        fn deserialize<D: serde::Deserializer<'de>>(self, deserializer: D) -> Result<(), D::Error> {
            deserializer.deserialize_seq(self)
        }
    }
    impl<'de> Visitor<'de> for List<'_> {
        type Value = ();
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("song array")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<(), A::Error> {
            while let Some(value) = seq.next_element::<serde_json::Value>()? {
                if let Some(hit) = parse_track(&value).filter(|t| t.0.song_id == Some(self.id)) {
                    *self.found = Some(hit);
                    return Err(A::Error::custom(FOUND));
                }
            }
            Ok(())
        }
    }
    struct Root<'a> {
        key: &'a str,
        id: u64,
        found: &'a mut Option<(NativeMedia, String)>,
    }
    impl<'de> Visitor<'de> for Root<'_> {
        type Value = ();
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("queue object")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
            while let Some(name) = map.next_key::<String>()? {
                if name == self.key {
                    map.next_value_seed(List {
                        id: self.id,
                        found: &mut *self.found,
                    })?;
                } else {
                    map.next_value::<IgnoredAny>()?;
                }
            }
            Ok(())
        }
    }
    let mut found = None;
    let result = serde_json::Deserializer::from_reader(reader).deserialize_map(Root {
        key,
        id,
        found: &mut found,
    });
    if found.is_some() {
        return Ok(found);
    }
    result.map(|_| None).map_err(|_| ())
}

#[derive(Default)]
pub(crate) struct CoverSearch {
    key: String,
    missing_since: Option<Instant>,
    image: Option<Artwork>,
    attempts: usize,
    retry_at: Option<Instant>,
    pending: Option<mpsc::Receiver<Option<Artwork>>>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl CoverSearch {
    pub(crate) fn fill(
        &mut self,
        title: &str,
        artist: &str,
        duration_ms: Option<f64>,
        is_music: bool,
        has_artwork: bool,
    ) -> Option<Artwork> {
        self.fill_with(title, artist, duration_ms, is_music, has_artwork, Instant::now(), search_cover)
    }

    #[allow(clippy::too_many_arguments)]
    fn fill_with(
        &mut self,
        title: &str,
        artist: &str,
        duration_ms: Option<f64>,
        is_music: bool,
        has_artwork: bool,
        now: Instant,
        load: impl FnOnce(String, String, f64) -> Option<Artwork> + Send + 'static,
    ) -> Option<Artwork> {
        if has_artwork || !is_music || title.trim().is_empty() {
            return None;
        }
        let key = format!("{title}|{artist}");
        if key != self.key {
            *self = Self {
                key,
                missing_since: Some(now),
                worker: self.worker.take(),
                ..Default::default()
            };
        }
        if let Some(receiver) = &self.pending {
            match receiver.try_recv() {
                Ok(image) => {
                    self.pending = None;
                    if image.is_some() {
                        self.image = image;
                    } else {
                        self.retry_at = Some(now + COVER_SEARCH_RETRY);
                    }
                }
                Err(mpsc::TryRecvError::Disconnected) => self.pending = None,
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }
        let waited = self
            .missing_since
            .is_some_and(|since| now.duration_since(since) >= COVER_SEARCH_WAIT);
        let due = self.attempts == 0
            || (self.attempts < 2 && self.retry_at.is_some_and(|at| now >= at));
        if self.image.is_none()
            && self.pending.is_none()
            && waited
            && due
            && self.worker.as_ref().is_none_or(|w| w.is_finished())
        {
            let (tx, rx) = mpsc::channel();
            let title = title.to_owned();
            let artist = artist.to_owned();
            let duration_secs = duration_ms
                .filter(|v| v.is_finite() && *v > 0.0)
                .map_or(0.0, |v| v / 1000.0);
            self.attempts += 1;
            self.retry_at = None;
            self.pending = Some(rx);
            self.worker = Some(std::thread::spawn(move || {
                let _ = tx.send(load(title, artist, duration_secs));
            }));
        }
        self.image.clone()
    }
}

fn pick_cover(
    songs: &[serde_json::Value],
    title: &str,
    artist: &str,
    duration_secs: f64,
) -> Option<String> {
    songs.iter().find_map(|song| {
        let name = song.get("name")?.as_str()?;
        let singers = song
            .get("ar")
            .or_else(|| song.get("artists"))?
            .as_array()?
            .iter()
            .filter_map(|a| a.get("name")?.as_str())
            .collect::<Vec<_>>()
            .join("/");
        let length = song
            .get("dt")
            .or_else(|| song.get("duration"))
            .and_then(|v| v.as_f64())
            .unwrap_or_default()
            / 1000.0;
        let matched = if artist.trim().is_empty() {
            duration_secs > 0.0
                && (length - duration_secs).abs() <= 3.0
                && same_song(title, "", name, "")
        } else {
            same_song(title, artist, name, &singers)
                && (duration_secs <= 0.0
                    || length <= 0.0
                    || (length - duration_secs).abs() <= (duration_secs * 0.03).max(10.0))
        };
        if !matched {
            return None;
        }
        song.pointer("/al/picUrl")
            .or_else(|| song.pointer("/album/picUrl"))?
            .as_str()
            .map(str::to_owned)
    })
}

fn search_cover(title: String, artist: String, duration_secs: f64) -> Option<Artwork> {
    let query = format!("{title} {artist}");
    let mut parsed = url::Url::parse("https://music.163.com/api/cloudsearch/pc").ok()?;
    parsed
        .query_pairs_mut()
        .append_pair("s", query.trim())
        .append_pair("type", "1")
        .append_pair("limit", "10")
        .append_pair("offset", "0");
    let client = http_client(Duration::from_secs(5))?;
    let response = client
        .get(parsed.as_str())
        .header(reqwest::header::REFERER, "https://music.163.com")
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let limit = 512 * 1024u64;
    let mut bytes = Vec::new();
    response.take(limit + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() > limit as usize {
        return None;
    }
    let value: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    if value.get("code").and_then(|v| v.as_i64()) != Some(200) {
        return None;
    }
    let cover = pick_cover(
        value.pointer("/result/songs")?.as_array()?,
        &title,
        &artist,
        duration_secs,
    )?;
    fetch_cover(&cover)
}

fn process_id() -> Option<u32> {
    use windows::{
        core::{w, PCWSTR},
        Win32::UI::WindowsAndMessaging::{FindWindowW, GetWindowThreadProcessId},
    };
    unsafe {
        let window = FindWindowW(w!("OrpheusBrowserHost"), PCWSTR::null()).ok()?;
        let mut pid = 0;
        GetWindowThreadProcessId(window, Some(&mut pid));
        (pid != 0).then_some(pid)
    }
}

fn hotkey_name(action: Action) -> Option<&'static str> {
    match action {
        Action::Toggle => Some("play_pause_local"),
        Action::Next => Some("next_local"),
        Action::Previous => Some("prev_local"),
        Action::Seek | Action::Volume | Action::Mute => None,
    }
}

pub(crate) fn control_hotkey(action: Action) -> bool {
    use windows::{
        core::{w, HSTRING, PCWSTR},
        Win32::{
            Foundation::{LPARAM, WPARAM},
            System::DataExchange::GlobalFindAtomW,
            UI::WindowsAndMessaging::{FindWindowW, PostMessageW, WM_HOTKEY},
        },
    };
    let Some(name) = hotkey_name(action) else {
        return false;
    };
    unsafe {
        let Ok(window) = FindWindowW(w!("OrpheusBrowserHost"), PCWSTR::null()) else {
            return false;
        };
        let atom = GlobalFindAtomW(&HSTRING::from(name));
        if atom == 0 {
            return false;
        }
        PostMessageW(Some(window), WM_HOTKEY, WPARAM(atom as usize), LPARAM(0)).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(pid: u32, at: u64, body: &str) -> String {
        format!("[{pid}:1:1103/170000:{at}:INFO:app.cpp(1)] 【playing】,{body}\n")
    }

    fn metadata() -> String {
        format!(
            "\"playOneTrackInPlayingList\",{}",
            serde_json::json!({
                "track": {
                    "id": "123",
                    "name": "测试歌曲",
                    "artists": [{"name": "歌手"}],
                    "duration": 240000,
                    "album": {"name": "专辑", "picUrl": "http://p3.music.126.net/cover.jpg"}
                }
            })
        )
    }

    fn encode(s: &str) -> Vec<u8> {
        let mut table = [0u8; 256];
        for b in 0..=255u8 {
            table[decode(b) as usize] = b;
        }
        s.bytes().map(|b| table[b as usize]).collect()
    }

    #[test]
    fn elog_playback_state_tracks_load_pause_seek_exit_and_ignores_other_pids() {
        let mut state = Playback::default();
        state.line(&event(7, 1000, &metadata()), 7, 1000);
        assert!(state.snapshot(1500).is_none());
        assert_eq!(
            state.artwork_url,
            "https://p3.music.126.net/cover.jpg?param=256y256"
        );
        state.line(
            &event(7, 2000, "\"native播放资源load完成，开始播放\",{\"songId\":\"123\"}"),
            7,
            2000,
        );
        assert_eq!(state.snapshot(3000).unwrap().position_ms, 1000.0);
        state.line(&event(8, 3500, "\"setPlayingPosition\",99"), 7, 3500);
        state.line(&event(7, 4000, "\"native播放state\",2"), 7, 4000);
        assert_eq!(state.snapshot(8000).unwrap().position_ms, 2000.0);
        state.line(&event(7, 5000, "\"setPlayingPosition\",30.5"), 7, 5000);
        state.line(&event(7, 6000, "\"native播放state\",1"), 7, 6000);
        let media = state.snapshot(7000).unwrap();
        assert!(media.playing);
        assert_eq!(media.position_ms, 31500.0);
        assert_eq!(media.song_id, Some(123));
        state.line(&event(7, 9000, "\"exitApp\""), 7, 9000);
        assert!(state.snapshot(10000).is_none());
    }

    #[test]
    fn historical_date_handles_new_year_and_rejects_future_timestamps() {
        let now = Local
            .with_ymd_and_hms(2027, 1, 1, 0, 0, 2)
            .single()
            .unwrap()
            .timestamp_millis() as u64;
        let line = event(7, 42, "\"native播放state\",1").replace("1103/170000", "1231/235959");
        assert_eq!(historical_millis(&line, now), Some(now - 3000));
        let future = event(7, 42, "\"native播放state\",1").replace("1103/170000", "0101/000010");
        assert_eq!(historical_millis(&future, now), None);
    }

    #[test]
    fn cover_url_enforces_music_126_net_allowlist() {
        assert_eq!(
            cover_url("http://p2.music.126.net/abc.jpg?foo=1#bar").as_deref(),
            Some("https://p2.music.126.net/abc.jpg?param=256y256")
        );
        for bad in [
            "file:///cover.jpg",
            "https://music.126.net.evil.test/cover.jpg",
            "https://example.com/cover.jpg",
        ] {
            assert!(cover_url(bad).is_none());
        }
    }

    #[test]
    fn streaming_queue_lookup_finds_song_in_large_json_without_full_tree() {
        let dir = std::env::temp_dir().join(format!("tracel-elog-test-{}", std::process::id()));
        let queue_dir = dir.join("webdata/file");
        std::fs::create_dir_all(&queue_dir).unwrap();
        let data = serde_json::json!({
            "list": [
                {"track": {"id": 10, "name": "Other", "artists": [{"name": "A"}], "duration": 180000}},
                {"track": {"id": 123, "name": "续播歌曲", "artists": [{"name": "歌手"}], "duration": 240000, "album": {"picUrl": "https://p1.music.126.net/resume.jpg"}}}
            ]
        });
        std::fs::write(queue_dir.join("playingList"), data.to_string()).unwrap();
        let log_path = dir.join("cloudmusic.elog");
        std::fs::write(
            &log_path,
            encode(&(event(9, 1000, "\"native播放资源load完成\",{\"songId\":\"123\"}") + &event(9, 1100, "\"setPlayingPosition\",80"))),
        )
        .unwrap();
        let mut reader = NetEaseReader::default();
        let media = reader.read(&log_path, Some(9), 2100).unwrap();
        assert_eq!(media.title, "续播歌曲");
        assert_eq!(media.position_ms, 80_000.0);
        assert_eq!(media.duration_ms, 240_000.0);
        assert_eq!(
            reader.playback.artwork_url,
            "https://p1.music.126.net/resume.jpg?param=256y256"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn detail_from_and_cover_pick_verify_exact_identity() {
        let body = serde_json::json!({
            "code": 200,
            "songs": [{
                "id": 1316574753u64,
                "name": "等你等到我心痛",
                "artists": [{"name": "张学友"}],
                "album": {"name": "张学友4合1珍藏集", "picUrl": "http://p2.music.126.net/a.jpg"},
                "duration": 253533
            }]
        });
        let (media, cover) = detail_from(&body, 1316574753).unwrap();
        assert_eq!(media.title, "等你等到我心痛");
        assert_eq!(cover, "https://p2.music.126.net/a.jpg?param=256y256");
        assert!(detail_from(&body, 1).is_none());

        let songs: Vec<serde_json::Value> = serde_json::from_value(serde_json::json!([
            {"name": "遥远的她 (Live)", "ar": [{"name": "张学友"}], "dt": 300000, "al": {"picUrl": "https://p2.music.126.net/live.jpg"}},
            {"name": "遥远的她", "ar": [{"name": "张学友"}], "dt": 253000, "al": {"picUrl": "https://p2.music.126.net/studio.jpg"}}
        ]))
        .unwrap();
        assert_eq!(
            pick_cover(&songs, "遥远的她", "张学友", 253.0).as_deref(),
            Some("https://p2.music.126.net/studio.jpg")
        );
        assert!(pick_cover(&songs, "遥远的她", "别的歌手", 253.0).is_none());
    }
}
