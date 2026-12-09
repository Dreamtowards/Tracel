use crate::google::{RemoteTask, RemoteTaskList};
use crate::model::{
    now_ms, TaskAccount, TaskDraft, TaskItem, TaskList, TaskListDraft, TaskListPatch,
    TaskMoveRequest, TaskPatch, TasksBootstrapPayload, TasksSyncStatus, DEFAULT_LOCAL_LIST_ID,
    LOCAL_ACCOUNT_ID, PROVIDER_GOOGLE, PROVIDER_LOCAL, STATUS_COMPLETED, STATUS_NEEDS_ACTION,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use tracel_calendar::{oauth::has_tasks_scope, store::Store as CalendarStore};
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct TasksOutboxItem {
    pub id: i64,
    pub account_id: String,
    pub list_id: String,
    pub task_id: Option<String>,
    pub op: String,
    pub payload_json: String,
    pub attempts: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTaskOutboxPayload {
    pub from_list_id: String,
    pub to_list_id: String,
    pub parent_id: Option<String>,
    pub previous_task_id: Option<String>,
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
        if version > 2 {
            return Err("Tasks database was created by a newer Tracel version".into());
        }
        if version == 2 {
            return Ok(Self(db));
        }
        if version == 1 {
            let tx = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| e.to_string())?;
            tx.execute_batch(
                "ALTER TABLE tasks ADD COLUMN due_time TEXT;
                 PRAGMA user_version = 2;",
            )
            .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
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
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(Self(db));
        }

        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS task_lists (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL,
                provider TEXT NOT NULL,
                external_id TEXT NOT NULL,
                title TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0,
                position TEXT NOT NULL DEFAULT '0000001000',
                etag TEXT,
                sync_status TEXT NOT NULL DEFAULT 'local',
                deleted INTEGER NOT NULL DEFAULT 0,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                UNIQUE(account_id, external_id)
            );
            CREATE INDEX IF NOT EXISTS idx_task_lists_account
                ON task_lists(account_id, deleted, position);

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                list_id TEXT NOT NULL REFERENCES task_lists(id) ON DELETE CASCADE,
                account_id TEXT NOT NULL,
                provider TEXT NOT NULL,
                external_id TEXT,
                etag TEXT,
                title TEXT NOT NULL,
                notes TEXT,
                status TEXT NOT NULL DEFAULT 'needsAction',
                parent_id TEXT,
                external_parent_id TEXT,
                position TEXT NOT NULL DEFAULT '0000001000',
                due_date TEXT,
                due_time TEXT,
                completed_at_ms INTEGER,
                deleted INTEGER NOT NULL DEFAULT 0,
                hidden INTEGER NOT NULL DEFAULT 0,
                web_view_link TEXT,
                sync_status TEXT NOT NULL DEFAULT 'local',
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tasks_list
                ON tasks(list_id, deleted, hidden, position);
            CREATE INDEX IF NOT EXISTS idx_tasks_parent
                ON tasks(parent_id);
            CREATE INDEX IF NOT EXISTS idx_tasks_external
                ON tasks(list_id, external_id);

            CREATE TABLE IF NOT EXISTS tasks_sync_state (
                account_id TEXT PRIMARY KEY,
                last_synced_at_ms INTEGER,
                last_error TEXT,
                updated_at_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tasks_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL,
                list_id TEXT NOT NULL,
                task_id TEXT,
                op TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                next_retry_at_ms INTEGER NOT NULL DEFAULT 0,
                last_error TEXT,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tasks_outbox_due
                ON tasks_outbox(account_id, next_retry_at_ms, id);

            PRAGMA user_version = 2;",
        )
        .map_err(|e| e.to_string())?;

        let now = now_ms();
        tx.execute(
            "INSERT OR IGNORE INTO task_lists(
                id, account_id, provider, external_id, title, is_default, position, sync_status, deleted, created_at_ms, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, 1, '0000001000', 'local', 0, ?6, ?6)",
            params![
                DEFAULT_LOCAL_LIST_ID,
                LOCAL_ACCOUNT_ID,
                PROVIDER_LOCAL,
                DEFAULT_LOCAL_LIST_ID,
                "My Tasks",
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())?;
        Ok(Self(db))
    }

    pub fn bootstrap(
        &self,
        cal_store: &CalendarStore,
        syncing: bool,
        worker_last_error: Option<String>,
    ) -> Result<TasksBootstrapPayload, String> {
        let sync_states = self.load_sync_states()?;
        let cal_accounts = cal_store.list_accounts()?;
        let mut accounts = Vec::with_capacity(cal_accounts.len());
        let mut last_synced_at_ms: Option<i64> = None;
        let mut account_error: Option<String> = None;

        for acc in cal_accounts {
            if acc.provider == PROVIDER_LOCAL {
                accounts.push(TaskAccount {
                    id: acc.id,
                    provider: acc.provider,
                    email: acc.email,
                    display_name: acc.display_name,
                    status: "local".into(),
                    has_tasks_scope: true,
                    last_error: None,
                    last_synced_at_ms: None,
                });
                continue;
            }
            let tokens = cal_store.load_account_tokens(&acc.id).ok().flatten();
            let scope_ok = tokens.as_ref().map(has_tasks_scope).unwrap_or(false);
            let sync_row = sync_states.get(&acc.id);
            let synced_at = sync_row.and_then(|s| s.0);
            let tasks_err = sync_row.and_then(|s| s.1.clone());
            if let Some(ts) = synced_at {
                last_synced_at_ms = Some(last_synced_at_ms.map_or(ts, |prev| prev.max(ts)));
            }
            let status = if acc.status == "reauth_required" {
                "reauth_required".into()
            } else if !scope_ok {
                "missing_tasks_scope".into()
            } else if tasks_err.is_some() {
                "error".into()
            } else {
                acc.status
            };
            if account_error.is_none() {
                account_error = tasks_err.clone();
            }
            accounts.push(TaskAccount {
                id: acc.id,
                provider: acc.provider,
                email: acc.email,
                display_name: acc.display_name,
                status,
                has_tasks_scope: scope_ok,
                last_error: tasks_err,
                last_synced_at_ms: synced_at,
            });
        }

        let lists = self.list_all_lists()?;
        let tasks = self.list_all_tasks()?;
        let pending_outbox_count: i64 = self
            .0
            .query_row("SELECT count(*) FROM tasks_outbox", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;

        let effective_oauth = cal_store.effective_google_oauth_client_with_source()?;
        let oauth_has_custom_config = cal_store.load_google_oauth_client_config()?.is_some();
        let (oauth_configured, oauth_client_id_hint, oauth_source) = match effective_oauth {
            Some((cfg, source)) => (
                true,
                Some(mask_client_id(&cfg.client_id)),
                Some(source.to_string()),
            ),
            None => (false, None, None),
        };

        Ok(TasksBootstrapPayload {
            accounts,
            lists,
            tasks,
            sync: TasksSyncStatus {
                pending_outbox_count,
                syncing,
                last_error: worker_last_error.or(account_error),
                last_synced_at_ms,
            },
            oauth_configured,
            oauth_client_id_hint,
            oauth_source,
            oauth_has_custom_config,
        })
    }

    fn load_sync_states(&self) -> Result<HashMap<String, (Option<i64>, Option<String>)>, String> {
        let mut stmt = self
            .0
            .prepare("SELECT account_id, last_synced_at_ms, last_error FROM tasks_sync_state")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<i64>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::new();
        for row in rows {
            let (id, ts, err) = row.map_err(|e| e.to_string())?;
            map.insert(id, (ts, err));
        }
        Ok(map)
    }

    pub fn set_account_sync_state(
        &self,
        account_id: &str,
        last_synced_at_ms: Option<i64>,
        last_error: Option<&str>,
    ) -> Result<(), String> {
        let now = now_ms();
        self.0
            .execute(
                "INSERT INTO tasks_sync_state(account_id, last_synced_at_ms, last_error, updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(account_id) DO UPDATE SET
                    last_synced_at_ms = COALESCE(excluded.last_synced_at_ms, tasks_sync_state.last_synced_at_ms),
                    last_error = excluded.last_error,
                    updated_at_ms = excluded.updated_at_ms",
                params![account_id, last_synced_at_ms, last_error, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn purge_removed_google_accounts(&mut self, cal_store: &CalendarStore) -> Result<(), String> {
        let valid_ids: HashSet<String> = cal_store
            .list_accounts()?
            .into_iter()
            .map(|a| a.id)
            .collect();
        let existing_accounts: Vec<String> = {
            let mut stmt = self
                .0
                .prepare("SELECT DISTINCT account_id FROM task_lists WHERE provider = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([PROVIDER_GOOGLE], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        for acc_id in existing_accounts {
            if !valid_ids.contains(&acc_id) {
                let tx = self
                    .0
                    .transaction_with_behavior(TransactionBehavior::Immediate)
                    .map_err(|e| e.to_string())?;
                tx.execute("DELETE FROM task_lists WHERE account_id = ?1", [&acc_id])
                    .map_err(|e| e.to_string())?;
                tx.execute("DELETE FROM tasks_outbox WHERE account_id = ?1", [&acc_id])
                    .map_err(|e| e.to_string())?;
                tx.execute(
                    "DELETE FROM tasks_sync_state WHERE account_id = ?1",
                    [&acc_id],
                )
                .map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    pub fn list_all_lists(&self) -> Result<Vec<TaskList>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, account_id, provider, external_id, title, is_default, position, sync_status, updated_at_ms
                 FROM task_lists
                 WHERE deleted = 0
                 ORDER BY CASE WHEN provider = 'google' THEN 0 ELSE 1 END, is_default DESC, position ASC, created_at_ms ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_task_list_row)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_list(&self, id: &str) -> Result<Option<TaskList>, String> {
        self.0
            .query_row(
                "SELECT id, account_id, provider, external_id, title, is_default, position, sync_status, updated_at_ms
                 FROM task_lists WHERE id = ?1 AND deleted = 0",
                [id],
                map_task_list_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn list_all_tasks(&self) -> Result<Vec<TaskItem>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, list_id, account_id, provider, external_id, etag, title, notes, status,
                        parent_id, external_parent_id, position, due_date, due_time, completed_at_ms,
                        web_view_link, sync_status, updated_at_ms
                 FROM tasks
                 WHERE deleted = 0 AND hidden = 0
                 ORDER BY position ASC, created_at_ms ASC, id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_task_row)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_task(&self, id: &str) -> Result<Option<TaskItem>, String> {
        self.0
            .query_row(
                "SELECT id, list_id, account_id, provider, external_id, etag, title, notes, status,
                        parent_id, external_parent_id, position, due_date, due_time, completed_at_ms,
                        web_view_link, sync_status, updated_at_ms
                 FROM tasks WHERE id = ?1 AND deleted = 0",
                [id],
                map_task_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn create_list(&mut self, draft: TaskListDraft) -> Result<TaskList, String> {
        let title = draft.title.trim().to_string();
        if title.is_empty() {
            return Err("列表名称不能为空".into());
        }
        let account_id = draft
            .account_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| LOCAL_ACCOUNT_ID.to_string());
        let provider = if account_id == LOCAL_ACCOUNT_ID {
            PROVIDER_LOCAL.to_string()
        } else {
            PROVIDER_GOOGLE.to_string()
        };
        let now = now_ms();
        let id = format!("list:{}", Uuid::new_v4());
        let external_id = if provider == PROVIDER_LOCAL {
            id.clone()
        } else {
            format!("pending:{id}")
        };
        let sync_status = if provider == PROVIDER_LOCAL {
            "local"
        } else {
            "pending"
        };

        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let next_pos = next_list_position(&tx, &account_id)?;
        tx.execute(
            "INSERT INTO task_lists(
                id, account_id, provider, external_id, title, is_default, position, sync_status, deleted, created_at_ms, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, 0, ?8, ?8)",
            params![id, account_id, provider, external_id, title, next_pos, sync_status, now],
        )
        .map_err(|e| e.to_string())?;

        if provider == PROVIDER_GOOGLE {
            enqueue_outbox(
                &tx,
                &account_id,
                &id,
                None,
                "create_list",
                &serde_json::json!({ "title": title }).to_string(),
                now,
            )?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        self.get_list(&id)?
            .ok_or_else(|| "创建任务列表失败".into())
    }

    pub fn update_list(&mut self, id: &str, patch: TaskListPatch) -> Result<TaskList, String> {
        let title = patch.title.trim().to_string();
        if title.is_empty() {
            return Err("列表名称不能为空".into());
        }
        let existing = self
            .get_list(id)?
            .ok_or_else(|| "任务列表不存在".to_string())?;
        let now = now_ms();
        let sync_status = if existing.provider == PROVIDER_LOCAL {
            "local"
        } else {
            "pending"
        };
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE task_lists SET title = ?2, sync_status = ?3, updated_at_ms = ?4 WHERE id = ?1",
            params![id, title, sync_status, now],
        )
        .map_err(|e| e.to_string())?;
        if existing.provider == PROVIDER_GOOGLE {
            enqueue_outbox(
                &tx,
                &existing.account_id,
                id,
                None,
                "update_list",
                &serde_json::json!({ "title": title }).to_string(),
                now,
            )?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        self.get_list(id)?
            .ok_or_else(|| "更新任务列表失败".into())
    }

    pub fn delete_list(&mut self, id: &str) -> Result<(), String> {
        let existing = self
            .get_list(id)?
            .ok_or_else(|| "任务列表不存在".to_string())?;
        if existing.is_default {
            return Err("默认任务列表不能删除".into());
        }
        let same_account_count: i64 = self
            .0
            .query_row(
                "SELECT count(*) FROM task_lists WHERE account_id = ?1 AND deleted = 0",
                [&existing.account_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if same_account_count <= 1 {
            return Err("至少保留一个任务列表".into());
        }
        let now = now_ms();
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE task_lists SET deleted = 1, sync_status = 'pending', updated_at_ms = ?2 WHERE id = ?1",
            params![id, now],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE tasks SET deleted = 1, updated_at_ms = ?2 WHERE list_id = ?1",
            params![id, now],
        )
        .map_err(|e| e.to_string())?;
        if existing.provider == PROVIDER_GOOGLE {
            if existing.external_id.starts_with("pending:") {
                tx.execute("DELETE FROM tasks_outbox WHERE list_id = ?1", [id])
                    .map_err(|e| e.to_string())?;
            } else {
                tx.execute(
                    "DELETE FROM tasks_outbox WHERE list_id = ?1 AND task_id IS NOT NULL",
                    [id],
                )
                .map_err(|e| e.to_string())?;
                enqueue_outbox(
                    &tx,
                    &existing.account_id,
                    id,
                    None,
                    "delete_list",
                    "{}",
                    now,
                )?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn create_task(&mut self, draft: TaskDraft) -> Result<TaskItem, String> {
        let title = draft.title.trim().to_string();
        if title.is_empty() {
            return Err("任务标题不能为空".into());
        }
        let list = self
            .get_list(&draft.list_id)?
            .ok_or_else(|| "任务列表不存在".to_string())?;

        let parent_id = draft.parent_id.filter(|s| !s.trim().is_empty());
        let mut external_parent_id: Option<String> = None;
        if let Some(ref pid) = parent_id {
            let parent = self
                .get_task(pid)?
                .ok_or_else(|| "父任务不存在".to_string())?;
            if parent.list_id != list.id {
                return Err("父任务必须在同一个列表中".into());
            }
            if parent.parent_id.is_some() {
                return Err("Google Tasks 仅支持一层子任务".into());
            }
            if parent.status == STATUS_COMPLETED {
                return Err("已完成的任务不能添加子任务".into());
            }
            external_parent_id = parent.external_id;
        }

        let due_time = normalize_due_time(draft.due_time.as_deref());
        let mut due_date = normalize_due_date(draft.due_date.as_deref());
        if due_time.is_some() && due_date.is_none() {
            due_date = Some(chrono::Local::now().format("%Y-%m-%d").to_string());
        }
        let notes = draft.notes.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let now = now_ms();
        let id = format!("task:{}", Uuid::new_v4());
        let sync_status = if list.provider == PROVIDER_LOCAL {
            "local"
        } else {
            "pending"
        };

        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;

        let mut siblings = list_active_sibling_ids(&tx, &list.id, parent_id.as_deref(), None)?;
        let insert_idx = match draft.previous_task_id.as_deref() {
            Some(prev) => siblings
                .iter()
                .position(|s| s == prev)
                .map(|i| i + 1)
                .unwrap_or(0),
            None => 0,
        };
        siblings.insert(insert_idx, id.clone());

        tx.execute(
            "INSERT INTO tasks(
                id, list_id, account_id, provider, external_id, etag, title, notes, status,
                parent_id, external_parent_id, position, due_date, due_time, completed_at_ms, deleted, hidden,
                web_view_link, sync_status, created_at_ms, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5, ?6, ?7, ?8, ?9, '0000000000', ?10, ?11, NULL, 0, 0, NULL, ?12, ?13, ?13)",
            params![
                id,
                list.id,
                list.account_id,
                list.provider,
                title,
                notes,
                STATUS_NEEDS_ACTION,
                parent_id,
                external_parent_id,
                due_date,
                due_time,
                sync_status,
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        reindex_sibling_positions(&tx, &siblings)?;

        if list.provider == PROVIDER_GOOGLE {
            let previous_task_id = if insert_idx > 0 {
                siblings.get(insert_idx - 1).cloned()
            } else {
                None
            };
            enqueue_outbox(
                &tx,
                &list.account_id,
                &list.id,
                Some(&id),
                "create_task",
                &serde_json::json!({
                    "parentId": parent_id,
                    "previousTaskId": previous_task_id,
                })
                .to_string(),
                now,
            )?;
        }

        tx.commit().map_err(|e| e.to_string())?;
        self.get_task(&id)?
            .ok_or_else(|| "创建任务失败".into())
    }

    pub fn update_task(&mut self, id: &str, patch: TaskPatch) -> Result<TaskItem, String> {
        let existing = self
            .get_task(id)?
            .ok_or_else(|| "任务不存在".to_string())?;
        let now = now_ms();

        let next_title = match patch.title {
            Some(t) => {
                let trimmed = t.trim().to_string();
                if trimmed.is_empty() {
                    return Err("任务标题不能为空".into());
                }
                trimmed
            }
            None => existing.title.clone(),
        };
        let next_notes = match patch.notes {
            Some(n) => n.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            None => existing.notes.clone(),
        };
        let mut next_due = match patch.due_date {
            Some(d) => normalize_due_date(d.as_deref()),
            None => existing.due_date.clone(),
        };
        let next_due_time = match patch.due_time {
            Some(t) => normalize_due_time(t.as_deref()),
            None => {
                if next_due.is_none() {
                    None
                } else {
                    existing.due_time.clone()
                }
            }
        };
        if next_due_time.is_some() && next_due.is_none() {
            next_due = Some(chrono::Local::now().format("%Y-%m-%d").to_string());
        }
        let next_status = match patch.status {
            Some(ref s) if s == STATUS_COMPLETED || s == STATUS_NEEDS_ACTION => s.clone(),
            Some(_) => return Err("无效的任务状态".into()),
            None => existing.status.clone(),
        };
        let next_completed_at_ms = if next_status == STATUS_COMPLETED {
            existing.completed_at_ms.or(Some(now))
        } else {
            None
        };
        let sync_status = if existing.provider == PROVIDER_LOCAL {
            "local"
        } else {
            "pending"
        };

        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE tasks
             SET title = ?2, notes = ?3, status = ?4, due_date = ?5, due_time = ?6, completed_at_ms = ?7,
                 sync_status = ?8, updated_at_ms = ?9
             WHERE id = ?1",
            params![
                id,
                next_title,
                next_notes,
                next_status,
                next_due,
                next_due_time,
                next_completed_at_ms,
                sync_status,
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        if existing.provider == PROVIDER_GOOGLE {
            enqueue_outbox(
                &tx,
                &existing.account_id,
                &existing.list_id,
                Some(id),
                "patch_task",
                "{}",
                now,
            )?;
        }

        tx.commit().map_err(|e| e.to_string())?;
        self.get_task(id)?.ok_or_else(|| "更新任务失败".into())
    }

    pub fn move_task(&mut self, req: TaskMoveRequest) -> Result<TaskItem, String> {
        let task = self
            .get_task(&req.task_id)?
            .ok_or_else(|| "任务不存在".to_string())?;
        let target_list_id = req
            .destination_list_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&task.list_id)
            .to_string();
        let source_list = self
            .get_list(&task.list_id)?
            .ok_or_else(|| "源列表不存在".to_string())?;
        let target_list = self
            .get_list(&target_list_id)?
            .ok_or_else(|| "目标列表不存在".to_string())?;
        if source_list.account_id != target_list.account_id {
            return Err("暂不支持跨账号移动任务".into());
        }

        let target_parent_id = req.parent_id.filter(|s| !s.trim().is_empty());
        let child_count: i64 = self
            .0
            .query_row(
                "SELECT count(*) FROM tasks WHERE parent_id = ?1 AND deleted = 0 AND hidden = 0",
                [&task.id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;

        let mut external_parent_id: Option<String> = None;
        if let Some(ref pid) = target_parent_id {
            if pid == &task.id {
                return Err("不能将任务设为自己的子任务".into());
            }
            if task.status == STATUS_COMPLETED {
                return Err("已完成的任务不能作为子任务".into());
            }
            if child_count > 0 {
                return Err("含子任务的父任务只能位于顶层（Google Tasks 仅支持一层子任务）".into());
            }
            let parent = self
                .get_task(pid)?
                .ok_or_else(|| "目标父任务不存在".to_string())?;
            if parent.list_id != target_list_id {
                return Err("父任务必须在同一个列表中".into());
            }
            if parent.parent_id.is_some() {
                return Err("Google Tasks 仅支持一层子任务".into());
            }
            if parent.status == STATUS_COMPLETED {
                return Err("不能将任务移动到已完成任务下面".into());
            }
            external_parent_id = parent.external_id;
        }

        let previous_task_id = req
            .previous_task_id
            .filter(|s| !s.trim().is_empty() && s != &task.id);

        let now = now_ms();
        let sync_status = if target_list.provider == PROVIDER_LOCAL {
            "local"
        } else {
            "pending"
        };

        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;

        let mut siblings = list_active_sibling_ids(
            &tx,
            &target_list_id,
            target_parent_id.as_deref(),
            Some(&task.id),
        )?;
        let insert_idx = match previous_task_id.as_deref() {
            Some(prev) => siblings
                .iter()
                .position(|s| s == prev)
                .map(|i| i + 1)
                .unwrap_or(siblings.len()),
            None => 0,
        };
        let resolved_prev = if insert_idx > 0 {
            siblings.get(insert_idx - 1).cloned()
        } else {
            None
        };
        siblings.insert(insert_idx, task.id.clone());

        tx.execute(
            "UPDATE tasks
             SET list_id = ?2, parent_id = ?3, external_parent_id = ?4, sync_status = ?5, updated_at_ms = ?6
             WHERE id = ?1",
            params![
                task.id,
                target_list_id,
                target_parent_id,
                external_parent_id,
                sync_status,
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        if target_list_id != task.list_id && child_count > 0 {
            tx.execute(
                "UPDATE tasks SET list_id = ?2, sync_status = ?3, updated_at_ms = ?4 WHERE parent_id = ?1",
                params![task.id, target_list_id, sync_status, now],
            )
            .map_err(|e| e.to_string())?;
        }

        reindex_sibling_positions(&tx, &siblings)?;

        if target_list.provider == PROVIDER_GOOGLE {
            let payload = MoveTaskOutboxPayload {
                from_list_id: task.list_id.clone(),
                to_list_id: target_list_id.clone(),
                parent_id: target_parent_id.clone(),
                previous_task_id: resolved_prev,
            };
            enqueue_outbox(
                &tx,
                &target_list.account_id,
                &target_list_id,
                Some(&task.id),
                "move_task",
                &serde_json::to_string(&payload).map_err(|e| e.to_string())?,
                now,
            )?;
        }

        tx.commit().map_err(|e| e.to_string())?;
        self.get_task(&task.id)?
            .ok_or_else(|| "移动任务失败".into())
    }

    pub fn delete_task(&mut self, id: &str) -> Result<(), String> {
        let existing = self
            .get_task(id)?
            .ok_or_else(|| "任务不存在".to_string())?;
        let now = now_ms();
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE tasks SET deleted = 1, sync_status = 'pending', updated_at_ms = ?2
             WHERE id = ?1 OR parent_id = ?1",
            params![id, now],
        )
        .map_err(|e| e.to_string())?;

        if existing.provider == PROVIDER_GOOGLE {
            if existing.external_id.is_none() {
                tx.execute("DELETE FROM tasks_outbox WHERE task_id = ?1", [id])
                    .map_err(|e| e.to_string())?;
            } else {
                tx.execute(
                    "DELETE FROM tasks_outbox WHERE task_id = ?1 AND op != 'delete_task'",
                    [id],
                )
                .map_err(|e| e.to_string())?;
                enqueue_outbox(
                    &tx,
                    &existing.account_id,
                    &existing.list_id,
                    Some(id),
                    "delete_task",
                    "{}",
                    now,
                )?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn clear_completed(&mut self, list_id: &str) -> Result<(), String> {
        let list = self
            .get_list(list_id)?
            .ok_or_else(|| "任务列表不存在".to_string())?;
        let now = now_ms();
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE tasks SET hidden = 1, updated_at_ms = ?2
             WHERE list_id = ?1 AND status = 'completed' AND deleted = 0",
            params![list_id, now],
        )
        .map_err(|e| e.to_string())?;
        if list.provider == PROVIDER_GOOGLE {
            enqueue_outbox(
                &tx,
                &list.account_id,
                list_id,
                None,
                "clear_completed",
                "{}",
                now,
            )?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn list_due_outbox(&self, account_id: &str, now: i64) -> Result<Vec<TasksOutboxItem>, String> {
        let mut stmt = self
            .0
            .prepare(
                "SELECT id, account_id, list_id, task_id, op, payload_json, attempts
                 FROM tasks_outbox
                 WHERE account_id = ?1 AND next_retry_at_ms <= ?2
                 ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![account_id, now], |r| {
                Ok(TasksOutboxItem {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    list_id: r.get(2)?,
                    task_id: r.get(3)?,
                    op: r.get(4)?,
                    payload_json: r.get(5)?,
                    attempts: r.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn next_due_outbox_ms(&self) -> Result<Option<i64>, String> {
        self.0
            .query_row("SELECT MIN(next_retry_at_ms) FROM tasks_outbox", [], |r| {
                r.get(0)
            })
            .map_err(|e| e.to_string())
    }

    pub fn get_list_including_deleted(&self, id: &str) -> Result<Option<TaskList>, String> {
        self.0
            .query_row(
                "SELECT id, account_id, provider, external_id, title, is_default, position, sync_status, updated_at_ms
                 FROM task_lists WHERE id = ?1",
                [id],
                map_task_list_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn get_task_including_deleted(&self, id: &str) -> Result<Option<TaskItem>, String> {
        self.0
            .query_row(
                "SELECT id, list_id, account_id, provider, external_id, etag, title, notes, status,
                        parent_id, external_parent_id, position, due_date, due_time, completed_at_ms,
                        web_view_link, sync_status, updated_at_ms
                 FROM tasks WHERE id = ?1",
                [id],
                map_task_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn mark_outbox_done(&self, outbox_id: i64) -> Result<(), String> {
        self.0
            .execute("DELETE FROM tasks_outbox WHERE id = ?1", [outbox_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn mark_outbox_retry(
        &self,
        outbox_id: i64,
        err: &str,
        next_retry_at_ms: i64,
    ) -> Result<(), String> {
        self.0
            .execute(
                "UPDATE tasks_outbox
                 SET attempts = attempts + 1, next_retry_at_ms = ?2, last_error = ?3, updated_at_ms = ?4
                 WHERE id = ?1",
                params![outbox_id, next_retry_at_ms, err, now_ms()],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn update_list_after_remote_sync(
        &self,
        local_id: &str,
        remote: &RemoteTaskList,
    ) -> Result<(), String> {
        self.0
            .execute(
                "UPDATE task_lists
                 SET external_id = ?2, title = ?3, etag = ?4, sync_status = 'synced', updated_at_ms = ?5
                 WHERE id = ?1",
                params![local_id, remote.external_id, remote.title, remote.etag, remote.updated_at_ms],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn update_task_after_remote_sync(
        &self,
        local_id: &str,
        remote: &RemoteTask,
    ) -> Result<(), String> {
        let now = now_ms();
        self.0
            .execute(
                "UPDATE tasks
                 SET external_id = ?2, etag = ?3, position = ?4, external_parent_id = ?5,
                     web_view_link = ?6, sync_status = 'synced', updated_at_ms = ?7
                 WHERE id = ?1",
                params![
                    local_id,
                    remote.external_id,
                    remote.etag,
                    remote.position,
                    remote.external_parent_id,
                    remote.web_view_link,
                    remote.updated_at_ms.max(now)
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn reconcile_remote_lists(
        &mut self,
        account_id: &str,
        remote_lists: &[RemoteTaskList],
    ) -> Result<Vec<TaskList>, String> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let now = now_ms();

        let pending_list_ids: HashSet<String> = {
            let mut stmt = tx
                .prepare("SELECT list_id FROM tasks_outbox WHERE account_id = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([account_id], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<HashSet<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let mut seen_external_ids = HashSet::new();
        for (idx, remote) in remote_lists.iter().enumerate() {
            seen_external_ids.insert(remote.external_id.clone());
            let pos = format!("{:010}", (idx + 1) * 1000);
            let existing_id: Option<String> = tx
                .query_row(
                    "SELECT id FROM task_lists WHERE account_id = ?1 AND external_id = ?2",
                    params![account_id, remote.external_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(id) = existing_id {
                if !pending_list_ids.contains(&id) {
                    tx.execute(
                        "UPDATE task_lists
                         SET title = ?2, etag = ?3, position = ?4, is_default = ?5,
                             sync_status = 'synced', deleted = 0, updated_at_ms = ?6
                         WHERE id = ?1",
                        params![
                            id,
                            remote.title,
                            remote.etag,
                            pos,
                            i64::from(idx == 0),
                            remote.updated_at_ms
                        ],
                    )
                    .map_err(|e| e.to_string())?;
                }
            } else {
                let id = format!("list:{}", Uuid::new_v4());
                tx.execute(
                    "INSERT INTO task_lists(
                        id, account_id, provider, external_id, title, is_default, position, etag,
                        sync_status, deleted, created_at_ms, updated_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'synced', 0, ?9, ?9)",
                    params![
                        id,
                        account_id,
                        PROVIDER_GOOGLE,
                        remote.external_id,
                        remote.title,
                        i64::from(idx == 0),
                        pos,
                        remote.etag,
                        now
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
        }

        // Remove lists deleted on Google that have no pending outbox entries.
        let existing_rows: Vec<(String, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, external_id FROM task_lists
                     WHERE account_id = ?1 AND provider = ?2 AND deleted = 0",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![account_id, PROVIDER_GOOGLE], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        for (id, ext_id) in existing_rows {
            if !seen_external_ids.contains(&ext_id) && !pending_list_ids.contains(&id) {
                tx.execute("DELETE FROM task_lists WHERE id = ?1", [&id])
                    .map_err(|e| e.to_string())?;
            }
        }

        tx.commit().map_err(|e| e.to_string())?;
        let mut lists = self.list_all_lists()?;
        lists.retain(|l| l.account_id == account_id);
        Ok(lists)
    }

    pub fn reconcile_remote_tasks(
        &mut self,
        account_id: &str,
        list_id: &str,
        remote_tasks: &[RemoteTask],
    ) -> Result<(), String> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;

        let pending_task_ids: HashSet<String> = {
            let mut stmt = tx
                .prepare(
                    "SELECT task_id FROM tasks_outbox WHERE account_id = ?1 AND task_id IS NOT NULL",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([account_id], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<HashSet<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let mut ext_to_local: HashMap<String, String> = HashMap::new();
        {
            let mut stmt = tx
                .prepare("SELECT id, external_id FROM tasks WHERE list_id = ?1 AND external_id IS NOT NULL")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([list_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            for row in rows {
                let (id, ext_id) = row.map_err(|e| e.to_string())?;
                ext_to_local.insert(ext_id, id);
            }
        }

        let now = now_ms();
        let mut seen_external_ids = HashSet::new();
        for remote in remote_tasks {
            seen_external_ids.insert(remote.external_id.clone());
            let local_id = ext_to_local
                .get(&remote.external_id)
                .cloned()
                .unwrap_or_else(|| format!("task:{}", Uuid::new_v4()));
            ext_to_local.insert(remote.external_id.clone(), local_id.clone());

            if pending_task_ids.contains(&local_id) {
                continue;
            }

            tx.execute(
                "INSERT INTO tasks(
                    id, list_id, account_id, provider, external_id, etag, title, notes, status,
                    parent_id, external_parent_id, position, due_date, completed_at_ms,
                    deleted, hidden, web_view_link, sync_status, created_at_ms, updated_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11, ?12, ?13, 0, 0, ?14, 'synced', ?15, ?16)
                 ON CONFLICT(id) DO UPDATE SET
                    list_id = excluded.list_id,
                    etag = excluded.etag,
                    title = excluded.title,
                    notes = excluded.notes,
                    status = excluded.status,
                    external_parent_id = excluded.external_parent_id,
                    position = excluded.position,
                    due_date = excluded.due_date,
                    due_time = CASE WHEN excluded.due_date IS NOT NULL AND excluded.due_date = tasks.due_date THEN tasks.due_time ELSE NULL END,
                    completed_at_ms = excluded.completed_at_ms,
                    deleted = 0,
                    hidden = 0,
                    web_view_link = excluded.web_view_link,
                    sync_status = 'synced',
                    updated_at_ms = excluded.updated_at_ms",
                params![
                    local_id,
                    list_id,
                    account_id,
                    PROVIDER_GOOGLE,
                    remote.external_id,
                    remote.etag,
                    remote.title,
                    remote.notes,
                    remote.status,
                    remote.external_parent_id,
                    remote.position,
                    remote.due_date,
                    remote.completed_at_ms,
                    remote.web_view_link,
                    now,
                    remote.updated_at_ms
                ],
            )
            .map_err(|e| e.to_string())?;
        }

        // Resolve parent_id links from external_parent_id for non-pending rows.
        let rows_to_link: Vec<(String, Option<String>)> = {
            let mut stmt = tx
                .prepare("SELECT id, external_parent_id FROM tasks WHERE list_id = ?1 AND deleted = 0")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([list_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
                })
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        for (id, ext_parent) in rows_to_link {
            if pending_task_ids.contains(&id) {
                continue;
            }
            let local_parent = ext_parent.and_then(|ep| ext_to_local.get(&ep).cloned());
            tx.execute(
                "UPDATE tasks SET parent_id = ?2 WHERE id = ?1",
                params![id, local_parent],
            )
            .map_err(|e| e.to_string())?;
        }

        // Remove remote tasks that are no longer on Google (e.g. cleared or deleted elsewhere).
        let existing_tasks: Vec<(String, Option<String>)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, external_id FROM tasks
                     WHERE list_id = ?1 AND provider = ?2 AND deleted = 0",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![list_id, PROVIDER_GOOGLE], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
                })
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        for (id, ext_id) in existing_tasks {
            if let Some(eid) = ext_id {
                if !seen_external_ids.contains(&eid) && !pending_task_ids.contains(&id) {
                    tx.execute("DELETE FROM tasks WHERE id = ?1", [&id])
                        .map_err(|e| e.to_string())?;
                }
            }
        }

        tx.commit().map_err(|e| e.to_string())
    }
}

fn map_task_list_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TaskList> {
    Ok(TaskList {
        id: row.get(0)?,
        account_id: row.get(1)?,
        provider: row.get(2)?,
        external_id: row.get(3)?,
        title: row.get(4)?,
        is_default: row.get::<_, i64>(5)? != 0,
        position: row.get(6)?,
        sync_status: row.get(7)?,
        updated_at_ms: row.get(8)?,
    })
}

fn map_task_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TaskItem> {
    Ok(TaskItem {
        id: row.get(0)?,
        list_id: row.get(1)?,
        account_id: row.get(2)?,
        provider: row.get(3)?,
        external_id: row.get(4)?,
        etag: row.get(5)?,
        title: row.get(6)?,
        notes: row.get(7)?,
        status: row.get(8)?,
        parent_id: row.get(9)?,
        external_parent_id: row.get(10)?,
        position: row.get(11)?,
        due_date: row.get(12)?,
        due_time: row.get(13)?,
        completed_at_ms: row.get(14)?,
        web_view_link: row.get(15)?,
        sync_status: row.get(16)?,
        updated_at_ms: row.get(17)?,
    })
}

fn enqueue_outbox(
    tx: &Transaction<'_>,
    account_id: &str,
    list_id: &str,
    task_id: Option<&str>,
    op: &str,
    payload_json: &str,
    now: i64,
) -> Result<(), String> {
    tx.execute(
        "INSERT INTO tasks_outbox(
            account_id, list_id, task_id, op, payload_json, attempts, next_retry_at_ms, last_error, created_at_ms, updated_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, NULL, ?6, ?6)",
        params![account_id, list_id, task_id, op, payload_json, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn next_list_position(tx: &Transaction<'_>, account_id: &str) -> Result<String, String> {
    let count: i64 = tx
        .query_row(
            "SELECT count(*) FROM task_lists WHERE account_id = ?1 AND deleted = 0",
            [account_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(format!("{:010}", (count + 1) * 1000))
}

fn list_active_sibling_ids(
    tx: &Transaction<'_>,
    list_id: &str,
    parent_id: Option<&str>,
    exclude_task_id: Option<&str>,
) -> Result<Vec<String>, String> {
    let mut ids = Vec::new();
    match parent_id {
        Some(pid) => {
            let mut stmt = tx
                .prepare(
                    "SELECT id FROM tasks
                     WHERE list_id = ?1 AND parent_id = ?2 AND deleted = 0 AND hidden = 0 AND status = 'needsAction'
                     ORDER BY position ASC, created_at_ms ASC, id ASC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![list_id, pid], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            for r in rows {
                let id = r.map_err(|e| e.to_string())?;
                if exclude_task_id != Some(id.as_str()) {
                    ids.push(id);
                }
            }
        }
        None => {
            let mut stmt = tx
                .prepare(
                    "SELECT id FROM tasks
                     WHERE list_id = ?1 AND parent_id IS NULL AND deleted = 0 AND hidden = 0 AND status = 'needsAction'
                     ORDER BY position ASC, created_at_ms ASC, id ASC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([list_id], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            for r in rows {
                let id = r.map_err(|e| e.to_string())?;
                if exclude_task_id != Some(id.as_str()) {
                    ids.push(id);
                }
            }
        }
    }
    Ok(ids)
}

fn reindex_sibling_positions(tx: &Transaction<'_>, sibling_ids: &[String]) -> Result<(), String> {
    for (idx, id) in sibling_ids.iter().enumerate() {
        let pos = format!("{:010}", (idx + 1) * 1000);
        tx.execute("UPDATE tasks SET position = ?2 WHERE id = ?1", params![id, pos])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn normalize_due_date(raw: Option<&str>) -> Option<String> {
    raw.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.len() == 10
            && trimmed.as_bytes()[4] == b'-'
            && trimmed.as_bytes()[7] == b'-'
            && chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").is_ok()
        {
            Some(trimmed.to_string())
        } else {
            None
        }
    })
}

fn normalize_due_time(raw: Option<&str>) -> Option<String> {
    raw.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.len() == 5
            && trimmed.as_bytes()[2] == b':'
            && chrono::NaiveTime::parse_from_str(trimmed, "%H:%M").is_ok()
        {
            Some(trimmed.to_string())
        } else {
            None
        }
    })
}

fn mask_client_id(id: &str) -> String {
    let trimmed = id.trim();
    if trimmed.len() <= 16 {
        return trimmed.to_string();
    }
    format!(
        "{}…{}",
        &trimmed[..8],
        &trimmed[trimmed.len().saturating_sub(10)..]
    )
}
