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
    oauth::{connect_google_pkce, has_tasks_scope},
    secrets::GoogleOAuthClientConfig,
    store::Store as CalendarStore,
};
use tracel_tasks::{
    google::GoogleTasksProvider,
    model::{
        TaskDraft, TaskItem, TaskList, TaskListDraft, TaskListPatch, TaskMoveRequest, TaskPatch,
        TasksBootstrapPayload, PROVIDER_GOOGLE,
    },
    store::Store as TasksStore,
    sync::{sync_google_tasks_account, GoogleTasksTokenRefresher},
};

const PERIODIC_SYNC_INTERVAL: Duration = Duration::from_secs(180);
const OUTBOX_DEBOUNCE: Duration = Duration::from_millis(300);

enum WorkerMsg {
    WakeOutbox,
    Refresh(Option<String>),
    SyncNow(Option<String>),
    Shutdown,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TasksUpdatedEvent {
    syncing: bool,
    last_error: Option<String>,
}

pub struct TasksService {
    tasks_db_path: PathBuf,
    cal_db_path: PathBuf,
    app: AppHandle,
    tx: mpsc::Sender<WorkerMsg>,
    oauth_cancel: Arc<AtomicBool>,
    syncing: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl TasksService {
    pub fn new(
        tasks_db_path: PathBuf,
        cal_db_path: PathBuf,
        app: AppHandle,
    ) -> Result<Self, String> {
        let _ = TasksStore::open(&tasks_db_path)?;
        let _ = CalendarStore::open(&cal_db_path)?;
        let (tx, rx) = mpsc::channel();
        let syncing = Arc::new(AtomicBool::new(false));
        let last_error = Arc::new(Mutex::new(None));
        let oauth_cancel = Arc::new(AtomicBool::new(false));

        let worker_tasks_db = tasks_db_path.clone();
        let worker_cal_db = cal_db_path.clone();
        let worker_app = app.clone();
        let worker_syncing = syncing.clone();
        let worker_err = last_error.clone();

        let handle = std::thread::Builder::new()
            .name("tracel-tasks-sync".into())
            .spawn(move || {
                worker_loop(
                    worker_tasks_db,
                    worker_cal_db,
                    worker_app,
                    rx,
                    worker_syncing,
                    worker_err,
                );
            })
            .map_err(|e| e.to_string())?;

        let _ = tx.send(WorkerMsg::Refresh(None));

        Ok(Self {
            tasks_db_path,
            cal_db_path,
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

    pub fn emit_updated(&self) {
        let syncing = self.syncing.load(Ordering::Relaxed);
        let last_error = self.last_error.lock().ok().and_then(|g| g.clone());
        let _ = self.app.emit(
            "tasks:updated",
            TasksUpdatedEvent {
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
    tasks_db_path: PathBuf,
    cal_db_path: PathBuf,
    app: AppHandle,
    rx: mpsc::Receiver<WorkerMsg>,
    syncing: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
) {
    let Ok(provider) = GoogleTasksProvider::new() else {
        return;
    };
    let mut next_periodic = Instant::now() + PERIODIC_SYNC_INTERVAL;
    let mut pending_outbox_deadline: Option<Instant> = None;

    loop {
        let now_inst = Instant::now();
        let periodic_wait = next_periodic.saturating_duration_since(now_inst);
        let timeout = match pending_outbox_deadline {
            Some(deadline) => deadline.saturating_duration_since(now_inst).min(periodic_wait),
            None => periodic_wait,
        };

        let target_account: Option<String> = match rx.recv_timeout(timeout) {
            Ok(WorkerMsg::WakeOutbox) => {
                if pending_outbox_deadline.is_none() {
                    pending_outbox_deadline = Some(Instant::now() + OUTBOX_DEBOUNCE);
                }
                continue;
            }
            Ok(WorkerMsg::Refresh(account)) | Ok(WorkerMsg::SyncNow(account)) => {
                pending_outbox_deadline = None;
                account
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                pending_outbox_deadline = None;
                None
            }
            Ok(WorkerMsg::Shutdown) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };

        if target_account.is_none() {
            next_periodic = Instant::now() + PERIODIC_SYNC_INTERVAL;
        }

        let Ok(mut store) = TasksStore::open(&tasks_db_path) else {
            continue;
        };
        let Ok(cal_store) = CalendarStore::open(&cal_db_path) else {
            continue;
        };
        let _ = store.purge_removed_google_accounts(&cal_store);
        let Ok(accounts) = cal_store.list_account_sync_rows(PROVIDER_GOOGLE) else {
            continue;
        };
        if accounts.is_empty() {
            continue;
        }
        let Ok(Some(client_cfg)) = cal_store.effective_google_oauth_client() else {
            continue;
        };

        syncing.store(true, Ordering::Relaxed);
        let _ = app.emit(
            "tasks:updated",
            TasksUpdatedEvent {
                syncing: true,
                last_error: last_error.lock().ok().and_then(|g| g.clone()),
            },
        );

        let refresher = GoogleTasksTokenRefresher { config: client_cfg };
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
            if let Ok(Some(tokens)) = cal_store.load_account_tokens(&acc.account.id) {
                if !has_tasks_scope(&tokens) {
                    let msg = "当前 Google 授权不包含 Tasks 权限，请点击重新授权".to_string();
                    let _ = store.set_account_sync_state(&acc.account.id, None, Some(&msg));
                    latest_err = Some(msg);
                    continue;
                }
            }
            let outcome = sync_google_tasks_account(
                &mut store,
                &cal_store,
                &provider,
                &refresher,
                &acc.account.id,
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
            "tasks:updated",
            TasksUpdatedEvent {
                syncing: false,
                last_error: latest_err,
            },
        );
    }
}

#[tauri::command]
pub async fn tasks_bootstrap(
    state: tauri::State<'_, TasksService>,
) -> Result<TasksBootstrapPayload, String> {
    let tasks_db = state.tasks_db_path.clone();
    let cal_db = state.cal_db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        let cal_store = CalendarStore::open(&cal_db)?;
        let _ = store.purge_removed_google_accounts(&cal_store);
        store.bootstrap(&cal_store, syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tasks_create_list(
    draft: TaskListDraft,
    state: tauri::State<'_, TasksService>,
) -> Result<TaskList, String> {
    let tasks_db = state.tasks_db_path.clone();
    let list = tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.create_list(draft)
    })
    .await
    .map_err(|e| e.to_string())??;
    if list.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(list)
}

#[tauri::command]
pub async fn tasks_update_list(
    id: String,
    patch: TaskListPatch,
    state: tauri::State<'_, TasksService>,
) -> Result<TaskList, String> {
    let tasks_db = state.tasks_db_path.clone();
    let list = tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.update_list(&id, patch)
    })
    .await
    .map_err(|e| e.to_string())??;
    if list.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(list)
}

#[tauri::command]
pub async fn tasks_delete_list(
    id: String,
    state: tauri::State<'_, TasksService>,
) -> Result<(), String> {
    let tasks_db = state.tasks_db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.delete_list(&id)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.wake_outbox();
    state.emit_updated();
    Ok(())
}

#[tauri::command]
pub async fn tasks_create_task(
    draft: TaskDraft,
    state: tauri::State<'_, TasksService>,
) -> Result<TaskItem, String> {
    let tasks_db = state.tasks_db_path.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.create_task(draft)
    })
    .await
    .map_err(|e| e.to_string())??;
    if task.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(task)
}

#[tauri::command]
pub async fn tasks_update_task(
    id: String,
    patch: TaskPatch,
    state: tauri::State<'_, TasksService>,
) -> Result<TaskItem, String> {
    let tasks_db = state.tasks_db_path.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.update_task(&id, patch)
    })
    .await
    .map_err(|e| e.to_string())??;
    if task.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(task)
}

#[tauri::command]
pub async fn tasks_move_task(
    request: TaskMoveRequest,
    state: tauri::State<'_, TasksService>,
) -> Result<TaskItem, String> {
    let tasks_db = state.tasks_db_path.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.move_task(request)
    })
    .await
    .map_err(|e| e.to_string())??;
    if task.sync_status == "pending" {
        state.wake_outbox();
    }
    state.emit_updated();
    Ok(task)
}

#[tauri::command]
pub async fn tasks_delete_task(
    id: String,
    state: tauri::State<'_, TasksService>,
) -> Result<(), String> {
    let tasks_db = state.tasks_db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.delete_task(&id)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.wake_outbox();
    state.emit_updated();
    Ok(())
}

#[tauri::command]
pub async fn tasks_clear_completed(
    list_id: String,
    state: tauri::State<'_, TasksService>,
) -> Result<(), String> {
    let tasks_db = state.tasks_db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        store.clear_completed(&list_id)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.wake_outbox();
    state.emit_updated();
    Ok(())
}

#[tauri::command]
pub fn tasks_sync_now(
    account_id: Option<String>,
    state: tauri::State<'_, TasksService>,
) -> Result<(), String> {
    state.request_sync(account_id);
    Ok(())
}

#[tauri::command]
pub async fn tasks_google_oauth_config_save(
    client_id: String,
    client_secret: String,
    state: tauri::State<'_, TasksService>,
) -> Result<TasksBootstrapPayload, String> {
    let tasks_db = state.tasks_db_path.clone();
    let cal_db = state.cal_db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    let payload = tauri::async_runtime::spawn_blocking(move || {
        let store = TasksStore::open(&tasks_db)?;
        let cal_store = CalendarStore::open(&cal_db)?;
        cal_store.save_google_oauth_client_config(&GoogleOAuthClientConfig {
            client_id,
            client_secret,
        })?;
        store.bootstrap(&cal_store, syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = state.app.emit("calendar:updated", serde_json::json!({}));
    state.emit_updated();
    Ok(payload)
}

#[tauri::command]
pub async fn tasks_google_oauth_config_clear(
    state: tauri::State<'_, TasksService>,
) -> Result<TasksBootstrapPayload, String> {
    let tasks_db = state.tasks_db_path.clone();
    let cal_db = state.cal_db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    let payload = tauri::async_runtime::spawn_blocking(move || {
        let store = TasksStore::open(&tasks_db)?;
        let cal_store = CalendarStore::open(&cal_db)?;
        cal_store.clear_google_oauth_client_config()?;
        store.bootstrap(&cal_store, syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = state.app.emit("calendar:updated", serde_json::json!({}));
    state.emit_updated();
    Ok(payload)
}

#[tauri::command]
pub async fn tasks_google_connect(
    state: tauri::State<'_, TasksService>,
) -> Result<TasksBootstrapPayload, String> {
    let tasks_db = state.tasks_db_path.clone();
    let cal_db = state.cal_db_path.clone();
    let cancel = state.oauth_cancel.clone();
    cancel.store(false, Ordering::Relaxed);
    let syncing = state.is_syncing();
    let last_error = state.current_error();

    let (account_id, bootstrap) = tauri::async_runtime::spawn_blocking(move || {
        let store = TasksStore::open(&tasks_db)?;
        let cal_store = CalendarStore::open(&cal_db)?;
        let cfg = cal_store
            .effective_google_oauth_client()?
            .ok_or_else(|| "请先配置 Google OAuth Client ID".to_string())?;
        let user = connect_google_pkce(&cfg, cancel)?;
        let account = cal_store.upsert_google_account(&user.email, &user.display_name, &user.tokens)?;
        let _ = store.set_account_sync_state(&account.id, None, None);
        let payload = store.bootstrap(&cal_store, syncing, last_error)?;
        Ok::<(String, TasksBootstrapPayload), String>((account.id, payload))
    })
    .await
    .map_err(|e| e.to_string())??;

    let _ = state.tx.send(WorkerMsg::Refresh(Some(account_id)));
    let _ = state.app.emit("calendar:updated", serde_json::json!({}));
    state.emit_updated();
    Ok(bootstrap)
}

#[tauri::command]
pub fn tasks_google_cancel_connect(state: tauri::State<'_, TasksService>) -> Result<(), String> {
    state.oauth_cancel.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn tasks_google_disconnect(
    account_id: String,
    state: tauri::State<'_, TasksService>,
) -> Result<TasksBootstrapPayload, String> {
    let tasks_db = state.tasks_db_path.clone();
    let cal_db = state.cal_db_path.clone();
    let syncing = state.is_syncing();
    let last_error = state.current_error();
    let payload = tauri::async_runtime::spawn_blocking(move || {
        let mut store = TasksStore::open(&tasks_db)?;
        let mut cal_store = CalendarStore::open(&cal_db)?;
        cal_store.disconnect_account(&account_id)?;
        let _ = store.purge_removed_google_accounts(&cal_store);
        store.bootstrap(&cal_store, syncing, last_error)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = state.app.emit("calendar:updated", serde_json::json!({}));
    state.emit_updated();
    Ok(payload)
}
