use crate::model::{
    all_day_approx_bounds_ms, now_ms, BootstrapPayload, CalendarAccount, CalendarDraft,
    CalendarEvent, CalendarPatch, CalendarSource, ConflictResolution, EditScope, EventDraft,
    EventPatch, SyncSummary, DEFAULT_LOCAL_CALENDAR_ID, DEFAULT_SYNC_UPLOAD_DELAY_SECONDS,
    LOCAL_ACCOUNT_ID, PROVIDER_GOOGLE, PROVIDER_LOCAL,
};
use crate::provider::{CalendarListDelta, EventListDelta, RemoteEvent};
use crate::secrets::{
    protect_json, unprotect_json, GoogleOAuthClientConfig, OAuthTokens,
};
use chrono::{DateTime, NaiveDate, NaiveDateTime, TimeZone, Utc};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use std::path::Path;
use uuid::Uuid;

const GOOGLE_CLIENT_CONFIG_SECRET_KEY: &str = "google_oauth_client";
const SYNC_PREFERENCES_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS calendar_sync_preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    upload_delay_seconds INTEGER NOT NULL CHECK (upload_delay_seconds BETWEEN 0 AND 60)
);";

#[derive(Clone, Debug)]
pub struct OutboxItem {
    pub id: i64,
    pub account_id: String,
    pub calendar_id: String,
    pub event_id: String,
    pub op: String,
    pub base_etag: Option<String>,
    pub attempts: i64,
}

#[derive(Clone, Debug)]
pub struct AccountSyncRow {
    pub account: CalendarAccount,
    pub calendar_list_sync_token: Option<String>,
}

#[derive(Clone, Debug)]
pub struct CalendarSyncRow {
    pub calendar: CalendarSource,
    pub sync_token: Option<String>,
}

pub struct Store(Connection);

impl Store {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut db = Connection::open(path).map_err(|e| e.to_string())?;
        db.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| e.to_string())?;
        db.pragma_update(None, "synchronous", "FULL")
            .map_err(|e| e.to_string())?;
        db.pragma_update(None, "foreign_keys", "ON")
            .map_err(|e| e.to_string())?;

        let version: u32 = db
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if version > 1 {
            return Err("Calendar database was created by a newer Tracel version".into());
        }
        if version == 1 {
            db.execute_batch(SYNC_PREFERENCES_SCHEMA)
                .map_err(|e| e.to_string())?;
            return Ok(Self(db));
        }

        db.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| e.to_string())?;

        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let current_version: u32 = tx
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if current_version == 1 {
            tx.execute_batch(SYNC_PREFERENCES_SCHEMA)
                .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(Self(db));
        }
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS calendar_accounts (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                email TEXT,
                display_name TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'connected',
                last_error TEXT,
                calendar_list_sync_token TEXT,
                last_synced_at_ms INTEGER,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS calendar_secrets (
                key TEXT PRIMARY KEY,
                ciphertext BLOB NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS calendars (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES calendar_accounts(id) ON DELETE CASCADE,
                provider TEXT NOT NULL,
                external_id TEXT NOT NULL,
                name TEXT NOT NULL,
                color TEXT NOT NULL,
                timezone TEXT NOT NULL,
                is_primary INTEGER NOT NULL DEFAULT 0,
                read_only INTEGER NOT NULL DEFAULT 0,
                visible INTEGER NOT NULL DEFAULT 1,
                sync_token TEXT,
                etag TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0,
                provider_meta_json TEXT,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                UNIQUE(account_id, external_id)
            );
            CREATE TABLE IF NOT EXISTS calendar_events (
                id TEXT PRIMARY KEY,
                calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
                provider TEXT NOT NULL,
                external_id TEXT,
                ical_uid TEXT,
                etag TEXT,
                title TEXT NOT NULL,
                description TEXT,
                location TEXT,
                is_all_day INTEGER NOT NULL DEFAULT 0,
                start_ms INTEGER NOT NULL,
                end_ms INTEGER NOT NULL,
                start_date TEXT,
                end_date TEXT,
                timezone TEXT NOT NULL,
                rrule TEXT,
                exdates_json TEXT NOT NULL DEFAULT '[]',
                recurrence_until_ms INTEGER,
                recurring_event_id TEXT,
                external_recurring_event_id TEXT,
                original_start_ms INTEGER,
                original_start_date TEXT,
                status TEXT NOT NULL DEFAULT 'confirmed',
                color_override TEXT,
                sync_status TEXT NOT NULL DEFAULT 'local',
                deleted INTEGER NOT NULL DEFAULT 0,
                remote_snapshot_json TEXT,
                provider_meta_json TEXT,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_events_range
                ON calendar_events(calendar_id, deleted, start_ms, end_ms);
            CREATE INDEX IF NOT EXISTS idx_events_external
                ON calendar_events(calendar_id, external_id);
            CREATE INDEX IF NOT EXISTS idx_events_recurring
                ON calendar_events(recurring_event_id);
            CREATE INDEX IF NOT EXISTS idx_events_rrule
                ON calendar_events(calendar_id, start_ms) WHERE rrule IS NOT NULL;
            CREATE TABLE IF NOT EXISTS calendar_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL REFERENCES calendar_accounts(id) ON DELETE CASCADE,
                calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
                event_id TEXT NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
                op TEXT NOT NULL,
                base_etag TEXT,
                payload_json TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                attempts INTEGER NOT NULL DEFAULT 0,
                next_retry_at_ms INTEGER NOT NULL DEFAULT 0,
                last_error TEXT,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_outbox_pending
                ON calendar_outbox(status, next_retry_at_ms, id);
            CREATE INDEX IF NOT EXISTS idx_outbox_event
                ON calendar_outbox(event_id);
            PRAGMA user_version = 1;",
        )
        .map_err(|e| e.to_string())?;

        let now = now_ms();
        tx.execute(
            "INSERT OR IGNORE INTO calendar_accounts(
                id, provider, email, display_name, status, created_at_ms, updated_at_ms
             ) VALUES (?1, ?2, NULL, ?3, 'local', ?4, ?4)",
            params![LOCAL_ACCOUNT_ID, PROVIDER_LOCAL, "Local", now],
        )
        .map_err(|e| e.to_string())?;

        let local_cal_count: i64 = tx
            .query_row(
                "SELECT count(*) FROM calendars WHERE provider = ?1",
                [PROVIDER_LOCAL],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if local_cal_count == 0 {
            tx.execute(
                "INSERT INTO calendars(
                    id, account_id, provider, external_id, name, color, timezone,
                    is_primary, read_only, visible, sort_order, created_at_ms, updated_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, 0, 1, 0, ?8, ?8)",
                params![
                    DEFAULT_LOCAL_CALENDAR_ID,
                    LOCAL_ACCOUNT_ID,
                    PROVIDER_LOCAL,
                    DEFAULT_LOCAL_CALENDAR_ID,
                    "Local",
                    "#5b9bd5",
                    "UTC",
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.execute_batch(SYNC_PREFERENCES_SCHEMA)
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Self(db))
    }

    pub fn bootstrap(&self, syncing: bool, last_error: Option<String>) -> Result<BootstrapPayload, String> {
        let accounts = self.list_accounts()?;
        let calendars = self.list_calendars()?;
        let mut sync = self.sync_summary(syncing)?;
        if sync.last_error.is_none() {
            sync.last_error = last_error;
        }
        let oauth_has_custom_config = self.load_google_oauth_client_config()?.is_some();
        let resolved = self.effective_google_oauth_client_with_source()?;
        let oauth_configured = resolved.is_some();
        let oauth_client_id_hint = resolved
            .as_ref()
            .map(|(c, _)| mask_client_id(&c.client_id));
        let oauth_source = resolved.map(|(_, src)| src.to_string());
        Ok(BootstrapPayload {
            accounts,
            calendars,
            sync,
            oauth_configured,
            oauth_client_id_hint,
            oauth_source,
            oauth_has_custom_config,
            sync_upload_delay_seconds: self.sync_upload_delay_seconds()?,
        })
    }

    pub fn sync_upload_delay_seconds(&self) -> Result<u32, String> {
        self.0
            .query_row(
                "SELECT upload_delay_seconds FROM calendar_sync_preferences WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map(|value| value.unwrap_or(DEFAULT_SYNC_UPLOAD_DELAY_SECONDS))
            .map_err(|e| e.to_string())
    }

    pub fn set_sync_upload_delay_seconds(&self, seconds: u32) -> Result<(), String> {
        if seconds > 60 {
            return Err("Calendar sync delay must be between 0 and 60 seconds".into());
        }
        self.0
            .execute(
                "INSERT INTO calendar_sync_preferences(id, upload_delay_seconds) VALUES (1, ?1)
                 ON CONFLICT(id) DO UPDATE SET upload_delay_seconds = excluded.upload_delay_seconds",
                [seconds],
            )
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    pub fn list_accounts(&self) -> Result<Vec<CalendarAccount>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, provider, email, display_name, status, last_error, last_synced_at_ms
                 FROM calendar_accounts
                 ORDER BY CASE WHEN provider = 'local' THEN 0 ELSE 1 END, created_at_ms ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(CalendarAccount {
                    id: row.get(0)?,
                    provider: row.get(1)?,
                    email: row.get(2)?,
                    display_name: row.get(3)?,
                    status: row.get(4)?,
                    last_error: row.get(5)?,
                    last_synced_at_ms: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn list_account_sync_rows(&self, provider: &str) -> Result<Vec<AccountSyncRow>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, provider, email, display_name, status, last_error, last_synced_at_ms, calendar_list_sync_token
                 FROM calendar_accounts WHERE provider = ?1 ORDER BY created_at_ms ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([provider], |row| {
                Ok(AccountSyncRow {
                    account: CalendarAccount {
                        id: row.get(0)?,
                        provider: row.get(1)?,
                        email: row.get(2)?,
                        display_name: row.get(3)?,
                        status: row.get(4)?,
                        last_error: row.get(5)?,
                        last_synced_at_ms: row.get(6)?,
                    },
                    calendar_list_sync_token: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_account_sync_row(&self, account_id: &str) -> Result<Option<AccountSyncRow>, String> {
        self.0
            .query_row(
                "SELECT id, provider, email, display_name, status, last_error, last_synced_at_ms, calendar_list_sync_token
                 FROM calendar_accounts WHERE id = ?1",
                [account_id],
                |row| {
                    Ok(AccountSyncRow {
                        account: CalendarAccount {
                            id: row.get(0)?,
                            provider: row.get(1)?,
                            email: row.get(2)?,
                            display_name: row.get(3)?,
                            status: row.get(4)?,
                            last_error: row.get(5)?,
                            last_synced_at_ms: row.get(6)?,
                        },
                        calendar_list_sync_token: row.get(7)?,
                    })
                },
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn upsert_google_account(
        &self,
        email: &str,
        display_name: &str,
        tokens: &OAuthTokens,
    ) -> Result<CalendarAccount, String> {
        let now = now_ms();
        let existing_id: Option<String> = self
            .0
            .query_row(
                "SELECT id FROM calendar_accounts WHERE provider = ?1 AND lower(email) = lower(?2)",
                params![PROVIDER_GOOGLE, email],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let account_id = existing_id.unwrap_or_else(|| format!("google:{}", Uuid::new_v4()));
        self.0
            .execute(
                "INSERT INTO calendar_accounts(
                    id, provider, email, display_name, status, last_error, created_at_ms, updated_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, 'connected', NULL, ?5, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    email = excluded.email,
                    display_name = excluded.display_name,
                    status = 'connected',
                    last_error = NULL,
                    updated_at_ms = excluded.updated_at_ms",
                params![account_id, PROVIDER_GOOGLE, email, display_name, now],
            )
            .map_err(|e| e.to_string())?;
        self.save_account_tokens(&account_id, tokens)?;
        Ok(CalendarAccount {
            id: account_id,
            provider: PROVIDER_GOOGLE.into(),
            email: Some(email.into()),
            display_name: display_name.into(),
            status: "connected".into(),
            last_error: None,
            last_synced_at_ms: None,
        })
    }

    pub fn update_account_sync_state(
        &self,
        account_id: &str,
        status: &str,
        last_error: Option<&str>,
        calendar_list_sync_token: Option<Option<&str>>,
        last_synced_at_ms: Option<i64>,
    ) -> Result<(), String> {
        let now = now_ms();
        match calendar_list_sync_token {
            Some(token) => self.0.execute(
                "UPDATE calendar_accounts
                 SET status = ?2, last_error = ?3, calendar_list_sync_token = ?4,
                     last_synced_at_ms = COALESCE(?5, last_synced_at_ms), updated_at_ms = ?6
                 WHERE id = ?1",
                params![account_id, status, last_error, token, last_synced_at_ms, now],
            ),
            None => self.0.execute(
                "UPDATE calendar_accounts
                 SET status = ?2, last_error = ?3,
                     last_synced_at_ms = COALESCE(?4, last_synced_at_ms), updated_at_ms = ?5
                 WHERE id = ?1",
                params![account_id, status, last_error, last_synced_at_ms, now],
            ),
        }
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn disconnect_account(&mut self, account_id: &str) -> Result<(), String> {
        if account_id == LOCAL_ACCOUNT_ID {
            return Err("Cannot disconnect the local account".into());
        }
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM calendar_accounts WHERE id = ?1", [account_id])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM calendar_secrets WHERE key = ?1",
            [token_secret_key(account_id)],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn save_google_oauth_client_config(
        &self,
        config: &GoogleOAuthClientConfig,
    ) -> Result<(), String> {
        let client_id = config.client_id.trim().to_string();
        if client_id.is_empty() {
            return Err("Google OAuth Client ID 不能为空".into());
        }
        let normalized = GoogleOAuthClientConfig {
            client_id,
            client_secret: config.client_secret.trim().to_string(),
        };
        self.save_secret(GOOGLE_CLIENT_CONFIG_SECRET_KEY, &normalized)
    }

    pub fn load_google_oauth_client_config(&self) -> Result<Option<GoogleOAuthClientConfig>, String> {
        self.load_secret(GOOGLE_CLIENT_CONFIG_SECRET_KEY)
    }

    pub fn clear_google_oauth_client_config(&self) -> Result<(), String> {
        self.0
            .execute(
                "DELETE FROM calendar_secrets WHERE key = ?1",
                [GOOGLE_CLIENT_CONFIG_SECRET_KEY],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn effective_google_oauth_client_with_source(
        &self,
    ) -> Result<Option<(GoogleOAuthClientConfig, &'static str)>, String> {
        let saved = self.load_google_oauth_client_config()?;
        let runtime_id = std::env::var("TRACEL_GOOGLE_CLIENT_ID").ok();
        let runtime_secret = std::env::var("TRACEL_GOOGLE_CLIENT_SECRET").ok();
        Ok(resolve_google_oauth_client(
            saved,
            runtime_id,
            runtime_secret,
            option_env!("TRACEL_GOOGLE_CLIENT_ID"),
            option_env!("TRACEL_GOOGLE_CLIENT_SECRET"),
        ))
    }

    pub fn effective_google_oauth_client(&self) -> Result<Option<GoogleOAuthClientConfig>, String> {
        Ok(self
            .effective_google_oauth_client_with_source()?
            .map(|(cfg, _)| cfg))
    }

    pub fn save_account_tokens(&self, account_id: &str, tokens: &OAuthTokens) -> Result<(), String> {
        self.save_secret(&token_secret_key(account_id), tokens)
    }

    pub fn load_account_tokens(&self, account_id: &str) -> Result<Option<OAuthTokens>, String> {
        self.load_secret(&token_secret_key(account_id))
    }

    fn save_secret<T: serde::Serialize>(&self, key: &str, value: &T) -> Result<(), String> {
        let ciphertext = protect_json(value)?;
        let now = now_ms();
        self.0
            .execute(
                "INSERT INTO calendar_secrets(key, ciphertext, updated_at_ms)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET
                    ciphertext = excluded.ciphertext,
                    updated_at_ms = excluded.updated_at_ms",
                params![key, ciphertext, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    fn load_secret<T: for<'de> serde::Deserialize<'de>>(
        &self,
        key: &str,
    ) -> Result<Option<T>, String> {
        let blob: Option<Vec<u8>> = self
            .0
            .query_row(
                "SELECT ciphertext FROM calendar_secrets WHERE key = ?1",
                [key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        blob.map(|bytes| unprotect_json(&bytes)).transpose()
    }

    pub fn list_calendars(&self) -> Result<Vec<CalendarSource>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, account_id, provider, external_id, name, color, timezone,
                        is_primary, read_only, visible, sort_order
                 FROM calendars
                 ORDER BY CASE WHEN provider = 'local' THEN 0 ELSE 1 END, sort_order ASC, is_primary DESC, name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_calendar_row)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn list_account_calendars_for_sync(
        &self,
        account_id: &str,
    ) -> Result<Vec<CalendarSyncRow>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, account_id, provider, external_id, name, color, timezone,
                        is_primary, read_only, visible, sort_order, sync_token
                 FROM calendars WHERE account_id = ?1 ORDER BY is_primary DESC, sort_order ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([account_id], |row| {
                Ok(CalendarSyncRow {
                    calendar: map_calendar_row(row)?,
                    sync_token: row.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_calendar(&self, id: &str) -> Result<Option<CalendarSource>, String> {
        self.0
            .query_row(
                "SELECT id, account_id, provider, external_id, name, color, timezone,
                        is_primary, read_only, visible, sort_order
                 FROM calendars WHERE id = ?1",
                [id],
                map_calendar_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn create_calendar(&self, draft: CalendarDraft) -> Result<CalendarSource, String> {
        let name = draft.name.trim();
        if name.is_empty() {
            return Err("日历名称不能为空".into());
        }
        let now = now_ms();
        let id = format!("local:{}", Uuid::new_v4());
        let max_order: i64 = self
            .0
            .query_row(
                "SELECT coalesce(max(sort_order), 0) FROM calendars WHERE provider = ?1",
                [PROVIDER_LOCAL],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let timezone = draft.timezone.unwrap_or_else(|| "UTC".into());
        let color = if draft.color.trim().is_empty() {
            "#5b9bd5".to_string()
        } else {
            draft.color.trim().to_string()
        };
        self.0
            .execute(
                "INSERT INTO calendars(
                    id, account_id, provider, external_id, name, color, timezone,
                    is_primary, read_only, visible, sort_order, created_at_ms, updated_at_ms
                 ) VALUES (?1, ?2, ?3, ?1, ?4, ?5, ?6, 0, 0, 1, ?7, ?8, ?8)",
                params![
                    id,
                    LOCAL_ACCOUNT_ID,
                    PROVIDER_LOCAL,
                    name,
                    color,
                    timezone,
                    max_order + 1,
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
        self.get_calendar(&id)?
            .ok_or_else(|| "Failed to read created calendar".into())
    }

    pub fn update_calendar(&self, id: &str, patch: CalendarPatch) -> Result<CalendarSource, String> {
        let current = self
            .get_calendar(id)?
            .ok_or_else(|| "日历不存在".to_string())?;
        let name = patch
            .name
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or(current.name);
        let color = patch
            .color
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty())
            .unwrap_or(current.color);
        let visible = patch.visible.unwrap_or(current.visible);
        let timezone = patch.timezone.unwrap_or(current.timezone);
        let sort_order = patch.sort_order.unwrap_or(current.sort_order);
        let now = now_ms();
        self.0
            .execute(
                "UPDATE calendars
                 SET name = ?2, color = ?3, visible = ?4, timezone = ?5, sort_order = ?6, updated_at_ms = ?7
                 WHERE id = ?1",
                params![
                    id,
                    name,
                    color,
                    i64::from(visible),
                    timezone,
                    sort_order,
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
        self.get_calendar(id)?
            .ok_or_else(|| "Failed to load updated calendar".into())
    }

    pub fn delete_calendar(&self, id: &str) -> Result<(), String> {
        let current = self
            .get_calendar(id)?
            .ok_or_else(|| "日历不存在".to_string())?;
        if current.provider != PROVIDER_LOCAL {
            return Err("只能删除本地日历，远程日历请断开账号连接".into());
        }
        let local_count: i64 = self
            .0
            .query_row(
                "SELECT count(*) FROM calendars WHERE provider = ?1",
                [PROVIDER_LOCAL],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if local_count <= 1 {
            return Err("至少保留一个本地日历".into());
        }
        self.0
            .execute("DELETE FROM calendars WHERE id = ?1", [id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn query_events_for_range(
        &self,
        start_ms: i64,
        end_ms: i64,
    ) -> Result<Vec<CalendarEvent>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, calendar_id, provider, external_id, ical_uid, etag,
                        title, description, location, is_all_day, start_ms, end_ms,
                        start_date, end_date, timezone, rrule, exdates_json,
                        recurring_event_id, original_start_ms, original_start_date,
                        status, color_override, sync_status, deleted, remote_snapshot_json,
                        updated_at_ms
                 FROM calendar_events
                 WHERE deleted = 0
                   AND (
                     (start_ms < ?2 AND end_ms > ?1)
                     OR (rrule IS NOT NULL AND start_ms < ?2 AND (recurrence_until_ms IS NULL OR recurrence_until_ms >= ?1))
                     OR (recurring_event_id IS NOT NULL)
                   )
                 ORDER BY start_ms ASC, created_at_ms ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![start_ms, end_ms], map_event_row)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_event(&self, id: &str) -> Result<Option<CalendarEvent>, String> {
        self.0
            .query_row(
                "SELECT id, calendar_id, provider, external_id, ical_uid, etag,
                        title, description, location, is_all_day, start_ms, end_ms,
                        start_date, end_date, timezone, rrule, exdates_json,
                        recurring_event_id, original_start_ms, original_start_date,
                        status, color_override, sync_status, deleted, remote_snapshot_json,
                        updated_at_ms
                 FROM calendar_events WHERE id = ?1",
                [id],
                map_event_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn list_conflict_events(&self) -> Result<Vec<CalendarEvent>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, calendar_id, provider, external_id, ical_uid, etag,
                        title, description, location, is_all_day, start_ms, end_ms,
                        start_date, end_date, timezone, rrule, exdates_json,
                        recurring_event_id, original_start_ms, original_start_date,
                        status, color_override, sync_status, deleted, remote_snapshot_json,
                        updated_at_ms
                 FROM calendar_events
                 WHERE sync_status = 'conflict'
                 ORDER BY updated_at_ms DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_event_row)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn create_event(&mut self, draft: EventDraft) -> Result<CalendarEvent, String> {
        let cal = self
            .get_calendar(&draft.calendar_id)?
            .ok_or_else(|| "目标日历不存在".to_string())?;
        if cal.read_only {
            return Err("该日历为只读，无法创建日程".into());
        }
        let (start_ms, end_ms, start_date, end_date) = normalize_event_bounds(
            draft.is_all_day,
            draft.start_ms,
            draft.end_ms,
            draft.start_date.as_deref(),
            draft.end_date.as_deref(),
        )?;
        let title = normalize_title(&draft.title);
        let rrule = normalize_opt_string(draft.rrule);
        let recurrence_until_ms = rrule.as_deref().and_then(parse_rrule_until_ms);
        let now = now_ms();
        let id = format!("evt:{}", Uuid::new_v4());
        let is_remote = cal.provider != PROVIDER_LOCAL;
        let sync_status = if is_remote { "pending" } else { "local" };

        let event = CalendarEvent {
            id: id.clone(),
            calendar_id: cal.id.clone(),
            provider: cal.provider.clone(),
            external_id: None,
            ical_uid: None,
            etag: None,
            title,
            description: normalize_opt_string(draft.description),
            location: normalize_opt_string(draft.location),
            is_all_day: draft.is_all_day,
            start_ms,
            end_ms,
            start_date,
            end_date,
            timezone: if draft.timezone.trim().is_empty() {
                cal.timezone.clone()
            } else {
                draft.timezone
            },
            rrule,
            exdates: vec![],
            recurring_event_id: None,
            original_start_ms: None,
            original_start_date: None,
            status: "confirmed".into(),
            color_override: normalize_opt_string(draft.color_override),
            sync_status: sync_status.into(),
            deleted: false,
            remote_snapshot: None,
            updated_at_ms: now,
        };

        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        insert_event_tx(&tx, &event, recurrence_until_ms, None, now)?;
        if is_remote {
            enqueue_create_tx(&tx, &cal.account_id, &event, now)?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(event)
    }

    pub fn update_event_scoped(
        &mut self,
        id: &str,
        patch: EventPatch,
        scope: EditScope,
        occurrence_original_start_ms: Option<i64>,
        occurrence_original_start_date: Option<String>,
    ) -> Result<CalendarEvent, String> {
        let existing = self
            .get_event(id)?
            .ok_or_else(|| "日程不存在".to_string())?;
        let cal = self
            .get_calendar(&existing.calendar_id)?
            .ok_or_else(|| "所属日历不存在".to_string())?;
        if cal.read_only {
            return Err("该日历为只读，无法修改日程".into());
        }

        if let Some(target_id) = patch.calendar_id.as_ref().filter(|id| *id != &existing.calendar_id) {
            let target = self.get_calendar(target_id)?
                .ok_or_else(|| "目标日历不存在".to_string())?;
            if existing.rrule.is_some() || existing.recurring_event_id.is_some()
                || patch.rrule.as_ref().is_some_and(|rule| rule.is_some())
            {
                return Err("暂不支持移动重复日程，请先选择普通单次日程".into());
            }
            if cal.provider != target.provider || cal.account_id != target.account_id {
                return Err("目前仅支持同一账号的两个日历之间移动日程".into());
            }
            if existing.sync_status == "conflict" {
                return Err("请先解决日程同步冲突，再移动日程".into());
            }
        }

        if existing.rrule.is_none() || scope == EditScope::All {
            return self.update_single_event_record(&existing, &cal, patch);
        }

        match scope {
            EditScope::This => {
                let occ_date = occurrence_original_start_date
                    .or_else(|| existing.start_date.clone());
                let occ_ms = occurrence_original_start_ms.unwrap_or(existing.start_ms);
                if let Some(existing_exc) =
                    self.find_exception(&existing.id, occ_ms, occ_date.as_deref())?
                {
                    return self.update_single_event_record(&existing_exc, &cal, patch);
                }
                let duration_ms = (existing.end_ms - existing.start_ms).max(60_000);
                let mut exc = existing.clone();
                exc.id = format!("evt:{}", Uuid::new_v4());
                exc.external_id = None;
                exc.etag = None;
                exc.rrule = None;
                exc.exdates = vec![];
                exc.recurring_event_id = Some(existing.id.clone());
                exc.original_start_ms = Some(occ_ms);
                exc.original_start_date = occ_date.clone();
                exc.start_ms = occ_ms;
                exc.end_ms = occ_ms + duration_ms;
                if existing.is_all_day {
                    if let Some(ref d) = occ_date {
                        let span_days = all_day_span_days(
                            existing.start_date.as_deref(),
                            existing.end_date.as_deref(),
                        );
                        exc.start_date = Some(d.clone());
                        exc.end_date = Some(add_days_str(d, span_days)?);
                    }
                }
                apply_patch_to_event(&mut exc, patch)?;
                let now = now_ms();
                let is_remote = cal.provider != PROVIDER_LOCAL;
                exc.sync_status = if is_remote { "pending".into() } else { "local".into() };
                exc.updated_at_ms = now;
                let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
                insert_event_tx(
                    &tx,
                    &exc,
                    None,
                    existing.external_id.as_deref(),
                    now,
                )?;
                if is_remote {
                    enqueue_create_tx(&tx, &cal.account_id, &exc, now)?;
                }
                tx.commit().map_err(|e| e.to_string())?;
                Ok(exc)
            }
            EditScope::Following => {
                let occ_ms = occurrence_original_start_ms.unwrap_or(existing.start_ms);
                let occ_date = occurrence_original_start_date
                    .or_else(|| existing.start_date.clone());
                let master_rrule = existing
                    .rrule
                    .as_deref()
                    .ok_or_else(|| "日程不是重复事件".to_string())?;
                // If splitting at the very first occurrence, it's equivalent to All.
                if (existing.is_all_day && occ_date.as_deref() == existing.start_date.as_deref())
                    || (!existing.is_all_day && occ_ms <= existing.start_ms)
                {
                    return self.update_single_event_record(&existing, &cal, patch);
                }

                let (truncated_rrule, truncated_until_ms) = apply_until_before_occurrence(
                    master_rrule,
                    existing.is_all_day,
                    Some(occ_ms),
                    occ_date.as_deref(),
                )?;
                let mut truncated_master = existing.clone();
                truncated_master.rrule = Some(truncated_rrule);
                let duration_ms = (existing.end_ms - existing.start_ms).max(60_000);
                let mut new_master = existing.clone();
                new_master.id = format!("evt:{}", Uuid::new_v4());
                new_master.external_id = None;
                new_master.ical_uid = None;
                new_master.etag = None;
                new_master.exdates = vec![];
                new_master.recurring_event_id = None;
                new_master.original_start_ms = None;
                new_master.original_start_date = None;
                new_master.start_ms = occ_ms;
                new_master.end_ms = occ_ms + duration_ms;
                if existing.is_all_day {
                    if let Some(ref d) = occ_date {
                        let span_days = all_day_span_days(
                            existing.start_date.as_deref(),
                            existing.end_date.as_deref(),
                        );
                        new_master.start_date = Some(d.clone());
                        new_master.end_date = Some(add_days_str(d, span_days)?);
                    }
                }
                apply_patch_to_event(&mut new_master, patch)?;
                let new_until_ms = new_master
                    .rrule
                    .as_deref()
                    .and_then(parse_rrule_until_ms);

                let now = now_ms();
                let is_remote = cal.provider != PROVIDER_LOCAL;
                truncated_master.sync_status = if is_remote {
                    "pending".into()
                } else {
                    "local".into()
                };
                truncated_master.updated_at_ms = now;
                new_master.sync_status = truncated_master.sync_status.clone();
                new_master.updated_at_ms = now;

                let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
                update_event_tx(&tx, &truncated_master, truncated_until_ms, now)?;
                if is_remote {
                    enqueue_update_tx(&tx, &cal.account_id, &truncated_master, now)?;
                }
                insert_event_tx(&tx, &new_master, new_until_ms, None, now)?;
                if is_remote {
                    enqueue_create_tx(&tx, &cal.account_id, &new_master, now)?;
                }
                tx.commit().map_err(|e| e.to_string())?;
                Ok(new_master)
            }
            EditScope::All => unreachable!(),
        }
    }

    fn update_single_event_record(
        &mut self,
        existing: &CalendarEvent,
        cal: &CalendarSource,
        patch: EventPatch,
    ) -> Result<CalendarEvent, String> {
        let mut updated = existing.clone();
        apply_patch_to_event(&mut updated, patch)?;
        let target_cal = if updated.calendar_id != cal.id {
            self.get_calendar(&updated.calendar_id)?
                .ok_or_else(|| "目标日历不存在".to_string())?
        } else {
            cal.clone()
        };
        if target_cal.read_only {
            return Err("目标日历为只读".into());
        }
        let now = now_ms();
        let is_remote = target_cal.provider != PROVIDER_LOCAL;
        updated.provider = target_cal.provider.clone();
        updated.sync_status = if is_remote { "pending".into() } else { "local".into() };
        updated.updated_at_ms = now;
        let recurrence_until_ms = updated.rrule.as_deref().and_then(parse_rrule_until_ms);

        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        ensure_event_not_moving(&tx, &existing.id)?;
        update_event_tx(&tx, &updated, recurrence_until_ms, now)?;
        if is_remote {
            enqueue_update_tx(&tx, &target_cal.account_id, &updated, now)?;
            if updated.calendar_id != cal.id && updated.external_id.is_some() {
                // The event's destination is optimistic; retain the real source in the outbox.
                tx.execute(
                    "UPDATE calendar_outbox SET op = 'move', calendar_id = ?2
                     WHERE id = (SELECT id FROM calendar_outbox WHERE event_id = ?1 ORDER BY id DESC LIMIT 1)",
                    params![updated.id, cal.id],
                ).map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(updated)
    }

    pub fn delete_event_scoped(
        &mut self,
        id: &str,
        scope: EditScope,
        occurrence_original_start_ms: Option<i64>,
        occurrence_original_start_date: Option<String>,
    ) -> Result<(), String> {
        let existing = self
            .get_event(id)?
            .ok_or_else(|| "日程不存在".to_string())?;
        let cal = self
            .get_calendar(&existing.calendar_id)?
            .ok_or_else(|| "所属日历不存在".to_string())?;
        if cal.read_only {
            return Err("该日历为只读，无法删除日程".into());
        }

        if existing.rrule.is_none() || scope == EditScope::All {
            return self.delete_single_event_record(&existing, &cal);
        }

        match scope {
            EditScope::This => {
                let occ_date = occurrence_original_start_date
                    .or_else(|| existing.start_date.clone());
                let occ_ms = occurrence_original_start_ms.unwrap_or(existing.start_ms);
                let occ_key = if existing.is_all_day {
                    occ_date
                        .clone()
                        .ok_or_else(|| "Missing occurrence date".to_string())?
                } else {
                    occ_ms.to_string()
                };

                if cal.provider == PROVIDER_LOCAL {
                    let mut updated = existing.clone();
                    if !updated.exdates.contains(&occ_key) {
                        updated.exdates.push(occ_key);
                    }
                    let now = now_ms();
                    updated.updated_at_ms = now;
                    let until_ms = updated.rrule.as_deref().and_then(parse_rrule_until_ms);
                    let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
                    update_event_tx(&tx, &updated, until_ms, now)?;
                    if let Some(exc) =
                        find_exception_tx(&tx, &existing.id, occ_ms, occ_date.as_deref())?
                    {
                        tx.execute("DELETE FROM calendar_events WHERE id = ?1", [exc.id])
                            .map_err(|e| e.to_string())?;
                    }
                    tx.commit().map_err(|e| e.to_string())?;
                    return Ok(());
                }

                // Remote recurring single-instance delete: keep a cancelled exception row
                // so local expansion suppresses it immediately, and enqueue cancellation.
                let now = now_ms();
                let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
                if let Some(mut exc) =
                    find_exception_tx(&tx, &existing.id, occ_ms, occ_date.as_deref())?
                {
                    exc.status = "cancelled".into();
                    exc.sync_status = "pending".into();
                    exc.updated_at_ms = now;
                    update_event_tx(&tx, &exc, None, now)?;
                    enqueue_delete_tx(&tx, &cal.account_id, &exc, false, now)?;
                } else {
                    let duration_ms = (existing.end_ms - existing.start_ms).max(60_000);
                    let mut exc = existing.clone();
                    exc.id = format!("evt:{}", Uuid::new_v4());
                    exc.external_id = None;
                    exc.etag = None;
                    exc.rrule = None;
                    exc.exdates = vec![];
                    exc.recurring_event_id = Some(existing.id.clone());
                    exc.original_start_ms = Some(occ_ms);
                    exc.original_start_date = occ_date.clone();
                    exc.start_ms = occ_ms;
                    exc.end_ms = occ_ms + duration_ms;
                    exc.status = "cancelled".into();
                    exc.sync_status = "pending".into();
                    exc.updated_at_ms = now;
                    insert_event_tx(
                        &tx,
                        &exc,
                        None,
                        existing.external_id.as_deref(),
                        now,
                    )?;
                    enqueue_delete_tx(&tx, &cal.account_id, &exc, false, now)?;
                }
                tx.commit().map_err(|e| e.to_string())?;
                Ok(())
            }
            EditScope::Following => {
                let occ_ms = occurrence_original_start_ms.unwrap_or(existing.start_ms);
                let occ_date = occurrence_original_start_date
                    .or_else(|| existing.start_date.clone());
                if (existing.is_all_day && occ_date.as_deref() == existing.start_date.as_deref())
                    || (!existing.is_all_day && occ_ms <= existing.start_ms)
                {
                    return self.delete_single_event_record(&existing, &cal);
                }
                let master_rrule = existing
                    .rrule
                    .as_deref()
                    .ok_or_else(|| "日程不是重复事件".to_string())?;
                let (truncated_rrule, truncated_until_ms) = apply_until_before_occurrence(
                    master_rrule,
                    existing.is_all_day,
                    Some(occ_ms),
                    occ_date.as_deref(),
                )?;
                let mut updated = existing.clone();
                updated.rrule = Some(truncated_rrule);
                let is_remote = cal.provider != PROVIDER_LOCAL;
                let now = now_ms();
                updated.sync_status = if is_remote {
                    "pending".into()
                } else {
                    "local".into()
                };
                updated.updated_at_ms = now;
                let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
                update_event_tx(&tx, &updated, truncated_until_ms, now)?;
                tx.execute(
                    "DELETE FROM calendar_events
                     WHERE recurring_event_id = ?1 AND COALESCE(original_start_ms, start_ms) >= ?2",
                    params![existing.id, occ_ms],
                )
                .map_err(|e| e.to_string())?;
                if is_remote {
                    enqueue_update_tx(&tx, &cal.account_id, &updated, now)?;
                }
                tx.commit().map_err(|e| e.to_string())?;
                Ok(())
            }
            EditScope::All => unreachable!(),
        }
    }

    fn delete_single_event_record(
        &mut self,
        existing: &CalendarEvent,
        cal: &CalendarSource,
    ) -> Result<(), String> {
        let now = now_ms();
        let is_remote = cal.provider != PROVIDER_LOCAL;
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        ensure_event_not_moving(&tx, &existing.id)?;
        if !is_remote {
            tx.execute(
                "DELETE FROM calendar_events WHERE id = ?1 OR recurring_event_id = ?1",
                [&existing.id],
            )
            .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(());
        }

        let existing_outbox_op: Option<(i64, String)> = tx
            .query_row(
                "SELECT id, op FROM calendar_outbox WHERE event_id = ?1 ORDER BY id DESC LIMIT 1",
                [&existing.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some((outbox_id, op)) = existing_outbox_op {
            if op == "create" && existing.external_id.is_none() {
                tx.execute("DELETE FROM calendar_outbox WHERE id = ?1", [outbox_id])
                    .map_err(|e| e.to_string())?;
                tx.execute(
                    "DELETE FROM calendar_events WHERE id = ?1 OR recurring_event_id = ?1",
                    [&existing.id],
                )
                .map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())?;
                return Ok(());
            }
        }

        enqueue_delete_tx(&tx, &cal.account_id, existing, true, now)?;
        tx.commit().map_err(|e| e.to_string())
    }

    fn find_exception(
        &self,
        master_id: &str,
        occ_ms: i64,
        occ_date: Option<&str>,
    ) -> Result<Option<CalendarEvent>, String> {
        find_exception_tx(&self.0, master_id, occ_ms, occ_date)
    }

    pub fn resolve_conflict(
        &mut self,
        event_id: &str,
        resolution: ConflictResolution,
    ) -> Result<CalendarEvent, String> {
        let event = self
            .get_event(event_id)?
            .ok_or_else(|| "冲突日程不存在".to_string())?;
        let remote = event
            .remote_snapshot
            .clone()
            .ok_or_else(|| "缺少远程版本快照".to_string())?;
        let cal = self
            .get_calendar(&event.calendar_id)?
            .ok_or_else(|| "所属日历不存在".to_string())?;
        let now = now_ms();
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;

        match resolution {
            ConflictResolution::KeepRemote => {
                let mut accepted = *remote;
                accepted.id = event.id.clone();
                // The remote snapshot carries the source calendar when a move conflicts.
                accepted.provider = event.provider.clone();
                accepted.sync_status = "synced".into();
                accepted.deleted = false;
                accepted.remote_snapshot = None;
                accepted.updated_at_ms = now;
                let until_ms = accepted.rrule.as_deref().and_then(parse_rrule_until_ms);
                update_event_tx(&tx, &accepted, until_ms, now)?;
                tx.execute("DELETE FROM calendar_outbox WHERE event_id = ?1", [&event.id])
                    .map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(accepted)
            }
            ConflictResolution::KeepLocal => {
                let mut kept = event.clone();
                kept.etag = remote.etag.clone();
                kept.external_id = kept.external_id.or(remote.external_id);
                kept.remote_snapshot = None;
                kept.sync_status = "pending".into();
                kept.updated_at_ms = now;
                let until_ms = kept.rrule.as_deref().and_then(parse_rrule_until_ms);
                update_event_tx(&tx, &kept, until_ms, now)?;

                let payload = serde_json::to_string(&kept).map_err(|e| e.to_string())?;
                let updated_rows = tx
                    .execute(
                        "UPDATE calendar_outbox
                         SET base_etag = ?2, payload_json = ?3, status = 'pending',
                             attempts = 0, next_retry_at_ms = 0, last_error = NULL, updated_at_ms = ?4
                         WHERE event_id = ?1",
                        params![&kept.id, &kept.etag, payload, now],
                    )
                    .map_err(|e| e.to_string())?;
                if updated_rows == 0 {
                    let op = if kept.deleted { "delete" } else { "update" };
                    tx.execute(
                        "INSERT INTO calendar_outbox(
                            account_id, calendar_id, event_id, op, base_etag, payload_json,
                            status, attempts, next_retry_at_ms, created_at_ms, updated_at_ms
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', 0, 0, ?7, ?7)",
                        params![
                            &cal.account_id,
                            &cal.id,
                            &kept.id,
                            op,
                            &kept.etag,
                            payload,
                            now
                        ],
                    )
                    .map_err(|e| e.to_string())?;
                }
                tx.commit().map_err(|e| e.to_string())?;
                Ok(kept)
            }
        }
    }

    pub fn sync_summary(&self, syncing: bool) -> Result<SyncSummary, String> {
        let pending_outbox_count: i64 = self
            .0
            .query_row(
                "SELECT count(*) FROM calendar_outbox WHERE status = 'pending'",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let conflict_count: i64 = self
            .0
            .query_row(
                "SELECT count(*) FROM calendar_events WHERE sync_status = 'conflict'",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let last_synced_at_ms: Option<i64> = self
            .0
            .query_row(
                "SELECT max(last_synced_at_ms) FROM calendar_accounts WHERE provider != 'local'",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let last_error: Option<String> = self
            .0
            .query_row(
                "SELECT last_error FROM calendar_accounts
                 WHERE provider != 'local' AND last_error IS NOT NULL
                 ORDER BY updated_at_ms DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();

        Ok(SyncSummary {
            pending_outbox_count: usize::try_from(pending_outbox_count).unwrap_or(0),
            conflict_count: usize::try_from(conflict_count).unwrap_or(0),
            syncing,
            last_error,
            last_synced_at_ms,
        })
    }

    pub fn next_due_outbox_ms(&self, upload_delay_ms: i64) -> Result<Option<i64>, String> {
        self.0
            .query_row(
                "WITH pending AS (
                    SELECT o.account_id, o.attempts, o.next_retry_at_ms, o.updated_at_ms
                    FROM calendar_outbox o JOIN calendar_accounts a ON a.id = o.account_id
                    WHERE o.status = 'pending' AND a.status <> 'reauth_required'
                 )
                 SELECT min(ready_at) FROM (
                    SELECT CASE WHEN ?1 = 0 THEN 0 ELSE max(updated_at_ms) + ?1 END AS ready_at
                    FROM pending WHERE attempts = 0 GROUP BY account_id
                    UNION ALL
                    SELECT min(next_retry_at_ms) FROM pending WHERE attempts > 0
                 )",
                [upload_delay_ms],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())
    }

    pub fn list_due_outbox(
        &self,
        account_id: &str,
        now: i64,
    ) -> Result<Vec<OutboxItem>, String> {
        self.list_ready_outbox(account_id, now, 0)
    }

    pub fn list_ready_outbox(
        &self,
        account_id: &str,
        now: i64,
        upload_delay_ms: i64,
    ) -> Result<Vec<OutboxItem>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, account_id, calendar_id, event_id, op, base_etag, attempts
                 FROM calendar_outbox
                 WHERE account_id = ?1 AND status = 'pending' AND next_retry_at_ms <= ?2
                   AND (attempts > 0 OR ?3 = 0 OR NOT EXISTS (
                       SELECT 1 FROM calendar_outbox recent
                       WHERE recent.account_id = ?1 AND recent.status = 'pending' AND recent.attempts = 0
                         AND recent.updated_at_ms > ?2 - ?3
                   ))
                 ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![account_id, now, upload_delay_ms], |row| {
                Ok(OutboxItem {
                    id: row.get(0)?,
                    account_id: row.get(1)?,
                    calendar_id: row.get(2)?,
                    event_id: row.get(3)?,
                    op: row.get(4)?,
                    base_etag: row.get(5)?,
                    attempts: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_event_external_id(&self, event_id: &str) -> Result<Option<String>, String> {
        self.0
            .query_row(
                "SELECT external_id FROM calendar_events WHERE id = ?1",
                [event_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())
            .map(|opt| opt.flatten())
    }

    pub fn checkpoint_outbox_move(
        &mut self,
        item: &OutboxItem,
        destination_id: &str,
        remote: &RemoteEvent,
    ) -> Result<OutboxItem, String> {
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE calendar_events SET external_id = ?2, etag = ?3 WHERE id = ?1",
            params![item.event_id, remote.external_id, remote.etag],
        ).map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE calendar_outbox SET op = 'move_update', calendar_id = ?2, base_etag = ?3,
             attempts = 0, next_retry_at_ms = 0, last_error = NULL WHERE id = ?1",
            params![item.id, destination_id, remote.etag],
        ).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(OutboxItem { op: "move_update".into(), calendar_id: destination_id.into(), base_etag: remote.etag.clone(), attempts: 0, ..item.clone() })
    }

    pub fn fail_outbox_move(&mut self, item: &OutboxItem, message: &str) -> Result<(), String> {
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        tx.execute("UPDATE calendar_events SET calendar_id = ?2 WHERE id = ?1", params![item.event_id, item.calendar_id])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE calendar_outbox SET op = 'update', status = 'failed', last_error = ?2 WHERE id = ?1",
            params![item.id, message],
        ).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn mark_outbox_push_succeeded(
        &mut self,
        outbox_id: i64,
        event_id: &str,
        remote: &RemoteEvent,
    ) -> Result<(), String> {
        let now = now_ms();
        let exdates_json = serde_json::to_string(&remote.exdates).map_err(|e| e.to_string())?;
        let until_ms = remote.rrule.as_deref().and_then(parse_rrule_until_ms);
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE calendar_events
             SET external_id = ?2,
                 ical_uid = COALESCE(?3, ical_uid),
                 etag = ?4,
                 title = ?5,
                 description = ?6,
                 location = ?7,
                 is_all_day = ?8,
                 start_ms = ?9,
                 end_ms = ?10,
                 start_date = ?11,
                 end_date = ?12,
                 timezone = ?13,
                 rrule = ?14,
                 exdates_json = ?15,
                 recurrence_until_ms = ?16,
                 status = ?17,
                 sync_status = 'synced',
                 remote_snapshot_json = NULL,
                 updated_at_ms = ?18
             WHERE id = ?1",
            params![
                event_id,
                remote.external_id,
                remote.ical_uid,
                remote.etag,
                remote.title,
                remote.description,
                remote.location,
                i64::from(remote.is_all_day),
                remote.start_ms,
                remote.end_ms,
                remote.start_date,
                remote.end_date,
                remote.timezone,
                remote.rrule,
                exdates_json,
                until_ms,
                remote.status,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM calendar_outbox WHERE id = ?1", [outbox_id])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn mark_outbox_delete_succeeded(
        &mut self,
        outbox_id: i64,
        event_id: &str,
        keep_cancelled_exception: bool,
    ) -> Result<(), String> {
        let now = now_ms();
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM calendar_outbox WHERE id = ?1", [outbox_id])
            .map_err(|e| e.to_string())?;
        if keep_cancelled_exception {
            tx.execute(
                "UPDATE calendar_events SET status = 'cancelled', deleted = 0, sync_status = 'synced', updated_at_ms = ?2 WHERE id = ?1",
                params![event_id, now],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "DELETE FROM calendar_events WHERE id = ?1 OR recurring_event_id = ?1",
                [event_id],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn mark_outbox_conflict(
        &mut self,
        outbox_id: i64,
        event_id: &str,
        calendar_id: &str,
        provider: &str,
        remote: &RemoteEvent,
        message: &str,
    ) -> Result<(), String> {
        let now = now_ms();
        let snapshot = remote_to_calendar_event(event_id, calendar_id, provider, remote);
        let snapshot_json = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE calendar_events
             SET sync_status = 'conflict', remote_snapshot_json = ?2, updated_at_ms = ?3
             WHERE id = ?1",
            params![event_id, snapshot_json, now],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE calendar_outbox
             SET status = 'paused_conflict', last_error = ?2, updated_at_ms = ?3
             WHERE id = ?1",
            params![outbox_id, message, now],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn mark_outbox_retry(
        &self,
        outbox_id: i64,
        attempts: i64,
        next_retry_at_ms: i64,
        last_error: &str,
    ) -> Result<(), String> {
        let now = now_ms();
        self.0
            .execute(
                "UPDATE calendar_outbox
                 SET attempts = ?2, next_retry_at_ms = ?3, last_error = ?4, updated_at_ms = ?5
                 WHERE id = ?1",
                params![outbox_id, attempts, next_retry_at_ms, last_error, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn mark_outbox_failed(&self, outbox_id: i64, last_error: &str) -> Result<(), String> {
        let now = now_ms();
        self.0
            .execute(
                "UPDATE calendar_outbox
                 SET status = 'failed', last_error = ?2, updated_at_ms = ?3
                 WHERE id = ?1",
                params![outbox_id, last_error, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_calendar_list_sync_token(&self, account_id: &str) -> Result<(), String> {
        self.0
            .execute(
                "UPDATE calendar_accounts SET calendar_list_sync_token = NULL WHERE id = ?1",
                [account_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_calendar_sync_token(&self, calendar_id: &str) -> Result<(), String> {
        self.0
            .execute(
                "UPDATE calendars SET sync_token = NULL WHERE id = ?1",
                [calendar_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn apply_calendar_list_delta(
        &mut self,
        account_id: &str,
        provider: &str,
        delta: CalendarListDelta,
    ) -> Result<(), String> {
        let now = now_ms();
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        let mut seen_external_ids = Vec::new();
        for (idx, item) in delta.items.into_iter().enumerate() {
            if item.deleted {
                tx.execute(
                    "DELETE FROM calendars WHERE account_id = ?1 AND external_id = ?2",
                    params![account_id, item.external_id],
                )
                .map_err(|e| e.to_string())?;
                continue;
            }
            seen_external_ids.push(item.external_id.clone());
            let cal_id = format!("{provider}:{account_id}:{}", item.external_id);
            tx.execute(
                "INSERT INTO calendars(
                    id, account_id, provider, external_id, name, color, timezone,
                    is_primary, read_only, visible, etag, sort_order, created_at_ms, updated_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, ?11, ?12, ?12)
                 ON CONFLICT(account_id, external_id) DO UPDATE SET
                    name = excluded.name,
                    timezone = excluded.timezone,
                    is_primary = excluded.is_primary,
                    read_only = excluded.read_only,
                    etag = excluded.etag,
                    updated_at_ms = excluded.updated_at_ms",
                params![
                    cal_id,
                    account_id,
                    provider,
                    item.external_id,
                    item.name,
                    item.color,
                    item.timezone,
                    i64::from(item.is_primary),
                    i64::from(item.read_only),
                    item.etag,
                    i64::try_from(idx).unwrap_or(0) + 10,
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        if delta.is_full_sync {
            let mut stmt = tx
                .prepare("SELECT id, external_id FROM calendars WHERE account_id = ?1")
                .map_err(|e| e.to_string())?;
            let existing: Vec<(String, String)> = stmt
                .query_map([account_id], |row| Ok((row.get(0)?, row.get(1)?)))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            drop(stmt);
            for (id, ext_id) in existing {
                if !seen_external_ids.contains(&ext_id) {
                    tx.execute("DELETE FROM calendars WHERE id = ?1", [id])
                        .map_err(|e| e.to_string())?;
                }
            }
        }
        if let Some(token) = delta.next_sync_token {
            tx.execute(
                "UPDATE calendar_accounts SET calendar_list_sync_token = ?2, updated_at_ms = ?3 WHERE id = ?1",
                params![account_id, token, now],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn apply_event_list_delta(
        &mut self,
        calendar_id: &str,
        account_id: &str,
        provider: &str,
        delta: EventListDelta,
    ) -> Result<(), String> {
        let now = now_ms();
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        let mut seen_external_ids = Vec::new();

        for item in delta.items {
            if item.status != "cancelled" || item.external_recurring_event_id.is_some() {
                seen_external_ids.push(item.external_id.clone());
            }

            // A move can be committed by Google while its acknowledgement is still in flight.
            // Ignore echoes in either calendar until the move response/checkpoint resolves it.
            let moving: bool = tx.query_row(
                "SELECT exists(SELECT 1 FROM calendar_outbox o JOIN calendar_events e ON e.id = o.event_id
                 WHERE e.external_id = ?2 AND (o.calendar_id = ?1 OR e.calendar_id = ?1)
                 AND o.op = 'move' AND o.status IN ('pending', 'paused_conflict'))",
                params![calendar_id, item.external_id], |row| row.get(0),
            ).map_err(|e| e.to_string())?;
            if moving { continue; }

            let existing_local: Option<(String, Option<String>, String)> = tx
                .query_row(
                    "SELECT id, etag, sync_status FROM calendar_events
                     WHERE calendar_id = ?1 AND external_id = ?2",
                    params![calendar_id, item.external_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()
                .map_err(|e| e.to_string())?;

            if let Some((local_id, local_etag, sync_status)) = existing_local {
                let has_active_outbox: bool = tx
                    .query_row(
                        "SELECT exists(SELECT 1 FROM calendar_outbox WHERE event_id = ?1 AND status IN ('pending', 'paused_conflict'))",
                        [&local_id],
                        |row| row.get(0),
                    )
                    .map_err(|e| e.to_string())?;
                if has_active_outbox || sync_status == "pending" || sync_status == "conflict" {
                    if local_etag != item.etag {
                        let snap = remote_to_calendar_event(&local_id, calendar_id, provider, &item);
                        let snap_json = serde_json::to_string(&snap).map_err(|e| e.to_string())?;
                        tx.execute(
                            "UPDATE calendar_events SET sync_status = 'conflict', remote_snapshot_json = ?2, updated_at_ms = ?3 WHERE id = ?1",
                            params![local_id, snap_json, now],
                        )
                        .map_err(|e| e.to_string())?;
                        tx.execute(
                            "UPDATE calendar_outbox SET status = 'paused_conflict', last_error = 'Remote event modified concurrently', updated_at_ms = ?2 WHERE event_id = ?1",
                            params![local_id, now],
                        )
                        .map_err(|e| e.to_string())?;
                    }
                    continue;
                }

                if item.status == "cancelled" && item.external_recurring_event_id.is_none() {
                    tx.execute(
                        "DELETE FROM calendar_events WHERE id = ?1 OR recurring_event_id = ?1",
                        [&local_id],
                    )
                    .map_err(|e| e.to_string())?;
                    continue;
                }

                let exdates_json =
                    serde_json::to_string(&item.exdates).map_err(|e| e.to_string())?;
                let until_ms = item.rrule.as_deref().and_then(parse_rrule_until_ms);
                tx.execute(
                    "UPDATE calendar_events
                     SET ical_uid = ?2, etag = ?3, title = ?4, description = ?5, location = ?6,
                         is_all_day = ?7, start_ms = ?8, end_ms = ?9, start_date = ?10, end_date = ?11,
                         timezone = ?12, rrule = ?13, exdates_json = ?14, recurrence_until_ms = ?15,
                         external_recurring_event_id = ?16, original_start_ms = ?17, original_start_date = ?18,
                         status = ?19, sync_status = 'synced', deleted = 0, remote_snapshot_json = NULL,
                         updated_at_ms = ?20
                     WHERE id = ?1",
                    params![
                        local_id,
                        item.ical_uid,
                        item.etag,
                        item.title,
                        item.description,
                        item.location,
                        i64::from(item.is_all_day),
                        item.start_ms,
                        item.end_ms,
                        item.start_date,
                        item.end_date,
                        item.timezone,
                        item.rrule,
                        exdates_json,
                        until_ms,
                        item.external_recurring_event_id,
                        item.original_start_ms,
                        item.original_start_date,
                        item.status,
                        now
                    ],
                )
                .map_err(|e| e.to_string())?;
            } else {
                if item.status == "cancelled" && item.external_recurring_event_id.is_none() {
                    continue;
                }
                let local_id = format!("{provider}:{account_id}:{}", Uuid::new_v4());
                let event = remote_to_calendar_event(&local_id, calendar_id, provider, &item);
                let until_ms = event.rrule.as_deref().and_then(parse_rrule_until_ms);
                insert_event_tx(
                    &tx,
                    &event,
                    until_ms,
                    item.external_recurring_event_id.as_deref(),
                    now,
                )?;
            }
        }

        if delta.is_full_sync {
            let mut stmt = tx
                .prepare(
                    "SELECT id, external_id FROM calendar_events
                     WHERE calendar_id = ?1 AND external_id IS NOT NULL AND sync_status = 'synced'",
                )
                .map_err(|e| e.to_string())?;
            let existing: Vec<(String, String)> = stmt
                .query_map([calendar_id], |row| Ok((row.get(0)?, row.get(1)?)))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            drop(stmt);
            for (id, ext_id) in existing {
                if !seen_external_ids.contains(&ext_id) {
                    tx.execute("DELETE FROM calendar_events WHERE id = ?1", [id])
                        .map_err(|e| e.to_string())?;
                }
            }
        }

        // Resolve recurring_event_id from external_recurring_event_id even when exceptions arrive before masters.
        tx.execute(
            "UPDATE calendar_events AS exc
             SET recurring_event_id = (
                 SELECT m.id FROM calendar_events AS m
                 WHERE m.calendar_id = exc.calendar_id
                   AND m.external_id = exc.external_recurring_event_id
                 LIMIT 1
             )
             WHERE exc.calendar_id = ?1
               AND exc.external_recurring_event_id IS NOT NULL",
            [calendar_id],
        )
        .map_err(|e| e.to_string())?;

        if let Some(token) = delta.next_sync_token {
            tx.execute(
                "UPDATE calendars SET sync_token = ?2, updated_at_ms = ?3 WHERE id = ?1",
                params![calendar_id, token, now],
            )
            .map_err(|e| e.to_string())?;
        }

        tx.commit().map_err(|e| e.to_string())
    }
}

fn token_secret_key(account_id: &str) -> String {
    format!("oauth_token:{account_id}")
}

fn mask_client_id(client_id: &str) -> String {
    let trimmed = client_id.trim();
    if trimmed.len() <= 14 {
        return trimmed.to_string();
    }
    format!("{}…{}", &trimmed[..8], &trimmed[trimmed.len() - 6..])
}

fn map_calendar_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CalendarSource> {
    let provider: String = row.get(2)?;
    let raw_color: String = row.get(5)?;
    let color = if provider == PROVIDER_GOOGLE {
        crate::google::map_google_calendar_color_to_dark(&raw_color)
    } else {
        raw_color
    };
    Ok(CalendarSource {
        id: row.get(0)?,
        account_id: row.get(1)?,
        provider,
        external_id: row.get(3)?,
        name: row.get(4)?,
        color,
        timezone: row.get(6)?,
        is_primary: row.get::<_, i64>(7)? != 0,
        read_only: row.get::<_, i64>(8)? != 0,
        visible: row.get::<_, i64>(9)? != 0,
        sort_order: row.get(10)?,
    })
}

fn map_event_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CalendarEvent> {
    let exdates_json: String = row.get(16)?;
    let exdates: Vec<String> = serde_json::from_str(&exdates_json).unwrap_or_default();
    let remote_snapshot_json: Option<String> = row.get(24)?;
    let remote_snapshot = remote_snapshot_json
        .and_then(|json| serde_json::from_str::<CalendarEvent>(&json).ok())
        .map(Box::new);
    Ok(CalendarEvent {
        id: row.get(0)?,
        calendar_id: row.get(1)?,
        provider: row.get(2)?,
        external_id: row.get(3)?,
        ical_uid: row.get(4)?,
        etag: row.get(5)?,
        title: row.get(6)?,
        description: row.get(7)?,
        location: row.get(8)?,
        is_all_day: row.get::<_, i64>(9)? != 0,
        start_ms: row.get(10)?,
        end_ms: row.get(11)?,
        start_date: row.get(12)?,
        end_date: row.get(13)?,
        timezone: row.get(14)?,
        rrule: row.get(15)?,
        exdates,
        recurring_event_id: row.get(17)?,
        original_start_ms: row.get(18)?,
        original_start_date: row.get(19)?,
        status: row.get(20)?,
        color_override: row.get(21)?,
        sync_status: row.get(22)?,
        deleted: row.get::<_, i64>(23)? != 0,
        remote_snapshot,
        updated_at_ms: row.get(25)?,
    })
}

fn insert_event_tx(
    tx: &rusqlite::Transaction<'_>,
    event: &CalendarEvent,
    recurrence_until_ms: Option<i64>,
    external_recurring_event_id: Option<&str>,
    now: i64,
) -> Result<(), String> {
    let exdates_json = serde_json::to_string(&event.exdates).map_err(|e| e.to_string())?;
    let remote_snapshot_json = event
        .remote_snapshot
        .as_ref()
        .map(|s| serde_json::to_string(s))
        .transpose()
        .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO calendar_events(
            id, calendar_id, provider, external_id, ical_uid, etag,
            title, description, location, is_all_day, start_ms, end_ms,
            start_date, end_date, timezone, rrule, exdates_json, recurrence_until_ms,
            recurring_event_id, external_recurring_event_id, original_start_ms, original_start_date,
            status, color_override, sync_status, deleted, remote_snapshot_json,
            created_at_ms, updated_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29)",
        params![
            event.id,
            event.calendar_id,
            event.provider,
            event.external_id,
            event.ical_uid,
            event.etag,
            event.title,
            event.description,
            event.location,
            i64::from(event.is_all_day),
            event.start_ms,
            event.end_ms,
            event.start_date,
            event.end_date,
            event.timezone,
            event.rrule,
            exdates_json,
            recurrence_until_ms,
            event.recurring_event_id,
            external_recurring_event_id,
            event.original_start_ms,
            event.original_start_date,
            event.status,
            event.color_override,
            event.sync_status,
            i64::from(event.deleted),
            remote_snapshot_json,
            now,
            event.updated_at_ms
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn update_event_tx(
    tx: &rusqlite::Transaction<'_>,
    event: &CalendarEvent,
    recurrence_until_ms: Option<i64>,
    now: i64,
) -> Result<(), String> {
    let exdates_json = serde_json::to_string(&event.exdates).map_err(|e| e.to_string())?;
    let remote_snapshot_json = event
        .remote_snapshot
        .as_ref()
        .map(|s| serde_json::to_string(s))
        .transpose()
        .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE calendar_events
         SET calendar_id = ?2,
             provider = ?3,
             external_id = ?4,
             ical_uid = ?5,
             etag = ?6,
             title = ?7,
             description = ?8,
             location = ?9,
             is_all_day = ?10,
             start_ms = ?11,
             end_ms = ?12,
             start_date = ?13,
             end_date = ?14,
             timezone = ?15,
             rrule = ?16,
             exdates_json = ?17,
             recurrence_until_ms = ?18,
             recurring_event_id = ?19,
             original_start_ms = ?20,
             original_start_date = ?21,
             status = ?22,
             color_override = ?23,
             sync_status = ?24,
             deleted = ?25,
             remote_snapshot_json = ?26,
             updated_at_ms = ?27
         WHERE id = ?1",
        params![
            event.id,
            event.calendar_id,
            event.provider,
            event.external_id,
            event.ical_uid,
            event.etag,
            event.title,
            event.description,
            event.location,
            i64::from(event.is_all_day),
            event.start_ms,
            event.end_ms,
            event.start_date,
            event.end_date,
            event.timezone,
            event.rrule,
            exdates_json,
            recurrence_until_ms,
            event.recurring_event_id,
            event.original_start_ms,
            event.original_start_date,
            event.status,
            event.color_override,
            event.sync_status,
            i64::from(event.deleted),
            remote_snapshot_json,
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn enqueue_create_tx(
    tx: &rusqlite::Transaction<'_>,
    account_id: &str,
    event: &CalendarEvent,
    now: i64,
) -> Result<(), String> {
    let payload = serde_json::to_string(event).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO calendar_outbox(
            account_id, calendar_id, event_id, op, base_etag, payload_json,
            status, attempts, next_retry_at_ms, created_at_ms, updated_at_ms
         ) VALUES (?1, ?2, ?3, 'create', NULL, ?4, 'pending', 0, 0, ?5, ?5)",
        params![account_id, event.calendar_id, event.id, payload, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn ensure_event_not_moving(conn: &Connection, event_id: &str) -> Result<(), String> {
    let moving: bool = conn.query_row(
        "SELECT exists(SELECT 1 FROM calendar_outbox WHERE event_id = ?1
         AND op IN ('move', 'move_update') AND status IN ('pending', 'paused_conflict'))",
        [event_id], |row| row.get(0),
    ).map_err(|e| e.to_string())?;
    if moving { return Err("日程正在移动，请等待同步完成后再编辑或删除".into()); }
    Ok(())
}


fn enqueue_update_tx(
    tx: &rusqlite::Transaction<'_>,
    account_id: &str,
    event: &CalendarEvent,
    now: i64,
) -> Result<(), String> {
    let payload = serde_json::to_string(event).map_err(|e| e.to_string())?;
    let existing: Option<(i64, String)> = tx
        .query_row(
            "SELECT id, op FROM calendar_outbox WHERE event_id = ?1 ORDER BY id DESC LIMIT 1",
            [&event.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match existing {
        Some((outbox_id, op)) if op == "create" || op == "update" || op == "move_update" => {
            tx.execute(
                "UPDATE calendar_outbox
                 SET calendar_id = ?2, payload_json = ?3, status = 'pending',
                     attempts = 0, next_retry_at_ms = 0, last_error = NULL, updated_at_ms = ?4
                 WHERE id = ?1",
                params![outbox_id, event.calendar_id, payload, now],
            )
            .map_err(|e| e.to_string())?;
        }
        _ => {
            tx.execute(
                "INSERT INTO calendar_outbox(
                    account_id, calendar_id, event_id, op, base_etag, payload_json,
                    status, attempts, next_retry_at_ms, created_at_ms, updated_at_ms
                 ) VALUES (?1, ?2, ?3, 'update', ?4, ?5, 'pending', 0, 0, ?6, ?6)",
                params![
                    account_id,
                    event.calendar_id,
                    event.id,
                    event.etag,
                    payload,
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn enqueue_delete_tx(
    tx: &rusqlite::Transaction<'_>,
    account_id: &str,
    event: &CalendarEvent,
    mark_deleted: bool,
    now: i64,
) -> Result<(), String> {
    if mark_deleted {
        tx.execute(
            "UPDATE calendar_events SET deleted = 1, sync_status = 'pending', updated_at_ms = ?2 WHERE id = ?1",
            params![event.id, now],
        )
        .map_err(|e| e.to_string())?;
    }
    let payload = serde_json::to_string(event).map_err(|e| e.to_string())?;
    let existing: Option<i64> = tx
        .query_row(
            "SELECT id FROM calendar_outbox WHERE event_id = ?1 ORDER BY id DESC LIMIT 1",
            [&event.id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(outbox_id) = existing {
        tx.execute(
            "UPDATE calendar_outbox
             SET op = 'delete', base_etag = COALESCE(base_etag, ?2), payload_json = ?3,
                 status = 'pending', attempts = 0, next_retry_at_ms = 0, last_error = NULL, updated_at_ms = ?4
             WHERE id = ?1",
            params![outbox_id, event.etag, payload, now],
        )
        .map_err(|e| e.to_string())?;
    } else {
        tx.execute(
            "INSERT INTO calendar_outbox(
                account_id, calendar_id, event_id, op, base_etag, payload_json,
                status, attempts, next_retry_at_ms, created_at_ms, updated_at_ms
             ) VALUES (?1, ?2, ?3, 'delete', ?4, ?5, 'pending', 0, 0, ?6, ?6)",
            params![account_id, event.calendar_id, event.id, event.etag, payload, now],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn find_exception_tx(
    conn: &Connection,
    master_id: &str,
    occ_ms: i64,
    occ_date: Option<&str>,
) -> Result<Option<CalendarEvent>, String> {
    let id_opt: Option<String> = if let Some(d) = occ_date {
        conn.query_row(
            "SELECT id FROM calendar_events
             WHERE recurring_event_id = ?1 AND (original_start_date = ?2 OR original_start_ms = ?3)
             LIMIT 1",
            params![master_id, d, occ_ms],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    } else {
        conn.query_row(
            "SELECT id FROM calendar_events
             WHERE recurring_event_id = ?1 AND original_start_ms = ?2
             LIMIT 1",
            params![master_id, occ_ms],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    };
    let Some(id) = id_opt else {
        return Ok(None);
    };
    conn.query_row(
        "SELECT id, calendar_id, provider, external_id, ical_uid, etag,
                title, description, location, is_all_day, start_ms, end_ms,
                start_date, end_date, timezone, rrule, exdates_json,
                recurring_event_id, original_start_ms, original_start_date,
                status, color_override, sync_status, deleted, remote_snapshot_json,
                updated_at_ms
         FROM calendar_events WHERE id = ?1",
        [id],
        map_event_row,
    )
    .optional()
    .map_err(|e| e.to_string())
}

fn remote_to_calendar_event(
    local_id: &str,
    calendar_id: &str,
    provider: &str,
    remote: &RemoteEvent,
) -> CalendarEvent {
    CalendarEvent {
        id: local_id.into(),
        calendar_id: calendar_id.into(),
        provider: provider.into(),
        external_id: Some(remote.external_id.clone()),
        ical_uid: remote.ical_uid.clone(),
        etag: remote.etag.clone(),
        title: remote.title.clone(),
        description: remote.description.clone(),
        location: remote.location.clone(),
        is_all_day: remote.is_all_day,
        start_ms: remote.start_ms,
        end_ms: remote.end_ms,
        start_date: remote.start_date.clone(),
        end_date: remote.end_date.clone(),
        timezone: remote.timezone.clone(),
        rrule: remote.rrule.clone(),
        exdates: remote.exdates.clone(),
        recurring_event_id: None,
        original_start_ms: remote.original_start_ms,
        original_start_date: remote.original_start_date.clone(),
        status: remote.status.clone(),
        color_override: remote.color_override.clone(),
        sync_status: "synced".into(),
        deleted: false,
        remote_snapshot: None,
        updated_at_ms: remote.updated_at_ms,
    }
}

fn apply_patch_to_event(event: &mut CalendarEvent, patch: EventPatch) -> Result<(), String> {
    if let Some(cal_id) = patch.calendar_id {
        event.calendar_id = cal_id;
    }
    if let Some(title) = patch.title {
        event.title = normalize_title(&title);
    }
    if let Some(desc) = patch.description {
        event.description = normalize_opt_string(desc);
    }
    if let Some(loc) = patch.location {
        event.location = normalize_opt_string(loc);
    }
    if let Some(is_all_day) = patch.is_all_day {
        event.is_all_day = is_all_day;
    }
    if let Some(tz) = patch.timezone {
        if !tz.trim().is_empty() {
            event.timezone = tz;
        }
    }
    if let Some(rrule) = patch.rrule {
        event.rrule = normalize_opt_string(rrule);
    }
    if let Some(exdates) = patch.exdates {
        event.exdates = exdates;
    }
    if let Some(color) = patch.color_override {
        event.color_override = normalize_opt_string(color);
    }

    let raw_start_ms = patch.start_ms.unwrap_or(event.start_ms);
    let raw_end_ms = patch.end_ms.unwrap_or(event.end_ms);
    let raw_start_date = match patch.start_date {
        Some(v) => v,
        None => event.start_date.clone(),
    };
    let raw_end_date = match patch.end_date {
        Some(v) => v,
        None => event.end_date.clone(),
    };

    let (start_ms, end_ms, start_date, end_date) = normalize_event_bounds(
        event.is_all_day,
        raw_start_ms,
        raw_end_ms,
        raw_start_date.as_deref(),
        raw_end_date.as_deref(),
    )?;
    event.start_ms = start_ms;
    event.end_ms = end_ms;
    event.start_date = start_date;
    event.end_date = end_date;
    Ok(())
}

fn normalize_title(title: &str) -> String {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        "(Untitled)".into()
    } else {
        trimmed.into()
    }
}

fn normalize_opt_string(input: Option<String>) -> Option<String> {
    input.and_then(|v| {
        let t = v.trim().to_string();
        if t.is_empty() {
            None
        } else {
            Some(t)
        }
    })
}

fn normalize_event_bounds(
    is_all_day: bool,
    start_ms: i64,
    end_ms: i64,
    start_date: Option<&str>,
    end_date: Option<&str>,
) -> Result<(i64, i64, Option<String>, Option<String>), String> {
    if is_all_day {
        let sd = start_date
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "全天事件缺少开始日期".to_string())?;
        let ed = end_date
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "全天事件缺少结束日期".to_string())?;
        let (approx_start, approx_end) = all_day_approx_bounds_ms(sd, ed)?;
        Ok((approx_start, approx_end, Some(sd.into()), Some(ed.into())))
    } else {
        if end_ms <= start_ms {
            return Err("结束时间必须晚于开始时间".into());
        }
        Ok((start_ms, end_ms, None, None))
    }
}

fn all_day_span_days(start_date: Option<&str>, end_date: Option<&str>) -> i64 {
    let Some(s) = start_date.and_then(|v| NaiveDate::parse_from_str(v, "%Y-%m-%d").ok()) else {
        return 1;
    };
    let Some(e) = end_date.and_then(|v| NaiveDate::parse_from_str(v, "%Y-%m-%d").ok()) else {
        return 1;
    };
    (e - s).num_days().max(1)
}

fn add_days_str(date: &str, days: i64) -> Result<String, String> {
    let d = NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map_err(|_| format!("Invalid date: {date}"))?;
    let next = d + chrono::Duration::days(days);
    Ok(next.format("%Y-%m-%d").to_string())
}

pub fn apply_until_before_occurrence(
    rrule: &str,
    is_all_day: bool,
    occ_start_ms: Option<i64>,
    occ_start_date: Option<&str>,
) -> Result<(String, Option<i64>), String> {
    let cleaned = rrule.trim().strip_prefix("RRULE:").unwrap_or(rrule.trim());
    let mut parts: Vec<String> = cleaned
        .split(';')
        .filter(|part| {
            let key = part.split('=').next().unwrap_or("").trim().to_ascii_uppercase();
            !key.is_empty() && key != "COUNT" && key != "UNTIL"
        })
        .map(|s| s.to_string())
        .collect();

    if is_all_day {
        let occ_d = occ_start_date.ok_or_else(|| "Missing occurrence date".to_string())?;
        let d = NaiveDate::parse_from_str(occ_d, "%Y-%m-%d")
            .map_err(|_| format!("Invalid date: {occ_d}"))?;
        let prev = d - chrono::Duration::days(1);
        parts.push(format!("UNTIL={}", prev.format("%Y%m%d")));
        let until_ms = prev
            .and_hms_opt(23, 59, 59)
            .ok_or("Invalid date")?
            .and_utc()
            .timestamp_millis()
            + 14 * 3_600 * 1_000;
        Ok((parts.join(";"), Some(until_ms)))
    } else {
        let ms = occ_start_ms.ok_or_else(|| "Missing occurrence timestamp".to_string())?;
        let prev_ms = ms - 1000;
        let dt = DateTime::<Utc>::from_timestamp_millis(prev_ms)
            .ok_or_else(|| "Invalid timestamp".to_string())?;
        parts.push(format!("UNTIL={}", dt.format("%Y%m%dT%H%M%SZ")));
        Ok((parts.join(";"), Some(prev_ms)))
    }
}

pub fn parse_rrule_until_ms(rrule: &str) -> Option<i64> {
    let cleaned = rrule.trim().strip_prefix("RRULE:").unwrap_or(rrule.trim());
    for part in cleaned.split(';') {
        let mut kv = part.splitn(2, '=');
        let key = kv.next()?.trim().to_ascii_uppercase();
        let val = kv.next()?.trim();
        if key == "UNTIL" {
            if let Ok(dt) = NaiveDateTime::parse_from_str(val, "%Y%m%dT%H%M%SZ") {
                return Some(Utc.from_utc_datetime(&dt).timestamp_millis() + 14 * 3_600 * 1_000);
            }
            if let Ok(dt) = NaiveDateTime::parse_from_str(val, "%Y%m%dT%H%M%S") {
                return Some(Utc.from_utc_datetime(&dt).timestamp_millis() + 24 * 3_600 * 1_000);
            }
            if let Ok(d) = NaiveDate::parse_from_str(val, "%Y%m%d") {
                return d
                    .and_hms_opt(23, 59, 59)
                    .map(|dt| Utc.from_utc_datetime(&dt).timestamp_millis() + 14 * 3_600 * 1_000);
            }
        }
    }
    None
}

fn normalize_oauth_pair(id: &str, secret: &str) -> Option<GoogleOAuthClientConfig> {
    let client_id = id.trim();
    if client_id.is_empty() {
        return None;
    }
    Some(GoogleOAuthClientConfig {
        client_id: client_id.to_string(),
        client_secret: secret.trim().to_string(),
    })
}

fn resolve_google_oauth_client(
    saved: Option<GoogleOAuthClientConfig>,
    runtime_id: Option<String>,
    runtime_secret: Option<String>,
    builtin_id: Option<&str>,
    builtin_secret: Option<&str>,
) -> Option<(GoogleOAuthClientConfig, &'static str)> {
    let saved_cfg = saved.and_then(|c| normalize_oauth_pair(&c.client_id, &c.client_secret));
    let runtime_cfg =
        runtime_id.and_then(|id| normalize_oauth_pair(&id, runtime_secret.as_deref().unwrap_or("")));
    let builtin_cfg =
        builtin_id.and_then(|id| normalize_oauth_pair(id, builtin_secret.unwrap_or("")));

    let candidates = [
        saved_cfg.map(|c| (c, "custom")),
        runtime_cfg.map(|c| (c, "env")),
        builtin_cfg.map(|c| (c, "builtin")),
    ];
    if let Some((complete, src)) = candidates
        .iter()
        .flatten()
        .find(|(c, _)| !c.client_secret.is_empty())
    {
        return Some((complete.clone(), *src));
    }
    candidates.into_iter().flatten().next()
}

#[cfg(test)]
mod tests {
    use super::{resolve_google_oauth_client, Store};
    use crate::secrets::GoogleOAuthClientConfig;

    #[test]
    fn google_oauth_client_precedence_and_blank_handling() {
        let saved = GoogleOAuthClientConfig {
            client_id: "saved-id".into(),
            client_secret: "saved-secret".into(),
        };
        // Saved takes priority over runtime and builtin.
        assert_eq!(
            resolve_google_oauth_client(
                Some(saved.clone()),
                Some("runtime-id".into()),
                Some("runtime-secret".into()),
                Some("builtin-id"),
                Some("builtin-secret"),
            ),
            Some((saved, "custom")),
        );

        // Runtime overrides builtin (and blank saved is ignored).
        assert_eq!(
            resolve_google_oauth_client(
                Some(GoogleOAuthClientConfig {
                    client_id: "  ".into(),
                    client_secret: "".into(),
                }),
                Some(" runtime-id ".into()),
                Some(" runtime-secret ".into()),
                Some("builtin-id"),
                Some("builtin-secret"),
            ),
            Some((
                GoogleOAuthClientConfig {
                    client_id: "runtime-id".into(),
                    client_secret: "runtime-secret".into(),
                },
                "env",
            )),
        );

        // Builtin is used when neither saved nor runtime is present.
        assert_eq!(
            resolve_google_oauth_client(
                None,
                Some("   ".into()),
                Some("ignored-runtime-secret".into()),
                Some(" builtin-id "),
                Some(" builtin-secret "),
            ),
            Some((
                GoogleOAuthClientConfig {
                    client_id: "builtin-id".into(),
                    client_secret: "builtin-secret".into(),
                },
                "builtin",
            )),
        );

        // Stale saved config without secret falls back to complete builtin config.
        assert_eq!(
            resolve_google_oauth_client(
                Some(GoogleOAuthClientConfig {
                    client_id: "stale-saved-id".into(),
                    client_secret: "   ".into(),
                }),
                None,
                None,
                Some("builtin-id"),
                Some("builtin-secret"),
            ),
            Some((
                GoogleOAuthClientConfig {
                    client_id: "builtin-id".into(),
                    client_secret: "builtin-secret".into(),
                },
                "builtin",
            )),
        );

        // If no tier has a secret, highest-priority tier with client_id is returned.
        assert_eq!(
            resolve_google_oauth_client(
                Some(GoogleOAuthClientConfig {
                    client_id: "saved-id-no-secret".into(),
                    client_secret: "".into(),
                }),
                None,
                None,
                Some("builtin-id-no-secret"),
                None,
            ),
            Some((
                GoogleOAuthClientConfig {
                    client_id: "saved-id-no-secret".into(),
                    client_secret: "".into(),
                },
                "custom",
            )),
        );

        // Blank builtin returns None.
        assert_eq!(
            resolve_google_oauth_client(None, None, None, Some(" "), Some("secret")),
            None,
        );
    }

    #[test]
    fn store_save_and_clear_google_oauth_client_config() {
        let dir = std::env::temp_dir().join(format!(
            "tracel-cal-oauth-clear-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("calendar.sqlite3");
        let store = Store::open(&db).unwrap();

        assert!(store.load_google_oauth_client_config().unwrap().is_none());
        store
            .save_google_oauth_client_config(&GoogleOAuthClientConfig {
                client_id: "custom-client.apps.googleusercontent.com".into(),
                client_secret: "GOCSPX-custom".into(),
            })
            .unwrap();
        let boot_saved = store.bootstrap(false, None).unwrap();
        assert!(boot_saved.oauth_has_custom_config);
        assert_eq!(boot_saved.oauth_source.as_deref(), Some("custom"));

        store.clear_google_oauth_client_config().unwrap();
        assert!(store.load_google_oauth_client_config().unwrap().is_none());
        let boot_cleared = store.bootstrap(false, None).unwrap();
        assert!(!boot_cleared.oauth_has_custom_config);

        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
