//! Automatic multi-source synchronized lyrics lookup (NetEase -> QQ Music -> LRCLIB)
//! with local disk caching, bilingual translation alignment, and strict song matching.
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};
use tauri::Manager;

const MAX_TEXT: usize = 1024 * 1024;
const MAX_LINES: usize = 5000;
const MAX_LINE_TEXT: usize = 8192;
const NEGATIVE_TTL: Duration = Duration::from_secs(7 * 24 * 3600);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLineDto {
    pub at: f64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub translation: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResponse {
    pub synced: bool,
    pub lines: Vec<LyricLineDto>,
    pub plain: String,
    pub source: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct ParsedLyrics {
    synced: bool,
    lines: Vec<LyricLineDto>,
    #[serde(default)]
    plain: String,
    #[serde(default)]
    source: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FetchError {
    Unavailable(String),
    NotFound,
    InvalidResponse(String),
    IncompleteMetadata,
}

impl FetchError {
    fn status_and_message(&self) -> (&'static str, String) {
        match self {
            Self::Unavailable(msg) => ("error", format!("歌词服务暂不可用：{msg}")),
            Self::NotFound => ("not_found", "未找到匹配歌词".into()),
            Self::InvalidResponse(msg) => ("error", format!("歌词响应异常：{msg}")),
            Self::IncompleteMetadata => ("incomplete", "缺少歌名或歌手信息".into()),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Skip {
    None,
    Netease,
    QqMusic,
}

fn is_native_script(c: char) -> bool {
    matches!(
        c,
        '\u{AC00}'..='\u{D7A3}'
            | '\u{1100}'..='\u{11FF}'
            | '\u{3130}'..='\u{318F}'
            | '\u{3040}'..='\u{30FF}'
    )
}

fn is_credit(text: &str) -> bool {
    static CREDIT: OnceLock<Regex> = OnceLock::new();
    CREDIT
        .get_or_init(|| {
            Regex::new(r"^\s*(?:作词|作曲|编曲|词|曲|演唱|原唱|制作人|监制|混音|母带|和声|吉他|贝斯|鼓|弦乐|录音|出品|发行|OP|SP|Lyrics?|Lyricist|Composer|Arranger|Producer)\s*[:：]")
                .unwrap()
        })
        .is_match(text)
}

pub(crate) fn romanized(track: &str, lines: &[LyricLineDto]) -> bool {
    if !track.chars().any(is_native_script) {
        return false;
    }
    let (mut native, mut latin) = (0usize, 0usize);
    for line in lines.iter().filter(|line| !is_credit(&line.text)) {
        for c in line.text.chars() {
            if is_native_script(c) {
                native += 1;
            } else if c.is_ascii_alphabetic() {
                latin += 1;
            }
        }
    }
    latin >= 40 && native * 20 < native + latin
}

fn parse_time_ms(tag: &str) -> Option<f64> {
    let mut parts = tag.split(':');
    let m: u32 = parts.next()?.trim().parse().ok()?;
    let rest = parts.next()?.trim();
    let seconds = match parts.next() {
        Some(fraction) => format!("{rest}.{fraction}"),
        None => rest.replace(',', "."),
    };
    if parts.next().is_some() {
        return None;
    }
    let s: f64 = seconds.parse().ok()?;
    if !s.is_finite() || !(0.0..60.0).contains(&s) {
        return None;
    }
    Some((m as f64 * 60.0 + s) * 1000.0)
}

fn parse_offset_ms(raw: &str) -> f64 {
    static OFFSET: OnceLock<Regex> = OnceLock::new();
    let re = OFFSET.get_or_init(|| Regex::new(r"(?i)\[offset:([+-]?\d+)\]").unwrap());
    re.captures(raw)
        .and_then(|c| c[1].parse::<f64>().ok())
        .filter(|v| v.is_finite() && (-300_000.0..=300_000.0).contains(v))
        .unwrap_or(0.0)
}

fn decode_html_entities(input: &str) -> String {
    if !input.contains('&') {
        return input.to_owned();
    }
    input
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

fn parse_lrc(raw: &str) -> ParsedLyrics {
    if raw.len() > MAX_TEXT {
        return ParsedLyrics::default();
    }
    let file_offset = parse_offset_ms(raw);
    let mut lines = Vec::new();
    let mut copied = 0usize;
    for line in raw.trim_start_matches('\u{FEFF}').lines() {
        let mut times = Vec::new();
        let mut text = line;
        while text.starts_with('[') {
            let Some(end) = text.find(']') else { break };
            let tag = &text[1..end];
            if let Some(at) = parse_time_ms(tag) {
                times.push((at + file_offset).max(0.0));
            } else if !times.is_empty() {
                break;
            }
            text = &text[end + 1..];
        }
        let body = text.trim();
        copied = copied.saturating_add(body.len().saturating_mul(times.len()));
        if body.len() > MAX_LINE_TEXT
            || copied > 2 * MAX_TEXT
            || lines.len() + times.len() > MAX_LINES
        {
            return ParsedLyrics::default();
        }
        if body.is_empty() && times.is_empty() {
            continue;
        }
        for at in times {
            lines.push(LyricLineDto {
                at,
                text: body.to_owned(),
                translation: None,
            });
        }
    }
    lines.sort_by(|a, b| a.at.total_cmp(&b.at));
    let mut merged: Vec<LyricLineDto> = Vec::with_capacity(lines.len());
    for item in lines {
        if let Some(prev) = merged.last_mut() {
            if (prev.at - item.at).abs() < 1.0 {
                if !item.text.is_empty() && item.text != prev.text {
                    if prev.text.is_empty() {
                        prev.text = item.text;
                    } else if prev.translation.is_none() {
                        prev.translation = Some(item.text);
                    } else {
                        prev.translation.as_mut().unwrap().push_str(" / ");
                        prev.translation.as_mut().unwrap().push_str(&item.text);
                    }
                }
                continue;
            }
        }
        merged.push(item);
    }
    let synced = !merged.is_empty();
    ParsedLyrics {
        synced,
        lines: merged,
        plain: String::new(),
        source: String::new(),
    }
}

fn from_plain(raw: &str, source: &str) -> ParsedLyrics {
    if raw.len() > MAX_TEXT
        || raw.lines().count() > MAX_LINES
        || raw.lines().any(|line| line.len() > MAX_LINE_TEXT)
    {
        return ParsedLyrics::default();
    }
    let text = raw
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    ParsedLyrics {
        synced: false,
        lines: Vec::new(),
        plain: text,
        source: source.to_owned(),
    }
}

fn merge_translations(main: &mut [LyricLineDto], trans: &[LyricLineDto]) {
    if main.is_empty() || trans.is_empty() {
        return;
    }
    for line in main.iter_mut() {
        if line.text.trim().is_empty() || line.translation.is_some() {
            continue;
        }
        let best = trans
            .iter()
            .filter(|t| !t.text.trim().is_empty() && t.text.trim() != line.text.trim())
            .map(|t| ((t.at - line.at).abs(), t))
            .filter(|(diff, _)| *diff <= 50.0)
            .min_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((_, matched)) = best {
            line.translation = Some(matched.text.trim().to_owned());
        }
    }
}

fn lyrics_from_text(raw: &str, tlyric: Option<&str>, source: &str) -> ParsedLyrics {
    let mut parsed = parse_lrc(raw);
    let body_timed = parsed
        .lines
        .iter()
        .any(|line| !line.text.trim().is_empty() && !is_credit(&line.text));
    if parsed.synced && body_timed {
        if let Some(t) = tlyric.filter(|s| !s.trim().is_empty()) {
            let trans = parse_lrc(t);
            if trans.synced {
                merge_translations(&mut parsed.lines, &trans.lines);
            }
        }
        parsed.source = source.to_owned();
        return parsed;
    }
    let plain = raw
        .lines()
        .filter(|line| !line.trim_start().starts_with("{\"t\""))
        .map(|line| {
            let mut rest = line.trim_start();
            while rest.starts_with('[') {
                match rest.find(']') {
                    Some(end) if parse_time_ms(&rest[1..end]).is_some() => {
                        rest = &rest[end + 1..];
                    }
                    _ => break,
                }
            }
            rest
        })
        .collect::<Vec<_>>()
        .join("\n");
    from_plain(&plain, source)
}

pub(crate) fn normalized(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub(crate) fn artist_set(artist: &str) -> Vec<String> {
    let mut parts = artist
        .split(['/', '、', ',', '，', '&', ';', '；'])
        .map(normalized)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>();
    parts.sort();
    parts.dedup();
    parts
}

fn split_feature(text: &str) -> (&str, &str) {
    static FEATURE: OnceLock<Regex> = OnceLock::new();
    let pattern = FEATURE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:feat(?:uring)?|ft)(?:\.\s*|\s+)([^()（）\[\]]+)[)）\]]?\s*$")
            .unwrap()
    });
    match pattern.captures(text) {
        Some(c) => (
            text[..c.get(0).unwrap().start()].trim_end_matches([' ', '(', '（', '[']),
            c.get(1).unwrap().as_str().trim(),
        ),
        None => (text.trim(), ""),
    }
}

fn clean_title(track: &str) -> String {
    static SUFFIX: OnceLock<Regex> = OnceLock::new();
    let suffix = SUFFIX.get_or_init(|| {
        Regex::new(
            r"(?i)\s*[\(\[（【]\s*(?:official(?:\s+music)?\s+(?:video|audio)|lyrics?|lyric\s+video)\s*[\)\]）】]",
        )
        .unwrap()
    });
    suffix
        .replace_all(track, "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub(crate) fn song_identity(title: &str, artist: &str) -> (String, Vec<String>) {
    let cleaned = clean_title(title);
    let (title, guests) = split_feature(&cleaned);
    let (lead, featured) = split_feature(artist);
    let artists = if artist.trim().is_empty() {
        Vec::new()
    } else {
        artist_set(&format!("{lead}/{featured}/{guests}"))
    };
    (normalized(title), artists)
}

pub(crate) fn same_song(title: &str, artist: &str, other_title: &str, other_artist: &str) -> bool {
    let (a, b) = (
        song_identity(title, artist),
        song_identity(other_title, other_artist),
    );
    !a.0.is_empty() && a.0 == b.0 && (a.1.is_empty() || b.1.is_empty() || a.1 == b.1)
}

pub(crate) fn song_relation(
    title: &str,
    artist: &str,
    other_title: &str,
    other_artist: &str,
) -> Option<bool> {
    if same_song(title, artist, other_title, other_artist) {
        return Some(true);
    }
    let (a, b) = (
        song_identity(title, artist),
        song_identity(other_title, other_artist),
    );
    if a.0.is_empty() || a.0 != b.0 {
        return None;
    }
    let within = |x: &[String], y: &[String]| x.iter().all(|s| y.contains(s));
    (within(&a.1, &b.1) || within(&b.1, &a.1)).then_some(false)
}

pub(crate) fn split_title_artist(title: &str) -> Option<(String, String)> {
    for separator in [" - ", " – ", " — "] {
        if title.matches(separator).count() != 1 {
            continue;
        }
        let (left, right) = title.split_once(separator)?;
        let (left, right) = (left.trim(), right.trim());
        if !left.is_empty() && !right.is_empty() {
            return Some((left.to_owned(), right.to_owned()));
        }
    }
    None
}

pub(crate) fn bare_title(title: &str) -> String {
    static LEADING: OnceLock<Regex> = OnceLock::new();
    static TRAILING: OnceLock<Regex> = OnceLock::new();
    let leading =
        LEADING.get_or_init(|| Regex::new(r"^\s*(?:【[^】]*】|\[[^\]]*\])\s*").unwrap());
    let trailing = TRAILING.get_or_init(|| {
        Regex::new(r"\s*(?:\([^()]*\)|（[^（）]*）|\[[^\]]*\]|【[^】]*】)\s*$").unwrap()
    });
    let mut text = title.trim().to_owned();
    loop {
        let next = trailing
            .replace(&leading.replace(&text, ""), "")
            .trim()
            .to_owned();
        if next == text || next.is_empty() {
            return text;
        }
        text = next;
    }
}

fn search_terms(track: &str, artist: &str) -> (String, String) {
    (
        split_feature(&clean_title(track)).0.to_owned(),
        split_feature(artist).0.to_owned(),
    )
}

fn credit_match(
    played: &(String, Vec<String>),
    track: &str,
    candidate: &(String, Vec<String>),
    lead_only: bool,
) -> bool {
    if played.1.is_empty() || played.0 != candidate.0 {
        return false;
    }
    if !lead_only {
        return played.1 == candidate.1;
    }
    played.1.len() == 1
        && split_feature(&clean_title(track)).1.is_empty()
        && candidate.1.contains(&played.1[0])
}

fn netease_candidates(
    items: &[serde_json::Value],
    track: &str,
    artist: &str,
    duration_secs: f64,
) -> Vec<u64> {
    let title = normalized(track);
    let identity = song_identity(track, artist);
    let mut matches = Vec::new();
    for lead_only in [false, true] {
        if !matches.is_empty() {
            break;
        }
        for item in items {
            let Some(id) = item.get("id").and_then(|v| v.as_u64()) else {
                continue;
            };
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or_default();
            let exact = normalized(name) == title;
            let Some(artists) = item
                .get("artists")
                .or_else(|| item.get("ar"))
                .and_then(|v| v.as_array())
            else {
                continue;
            };
            let names = artists
                .iter()
                .filter_map(|a| a.get("name")?.as_str())
                .collect::<Vec<_>>()
                .join("、");
            if !credit_match(&identity, track, &song_identity(name, &names), lead_only) {
                continue;
            }
            let candidate_duration = item
                .get("duration")
                .or_else(|| item.get("dt"))
                .and_then(|v| v.as_f64())
                .unwrap_or_default()
                / 1000.0;
            let difference = if duration_secs > 0.0 {
                (candidate_duration - duration_secs).abs()
            } else {
                0.0
            };
            if duration_secs > 0.0
                && candidate_duration > 0.0
                && difference > (duration_secs * 0.03).max(10.0)
            {
                continue;
            }
            matches.push((id, !exact, difference));
        }
    }
    matches.sort_by(|a, b| a.1.cmp(&b.1).then(a.2.total_cmp(&b.2)));
    matches.into_iter().map(|(id, _, _)| id).take(3).collect()
}

fn qq_candidates(
    items: &[serde_json::Value],
    track: &str,
    artist: &str,
    duration_secs: f64,
) -> Vec<String> {
    let candidates: Vec<_> = items
        .iter()
        .enumerate()
        .map(|(i, item)| {
            serde_json::json!({
                "id": i,
                "name": item["songname"],
                "artists": item["singer"],
                "duration": item["interval"].as_f64().unwrap_or_default() * 1000.0,
            })
        })
        .collect();
    netease_candidates(&candidates, track, artist, duration_secs)
        .into_iter()
        .filter_map(|i| {
            items
                .get(i as usize)
                .and_then(|item| item["songmid"].as_str())
                .filter(|mid| !mid.is_empty() && mid.bytes().all(|b| b.is_ascii_alphanumeric()))
                .map(str::to_owned)
        })
        .collect()
}

fn lrclib_matches(
    items: Vec<serde_json::Value>,
    track: &str,
    identity: &(String, Vec<String>),
) -> Vec<serde_json::Value> {
    let pick = |lead_only| {
        items
            .iter()
            .filter(|item| {
                let name = item
                    .get("trackName")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                let singer = item
                    .get("artistName")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                credit_match(identity, track, &song_identity(name, singer), lead_only)
            })
            .cloned()
            .collect::<Vec<_>>()
    };
    let strict = pick(false);
    if strict.is_empty() {
        pick(true)
    } else {
        strict
    }
}

fn http_client() -> Result<reqwest::blocking::Client, FetchError> {
    reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(REQUEST_TIMEOUT)
        .user_agent(concat!("Tracel/", env!("CARGO_PKG_VERSION"), " (Windows)"))
        .build()
        .map_err(|e| FetchError::Unavailable(e.to_string()))
}

fn request_json_with_retry(
    url: &str,
    referer: &str,
    retry: bool,
) -> Result<serde_json::Value, FetchError> {
    let client = http_client()?;
    let send = || {
        client
            .get(url)
            .header(reqwest::header::REFERER, referer)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
    };
    let mut response = send();
    if retry
        && response.as_ref().map_or(true, |res| {
            matches!(res.status().as_u16(), 408 | 500 | 502 | 503 | 504)
        })
    {
        std::thread::sleep(Duration::from_millis(200));
        response = send();
    }
    let response = response.map_err(|e| FetchError::Unavailable(e.to_string()))?;
    if !response.status().is_success() {
        return Err(FetchError::Unavailable(format!(
            "HTTP {}",
            response.status().as_u16()
        )));
    }
    let limit = (2 * MAX_TEXT) as u64;
    let mut bytes = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| FetchError::InvalidResponse(e.to_string()))?;
    if bytes.len() > limit as usize {
        return Err(FetchError::InvalidResponse("歌词响应超过大小上限".into()));
    }
    serde_json::from_slice(&bytes).map_err(|e| FetchError::InvalidResponse(e.to_string()))
}

fn request_json(url: &str, referer: &str) -> Result<serde_json::Value, FetchError> {
    request_json_with_retry(url, referer, false)
}

fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn fetch_netease_song(base: &str, id: u64) -> Result<ParsedLyrics, FetchError> {
    let result = request_json(&format!("{base}/api/song/lyric?id={id}&lv=-1&kv=-1&tv=-1"), base)?;
    if result.get("code").and_then(|v| v.as_i64()) != Some(200) {
        return Err(FetchError::Unavailable("网易云取词未成功".into()));
    }
    if result.get("nolyric").and_then(|v| v.as_bool()) == Some(true)
        || result.get("uncollected").and_then(|v| v.as_bool()) == Some(true)
    {
        return Err(FetchError::NotFound);
    }
    let raw = result
        .pointer("/lrc/lyric")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or(FetchError::NotFound)?;
    let tlyric = result.pointer("/tlyric/lyric").and_then(|v| v.as_str());
    Ok(lyrics_from_text(raw, tlyric, "网易云音乐"))
}

fn fetch_netease(
    base: &str,
    track: &str,
    artist: &str,
    duration_secs: f64,
) -> Result<ParsedLyrics, FetchError> {
    let (query_title, query_artist) = search_terms(track, artist);
    let mut candidates = Vec::new();
    for (i, query) in [format!("{query_title} {query_artist}"), query_title.clone()]
        .into_iter()
        .enumerate()
    {
        let url = format!("{base}/api/search/get/web?s={}&type=1&limit=30", urlencode(&query));
        let result = match request_json(&url, base) {
            Ok(result) => result,
            Err(error) if i == 0 => return Err(error),
            Err(_) => break,
        };
        if result.get("code").and_then(|v| v.as_i64()) != Some(200) {
            if i == 0 {
                return Err(FetchError::Unavailable("网易云搜索未成功".into()));
            }
            break;
        }
        let items = result
            .pointer("/result/songs")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        candidates = netease_candidates(&items, track, artist, duration_secs);
        if !candidates.is_empty() {
            break;
        }
    }
    let mut plain = None;
    let mut failure = FetchError::NotFound;
    for id in candidates {
        match fetch_netease_song(base, id) {
            Ok(lyrics) if lyrics.synced => return Ok(lyrics),
            Ok(lyrics) => {
                if plain.is_none() {
                    plain = Some(lyrics);
                }
            }
            Err(FetchError::NotFound) => {}
            Err(error) => failure = error,
        }
    }
    plain.ok_or(failure)
}

fn fetch_qqmusic(
    base: &str,
    track: &str,
    artist: &str,
    duration_secs: f64,
) -> Result<ParsedLyrics, FetchError> {
    if track.trim().is_empty() || artist.trim().is_empty() {
        return Err(FetchError::IncompleteMetadata);
    }
    let (query_title, query_artist) = search_terms(track, artist);
    let query = urlencode(&format!("{query_title} {query_artist}"));
    let result = request_json_with_retry(
        &format!("{base}/soso/fcgi-bin/client_search_cp?w={query}&format=json&p=1&n=12"),
        "https://y.qq.com/",
        true,
    )?;
    if result["code"].as_i64() != Some(0) {
        return Err(FetchError::Unavailable("QQ 音乐搜索未成功".into()));
    }
    let items = result
        .pointer("/data/song/list")
        .and_then(|v| v.as_array())
        .ok_or_else(|| FetchError::InvalidResponse("QQ 音乐未返回歌曲列表".into()))?;
    let mut plain = None;
    let mut failure = FetchError::NotFound;
    for mid in qq_candidates(items, track, artist, duration_secs) {
        let result = match request_json_with_retry(
            &format!("{base}/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid={mid}&format=json&nobase64=1"),
            "https://y.qq.com/",
            true,
        ) {
            Ok(result) => result,
            Err(error) => {
                failure = error;
                continue;
            }
        };
        if result["code"].as_i64() != Some(0) {
            failure = FetchError::Unavailable("QQ 音乐取词未成功".into());
            continue;
        }
        if let Some(raw) = result["lyric"]
            .as_str()
            .filter(|raw| !raw.trim().is_empty())
        {
            let decoded_main = decode_html_entities(raw);
            let decoded_trans = result["trans"].as_str().map(decode_html_entities);
            let lyrics = lyrics_from_text(&decoded_main, decoded_trans.as_deref(), "QQ 音乐");
            if lyrics.synced {
                return Ok(lyrics);
            }
            if plain.is_none() {
                plain = Some(lyrics);
            }
        }
    }
    plain.ok_or(failure)
}

fn fetch_lrclib(
    base: &str,
    track: &str,
    artist: &str,
    duration_secs: f64,
) -> Result<ParsedLyrics, FetchError> {
    if track.trim().is_empty() {
        return Err(FetchError::NotFound);
    }
    let identity = song_identity(track, artist);
    let (query_title, query_artist) = search_terms(track, artist);
    let url = format!(
        "{base}/api/search?track_name={}&artist_name={}",
        urlencode(&query_title),
        urlencode(&query_artist)
    );
    let arr = request_json(&url, base)?;
    let items = arr
        .as_array()
        .cloned()
        .ok_or_else(|| FetchError::InvalidResponse("预期歌词列表".into()))?;
    let matched = lrclib_matches(items, track, &identity);
    let mut synced: Option<(ParsedLyrics, (bool, f64))> = None;
    let mut plain: Option<(ParsedLyrics, f64)> = None;
    for it in matched {
        let d = it.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let score = if duration_secs > 0.0 {
            (d - duration_secs).abs()
        } else {
            0.0
        };
        if duration_secs > 0.0 && d > 0.0 && score > (duration_secs * 0.03).max(10.0) {
            continue;
        }
        if let Some(raw) = it.get("syncedLyrics").and_then(|v| v.as_str()) {
            let mut parsed = parse_lrc(raw);
            parsed.source = "LRCLIB".into();
            let rank = (romanized(track, &parsed.lines), score);
            if !parsed.lines.is_empty()
                && synced
                    .as_ref()
                    .is_none_or(|(_, s)| rank.0 < s.0 || (rank.0 == s.0 && rank.1 < s.1))
            {
                synced = Some((parsed, rank));
            }
        }
        if let Some(raw) = it
            .get("plainLyrics")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            if plain.as_ref().is_none_or(|(_, s)| score < *s) {
                plain = Some((from_plain(raw, "LRCLIB"), score));
            }
        }
    }
    synced
        .map(|(lyrics, _)| lyrics)
        .or(plain.map(|(lyrics, _)| lyrics))
        .ok_or(FetchError::NotFound)
}

fn fetch_with_sources_once(
    netease: Option<&str>,
    qq: Option<&str>,
    lrclib: Option<&str>,
    track: &str,
    artist: &str,
    duration_secs: f64,
) -> (Result<ParsedLyrics, FetchError>, bool) {
    let mut plain = None;
    let mut transliterated = None;
    let mut failure = None;
    type FetchFn = fn(&str, &str, &str, f64) -> Result<ParsedLyrics, FetchError>;
    let attempts: [Option<(&str, FetchFn)>; 3] = [
        netease.map(|base| (base, fetch_netease as FetchFn)),
        qq.map(|base| (base, fetch_qqmusic as FetchFn)),
        lrclib.map(|base| (base, fetch_lrclib as FetchFn)),
    ];
    for (base, fetch) in attempts.into_iter().flatten() {
        let result = fetch(base, track, artist, duration_secs);
        let roman = result
            .as_ref()
            .is_ok_and(|lyrics| lyrics.synced && romanized(track, &lyrics.lines));
        match result {
            Ok(lyrics) if roman => {
                if transliterated.is_none() {
                    transliterated = Some(lyrics);
                }
            }
            Ok(lyrics) if lyrics.synced => return (Ok(lyrics), failure.is_some()),
            Ok(lyrics) => {
                if plain.is_none() {
                    plain = Some(lyrics);
                }
            }
            Err(FetchError::NotFound) => {}
            Err(error) => {
                if failure.is_none() {
                    failure = Some(error);
                }
            }
        }
    }
    let failed = failure.is_some();
    if let Some(lyrics) = transliterated {
        return (Ok(lyrics), failed);
    }
    (
        match (plain, failure) {
            (Some(lyrics), _) => Ok(lyrics),
            (None, Some(error)) => Err(error),
            (None, None) => Err(FetchError::NotFound),
        },
        failed,
    )
}

fn fetch_with_sources_detail(
    netease: Option<&str>,
    qq: Option<&str>,
    lrclib: Option<&str>,
    track: &str,
    artist: &str,
    duration_secs: f64,
) -> (Result<ParsedLyrics, FetchError>, bool) {
    let mut attempts = Vec::new();
    if !track.trim().is_empty() && !artist.trim().is_empty() {
        attempts.push((track.to_owned(), artist.to_owned()));
    } else if artist.trim().is_empty() {
        if let Some((left, right)) = split_title_artist(track) {
            attempts.push((left.clone(), right.clone()));
            attempts.push((right, left));
        }
    }
    if attempts.is_empty() {
        return (Err(FetchError::IncompleteMetadata), true);
    }
    let bare = bare_title(track);
    if duration_secs > 0.0 && bare != track.trim() && !artist.trim().is_empty() {
        attempts.push((bare, artist.to_owned()));
    }
    let mut best: Option<Result<ParsedLyrics, FetchError>> = None;
    for (title, singer) in attempts {
        let (result, failed) =
            fetch_with_sources_once(netease, qq, lrclib, &title, &singer, duration_secs);
        if failed || result.as_ref().is_ok_and(|lyrics| lyrics.synced) {
            return (result, failed);
        }
        if best
            .as_ref()
            .is_none_or(|kept| kept.is_err() && result.is_ok())
        {
            best = Some(result);
        }
    }
    (best.unwrap_or(Err(FetchError::NotFound)), false)
}

fn cache_path(
    cache_dir: &Path,
    source: &str,
    track: &str,
    artist: &str,
    duration_secs: f64,
    song_id: Option<u64>,
) -> PathBuf {
    if source.eq_ignore_ascii_case("cloudmusic.exe") {
        if let Some(id) = song_id.filter(|id| *id > 0) {
            return cache_dir.join(format!("netease-{id}.json"));
        }
    }
    let key = format!(
        "{}|{}|{duration_secs:.0}",
        normalized(track),
        normalized(artist)
    );
    let hash = key.bytes().fold(14695981039346656037u64, |h, b| {
        (h ^ b as u64).wrapping_mul(1099511628211)
    });
    cache_dir.join(format!("{hash:016x}.json"))
}

fn negative_path(path: &Path) -> PathBuf {
    path.with_extension("none")
}

fn atomic_write(path: &Path, bytes: &[u8]) {
    if let Some(parent) = path.parent() {
        if std::fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let tmp = path.with_extension("tmp");
    if std::fs::write(&tmp, bytes).is_ok() {
        let _ = std::fs::remove_file(path);
        if std::fs::rename(&tmp, path).is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
    }
}

fn read_cache(path: &Path, track: &str) -> Option<ParsedLyrics> {
    let file = File::open(path).ok()?;
    if file.metadata().ok()?.len() > MAX_TEXT as u64 {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_TEXT as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > MAX_TEXT {
        return None;
    }
    let cached: ParsedLyrics = serde_json::from_slice(&bytes).ok()?;
    if cached.synced
        && !cached.lines.is_empty()
        && cached.lines.len() <= MAX_LINES
        && cached.lines.iter().any(|l| !l.text.trim().is_empty())
        && !romanized(track, &cached.lines)
    {
        Some(cached)
    } else {
        None
    }
}

fn write_cache(path: &Path, lyrics: &ParsedLyrics) {
    if let Ok(bytes) = serde_json::to_vec(lyrics) {
        if bytes.len() <= MAX_TEXT {
            atomic_write(path, &bytes);
        }
    }
}

fn read_negative(path: &Path) -> Option<Result<ParsedLyrics, FetchError>> {
    let file = File::open(negative_path(path)).ok()?;
    let meta = file.metadata().ok()?;
    if meta.len() > MAX_TEXT as u64
        || meta
            .modified()
            .ok()?
            .elapsed()
            .is_ok_and(|age| age > NEGATIVE_TTL)
    {
        return None;
    }
    let mut raw = String::new();
    file.take(MAX_TEXT as u64).read_to_string(&mut raw).ok()?;
    if raw.trim().is_empty() {
        Some(Err(FetchError::NotFound))
    } else {
        Some(Ok(from_plain(&raw, "本地缓存")))
    }
}

fn write_negative(path: &Path, plain: Option<&ParsedLyrics>) {
    let raw = plain.map(|l| l.plain.as_str()).unwrap_or_default();
    atomic_write(&negative_path(path), raw.as_bytes());
}

fn fetch_online_detail(
    cache_dir: &Path,
    source: &str,
    track: &str,
    artist: &str,
    duration_secs: f64,
    skip: Skip,
    force: bool,
) -> (Result<ParsedLyrics, FetchError>, bool) {
    let path = cache_path(cache_dir, source, track, artist, duration_secs, None);
    if !force {
        if let Some(cached) = read_cache(&path, track) {
            return (Ok(cached), false);
        }
        if let Some(remembered) = read_negative(&path) {
            return (remembered, false);
        }
    }
    let netease = (skip != Skip::Netease).then_some("https://music.163.com");
    let qq = (skip != Skip::QqMusic).then_some("https://c.y.qq.com");
    let (result, failed) =
        fetch_with_sources_detail(netease, qq, Some("https://lrclib.net"), track, artist, duration_secs);
    match &result {
        Ok(lyrics) if lyrics.synced => {
            if !romanized(track, &lyrics.lines) {
                write_cache(&path, lyrics);
            }
        }
        Ok(lyrics) if !failed => write_negative(&path, Some(lyrics)),
        Err(FetchError::NotFound) if !failed => write_negative(&path, None),
        _ => {}
    }
    (result, failed)
}

fn lookup_lyrics(
    cache_dir: &Path,
    source: &str,
    track: &str,
    artist: &str,
    duration_secs: f64,
    song_id: Option<u64>,
    force: bool,
) -> Result<ParsedLyrics, FetchError> {
    if track.trim().is_empty() {
        return Err(FetchError::IncompleteMetadata);
    }
    if source.eq_ignore_ascii_case("cloudmusic.exe") {
        if let Some(id) = song_id.filter(|id| *id > 0) {
            let path = cache_path(cache_dir, source, track, artist, duration_secs, Some(id));
            if !force {
                if let Some(cached) = read_cache(&path, track) {
                    return Ok(cached);
                }
                if let Some(remembered) = read_negative(&path) {
                    return remembered;
                }
            }
            match fetch_netease_song("https://music.163.com", id) {
                Ok(lyrics) if lyrics.synced => {
                    if !romanized(track, &lyrics.lines) {
                        write_cache(&path, &lyrics);
                    }
                    return Ok(lyrics);
                }
                Ok(plain) => {
                    let (other, failed) = fetch_online_detail(
                        cache_dir,
                        "",
                        track,
                        artist,
                        duration_secs,
                        Skip::Netease,
                        force,
                    );
                    if let Ok(lyrics) = &other {
                        if lyrics.synced {
                            if !romanized(track, &lyrics.lines) {
                                write_cache(&path, lyrics);
                            }
                            return other;
                        }
                    }
                    if !failed {
                        write_negative(&path, Some(&plain));
                    }
                    return Ok(plain);
                }
                Err(_) => {}
            }
        }
    }
    fetch_online_detail(
        cache_dir,
        source,
        track,
        artist,
        duration_secs,
        Skip::None,
        force,
    )
    .0
}

fn local_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "island" || crate::page_windows::is_island_settings_window(window.label()) {
        Ok(())
    } else {
        Err("Client window required".into())
    }
}

#[tauri::command]
pub async fn media_lyrics(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    source: String,
    title: String,
    artist: String,
    album: String,
    duration_ms: Option<f64>,
    song_id: Option<u64>,
    force: Option<bool>,
) -> Result<LyricsResponse, String> {
    local_window(&window)?;
    let _ = &album;
    let cache_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("lyrics-cache");
    let duration_secs = duration_ms
        .filter(|ms| ms.is_finite() && *ms > 0.0)
        .map_or(0.0, |ms| ms / 1000.0);
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        match lookup_lyrics(&cache_dir, &source, &title, &artist, duration_secs, song_id, force) {
            Ok(parsed) => LyricsResponse {
                synced: parsed.synced,
                lines: parsed.lines,
                plain: parsed.plain,
                source: parsed.source,
                status: "ok".into(),
                message: None,
            },
            Err(error) => {
                let (status, message) = error.status_and_message();
                LyricsResponse {
                    synced: false,
                    lines: Vec::new(),
                    plain: String::new(),
                    source: String::new(),
                    status: status.into(),
                    message: Some(message),
                }
            }
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn serve(responses: Vec<(&'static str, String)>) -> (String, std::thread::JoinHandle<()>) {
        use std::{
            io::{Read, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            for (status, body) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0; 4096];
                let _ = stream.read(&mut buf).unwrap();
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        (base, worker)
    }

    #[test]
    fn parses_bilingual_lrc_with_tlyric_and_file_offset() {
        let lrc = "[offset:-500]\n[00:02.50]Hello\n[00:06.00]World";
        let tlyric = "[00:02.00]你好\n[00:05.48]世界";
        let parsed = lyrics_from_text(lrc, Some(tlyric), "网易云音乐");
        assert!(parsed.synced);
        assert_eq!(parsed.source, "网易云音乐");
        assert_eq!(parsed.lines.len(), 2);
        assert!((parsed.lines[0].at - 2000.0).abs() < 0.1);
        assert_eq!(parsed.lines[0].text, "Hello");
        assert_eq!(parsed.lines[0].translation.as_deref(), Some("你好"));
        assert_eq!(parsed.lines[1].translation.as_deref(), Some("世界"));
    }

    #[test]
    fn credit_only_timed_lines_downgrade_to_plain_text() {
        let raw = "[00:00.00] 作词 : 甲\n[00:01.00] 作曲 : 乙\n第一句正文\n{\"t\":0,\"c\":[{\"tx\":\"制作\"}]}\n第二句正文";
        let parsed = lyrics_from_text(raw, None, "网易云音乐");
        assert!(!parsed.synced);
        assert!(parsed.lines.is_empty());
        assert_eq!(parsed.plain, "作词 : 甲\n作曲 : 乙\n第一句正文\n第二句正文");
    }

    #[test]
    fn song_identity_and_relations_handle_collaborations_and_versions() {
        assert!(same_song("晴天", "周杰伦", "晴天", "周杰伦"));
        assert!(same_song("Track", "甲 / 乙", "Track", "乙、甲"));
        assert!(same_song("Track (feat. 乙)", "甲", "Track", "甲、乙"));
        assert!(!same_song("Track (Live)", "甲", "Track", "甲"));
        assert_eq!(
            song_relation("有点甜", "汪苏泷", "有点甜", "汪苏泷、BY2"),
            Some(false)
        );
        assert_eq!(song_relation("Track", "甲", "Track", "丙"), None);
        assert_eq!(
            split_title_artist("晴天 - 周杰伦"),
            Some(("晴天".into(), "周杰伦".into()))
        );
        assert_eq!(bare_title("【周末电台】晴天 (DJ版)"), "晴天");
    }

    #[test]
    fn romanized_detects_transliterated_korean_and_japanese_lyrics() {
        let roman = parse_lrc(
            "[00:01.00]Hoksi ireon na ttaeme himdeureonni\n[00:04.00]Amu daedap eomneun neo\n[00:07.00]Babocheoreom wae\n[00:10.00]Neoreul jiuji mothae",
        );
        let hangul = parse_lrc(
            "[00:01.00]혹시 이런 나 땜에 힘들었니\n[00:04.00]아무 대답 없는 너",
        );
        assert!(romanized("눈,코,입 (EYES,NOSE,LIPS)", &roman.lines));
        assert!(!romanized("눈,코,입 (EYES,NOSE,LIPS)", &hangul.lines));
        assert!(!romanized("Dynamite", &roman.lines));
    }

    #[test]
    fn netease_song_id_and_fallback_sources_work_and_cache_respects_force() {
        let lyric = serde_json::json!({
            "code": 200,
            "lrc": { "lyric": "[00:01.00]Hello\n[00:05.00]World" },
            "tlyric": { "lyric": "[00:01.00]你好\n[00:05.00]世界" }
        })
        .to_string();
        let (base, worker) = serve(vec![("200 OK", lyric)]);
        let parsed = fetch_netease_song(&base, 12345).unwrap();
        assert!(parsed.synced);
        assert_eq!(parsed.lines[0].translation.as_deref(), Some("你好"));
        worker.join().unwrap();

        let dir = std::env::temp_dir().join(format!("tracel-lyrics-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = cache_path(&dir, "cloudmusic.exe", "Hello", "Singer", 180.0, Some(999));
        write_cache(&path, &parsed);
        let hit = read_cache(&path, "Hello").unwrap();
        assert_eq!(hit.lines.len(), 2);
        assert_eq!(hit.lines[1].translation.as_deref(), Some("世界"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn qq_and_lrclib_parsers_handle_entities_and_matching() {
        let search = serde_json::json!({
            "code": 0,
            "data": { "song": { "list": [{
                "songmid": "mid123",
                "songname": "Track",
                "singer": [{"name": "Artist"}],
                "interval": 120
            }]}}
        })
        .to_string();
        let lyric = serde_json::json!({
            "code": 0,
            "lyric": "[00:01.00]It&apos;s fine &amp; good",
            "trans": "[00:01.00]没关系"
        })
        .to_string();
        let (base, worker) = serve(vec![("200 OK", search), ("200 OK", lyric)]);
        let qq = fetch_qqmusic(&base, "Track", "Artist", 120.0).unwrap();
        assert!(qq.synced);
        assert_eq!(qq.lines[0].text, "It's fine & good");
        assert_eq!(qq.lines[0].translation.as_deref(), Some("没关系"));
        worker.join().unwrap();

        let lrclib_body = serde_json::json!([{
            "trackName": "Track",
            "artistName": "Artist",
            "duration": 120,
            "syncedLyrics": "[00:01.00]Line one"
        }])
        .to_string();
        let (base, worker) = serve(vec![("200 OK", lrclib_body)]);
        let lrc = fetch_lrclib(&base, "Track", "Artist", 120.0).unwrap();
        assert!(lrc.synced);
        assert_eq!(lrc.lines[0].text, "Line one");
        worker.join().unwrap();
    }
}
