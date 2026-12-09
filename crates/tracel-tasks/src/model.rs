use serde::{Deserialize, Serialize};

pub const PROVIDER_LOCAL: &str = "local";
pub const PROVIDER_GOOGLE: &str = "google";

pub const LOCAL_ACCOUNT_ID: &str = "local";
pub const DEFAULT_LOCAL_LIST_ID: &str = "local-tasks";

pub const STATUS_NEEDS_ACTION: &str = "needsAction";
pub const STATUS_COMPLETED: &str = "completed";

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskAccount {
    pub id: String,
    pub provider: String,
    pub email: Option<String>,
    pub display_name: String,
    pub status: String,
    pub has_tasks_scope: bool,
    pub last_error: Option<String>,
    pub last_synced_at_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskList {
    pub id: String,
    pub account_id: String,
    pub provider: String,
    pub external_id: String,
    pub title: String,
    pub is_default: bool,
    pub position: String,
    pub sync_status: String,
    pub updated_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: String,
    pub list_id: String,
    pub account_id: String,
    pub provider: String,
    pub external_id: Option<String>,
    pub etag: Option<String>,
    pub title: String,
    pub notes: Option<String>,
    pub status: String,
    pub parent_id: Option<String>,
    pub external_parent_id: Option<String>,
    pub position: String,
    pub due_date: Option<String>,
    pub due_time: Option<String>,
    pub completed_at_ms: Option<i64>,
    pub web_view_link: Option<String>,
    pub sync_status: String,
    pub updated_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksSyncStatus {
    pub pending_outbox_count: i64,
    pub syncing: bool,
    pub last_error: Option<String>,
    pub last_synced_at_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksBootstrapPayload {
    pub accounts: Vec<TaskAccount>,
    pub lists: Vec<TaskList>,
    pub tasks: Vec<TaskItem>,
    pub sync: TasksSyncStatus,
    pub oauth_configured: bool,
    pub oauth_client_id_hint: Option<String>,
    pub oauth_source: Option<String>,
    pub oauth_has_custom_config: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskListDraft {
    pub account_id: Option<String>,
    pub title: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskListPatch {
    pub title: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDraft {
    pub list_id: String,
    pub title: String,
    pub notes: Option<String>,
    pub due_date: Option<String>,
    pub due_time: Option<String>,
    pub parent_id: Option<String>,
    pub previous_task_id: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskPatch {
    pub title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub notes: Option<Option<String>>,
    pub status: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub due_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub due_time: Option<Option<String>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskMoveRequest {
    pub task_id: String,
    pub destination_list_id: Option<String>,
    pub parent_id: Option<String>,
    pub previous_task_id: Option<String>,
}
