use crate::model::CalendarEvent;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteCalendar {
    pub external_id: String,
    pub name: String,
    pub color: String,
    pub timezone: String,
    pub is_primary: bool,
    pub read_only: bool,
    pub etag: Option<String>,
    pub deleted: bool,
}

#[derive(Clone, Debug, Default)]
pub struct CalendarListDelta {
    pub items: Vec<RemoteCalendar>,
    pub next_sync_token: Option<String>,
    pub is_full_sync: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteEvent {
    pub external_id: String,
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
    pub external_recurring_event_id: Option<String>,
    pub original_start_ms: Option<i64>,
    pub original_start_date: Option<String>,
    pub status: String,
    pub color_override: Option<String>,
    pub updated_at_ms: i64,
}

#[derive(Clone, Debug, Default)]
pub struct EventListDelta {
    pub items: Vec<RemoteEvent>,
    pub next_sync_token: Option<String>,
    pub is_full_sync: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProviderError {
    Unauthorized(String),
    SyncTokenGone,
    PreconditionFailed(String),
    NotFound(String),
    RateLimited {
        retry_after_secs: Option<u64>,
        message: String,
    },
    Transient(String),
    Permanent(String),
}

impl std::fmt::Display for ProviderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unauthorized(m) => write!(f, "Unauthorized: {m}"),
            Self::SyncTokenGone => write!(f, "Sync token expired (410 Gone)"),
            Self::PreconditionFailed(m) => write!(f, "ETag conflict: {m}"),
            Self::NotFound(m) => write!(f, "Not found: {m}"),
            Self::RateLimited { message, .. } => write!(f, "Rate limited: {message}"),
            Self::Transient(m) => write!(f, "Transient sync error: {m}"),
            Self::Permanent(m) => write!(f, "Permanent sync error: {m}"),
        }
    }
}

pub trait CalendarProvider: Send + Sync {
    fn list_calendars(
        &self,
        access_token: &str,
        sync_token: Option<&str>,
    ) -> Result<CalendarListDelta, ProviderError>;

    fn sync_events(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        sync_token: Option<&str>,
    ) -> Result<EventListDelta, ProviderError>;

    fn get_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event_external_id: &str,
    ) -> Result<RemoteEvent, ProviderError>;

    fn create_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event: &CalendarEvent,
        master_external_id: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError>;

    fn update_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event_external_id: &str,
        event: &CalendarEvent,
        if_match_etag: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError>;

    fn move_event(
        &self,
        access_token: &str,
        source_calendar_id: &str,
        destination_calendar_id: &str,
        event: &CalendarEvent,
        if_match_etag: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError>;

    fn delete_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        event_external_id: &str,
        if_match_etag: Option<&str>,
    ) -> Result<(), ProviderError>;
}
