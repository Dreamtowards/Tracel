use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use tracel_calendar::{
    oauth::{RefreshError, GOOGLE_TASKS_SCOPE},
    secrets::OAuthTokens,
    store::Store as CalendarStore,
};
use tracel_tasks::{
    google::GoogleTasksProvider,
    model::{
        TaskDraft, TaskListDraft, TaskMoveRequest, TaskPatch, DEFAULT_LOCAL_LIST_ID,
        STATUS_COMPLETED, STATUS_NEEDS_ACTION,
    },
    store::Store as TasksStore,
    sync::{sync_google_tasks_account, TasksTokenRefresher},
};

fn temp_db_paths(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
    let dir = std::env::temp_dir().join(format!("tracel_tasks_test_{tag}_{}", uuid::Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&dir);
    (
        dir.join("calendar.sqlite3"),
        dir.join("tasks.sqlite3"),
        dir,
    )
}

struct DummyRefresher;
impl TasksTokenRefresher for DummyRefresher {
    fn refresh(&self, existing: &OAuthTokens) -> Result<OAuthTokens, RefreshError> {
        Ok(OAuthTokens {
            access_token: "refreshed-token".into(),
            refresh_token: existing.refresh_token.clone(),
            expires_at_ms: i64::MAX / 2,
            scope: existing.scope.clone(),
        })
    }
}

#[test]
fn local_parent_child_move_and_depth_guard() {
    let (_cal_path, tasks_path, dir) = temp_db_paths("local_tree");
    let mut store = TasksStore::open(&tasks_path).unwrap();

    let p1 = store
        .create_task(TaskDraft {
            list_id: DEFAULT_LOCAL_LIST_ID.into(),
            title: "Parent 1".into(),
            notes: None,
            due_date: Some("2026-12-10".into()),
            due_time: Some("14:30".into()),
            parent_id: None,
            previous_task_id: None,
        })
        .unwrap();
    let p2 = store
        .create_task(TaskDraft {
            list_id: DEFAULT_LOCAL_LIST_ID.into(),
            title: "Parent 2".into(),
            notes: None,
            due_date: None,
            due_time: None,
            parent_id: None,
            previous_task_id: Some(p1.id.clone()),
        })
        .unwrap();

    // Move p2 under p1 as a subtask.
    let moved_child = store
        .move_task(TaskMoveRequest {
            task_id: p2.id.clone(),
            destination_list_id: None,
            parent_id: Some(p1.id.clone()),
            previous_task_id: None,
        })
        .unwrap();
    assert_eq!(moved_child.parent_id.as_deref(), Some(p1.id.as_str()));

    // Cannot create a sub-subtask under p2.
    let sub_err = store.create_task(TaskDraft {
        list_id: DEFAULT_LOCAL_LIST_ID.into(),
        title: "Too deep".into(),
        notes: None,
        due_date: None,
        due_time: None,
        parent_id: Some(p2.id.clone()),
        previous_task_id: None,
    });
    assert!(sub_err.is_err());

    // Cannot move p1 (which now has child p2) under another root task p3.
    let p3 = store
        .create_task(TaskDraft {
            list_id: DEFAULT_LOCAL_LIST_ID.into(),
            title: "Parent 3".into(),
            notes: None,
            due_date: None,
            due_time: None,
            parent_id: None,
            previous_task_id: Some(p1.id.clone()),
        })
        .unwrap();
    let nest_parent_err = store.move_task(TaskMoveRequest {
        task_id: p1.id.clone(),
        destination_list_id: None,
        parent_id: Some(p3.id.clone()),
        previous_task_id: None,
    });
    assert!(nest_parent_err.is_err());

    // Move p2 back out to root level before p1.
    let promoted = store
        .move_task(TaskMoveRequest {
            task_id: p2.id.clone(),
            destination_list_id: None,
            parent_id: None,
            previous_task_id: None,
        })
        .unwrap();
    assert_eq!(promoted.parent_id, None);

    // Move p1 + create list and move cross-list.
    let list2 = store
        .create_list(TaskListDraft {
            account_id: None,
            title: "Secondary".into(),
        })
        .unwrap();
    let moved_list = store
        .move_task(TaskMoveRequest {
            task_id: p1.id.clone(),
            destination_list_id: Some(list2.id.clone()),
            parent_id: None,
            previous_task_id: None,
        })
        .unwrap();
    assert_eq!(moved_list.list_id, list2.id);

    // Complete and clear completed.
    let done = store
        .update_task(
            &p2.id,
            TaskPatch {
                status: Some(STATUS_COMPLETED.into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(done.status, STATUS_COMPLETED);
    store.clear_completed(DEFAULT_LOCAL_LIST_ID).unwrap();
    let remaining = store.list_all_tasks().unwrap();
    assert!(remaining.iter().all(|t| t.id != p2.id));

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn google_tasks_sync_pulls_lists_and_parent_child_tasks_and_pushes_moves() {
    let (cal_path, tasks_path, dir) = temp_db_paths("google_sync");
    let cal_store = CalendarStore::open(&cal_path).unwrap();
    let acc = cal_store
        .upsert_google_account(
            "tasks@example.com",
            "Tasks User",
            &OAuthTokens {
                access_token: "tok-1".into(),
                refresh_token: Some("ref-1".into()),
                expires_at_ms: i64::MAX / 2,
                scope: Some(format!("openid email {GOOGLE_TASKS_SCOPE}")),
            },
        )
        .unwrap();

    let recorded_requests: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let req_log = recorded_requests.clone();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = thread::spawn(move || {
        for _ in 0..8 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let first_line = req.lines().next().unwrap_or("").to_string();
            req_log.lock().unwrap().push(first_line.clone());

            let body = if first_line.starts_with("GET /users/@me/lists") {
                r#"{"items":[{"id":"glist-1","title":"Inbox","updated":"2026-12-09T10:00:00.000Z"}]}"#
            } else if first_line.starts_with("GET /lists/glist-1/tasks") {
                assert!(first_line.contains("showCompleted=true"));
                assert!(first_line.contains("showHidden=true"));
                r#"{"items":[
                    {"id":"gtask-parent","title":"Plan trip","position":"00000000000000000001","status":"needsAction","due":"2026-12-15T00:00:00.000Z","updated":"2026-12-09T10:00:00.000Z"},
                    {"id":"gtask-child","title":"Book flight","parent":"gtask-parent","position":"00000000000000000001","status":"needsAction","updated":"2026-12-09T10:00:00.000Z"},
                    {"id":"gtask-done-hidden","title":"Past completed task","position":"00000000000000000002","status":"completed","hidden":true,"completed":"2026-12-08T10:00:00.000Z","updated":"2026-12-08T10:00:00.000Z"}
                ]}"#
            } else if first_line.starts_with("POST /lists/glist-1/tasks/gtask-child/move") {
                r#"{"id":"gtask-child","title":"Book flight","position":"00000000000000000002","status":"needsAction","updated":"2026-12-09T10:05:00.000Z"}"#
            } else {
                "{}"
            };

            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(resp.as_bytes());
        }
    });

    let provider = GoogleTasksProvider::with_base_url(format!("http://127.0.0.1:{port}")).unwrap();
    let mut store = TasksStore::open(&tasks_path).unwrap();

    // First sync pulls lists & hierarchical tasks.
    let outcome = sync_google_tasks_account(&mut store, &cal_store, &provider, &DummyRefresher, &acc.id);
    assert_eq!(outcome.last_error, None);

    let boot = store.bootstrap(&cal_store, false, None).unwrap();
    let glist = boot.lists.iter().find(|l| l.external_id == "glist-1").unwrap();
    let parent = boot.tasks.iter().find(|t| t.external_id.as_deref() == Some("gtask-parent")).unwrap();
    let child = boot.tasks.iter().find(|t| t.external_id.as_deref() == Some("gtask-child")).unwrap();
    let done_hidden = boot.tasks.iter().find(|t| t.external_id.as_deref() == Some("gtask-done-hidden")).unwrap();
    assert_eq!(child.parent_id.as_deref(), Some(parent.id.as_str()));
    assert_eq!(parent.due_date.as_deref(), Some("2026-12-15"));
    assert_eq!(parent.status, STATUS_NEEDS_ACTION);
    assert_eq!(done_hidden.status, STATUS_COMPLETED);

    // Promote child to root after parent locally, then sync to flush move outbox.
    store
        .move_task(TaskMoveRequest {
            task_id: child.id.clone(),
            destination_list_id: Some(glist.id.clone()),
            parent_id: None,
            previous_task_id: Some(parent.id.clone()),
        })
        .unwrap();

    let outcome2 = sync_google_tasks_account(&mut store, &cal_store, &provider, &DummyRefresher, &acc.id);
    assert_eq!(outcome2.last_error, None);
    drop(server);

    let log = recorded_requests.lock().unwrap();
    assert!(log.iter().any(|l| l.contains("/tasks/gtask-child/move?previous=gtask-parent")));

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn detects_missing_tasks_scope_on_existing_calendar_account() {
    let (cal_path, tasks_path, dir) = temp_db_paths("missing_scope");
    let cal_store = CalendarStore::open(&cal_path).unwrap();
    let acc = cal_store
        .upsert_google_account(
            "calonly@example.com",
            "Cal Only",
            &OAuthTokens {
                access_token: "tok".into(),
                refresh_token: Some("ref".into()),
                expires_at_ms: i64::MAX / 2,
                scope: Some("https://www.googleapis.com/auth/calendar openid email".into()),
            },
        )
        .unwrap();

    let mut store = TasksStore::open(&tasks_path).unwrap();
    let provider = GoogleTasksProvider::new().unwrap();
    let outcome = sync_google_tasks_account(&mut store, &cal_store, &provider, &DummyRefresher, &acc.id);
    assert!(outcome.last_error.is_some());

    let boot = store.bootstrap(&cal_store, false, None).unwrap();
    let google_acc = boot.accounts.iter().find(|a| a.id == acc.id).unwrap();
    assert!(!google_acc.has_tasks_scope);
    assert_eq!(google_acc.status, "missing_tasks_scope");

    let _ = std::fs::remove_dir_all(dir);
}
