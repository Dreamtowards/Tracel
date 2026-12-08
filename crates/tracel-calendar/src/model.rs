use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

pub const PROVIDER_LOCAL: &str = "local";
pub const PROVIDER_GOOGLE: &str = "google";

pub const LOCAL_ACCOUNT_ID: &str = "local";
pub const DEFAULT_LOCAL_CALENDAR_ID: &str = "local-default";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarAccount {
    pub id: String,
    pub provider: String,
    pub email: Option<String>,
    pub display_name: String,
    pub status: String,
    pub last_error: Option<String>,
    pub last_synced_at_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSource {
    pub id: String,
    pub account_id: String,
    pub provider: String,
    pub external_id: String,
    pub name: String,
    pub color: String,
    pub timezone: String,
    pub is_primary: bool,
    pub read_only: bool,
    pub visible: bool,
    pub sort_order: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub calendar_id: String,
    pub provider: String,
    pub external_id: Option<String>,
    pub ical_uid: Option<String>,
    pub etag: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub is_all_day: bool,
    pub start_ms: i64,
    pub end_ms: i64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub timezone: String,
    pub rrule: Option<String>,
    pub exdates: Vec<String>,
    pub recurring_event_id: Option<String>,
    pub original_start_ms: Option<i64>,
    pub original_start_date: Option<String>,
    pub status: String,
    pub color_override: Option<String>,
    pub sync_status: String,
    pub deleted: bool,
    pub remote_snapshot: Option<Box<CalendarEvent>>,
    pub updated_at_ms: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventDraft {
    pub calendar_id: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub is_all_day: bool,
    pub start_ms: i64,
    pub end_ms: i64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub timezone: String,
    pub rrule: Option<String>,
    pub color_override: Option<String>,
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventPatch {
    pub calendar_id: Option<String>,
    pub title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub description: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub location: Option<Option<String>>,
    pub is_all_day: Option<bool>,
    pub start_ms: Option<i64>,
    pub end_ms: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub start_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub end_date: Option<Option<String>>,
    pub timezone: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub rrule: Option<Option<String>>,
    pub exdates: Option<Vec<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub color_override: Option<Option<String>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EditScope {
    This,
    Following,
    All,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDraft {
    pub name: String,
    pub color: String,
    pub timezone: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarPatch {
    pub name: Option<String>,
    pub color: Option<String>,
    pub visible: Option<bool>,
    pub timezone: Option<String>,
    pub sort_order: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictResolution {
    KeepLocal,
    KeepRemote,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSummary {
    pub pending_outbox_count: usize,
    pub conflict_count: usize,
    pub syncing: bool,
    pub last_error: Option<String>,
    pub last_synced_at_ms: Option<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub accounts: Vec<CalendarAccount>,
    pub calendars: Vec<CalendarSource>,
    pub sync: SyncSummary,
    pub oauth_configured: bool,
    pub oauth_client_id_hint: Option<String>,
    pub oauth_source: Option<String>,
    pub oauth_has_custom_config: bool,
    pub sync_upload_delay_seconds: u32,
}

pub const DEFAULT_SYNC_UPLOAD_DELAY_SECONDS: u32 = 10;

/// Computes padded UTC millisecond bounds [start_ms, end_ms) for an all-day date span
/// (`YYYY-MM-DD` inclusive start, exclusive end) so SQLite range queries cover every
/// possible local timezone offset (-14h to +14h).
pub fn all_day_approx_bounds_ms(start_date: &str, end_date: &str) -> Result<(i64, i64), String> {
    let start = NaiveDate::parse_from_str(start_date, "%Y-%m-%d")
        .map_err(|_| format!("Invalid start date: {start_date}"))?;
    let end = NaiveDate::parse_from_str(end_date, "%Y-%m-%d")
        .map_err(|_| format!("Invalid end date: {end_date}"))?;
    if end <= start {
        return Err("All-day event endDate must be after startDate".into());
    }
    let start_utc = start
        .and_hms_opt(0, 0, 0)
        .ok_or("Invalid start midnight")?
        .and_utc()
        .timestamp_millis();
    let end_utc = end
        .and_hms_opt(0, 0, 0)
        .ok_or("Invalid end midnight")?
        .and_utc()
        .timestamp_millis();
    let pad = 14 * 3_600 * 1_000;
    Ok((start_utc - pad, end_utc + pad))
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

#[cfg(test)]
mod tests {
    use super::EventPatch;

    #[test]
    fn event_patch_distinguishes_omitted_from_explicit_null() {
        let omitted: EventPatch = serde_json::from_str(r#"{}"#).unwrap();
        assert_eq!(omitted.color_override, None);

        let cleared: EventPatch = serde_json::from_str(r#"{"colorOverride": null}"#).unwrap();
        assert_eq!(cleared.color_override, Some(None));

        let set: EventPatch = serde_json::from_str(r##"{"colorOverride": "#C05476"}"##).unwrap();
        assert_eq!(set.color_override, Some(Some("#C05476".to_string())));
    }
}
