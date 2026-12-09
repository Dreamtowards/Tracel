use crate::google::{GoogleTasksError, GoogleTasksProvider};
use crate::model::{now_ms, STATUS_COMPLETED, STATUS_NEEDS_ACTION};
use crate::store::{MoveTaskOutboxPayload, Store, TasksOutboxItem};
use serde::Deserialize;
use tracel_calendar::{
    oauth::{has_tasks_scope, refresh_access_token, RefreshError},
    secrets::{GoogleOAuthClientConfig, OAuthTokens},
    store::Store as CalendarStore,
};

const EXPIRY_MARGIN_MS: i64 = 60_000;

pub trait TasksTokenRefresher {
    fn refresh(&self, existing: &OAuthTokens) -> Result<OAuthTokens, RefreshError>;
}

pub struct GoogleTasksTokenRefresher {
    pub config: GoogleOAuthClientConfig,
}

impl TasksTokenRefresher for GoogleTasksTokenRefresher {
    fn refresh(&self, existing: &OAuthTokens) -> Result<OAuthTokens, RefreshError> {
        refresh_access_token(&self.config, existing)
    }
}

pub struct TasksSyncOutcome {
    pub last_error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateListPayload {
    title: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateTaskPayload {
    parent_id: Option<String>,
    previous_task_id: Option<String>,
}

pub fn sync_google_tasks_account(
    store: &mut Store,
    cal_store: &CalendarStore,
    provider: &GoogleTasksProvider,
    refresher: &dyn TasksTokenRefresher,
    account_id: &str,
) -> TasksSyncOutcome {
    let Some(mut tokens) = cal_store.load_account_tokens(account_id).ok().flatten() else {
        let msg = "缺少 Google 授权令牌，请重新连接 Google 账号".to_string();
        let _ = store.set_account_sync_state(account_id, None, Some(&msg));
        return TasksSyncOutcome {
            last_error: Some(msg),
        };
    };

    if !has_tasks_scope(&tokens) {
        let msg = "当前 Google 授权不包含 Tasks 权限，请点击重新授权".to_string();
        let _ = store.set_account_sync_state(account_id, None, Some(&msg));
        return TasksSyncOutcome {
            last_error: Some(msg),
        };
    }

    if tokens.expires_at_ms <= now_ms() + EXPIRY_MARGIN_MS {
        match refresher.refresh(&tokens) {
            Ok(updated) => {
                let _ = cal_store.save_account_tokens(account_id, &updated);
                tokens = updated;
            }
            Err(RefreshError::ReauthRequired(msg)) => {
                let _ = cal_store.update_account_sync_state(
                    account_id,
                    "reauth_required",
                    Some(&msg),
                    None,
                    None,
                );
                let _ = store.set_account_sync_state(account_id, None, Some(&msg));
                return TasksSyncOutcome {
                    last_error: Some(msg),
                };
            }
            Err(RefreshError::Transient(msg)) => {
                let _ = store.set_account_sync_state(account_id, None, Some(&msg));
                return TasksSyncOutcome {
                    last_error: Some(msg),
                };
            }
        }
    }

    // 1. Flush due outbox items in FIFO order.
    let due_items = match store.list_due_outbox(account_id, now_ms()) {
        Ok(items) => items,
        Err(err) => {
            let _ = store.set_account_sync_state(account_id, None, Some(&err));
            return TasksSyncOutcome {
                last_error: Some(err),
            };
        }
    };

    for item in due_items {
        let res = execute_outbox_item(store, provider, &tokens.access_token, &item);
        match res {
            Ok(()) => {
                let _ = store.mark_outbox_done(item.id);
            }
            Err(GoogleTasksError::Unauthorized(_)) => match refresher.refresh(&tokens) {
                Ok(updated) => {
                    let _ = cal_store.save_account_tokens(account_id, &updated);
                    tokens = updated;
                    match execute_outbox_item(store, provider, &tokens.access_token, &item) {
                        Ok(()) => {
                            let _ = store.mark_outbox_done(item.id);
                        }
                        Err(e) => {
                            let msg = handle_outbox_error(store, cal_store, account_id, &item, e);
                            return TasksSyncOutcome {
                                last_error: Some(msg),
                            };
                        }
                    }
                }
                Err(RefreshError::ReauthRequired(msg)) => {
                    let _ = cal_store.update_account_sync_state(
                        account_id,
                        "reauth_required",
                        Some(&msg),
                        None,
                        None,
                    );
                    let _ = store.set_account_sync_state(account_id, None, Some(&msg));
                    return TasksSyncOutcome {
                        last_error: Some(msg),
                    };
                }
                Err(RefreshError::Transient(msg)) => {
                    let retry_at = now_ms() + backoff_ms(item.attempts);
                    let _ = store.mark_outbox_retry(item.id, &msg, retry_at);
                    let _ = store.set_account_sync_state(account_id, None, Some(&msg));
                    return TasksSyncOutcome {
                        last_error: Some(msg),
                    };
                }
            },
            Err(err) => {
                let fatal = matches!(
                    err,
                    GoogleTasksError::InsufficientScope(_) | GoogleTasksError::Transient(_)
                );
                let msg = handle_outbox_error(store, cal_store, account_id, &item, err);
                if fatal {
                    return TasksSyncOutcome {
                        last_error: Some(msg),
                    };
                }
            }
        }
    }

    // 2. Pull remote TaskLists and Tasks.
    let remote_lists = match call_with_refresh(
        cal_store,
        account_id,
        &mut tokens,
        refresher,
        |access_token| provider.list_task_lists(access_token),
    ) {
        Ok(lists) => lists,
        Err(msg) => {
            let _ = store.set_account_sync_state(account_id, None, Some(&msg));
            return TasksSyncOutcome {
                last_error: Some(msg),
            };
        }
    };

    let synced_lists = match store.reconcile_remote_lists(account_id, &remote_lists) {
        Ok(lists) => lists,
        Err(err) => {
            let _ = store.set_account_sync_state(account_id, None, Some(&err));
            return TasksSyncOutcome {
                last_error: Some(err),
            };
        }
    };

    for list in synced_lists {
        if list.external_id.starts_with("pending:") {
            continue;
        }
        let remote_tasks = match call_with_refresh(
            cal_store,
            account_id,
            &mut tokens,
            refresher,
            |access_token| provider.list_tasks(access_token, &list.external_id),
        ) {
            Ok(tasks) => tasks,
            Err(msg) => {
                let _ = store.set_account_sync_state(account_id, None, Some(&msg));
                return TasksSyncOutcome {
                    last_error: Some(msg),
                };
            }
        };
        if let Err(err) = store.reconcile_remote_tasks(account_id, &list.id, &remote_tasks) {
            let _ = store.set_account_sync_state(account_id, None, Some(&err));
            return TasksSyncOutcome {
                last_error: Some(err),
            };
        }
    }

    let _ = store.set_account_sync_state(account_id, Some(now_ms()), None);
    TasksSyncOutcome { last_error: None }
}

fn call_with_refresh<T, F>(
    cal_store: &CalendarStore,
    account_id: &str,
    tokens: &mut OAuthTokens,
    refresher: &dyn TasksTokenRefresher,
    f: F,
) -> Result<T, String>
where
    F: Fn(&str) -> Result<T, GoogleTasksError>,
{
    match f(&tokens.access_token) {
        Ok(val) => Ok(val),
        Err(GoogleTasksError::Unauthorized(_)) => {
            let refreshed = refresher.refresh(tokens).map_err(|e| match e {
                RefreshError::ReauthRequired(msg) => {
                    let _ = cal_store.update_account_sync_state(
                        account_id,
                        "reauth_required",
                        Some(&msg),
                        None,
                        None,
                    );
                    msg
                }
                RefreshError::Transient(msg) => msg,
            })?;
            let _ = cal_store.save_account_tokens(account_id, &refreshed);
            *tokens = refreshed;
            f(&tokens.access_token).map_err(|e| map_google_err_message(e))
        }
        Err(e) => Err(map_google_err_message(e)),
    }
}

fn map_google_err_message(err: GoogleTasksError) -> String {
    match err {
        GoogleTasksError::InsufficientScope(_) => {
            "当前 Google 授权不包含 Tasks 权限或未启用 Google Tasks API，请重新授权".into()
        }
        other => other.to_string(),
    }
}

fn handle_outbox_error(
    store: &Store,
    _cal_store: &CalendarStore,
    account_id: &str,
    item: &TasksOutboxItem,
    err: GoogleTasksError,
) -> String {
    match err {
        GoogleTasksError::InsufficientScope(_) => {
            let msg = "当前 Google 授权不包含 Tasks 权限，请点击重新授权".to_string();
            let _ = store.set_account_sync_state(account_id, None, Some(&msg));
            msg
        }
        GoogleTasksError::Transient(msg) => {
            let retry_at = now_ms() + backoff_ms(item.attempts);
            let _ = store.mark_outbox_retry(item.id, &msg, retry_at);
            let _ = store.set_account_sync_state(account_id, None, Some(&msg));
            msg
        }
        GoogleTasksError::NotFound(_) => {
            let _ = store.mark_outbox_done(item.id);
            String::new()
        }
        GoogleTasksError::Permanent(msg) | GoogleTasksError::Unauthorized(msg) => {
            let _ = store.mark_outbox_done(item.id);
            let _ = store.set_account_sync_state(account_id, None, Some(&msg));
            msg
        }
    }
}

fn backoff_ms(attempts: i64) -> i64 {
    match attempts {
        0 => 5_000,
        1 => 15_000,
        2 => 45_000,
        3 => 120_000,
        _ => 300_000,
    }
}

fn execute_outbox_item(
    store: &Store,
    provider: &GoogleTasksProvider,
    access_token: &str,
    item: &TasksOutboxItem,
) -> Result<(), GoogleTasksError> {
    match item.op.as_str() {
        "create_list" => {
            let Some(list) = store
                .get_list_including_deleted(&item.list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            if !list.external_id.starts_with("pending:") {
                return Ok(());
            }
            let payload: CreateListPayload = serde_json::from_str(&item.payload_json)
                .map_err(|e| GoogleTasksError::Permanent(e.to_string()))?;
            let remote = provider.create_task_list(access_token, &payload.title)?;
            store
                .update_list_after_remote_sync(&list.id, &remote)
                .map_err(GoogleTasksError::Permanent)?;
        }
        "update_list" => {
            let Some(list) = store
                .get_list(&item.list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            if list.external_id.starts_with("pending:") {
                return Err(GoogleTasksError::Transient("等待列表创建完成".into()));
            }
            let remote = provider.update_task_list(access_token, &list.external_id, &list.title)?;
            store
                .update_list_after_remote_sync(&list.id, &remote)
                .map_err(GoogleTasksError::Permanent)?;
        }
        "delete_list" => {
            let Some(list) = store
                .get_list_including_deleted(&item.list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            if !list.external_id.starts_with("pending:") {
                provider.delete_task_list(access_token, &list.external_id)?;
            }
        }
        "create_task" => {
            let Some(task_id) = item.task_id.as_deref() else {
                return Ok(());
            };
            let Some(task) = store
                .get_task(task_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            if task.external_id.is_some() {
                return Ok(());
            }
            let Some(list) = store
                .get_list(&task.list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            if list.external_id.starts_with("pending:") {
                return Err(GoogleTasksError::Transient("等待任务列表同步完成".into()));
            }
            let payload: CreateTaskPayload = serde_json::from_str(&item.payload_json)
                .map_err(|e| GoogleTasksError::Permanent(e.to_string()))?;
            let parent_ext = resolve_external_task_id(store, task.parent_id.as_deref().or(payload.parent_id.as_deref()))?;
            let prev_ext = resolve_external_task_id(store, payload.previous_task_id.as_deref())?;

            let remote = provider.create_task(
                access_token,
                &list.external_id,
                parent_ext.as_deref(),
                prev_ext.as_deref(),
                &task.title,
                task.notes.as_deref(),
                task.due_date.as_deref(),
            )?;
            store
                .update_task_after_remote_sync(&task.id, &remote)
                .map_err(GoogleTasksError::Permanent)?;

            if task.status == STATUS_COMPLETED {
                let patched = provider.patch_task(
                    access_token,
                    &list.external_id,
                    &remote.external_id,
                    None,
                    None,
                    Some(STATUS_COMPLETED),
                    None,
                )?;
                store
                    .update_task_after_remote_sync(&task.id, &patched)
                    .map_err(GoogleTasksError::Permanent)?;
            }
        }
        "patch_task" => {
            let Some(task_id) = item.task_id.as_deref() else {
                return Ok(());
            };
            let Some(task) = store
                .get_task(task_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            let Some(ref ext_id) = task.external_id else {
                return Err(GoogleTasksError::Transient("等待任务创建完成".into()));
            };
            let Some(list) = store
                .get_list(&task.list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            let status_str = if task.status == STATUS_COMPLETED {
                STATUS_COMPLETED
            } else {
                STATUS_NEEDS_ACTION
            };
            let remote = provider.patch_task(
                access_token,
                &list.external_id,
                ext_id,
                Some(&task.title),
                Some(task.notes.as_deref()),
                Some(status_str),
                Some(task.due_date.as_deref()),
            )?;
            store
                .update_task_after_remote_sync(&task.id, &remote)
                .map_err(GoogleTasksError::Permanent)?;
        }
        "move_task" => {
            let Some(task_id) = item.task_id.as_deref() else {
                return Ok(());
            };
            let Some(task) = store
                .get_task(task_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            let Some(ref ext_id) = task.external_id else {
                return Err(GoogleTasksError::Transient("等待任务创建完成".into()));
            };
            let payload: MoveTaskOutboxPayload = serde_json::from_str(&item.payload_json)
                .map_err(|e| GoogleTasksError::Permanent(e.to_string()))?;
            let Some(from_list) = store
                .get_list_including_deleted(&payload.from_list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            let Some(to_list) = store
                .get_list(&payload.to_list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            let dest_ext = if from_list.id != to_list.id {
                Some(to_list.external_id.as_str())
            } else {
                None
            };
            let parent_ext = resolve_external_task_id(store, payload.parent_id.as_deref())?;
            let prev_ext = resolve_external_task_id(store, payload.previous_task_id.as_deref())?;
            let remote = provider.move_task(
                access_token,
                &from_list.external_id,
                ext_id,
                parent_ext.as_deref(),
                prev_ext.as_deref(),
                dest_ext,
            )?;
            store
                .update_task_after_remote_sync(&task.id, &remote)
                .map_err(GoogleTasksError::Permanent)?;
        }
        "delete_task" => {
            let Some(task_id) = item.task_id.as_deref() else {
                return Ok(());
            };
            let Some(task) = store
                .get_task_including_deleted(task_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            let Some(ref ext_id) = task.external_id else {
                return Ok(());
            };
            let Some(list) = store
                .get_list_including_deleted(&task.list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            provider.delete_task(access_token, &list.external_id, ext_id)?;
        }
        "clear_completed" => {
            let Some(list) = store
                .get_list(&item.list_id)
                .map_err(GoogleTasksError::Permanent)?
            else {
                return Ok(());
            };
            if !list.external_id.starts_with("pending:") {
                provider.clear_completed(access_token, &list.external_id)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn resolve_external_task_id(
    store: &Store,
    local_id: Option<&str>,
) -> Result<Option<String>, GoogleTasksError> {
    let Some(id) = local_id.filter(|s| !s.trim().is_empty()) else {
        return Ok(None);
    };
    let Some(task) = store
        .get_task(id)
        .map_err(GoogleTasksError::Permanent)?
    else {
        return Ok(None);
    };
    Ok(task.external_id)
}
