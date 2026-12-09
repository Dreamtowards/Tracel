use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tracel_calendar::{
    google::GoogleCalendarProvider,
    model::{
        now_ms, BootstrapPayload, CalendarDraft, CalendarEvent, CalendarPatch, CalendarSource,
        ConflictResolution, EditScope, EventDraft, EventPatch, DEFAULT_SYNC_UPLOAD_DELAY_SECONDS,
        PROVIDER_GOOGLE,
    },
    oauth::{connect_google_pkce, refresh_access_token, RefreshError},
    secrets::{GoogleOAuthClientConfig, OAuthTokens},
    store::Store,
    sync::{sync_google_account_with_delay, TokenRefresher},
};

const PERIODIC_SYNC_INTERVAL: Duration = Duration::from_secs(300);

enum WorkerMsg {
    WakeOutbox,
    Refresh(Option<String>),
    SyncNow(Option<String>),
    Shutdown,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CalendarUpdatedEvent {
    syncing: bool,
    last_error: Option<String>,
}

struct GoogleRefresher {
    config: GoogleOAuthClientConfig,
}

impl TokenRefresher for GoogleRefresher {
    fn refresh(&self, existing: &OAuthTokens) -> Result<OAuthTokens, RefreshError> {
        refresh_access_token(&self.config, existing)
    }
}

pub struct CalendarService {
    db_path: PathBuf,
    app: AppHandle,
    tx: mpsc::Sender<WorkerMsg>,
    oauth_cancel: Arc<AtomicBool>,
    syncing: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl CalendarService {
    pub fn new(db_path: PathBuf, app: AppHandle) -> Result<Self, String> {
        // Ensure database schema and default local calendar exist at startup.
        let _ = Store::open(&db_path)?;
        let (tx, rx) = mpsc::channel();
        let syncing = Arc::new(AtomicBool::new(false));
        let last_error = Arc::new(Mutex::new(None));
        let oauth_cancel = Arc::new(AtomicBool::new(false));

        let worker_db = db_path.clone();
        let worker_app = app.clone();
        let worker_syncing = syncing.clone();
        let worker_err = last_error.clone();

        let handle = std::thread::Builder::new()
            .name("tracel-calendar-sync".into())
            .spawn(move || {
                worker_loop(worker_db, worker_app, rx, worker_syncing, worker_err);
            })
            .map_err(|e| e.to_string())?;

        // Kick an initial sync check on startup if any remote account is configured.
        let _ = tx.send(WorkerMsg::Refresh(None));

        Ok(Self {
            db_path,
            app,
            tx,
            oauth_cancel,
            syncing,
            last_error,
            worker: Mutex::new(Some(handle)),
        })
    }

    pub fn stop(&self) {
        self.oauth_cancel.store(true, Ordering::Relaxed);
        let _ = self.tx.send(WorkerMsg::Shutdown);
        if let Ok(mut guard) = self.worker.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }

    fn emit_updated(&self) {
        let syncing = self.syncing.load(Ordering::Relaxed);
        let last_error = self.last_error.lock().ok().and_then(|g| g.clone());
        let _ = self.app.emit(
            "calendar:updated",
            CalendarUpdatedEvent {
                syncing,
                last_error,
            },
        );
    }

    fn wake_outbox(&self) {
        let _ = self.tx.send(WorkerMsg::WakeOutbox);
    }

    fn request_sync(&self, account_id: Option<String>) {
        let _ = self.tx.send(WorkerMsg::SyncNow(account_id));
    }

    fn is_syncing(&self) -> bool {
        self.syncing.load(Ordering::Relaxed)
    }

    fn current_error(&self) -> Option<String> {
        self.last_error.lock().ok().and_then(|g| g.clone())
    }
}

fn worker_loop(
    db_path: PathBuf,
    app: AppHandle,
    rx: mpsc::Receiver<WorkerMsg>,
    syncing: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
) {
    let Ok(provider) = GoogleCalendarProvider::new() else {
        return;
    };
    let mut next_periodic = Instant::now() + PERIODIC_SYNC_INTERVAL;
    loop {
        let timeout = compute_next_wait(&db_path, next_periodic);
        let (target_account, manual) = match rx.recv_timeout(timeout) {
            Ok(WorkerMsg::WakeOutbox) => continue,
            Ok(WorkerMsg::Refresh(account)) => (account, false),
            Ok(WorkerMsg::SyncNow(account)) => (account, true),
            Err(mpsc::RecvTimeoutError::Timeout) => (None, false),
            Ok(WorkerMsg::Shutdown) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        if target_account.is_none() {
            next_periodic = Instant::now() + PERIODIC_SYNC_INTERVAL;
        }

        let Ok(mut store) = Store::open(&db_path) else {
            continue;
        };
        let Ok(accounts) = store.list_account_sync_rows(PROVIDER_GOOGLE) else {
            continue;
        };
        if accounts.is_empty() {
            continue;
        }
        let Ok(Some(client_cfg)) = store.effective_google_oauth_client() else {
            continue;
        };
        let delay_ms = if manual { 0 } else { upload_delay_ms(&store) };

        syncing.store(true, Ordering::Relaxed);
        let _ = app.emit(
            "calendar:updated",
            CalendarUpdatedEvent {
                syncing: true,
                last_error: last_error.lock().ok().and_then(|g| g.clone()),
            },
        );

        let refresher = GoogleRefresher { config: client_cfg };
        let mut latest_err: Option<String> = None;
        for acc in accounts {
            if let Some(ref only) = target_account {
                if &acc.account.id != only {
                    continue;
                }
            }
            if acc.account.status == "reauth_required" {
                continue;
            }
            let outcome = sync_google_account_with_delay(
                &mut store,
                &provider,
                &refresher,
                &acc.account.id,
                now_ms(),
                delay_ms,
            );
            if outcome.last_error.is_some() {
                latest_err = outcome.last_error;
            }
        }

        if let Ok(mut guard) = last_error.lock() {
            *guard = latest_err.clone();
        }
        syncing.store(false, Ordering::Relaxed);
        let _ = app.emit(
            "calendar:updated",
            CalendarUpdatedEvent {
                syncing: false,
                last_error: latest_err,
            },
        );
    }
}

fn upload_delay_ms(store: &Store) -> i64 {
    i64::from(
        store.sync_upload_delay_seconds().unwrap_or(DEFAULT_SYNC_UPLOAD_DELAY_SECONDS),
    ) * 1000
}

fn compute_next_wait(db_path: &PathBuf, next_periodic: Instant) -> Duration {
    let periodic_wait = next_periodic.saturating_duration_since(Instant::now());
    let Ok(store) = Store::open(db_path) else {
        return periodic_wait;
    };
    if let Ok(Some(next_ms)) = store.next_due_outbox_ms(upload_delay_ms(&store)) {
        let delta = (next_ms - now_ms()).max(500);
        return Duration::from_millis(u64::try_from(delta).unwrap_or(1000))
            .min(periodic_wait);
    }
    periodic_wait
}

#[tauri::command]
pub async fn calendar_bootstrap(
    state: tauri::State<'_, CalendarService>,
) -> Result<BootstrapPayload, String> {
    let db_path = state.db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.bootstrap(syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn calendar_list_events(
    start_ms: i64,
    end_ms: i64,
    state: tauri::State<'_, CalendarService>,
) -> Result<Vec<CalendarEvent>, String> {
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.query_events_for_range(start_ms, end_ms)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn calendar_list_conflicts(
    state: tauri::State<'_, CalendarService>,
) -> Result<Vec<CalendarEvent>, String> {
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.list_conflict_events()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn calendar_create_calendar(
    draft: CalendarDraft,
    state: tauri::State<'_, CalendarService>,
) -> Result<CalendarSource, String> {
    let db_path = state.db_path.clone();
    let cal = tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.create_calendar(draft)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.emit_updated();
    Ok(cal)
}

#[tauri::command]
pub async fn calendar_update_calendar(
    id: String,
    patch: CalendarPatch,
    state: tauri::State<'_, CalendarService>,
) -> Result<CalendarSource, String> {
    let db_path = state.db_path.clone();
    let cal = tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.update_calendar(&id, patch)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.emit_updated();
    Ok(cal)
}

#[tauri::command]
pub async fn calendar_delete_calendar(
    id: String,
    state: tauri::State<'_, CalendarService>,
) -> Result<(), String> {
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.delete_calendar(&id)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.emit_updated();
    Ok(())
}

#[tauri::command]
pub async fn calendar_create_event(
    draft: EventDraft,
    state: tauri::State<'_, CalendarService>,
) -> Result<CalendarEvent, String> {
    let db_path = state.db_path.clone();
    let ev = tauri::async_runtime::spawn_blocking(move || {
        let mut store = Store::open(&db_path)?;
        store.create_event(draft)
    })
    .await
    .map_err(|e| e.to_string())??;
    if ev.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(ev)
}

#[tauri::command]
pub async fn calendar_update_event(
    id: String,
    patch: EventPatch,
    scope: EditScope,
    occurrence_original_start_ms: Option<i64>,
    occurrence_original_start_date: Option<String>,
    state: tauri::State<'_, CalendarService>,
) -> Result<CalendarEvent, String> {
    let db_path = state.db_path.clone();
    let ev = tauri::async_runtime::spawn_blocking(move || {
        let mut store = Store::open(&db_path)?;
        store.update_event_scoped(
            &id,
            patch,
            scope,
            occurrence_original_start_ms,
            occurrence_original_start_date,
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    if ev.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(ev)
}

#[tauri::command]
pub async fn calendar_delete_event(
    id: String,
    scope: EditScope,
    occurrence_original_start_ms: Option<i64>,
    occurrence_original_start_date: Option<String>,
    state: tauri::State<'_, CalendarService>,
) -> Result<(), String> {
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = Store::open(&db_path)?;
        store.delete_event_scoped(
            &id,
            scope,
            occurrence_original_start_ms,
            occurrence_original_start_date,
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    state.wake_outbox();
    state.emit_updated();
    Ok(())
}

#[tauri::command]
pub fn calendar_sync_now(
    account_id: Option<String>,
    state: tauri::State<'_, CalendarService>,
) -> Result<(), String> {
    state.request_sync(account_id);
    Ok(())
}

#[tauri::command]
pub async fn calendar_set_sync_upload_delay(
    seconds: u32,
    state: tauri::State<'_, CalendarService>,
) -> Result<(), String> {
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&db_path)?.set_sync_upload_delay_seconds(seconds)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.wake_outbox();
    state.emit_updated();
    Ok(())
}

#[tauri::command]
pub fn calendar_notify_online(state: tauri::State<'_, CalendarService>) -> Result<(), String> {
    let _ = state.tx.send(WorkerMsg::Refresh(None));
    Ok(())
}

#[tauri::command]
pub async fn calendar_resolve_conflict(
    event_id: String,
    resolution: ConflictResolution,
    state: tauri::State<'_, CalendarService>,
) -> Result<CalendarEvent, String> {
    let db_path = state.db_path.clone();
    let ev = tauri::async_runtime::spawn_blocking(move || {
        let mut store = Store::open(&db_path)?;
        store.resolve_conflict(&event_id, resolution)
    })
    .await
    .map_err(|e| e.to_string())??;
    if ev.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(ev)
}

#[tauri::command]
pub async fn calendar_google_oauth_config_save(
    client_id: String,
    client_secret: String,
    state: tauri::State<'_, CalendarService>,
) -> Result<BootstrapPayload, String> {
    let db_path = state.db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.save_google_oauth_client_config(&GoogleOAuthClientConfig {
            client_id,
            client_secret,
        })?;
        store.bootstrap(syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn calendar_google_oauth_config_clear(
    state: tauri::State<'_, CalendarService>,
) -> Result<BootstrapPayload, String> {
    let db_path = state.db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        store.clear_google_oauth_client_config()?;
        store.bootstrap(syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn calendar_google_connect(
    state: tauri::State<'_, CalendarService>,
) -> Result<BootstrapPayload, String> {
    let db_path = state.db_path.clone();
    let cancel = state.oauth_cancel.clone();
    cancel.store(false, Ordering::Relaxed);
    let syncing = state.is_syncing();
    let last_error = state.current_error();

    let (account_id, bootstrap) = tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&db_path)?;
        let cfg = store
            .effective_google_oauth_client()?
            .ok_or_else(|| "请先配置 Google OAuth Client ID".to_string())?;
        let user = connect_google_pkce(&cfg, cancel)?;
        let account = store.upsert_google_account(&user.email, &user.display_name, &user.tokens)?;
        let payload = store.bootstrap(syncing, last_error)?;
        Ok::<(String, BootstrapPayload), String>((account.id, payload))
    })
    .await
    .map_err(|e| e.to_string())??;

    let _ = state.tx.send(WorkerMsg::Refresh(Some(account_id)));
    let _ = state.app.emit("tasks:updated", serde_json::json!({}));
    state.emit_updated();
    Ok(bootstrap)
}

#[tauri::command]
pub fn calendar_google_cancel_connect(state: tauri::State<'_, CalendarService>) -> Result<(), String> {
    state.oauth_cancel.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn calendar_google_disconnect(
    account_id: String,
    state: tauri::State<'_, CalendarService>,
) -> Result<BootstrapPayload, String> {
    let db_path = state.db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    let payload = tauri::async_runtime::spawn_blocking(move || {
        let mut store = Store::open(&db_path)?;
        store.disconnect_account(&account_id)?;
        store.bootstrap(syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = state.app.emit("tasks:updated", serde_json::json!({}));
    state.emit_updated();
    Ok(payload)
}
