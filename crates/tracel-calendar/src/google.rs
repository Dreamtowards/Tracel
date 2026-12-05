use crate::model::{all_day_approx_bounds_ms, now_ms, CalendarEvent};
use crate::provider::{
    CalendarListDelta, CalendarProvider, EventListDelta, ProviderError, RemoteCalendar, RemoteEvent,
};
use chrono::{DateTime, NaiveDate, Utc};
use reqwest::blocking::{Client, Response};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use url::Url;

const DEFAULT_GOOGLE_API_BASE: &str = "https://www.googleapis.com/calendar/v3";

pub struct GoogleCalendarProvider {
    client: Client,
    base_url: String,
}

impl GoogleCalendarProvider {
    fn get_event_raw(
        &self,
        access_token: &str,
        calendar_id: &str,
        event_id: &str,
    ) -> Result<GoogleEventRaw, ProviderError> {
        let url = self.endpoint(&format!("/calendars/{}/events/{}", encode_seg(calendar_id), encode_seg(event_id)))?;
        let resp = self.client.get(url).bearer_auth(access_token).send().map_err(map_reqwest_err)?;
        parse_json_response(resp)
    }

    pub fn new() -> Result<Self, String> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            client,
            base_url: DEFAULT_GOOGLE_API_BASE.into(),
        })
    }

    pub fn with_base_url(base_url: String) -> Result<Self, String> {
        let mut p = Self::new()?;
        p.base_url = base_url.trim_end_matches('/').into();
        Ok(p)
    }

    fn endpoint(&self, path: &str) -> Result<Url, ProviderError> {
        Url::parse(&format!("{}{}", self.base_url, path))
            .map_err(|e| ProviderError::Permanent(e.to_string()))
    }

    fn resolve_instance_id(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        master_external_id: &str,
        event: &CalendarEvent,
    ) -> Result<String, ProviderError> {
        let candidate = if event.is_all_day {
            event
                .original_start_date
                .as_deref()
                .or(event.start_date.as_deref())
                .map(|d| format!("{master_external_id}_{}", d.replace('-', "")))
        } else {
            let ms = event.original_start_ms.unwrap_or(event.start_ms);
            DateTime::<Utc>::from_timestamp_millis(ms)
                .map(|dt| format!("{master_external_id}_{}", dt.format("%Y%m%dT%H%M%SZ")))
        };

        // Query Google's /instances endpoint if candidate ID is unavailable or for timezone-matched lookup.
        let mut url = self.endpoint(&format!(
            "/calendars/{}/events/{}/instances",
            encode_seg(calendar_external_id),
            encode_seg(master_external_id)
        ))?;
        let target_ms = event.original_start_ms.unwrap_or(event.start_ms);
        if let (Some(min_dt), Some(max_dt)) = (
            DateTime::<Utc>::from_timestamp_millis(target_ms - 86_400_000),
            DateTime::<Utc>::from_timestamp_millis(target_ms + 86_400_000),
        ) {
            url.query_pairs_mut()
                .append_pair("timeMin", &min_dt.to_rfc3339())
                .append_pair("timeMax", &max_dt.to_rfc3339())
                .append_pair("maxResults", "25");
        }
        let resp = self
            .client
            .get(url)
            .bearer_auth(access_token)
            .send()
            .map_err(map_reqwest_err)?;
        if resp.status().is_success() {
            let body: GoogleEventListResponse =
                resp.json().map_err(|e| ProviderError::Transient(e.to_string()))?;
            for item in body.items {
                let parsed = parse_google_event(&item, "UTC");
                if let Ok(re) = parsed {
                    if event.is_all_day {
                        if re.original_start_date == event.original_start_date
                            || re.start_date == event.original_start_date
                        {
                            return Ok(re.external_id);
                        }
                    } else if re.original_start_ms == event.original_start_ms
                        || re.start_ms == target_ms
                    {
                        return Ok(re.external_id);
                    }
                }
            }
        }
        candidate.ok_or_else(|| {
            ProviderError::Permanent("无法定位 Google 重复日程实例 ID".into())
        })
    }
}

impl CalendarProvider for GoogleCalendarProvider {
    fn list_calendars(
        &self,
        access_token: &str,
        sync_token: Option<&str>,
    ) -> Result<CalendarListDelta, ProviderError> {
        let mut items = Vec::new();
        let mut page_token: Option<String> = None;
        let next_sync_token: Option<String>;
        let is_full_sync = sync_token.is_none();

        loop {
            let mut url = self.endpoint("/users/me/calendarList")?;
            {
                let mut q = url.query_pairs_mut();
                q.append_pair("maxResults", "250");
                if let Some(tok) = sync_token {
                    q.append_pair("syncToken", tok);
                    q.append_pair("showDeleted", "true");
                }
                if let Some(ref pt) = page_token {
                    q.append_pair("pageToken", pt);
                }
            }
            let resp = self
                .client
                .get(url)
                .bearer_auth(access_token)
                .send()
                .map_err(map_reqwest_err)?;
            let body: GoogleCalendarListResponse = parse_json_response(resp)?;
            for entry in body.items {
                let role = entry.access_role.as_deref().unwrap_or("reader");
                let read_only = role != "owner" && role != "writer";
                items.push(RemoteCalendar {
                    external_id: entry.id,
                    name: entry
                        .summary_override
                        .or(entry.summary)
                        .unwrap_or_else(|| "Calendar".into()),
                    color: map_google_calendar_color_to_dark(
                        entry.background_color.as_deref().unwrap_or("#5b9bd5"),
                    ),
                    timezone: entry.time_zone.unwrap_or_else(|| "UTC".into()),
                    is_primary: entry.primary.unwrap_or(false),
                    read_only,
                    etag: entry.etag,
                    deleted: entry.deleted.unwrap_or(false),
                });
            }
            if let Some(pt) = body.next_page_token.filter(|s| !s.is_empty()) {
                page_token = Some(pt);
            } else {
                next_sync_token = body.next_sync_token;
                break;
            }
        }

        Ok(CalendarListDelta {
            items,
            next_sync_token,
            is_full_sync,
        })
    }

    fn sync_events(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        sync_token: Option<&str>,
    ) -> Result<EventListDelta, ProviderError> {
        let mut items = Vec::new();
        let mut page_token: Option<String> = None;
        let next_sync_token: Option<String>;
        let is_full_sync = sync_token.is_none();

        loop {
            let mut url = self.endpoint(&format!(
                "/calendars/{}/events",
                encode_seg(calendar_external_id)
            ))?;
            {
                let mut q = url.query_pairs_mut();
                q.append_pair("maxResults", "250");
                q.append_pair("showDeleted", "true");
                if let Some(tok) = sync_token {
                    // Google forbids singleEvents alongside syncToken.
                    q.append_pair("syncToken", tok);
                } else {
                    q.append_pair("singleEvents", "false");
                }
                if let Some(ref pt) = page_token {
                    q.append_pair("pageToken", pt);
                }
            }
            let resp = self
                .client
                .get(url)
                .bearer_auth(access_token)
                .send()
                .map_err(map_reqwest_err)?;
            let body: GoogleEventListResponse = parse_json_response(resp)?;
            let cal_tz = body.time_zone.as_deref().unwrap_or("UTC");
            for raw in body.items {
                match parse_google_event(&raw, cal_tz) {
                    Ok(ev) => items.push(ev),
                    Err(_) => continue,
                }
            }
            if let Some(pt) = body.next_page_token.filter(|s| !s.is_empty()) {
                page_token = Some(pt);
            } else {
                next_sync_token = body.next_sync_token;
                break;
            }
        }

        Ok(EventListDelta {
            items,
            next_sync_token,
            is_full_sync,
        })
    }

    fn get_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event_external_id: &str,
    ) -> Result<RemoteEvent, ProviderError> {
        let raw = self.get_event_raw(access_token, calendar_external_id, event_external_id)?;
        parse_google_event(&raw, "UTC")
    }

    fn create_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event: &CalendarEvent,
        master_external_id: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError> {
        if let Some(master_id) = master_external_id {
            let instance_id =
                self.resolve_instance_id(access_token, calendar_external_id, master_id, event)?;
            return self.update_event(
                access_token,
                calendar_external_id,
                &instance_id,
                event,
                None,
            );
        }

        let url = self.endpoint(&format!(
            "/calendars/{}/events",
            encode_seg(calendar_external_id)
        ))?;
        let body = build_google_event_payload(event)?;
        let resp = self
            .client
            .post(url)
            .bearer_auth(access_token)
            .json(&body)
            .send()
            .map_err(map_reqwest_err)?;
        let raw: GoogleEventRaw = parse_json_response(resp)?;
        parse_google_event(&raw, &event.timezone)
    }

    fn update_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event_external_id: &str,
        event: &CalendarEvent,
        if_match_etag: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError> {
        let url = self.endpoint(&format!(
            "/calendars/{}/events/{}",
            encode_seg(calendar_external_id),
            encode_seg(event_external_id)
        ))?;
        let body = build_google_event_payload(event)?;
        let mut req = self.client.patch(url).bearer_auth(access_token).json(&body);
        if let Some(etag) = if_match_etag.filter(|s| !s.is_empty()) {
            req = req.header("If-Match", etag);
        }
        let resp = req.send().map_err(map_reqwest_err)?;
        let raw: GoogleEventRaw = parse_json_response(resp)?;
        parse_google_event(&raw, &event.timezone)
    }

    fn delete_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event_external_id: &str,
        if_match_etag: Option<&str>,
    ) -> Result<(), ProviderError> {
        let url = self.endpoint(&format!(
            "/calendars/{}/events/{}",
            encode_seg(calendar_external_id),
            encode_seg(event_external_id)
        ))?;
        let mut req = self.client.delete(url).bearer_auth(access_token);
        if let Some(etag) = if_match_etag.filter(|s| !s.is_empty()) {
            req = req.header("If-Match", etag);
        }
        let resp = req.send().map_err(map_reqwest_err)?;
        if resp.status().is_success() {
            return Ok(());
        }
        Err(map_http_error(resp))
    }

    fn move_event(
        &self,
        access_token: &str,
        source_calendar_id: &str,
        destination_calendar_id: &str,
        event: &CalendarEvent,
        if_match_etag: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError> {
        let event_id = event.external_id.as_deref()
            .ok_or_else(|| ProviderError::Permanent("尚未同步的日程无需远程移动".into()))?;
        let source = match self.get_event_raw(access_token, source_calendar_id, event_id) {
            Ok(raw) if raw.status.as_deref() != Some("cancelled") => Some(raw),
            Ok(_) | Err(ProviderError::NotFound(_)) | Err(ProviderError::SyncTokenGone) => None,
            Err(err) => return Err(err),
        };
        let Some(source) = source else {
            // A previous move may have completed before its response was lost.
            let destination = self.get_event_raw(access_token, destination_calendar_id, event_id)
                .map_err(|err| match err {
                    ProviderError::SyncTokenGone => ProviderError::NotFound("目标日程已删除".into()),
                    other => other,
                })?;
            if recovered_move_matches(&destination, event, destination_calendar_id) {
                return parse_google_event(&destination, &event.timezone);
            }
            return Err(ProviderError::Permanent("无法确认日程已移动到目标日历，请同步后检查".into()));
        };
        if source.event_type.as_deref().unwrap_or("default") != "default"
            || source.recurring_event_id.is_some()
            || source.recurrence.as_ref().is_some_and(|r| !r.is_empty())
        {
            return Err(ProviderError::Permanent("目前仅支持移动普通单次 Google 日程".into()));
        }
        if if_match_etag.is_some() && source.etag.as_deref() != if_match_etag {
            return Err(ProviderError::PreconditionFailed("日程已在 Google 修改，请先解决版本冲突".into()));
        }
        let mut url = self.endpoint(&format!("/calendars/{}/events/{}/move", encode_seg(source_calendar_id), encode_seg(event_id)))?;
        url.query_pairs_mut().append_pair("destination", destination_calendar_id).append_pair("sendUpdates", "all");
        let mut req = self.client.post(url).bearer_auth(access_token);
        if let Some(etag) = if_match_etag {
            req = req.header("If-Match", etag);
        }
        let resp = req.send().map_err(map_reqwest_err)?;
        let raw: GoogleEventRaw = parse_json_response(resp)?;
        parse_google_event(&raw, &event.timezone)
    }
}

fn recovered_move_matches(raw: &GoogleEventRaw, event: &CalendarEvent, destination_calendar_id: &str) -> bool {
    raw.status.as_deref() != Some("cancelled")
        && raw.i_cal_u_i_d.is_some()
        && raw.i_cal_u_i_d == event.ical_uid
        && raw.organizer.as_ref().and_then(|o| o.email.as_deref()) == Some(destination_calendar_id)
}

fn encode_seg(seg: &str) -> String {
    url::form_urlencoded::byte_serialize(seg.as_bytes()).collect()
}

fn map_reqwest_err(err: reqwest::Error) -> ProviderError {
    ProviderError::Transient(err.to_string())
}

fn parse_json_response<T: for<'de> Deserialize<'de>>(resp: Response) -> Result<T, ProviderError> {
    if resp.status().is_success() {
        return resp
            .json::<T>()
            .map_err(|e| ProviderError::Transient(format!("Google 响应解析失败: {e}")));
    }
    Err(map_http_error(resp))
}

fn map_http_error(resp: Response) -> ProviderError {
    let status = resp.status().as_u16();
    let retry_after_secs = resp
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok());
    let text = resp.text().unwrap_or_default();
    let message = extract_google_error_message(&text)
        .unwrap_or_else(|| format!("Google Calendar API HTTP {status}"));
    match status {
        401 => ProviderError::Unauthorized(message),
        404 => ProviderError::NotFound(message),
        410 => ProviderError::SyncTokenGone,
        412 => ProviderError::PreconditionFailed(message),
        429 => ProviderError::RateLimited {
            retry_after_secs,
            message,
        },
        500..=599 => ProviderError::Transient(message),
        _ => ProviderError::Permanent(message),
    }
}

fn extract_google_error_message(text: &str) -> Option<String> {
    let val: Value = serde_json::from_str(text).ok()?;
    val["error"]["message"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| val["error_description"].as_str().map(|s| s.to_string()))
}

fn build_google_event_payload(event: &CalendarEvent) -> Result<Value, ProviderError> {
    let mut obj = serde_json::Map::new();
    obj.insert("summary".into(), json!(event.title));
    obj.insert(
        "description".into(),
        event
            .description
            .as_deref()
            .map(|s| json!(s))
            .unwrap_or_else(|| json!("")),
    );
    obj.insert(
        "location".into(),
        event
            .location
            .as_deref()
            .map(|s| json!(s))
            .unwrap_or_else(|| json!("")),
    );
    obj.insert("status".into(), json!(event.status));

    if event.is_all_day {
        if let (Some(sd), Some(ed)) = (&event.start_date, &event.end_date) {
            obj.insert("start".into(), json!({ "date": sd }));
            obj.insert("end".into(), json!({ "date": ed }));
        }
    } else {
        let start_iso = DateTime::<Utc>::from_timestamp_millis(event.start_ms)
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_default();
        let end_iso = DateTime::<Utc>::from_timestamp_millis(event.end_ms)
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_default();
        let tz = if event.timezone.trim().is_empty() {
            "UTC"
        } else {
            event.timezone.as_str()
        };
        obj.insert(
            "start".into(),
            json!({ "dateTime": start_iso, "timeZone": tz }),
        );
        obj.insert(
            "end".into(),
            json!({ "dateTime": end_iso, "timeZone": tz }),
        );
    }

    if event.recurring_event_id.is_none() {
        let mut rec = Vec::new();
        if let Some(ref rrule) = event.rrule {
            let trimmed = rrule.trim();
            if !trimmed.is_empty() {
                if trimmed.starts_with("RRULE:") {
                    rec.push(trimmed.to_string());
                } else {
                    rec.push(format!("RRULE:{trimmed}"));
                }
            }
        }
        if !rec.is_empty() {
            for exdate in &event.exdates {
                if event.is_all_day {
                    let date = NaiveDate::parse_from_str(exdate, "%Y-%m-%d")
                        .map_err(|e| ProviderError::Permanent(format!("Invalid EXDATE: {e}")))?;
                    rec.push(format!("EXDATE;VALUE=DATE:{}", date.format("%Y%m%d")));
                } else {
                    let ms = exdate.parse::<i64>()
                        .map_err(|e| ProviderError::Permanent(format!("Invalid EXDATE: {e}")))?;
                    let date = DateTime::<Utc>::from_timestamp_millis(ms)
                        .ok_or_else(|| ProviderError::Permanent("EXDATE is outside the supported date range".into()))?;
                    rec.push(format!("EXDATE:{}", date.format("%Y%m%dT%H%M%SZ")));
                }
            }
        }
        if !rec.is_empty() {
            obj.insert("recurrence".into(), json!(rec));
        } else if event.external_id.is_some() {
            // Explicitly clear recurrence if removed on an existing master.
            obj.insert("recurrence".into(), json!([]));
        }
    }

    if let Some(ref color_hex) = event.color_override {
        if let Some(color_id) = hex_to_google_event_color_id(color_hex) {
            obj.insert("colorId".into(), json!(color_id));
        }
    } else if event.external_id.is_some() {
        obj.insert("colorId".into(), Value::Null);
    }

    Ok(Value::Object(obj))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleCalendarListResponse {
    #[serde(default)]
    items: Vec<GoogleCalendarEntry>,
    #[serde(default)]
    next_page_token: Option<String>,
    #[serde(default)]
    next_sync_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleCalendarEntry {
    id: String,
    #[serde(default)]
    etag: Option<String>,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    summary_override: Option<String>,
    #[serde(default)]
    background_color: Option<String>,
    #[serde(default)]
    time_zone: Option<String>,
    #[serde(default)]
    primary: Option<bool>,
    #[serde(default)]
    access_role: Option<String>,
    #[serde(default)]
    deleted: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleEventListResponse {
    #[serde(default)]
    items: Vec<GoogleEventRaw>,
    #[serde(default)]
    time_zone: Option<String>,
    #[serde(default)]
    next_page_token: Option<String>,
    #[serde(default)]
    next_sync_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleEventTime {
    #[serde(default)]
    date: Option<String>,
    #[serde(default)]
    date_time: Option<String>,
    #[serde(default)]
    time_zone: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleEventRaw {
    id: String,
    #[serde(default)]
    event_type: Option<String>,
    #[serde(default)]
    organizer: Option<GoogleEventOrganizer>,
    #[serde(default)]
    i_cal_u_i_d: Option<String>,
    #[serde(default)]
    etag: Option<String>,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    location: Option<String>,
    #[serde(default)]
    start: Option<GoogleEventTime>,
    #[serde(default)]
    end: Option<GoogleEventTime>,
    #[serde(default)]
    recurrence: Option<Vec<String>>,
    #[serde(default)]
    recurring_event_id: Option<String>,
    #[serde(default)]
    original_start_time: Option<GoogleEventTime>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    color_id: Option<String>,
    #[serde(default)]
    updated: Option<String>,
}

#[derive(Deserialize)]
struct GoogleEventOrganizer {
    #[serde(default)]
    email: Option<String>,
}

fn parse_google_event(raw: &GoogleEventRaw, fallback_tz: &str) -> Result<RemoteEvent, ProviderError> {
    let status = raw
        .status
        .clone()
        .unwrap_or_else(|| "confirmed".into());
    let (original_start_ms, original_start_date) = match raw.original_start_time.as_ref() {
        Some(ost) => {
            if let Some(ref d) = ost.date {
                (
                    NaiveDate::parse_from_str(d, "%Y-%m-%d")
                        .ok()
                        .and_then(|nd| nd.and_hms_opt(0, 0, 0))
                        .map(|ndt| ndt.and_utc().timestamp_millis()),
                    Some(d.clone()),
                )
            } else if let Some(ref dt) = ost.date_time {
                let ms = DateTime::parse_from_rfc3339(dt)
                    .ok()
                    .map(|d| d.timestamp_millis());
                (ms, None)
            } else {
                (None, None)
            }
        }
        None => (None, None),
    };

    let (is_all_day, start_ms, end_ms, start_date, end_date, timezone) =
        if let (Some(st), Some(en)) = (raw.start.as_ref(), raw.end.as_ref()) {
            if let (Some(sd), Some(ed)) = (st.date.as_ref(), en.date.as_ref()) {
                let (approx_start, approx_end) = all_day_approx_bounds_ms(sd, ed)
                    .map_err(ProviderError::Permanent)?;
                (
                    true,
                    approx_start,
                    approx_end,
                    Some(sd.clone()),
                    Some(ed.clone()),
                    st.time_zone
                        .clone()
                        .unwrap_or_else(|| fallback_tz.to_string()),
                )
            } else if let (Some(sdt), Some(edt)) = (st.date_time.as_ref(), en.date_time.as_ref()) {
                let s_ms = DateTime::parse_from_rfc3339(sdt)
                    .map_err(|e| ProviderError::Permanent(e.to_string()))?
                    .timestamp_millis();
                let e_ms = DateTime::parse_from_rfc3339(edt)
                    .map_err(|e| ProviderError::Permanent(e.to_string()))?
                    .timestamp_millis();
                (
                    false,
                    s_ms,
                    e_ms.max(s_ms + 60_000),
                    None,
                    None,
                    st.time_zone
                        .clone()
                        .or_else(|| en.time_zone.clone())
                        .unwrap_or_else(|| fallback_tz.to_string()),
                )
            } else {
                fallback_cancelled_times(original_start_ms, original_start_date.as_deref(), fallback_tz)
            }
        } else {
            fallback_cancelled_times(original_start_ms, original_start_date.as_deref(), fallback_tz)
        };

    let mut rrule: Option<String> = None;
    let mut exdates: Vec<String> = Vec::new();
    if let Some(lines) = raw.recurrence.as_ref() {
        for line in lines {
            let trimmed = line.trim();
            if let Some(rule) = trimmed.strip_prefix("RRULE:") {
                rrule = Some(rule.to_string());
            } else if let Some(rest) = trimmed.strip_prefix("EXDATE") {
                if let Some((_, values)) = rest.split_once(':') {
                    for val in values.split(',') {
                        if let Some(ex) = parse_exdate_value(val.trim(), is_all_day) {
                            exdates.push(ex);
                        }
                    }
                }
            }
        }
    }

    let updated_at_ms = raw
        .updated
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.timestamp_millis())
        .unwrap_or_else(now_ms);

    Ok(RemoteEvent {
        external_id: raw.id.clone(),
        ical_uid: raw.i_cal_u_i_d.clone(),
        etag: raw.etag.clone(),
        title: raw
            .summary
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "(Untitled)".into()),
        description: raw.description.clone().filter(|s| !s.trim().is_empty()),
        location: raw.location.clone().filter(|s| !s.trim().is_empty()),
        is_all_day,
        start_ms,
        end_ms,
        start_date,
        end_date,
        timezone,
        rrule,
        exdates,
        external_recurring_event_id: raw.recurring_event_id.clone(),
        original_start_ms,
        original_start_date,
        status,
        color_override: raw
            .color_id
            .as_deref()
            .and_then(google_event_color_id_to_hex)
            .map(str::to_string),
        updated_at_ms,
    })
}

fn fallback_cancelled_times(
    original_start_ms: Option<i64>,
    original_start_date: Option<&str>,
    fallback_tz: &str,
) -> (bool, i64, i64, Option<String>, Option<String>, String) {
    if let Some(d) = original_start_date {
        let next_d = NaiveDate::parse_from_str(d, "%Y-%m-%d")
            .map(|nd| (nd + chrono::Duration::days(1)).format("%Y-%m-%d").to_string())
            .unwrap_or_else(|_| d.to_string());
        let (s, e) = all_day_approx_bounds_ms(d, &next_d).unwrap_or((0, 86_400_000));
        return (
            true,
            s,
            e,
            Some(d.to_string()),
            Some(next_d),
            fallback_tz.to_string(),
        );
    }
    let ms = original_start_ms.unwrap_or(0);
    (false, ms, ms + 3_600_000, None, None, fallback_tz.to_string())
}

fn parse_exdate_value(val: &str, is_all_day: bool) -> Option<String> {
    if is_all_day && val.len() == 8 {
        return NaiveDate::parse_from_str(val, "%Y%m%d")
            .ok()
            .map(|d| d.format("%Y-%m-%d").to_string());
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(val, "%Y%m%dT%H%M%SZ") {
        return Some(dt.and_utc().timestamp_millis().to_string());
    }
    if let Ok(d) = NaiveDate::parse_from_str(val, "%Y-%m-%d") {
        return Some(d.format("%Y-%m-%d").to_string());
    }
    None
}

/// Maps Google Calendar API's classic light-mode hex colors to Google Calendar's
/// dark-mode palette. Unknown/custom colors are returned unchanged.
pub(crate) fn map_google_calendar_color_to_dark(hex: &str) -> String {
    let trimmed = hex.trim();
    match trimmed.to_ascii_lowercase().as_str() {
        // 24 Google Calendar list colors (light API -> dark web UI)
        "#ac725e" => "#957367".into(), // Cocoa
        "#d06b64" => "#D6837A".into(), // Flamingo
        "#f83a22" => "#DA5234".into(), // Tomato
        "#fa573c" => "#E3683E".into(), // Tangerine
        "#ff7537" => "#DD7835".into(), // Pumpkin
        "#ffad46" => "#E0963C".into(), // Mango
        "#42d692" => "#429A8E".into(), // Eucalyptus
        "#16a765" => "#55B080".into(), // Sage
        "#7bd148" => "#489160".into(), // Basil
        "#b3dc6c" => "#85AD59".into(), // Pistachio
        "#fbe983" => "#BCC256".into(), // Avocado
        "#fad165" => "#D8BE5E".into(), // Citron
        "#92e1c0" => "#55B080".into(), // Sage
        "#9fe1e7" => "#429A8E".into(), // Eucalyptus
        "#9fc6e7" => "#4B99D2".into(), // Peacock
        "#4986e7" => "#668BE1".into(), // Cobalt
        "#9a9cff" => "#828BC2".into(), // Lavender
        "#b99aff" => "#AE9CCE".into(), // Wisteria
        "#c2c2c2" => "#7C7C7C".into(), // Graphite
        "#cabdbf" => "#A5998C".into(), // Birch
        "#cca6ac" => "#C05476".into(), // Beetroot
        "#f691b2" => "#D85675".into(), // Cherry blossom
        "#cd74e6" => "#A479B1".into(), // Amethyst
        "#a47ae2" => "#A75ABA".into(), // Grape
        // 11 Google Calendar event colors (light API -> dark web UI)
        "#a4bdfc" => "#828BC2".into(), // Lavender
        "#7ae7bf" => "#55B080".into(), // Sage
        "#dbadff" => "#A75ABA".into(), // Grape
        "#ff887c" => "#D6837A".into(), // Flamingo
        "#fbd75b" => "#E7BA51".into(), // Banana
        "#ffb878" => "#E3683E".into(), // Tangerine
        "#46d6db" => "#4B99D2".into(), // Peacock
        "#e1e1e1" => "#7C7C7C".into(), // Graphite
        "#5484ed" => "#6E72C3".into(), // Blueberry
        "#51b749" => "#489160".into(), // Basil
        "#dc2127" => "#DA5234".into(), // Tomato
        _ => trimmed.to_string(),
    }
}

fn google_event_color_id_to_hex(color_id: &str) -> Option<&'static str> {
    match color_id.trim() {
        "1" => Some("#828BC2"),  // Lavender
        "2" => Some("#55B080"),  // Sage
        "3" => Some("#A75ABA"),  // Grape
        "4" => Some("#D6837A"),  // Flamingo
        "5" => Some("#E7BA51"),  // Banana
        "6" => Some("#E3683E"),  // Tangerine
        "7" => Some("#4B99D2"),  // Peacock
        "8" => Some("#7C7C7C"),  // Graphite
        "9" => Some("#6E72C3"),  // Blueberry
        "10" => Some("#489160"), // Basil
        "11" => Some("#DA5234"), // Tomato
        _ => None,
    }
}

fn hex_to_google_event_color_id(hex: &str) -> Option<&'static str> {
    match hex.trim().to_ascii_lowercase().as_str() {
        "#828bc2" | "#a4bdfc" | "#9a9cff" => Some("1"),
        "#55b080" | "#7ae7bf" | "#16a765" => Some("2"),
        "#a75aba" | "#dbadff" | "#a47ae2" => Some("3"),
        "#d6837a" | "#ff887c" | "#d06b64" => Some("4"),
        "#e7ba51" | "#fbd75b" => Some("5"),
        "#e3683e" | "#ffb878" | "#fa573c" => Some("6"),
        "#4b99d2" | "#46d6db" | "#9fc6e7" => Some("7"),
        "#7c7c7c" | "#e1e1e1" | "#c2c2c2" => Some("8"),
        "#6e72c3" | "#5484ed" => Some("9"),
        "#489160" | "#51b749" | "#7bd148" => Some("10"),
        "#da5234" | "#dc2127" | "#f83a22" => Some("11"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_google_event_payload, parse_google_event, GoogleEventRaw,
        google_event_color_id_to_hex, hex_to_google_event_color_id,
        map_google_calendar_color_to_dark,
    };
    use crate::model::CalendarEvent;
    use serde_json::json;

    #[test]
    fn editing_a_series_round_trips_excluded_dates() {
        for (start, end, exclusions) in [
            (json!({"dateTime":"2026-08-01T12:00:00+08:00","timeZone":"Asia/Shanghai"}),
             json!({"dateTime":"2026-08-01T12:30:00+08:00"}),
             vec!["EXDATE:20260802T040000Z,20260803T040000Z"]),
            (json!({"date":"2026-08-01"}), json!({"date":"2026-08-02"}),
             vec!["EXDATE;VALUE=DATE:20260802,20260803"]),
        ] {
            let mut recurrence = vec!["RRULE:FREQ=DAILY;COUNT=10"];
            recurrence.extend(exclusions);
            let raw: GoogleEventRaw = serde_json::from_value(json!({
                "id":"series", "summary":"Eat", "start":start, "end":end, "recurrence":recurrence,
            })).unwrap();
            let remote = parse_google_event(&raw, "Asia/Shanghai").unwrap();
            let event = CalendarEvent {
                id: "local-series".into(), calendar_id: "calendar".into(), provider: "google".into(),
                external_id: Some(remote.external_id.clone()), ical_uid: None, etag: None,
                title: "Renamed".into(), description: None, location: None,
                is_all_day: remote.is_all_day, start_ms: remote.start_ms, end_ms: remote.end_ms,
                start_date: remote.start_date.clone(), end_date: remote.end_date.clone(), timezone: remote.timezone.clone(),
                rrule: remote.rrule.clone(), exdates: remote.exdates.clone(), recurring_event_id: None,
                original_start_ms: None, original_start_date: None, status: "confirmed".into(), color_override: None,
                sync_status: "synced".into(), deleted: false, remote_snapshot: None, updated_at_ms: 0,
            };
            let mut payload = build_google_event_payload(&event).unwrap();
            payload["id"] = json!("series");
            let returned: GoogleEventRaw = serde_json::from_value(payload).unwrap();
            let round_trip = parse_google_event(&returned, "Asia/Shanghai").unwrap();
            assert_eq!(round_trip.rrule, remote.rrule);
            assert_eq!(round_trip.exdates, remote.exdates);
            assert_eq!(round_trip.title, "Renamed");
        }
    }


    fn move_fixture() -> CalendarEvent {
        serde_json::from_value(json!({
            "id":"local-event", "calendarId":"destination", "provider":"google", "externalId":"move-me",
            "icalUid":"move-me@google.com", "etag":"etag-1", "title":"Edited locally", "isAllDay":false,
            "startMs":1800000000000i64, "endMs":1800003600000i64, "timezone":"UTC", "exdates":[],
            "status":"confirmed", "syncStatus":"pending", "deleted":false, "updatedAtMs":1800000000000i64,
        })).unwrap()
    }

    fn move_raw(organizer: &str, etag: &str) -> serde_json::Value {
        json!({
            "id":"move-me", "iCalUID":"move-me@google.com", "etag":etag, "summary":"Remote title",
            "status":"confirmed", "eventType":"default", "organizer":{"email":organizer},
            "start":{"dateTime":"2027-01-15T08:00:00Z","timeZone":"UTC"},
            "end":{"dateTime":"2027-01-15T09:00:00Z"},
        })
    }

    fn move_http_server(responses: Vec<(u16, serde_json::Value)>) -> (super::GoogleCalendarProvider, std::thread::JoinHandle<Vec<String>>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let provider = super::GoogleCalendarProvider::with_base_url(format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let server = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for (status, body) in responses {
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
                let mut socket = loop {
                    match listener.accept() {
                        Ok((socket, _)) => break socket,
                        Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                            assert!(std::time::Instant::now() < deadline, "Expected HTTP request did not arrive");
                            std::thread::sleep(std::time::Duration::from_millis(5));
                        }
                        Err(err) => panic!("{err}"),
                    }
                };
                socket.set_read_timeout(Some(std::time::Duration::from_secs(2))).unwrap();
                let mut request = Vec::new();
                while !request.windows(4).any(|v| v == b"\r\n\r\n") {
                    let mut chunk = [0u8; 1024];
                    let n = socket.read(&mut chunk).unwrap();
                    assert!(n > 0);
                    request.extend_from_slice(&chunk[..n]);
                }
                requests.push(String::from_utf8(request).unwrap());
                let body = body.to_string();
                write!(socket, "HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            requests
        });
        (provider, server)
    }

    #[test]
    fn google_move_uses_source_move_endpoint_with_no_event_body() {
        use crate::provider::CalendarProvider;
        let (provider, server) = move_http_server(vec![(200, move_raw("source", "etag-1")), (200, move_raw("destination", "etag-moved"))]);
        let moved = provider.move_event("token", "source", "destination", &move_fixture(), Some("etag-1")).unwrap();
        assert_eq!(moved.external_id, "move-me");
        let requests = server.join().unwrap();
        assert!(requests[0].starts_with("GET /calendars/source/events/move-me "));
        assert!(requests[1].starts_with("POST /calendars/source/events/move-me/move?destination=destination&sendUpdates=all "));
        assert!(requests[1].to_lowercase().contains("if-match: etag-1"));
        assert!(requests[1].split("\r\n\r\n").nth(1).unwrap().is_empty());
    }

    #[test]
    fn lost_move_response_is_recovered_from_matching_destination_without_another_post() {
        use crate::provider::CalendarProvider;
        for status in [404, 410] {
            let (provider, server) = move_http_server(vec![(status, json!({"error":{"message":"Not found"}})), (200, move_raw("destination", "etag-moved"))]);
            let moved = provider.move_event("token", "source", "destination", &move_fixture(), Some("etag-1")).unwrap();
            assert_eq!(moved.etag.as_deref(), Some("etag-moved"));
            let requests = server.join().unwrap();
            assert!(requests.iter().all(|r| r.starts_with("GET ")));
            assert!(requests[1].starts_with("GET /calendars/destination/events/move-me "));
        }
    }

    #[test]
    fn move_preflight_rejects_special_events_recurring_events_and_stale_versions() {
        use crate::provider::{CalendarProvider, ProviderError};
        for field in ["eventType", "recurrence", "etag"] {
            let mut raw = move_raw("source", "etag-1");
            raw[field] = match field { "eventType" => json!("focusTime"), "recurrence" => json!(["RRULE:FREQ=DAILY"]), _ => json!("etag-2") };
            let (provider, server) = move_http_server(vec![(200, raw)]);
            let error = provider.move_event("token", "source", "destination", &move_fixture(), Some("etag-1")).unwrap_err();
            assert!(matches!(error, ProviderError::Permanent(_) | ProviderError::PreconditionFailed(_)));
            assert_eq!(server.join().unwrap().len(), 1);
        }
        let mut other = move_raw("destination", "etag-other");
        other["iCalUID"] = json!("unrelated@google.com");
        let raw: super::GoogleEventRaw = serde_json::from_value(other).unwrap();
        assert!(!super::recovered_move_matches(&raw, &move_fixture(), "destination"));
    }

    #[test]
    fn maps_google_light_calendar_colors_to_dark_palette() {
        assert_eq!(map_google_calendar_color_to_dark("#b99aff"), "#AE9CCE");
        assert_eq!(map_google_calendar_color_to_dark("#B99AFF"), "#AE9CCE");
        assert_eq!(map_google_calendar_color_to_dark("#123456"), "#123456");
    }

    #[test]
    fn round_trips_google_event_color_ids() {
        for id in 1..=11 {
            let s = id.to_string();
            let hex = google_event_color_id_to_hex(&s).unwrap();
            assert_eq!(hex_to_google_event_color_id(hex), Some(s.as_str()));
        }
        assert_eq!(google_event_color_id_to_hex("99"), None);
    }
}
