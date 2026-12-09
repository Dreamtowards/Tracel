use crate::model::{now_ms, STATUS_COMPLETED, STATUS_NEEDS_ACTION};
use chrono::DateTime;
use reqwest::blocking::{Client, Response};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::time::Duration;
use url::Url;

const DEFAULT_GOOGLE_TASKS_API_BASE: &str = "https://tasks.googleapis.com/tasks/v1";

#[derive(Debug)]
pub enum GoogleTasksError {
    Unauthorized(String),
    InsufficientScope(String),
    NotFound(String),
    Transient(String),
    Permanent(String),
}

impl std::fmt::Display for GoogleTasksError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unauthorized(s)
            | Self::InsufficientScope(s)
            | Self::NotFound(s)
            | Self::Transient(s)
            | Self::Permanent(s) => f.write_str(s),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteTaskList {
    pub external_id: String,
    pub etag: Option<String>,
    pub title: String,
    pub updated_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteTask {
    pub external_id: String,
    pub etag: Option<String>,
    pub title: String,
    pub notes: Option<String>,
    pub status: String,
    pub external_parent_id: Option<String>,
    pub position: String,
    pub due_date: Option<String>,
    pub completed_at_ms: Option<i64>,
    pub deleted: bool,
    pub hidden: bool,
    pub web_view_link: Option<String>,
    pub updated_at_ms: i64,
}

pub struct GoogleTasksProvider {
    client: Client,
    base_url: String,
}

impl GoogleTasksProvider {
    pub fn new() -> Result<Self, String> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            client,
            base_url: DEFAULT_GOOGLE_TASKS_API_BASE.into(),
        })
    }

    pub fn with_base_url(base_url: String) -> Result<Self, String> {
        let mut p = Self::new()?;
        p.base_url = base_url.trim_end_matches('/').into();
        Ok(p)
    }

    fn endpoint(&self, path: &str) -> Result<Url, GoogleTasksError> {
        Url::parse(&format!("{}{}", self.base_url, path))
            .map_err(|e| GoogleTasksError::Permanent(e.to_string()))
    }

    pub fn list_task_lists(
        &self,
        access_token: &str,
    ) -> Result<Vec<RemoteTaskList>, GoogleTasksError> {
        let mut items = Vec::new();
        let mut page_token: Option<String> = None;

        loop {
            let mut url = self.endpoint("/users/@me/lists")?;
            {
                let mut q = url.query_pairs_mut();
                q.append_pair("maxResults", "100");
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
            let body: GoogleTaskListsResponse = parse_json_response(resp)?;
            for raw in body.items {
                items.push(parse_remote_list(raw));
            }
            if let Some(pt) = body.next_page_token.filter(|s| !s.is_empty()) {
                page_token = Some(pt);
            } else {
                break;
            }
        }
        Ok(items)
    }

    pub fn create_task_list(
        &self,
        access_token: &str,
        title: &str,
    ) -> Result<RemoteTaskList, GoogleTasksError> {
        let url = self.endpoint("/users/@me/lists")?;
        let resp = self
            .client
            .post(url)
            .bearer_auth(access_token)
            .json(&json!({ "title": title }))
            .send()
            .map_err(map_reqwest_err)?;
        let raw: GoogleTaskListRaw = parse_json_response(resp)?;
        Ok(parse_remote_list(raw))
    }

    pub fn update_task_list(
        &self,
        access_token: &str,
        list_external_id: &str,
        title: &str,
    ) -> Result<RemoteTaskList, GoogleTasksError> {
        let url = self.endpoint(&format!("/users/@me/lists/{}", encode_seg(list_external_id)))?;
        let resp = self
            .client
            .patch(url)
            .bearer_auth(access_token)
            .json(&json!({ "title": title }))
            .send()
            .map_err(map_reqwest_err)?;
        let raw: GoogleTaskListRaw = parse_json_response(resp)?;
        Ok(parse_remote_list(raw))
    }

    pub fn delete_task_list(
        &self,
        access_token: &str,
        list_external_id: &str,
    ) -> Result<(), GoogleTasksError> {
        let url = self.endpoint(&format!("/users/@me/lists/{}", encode_seg(list_external_id)))?;
        let resp = self
            .client
            .delete(url)
            .bearer_auth(access_token)
            .send()
            .map_err(map_reqwest_err)?;
        check_empty_response(resp)
    }

    pub fn list_tasks(
        &self,
        access_token: &str,
        list_external_id: &str,
    ) -> Result<Vec<RemoteTask>, GoogleTasksError> {
        let mut items = Vec::new();
        let mut page_token: Option<String> = None;

        loop {
            let mut url = self.endpoint(&format!("/lists/{}/tasks", encode_seg(list_external_id)))?;
            {
                let mut q = url.query_pairs_mut();
                q.append_pair("maxResults", "100");
                q.append_pair("showCompleted", "true");
                q.append_pair("showHidden", "false");
                q.append_pair("showDeleted", "false");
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
            let body: GoogleTasksResponse = parse_json_response(resp)?;
            for raw in body.items {
                let parsed = parse_remote_task(raw);
                if !parsed.deleted && !parsed.hidden {
                    items.push(parsed);
                }
            }
            if let Some(pt) = body.next_page_token.filter(|s| !s.is_empty()) {
                page_token = Some(pt);
            } else {
                break;
            }
        }
        Ok(items)
    }

    pub fn create_task(
        &self,
        access_token: &str,
        list_external_id: &str,
        parent_external_id: Option<&str>,
        previous_external_id: Option<&str>,
        title: &str,
        notes: Option<&str>,
        due_date: Option<&str>,
    ) -> Result<RemoteTask, GoogleTasksError> {
        let mut url = self.endpoint(&format!("/lists/{}/tasks", encode_seg(list_external_id)))?;
        {
            let mut q = url.query_pairs_mut();
            if let Some(parent) = parent_external_id.filter(|s| !s.is_empty()) {
                q.append_pair("parent", parent);
            }
            if let Some(prev) = previous_external_id.filter(|s| !s.is_empty()) {
                q.append_pair("previous", prev);
            }
        }
        let mut body = Map::new();
        body.insert("title".into(), Value::String(title.into()));
        if let Some(n) = notes.filter(|s| !s.is_empty()) {
            body.insert("notes".into(), Value::String(n.into()));
        }
        if let Some(due) = due_date.and_then(format_due_rfc3339) {
            body.insert("due".into(), Value::String(due));
        }

        let resp = self
            .client
            .post(url)
            .bearer_auth(access_token)
            .json(&Value::Object(body))
            .send()
            .map_err(map_reqwest_err)?;
        let raw: GoogleTaskRaw = parse_json_response(resp)?;
        Ok(parse_remote_task(raw))
    }

    pub fn patch_task(
        &self,
        access_token: &str,
        list_external_id: &str,
        task_external_id: &str,
        title: Option<&str>,
        notes: Option<Option<&str>>,
        status: Option<&str>,
        due_date: Option<Option<&str>>,
    ) -> Result<RemoteTask, GoogleTasksError> {
        let url = self.endpoint(&format!(
            "/lists/{}/tasks/{}",
            encode_seg(list_external_id),
            encode_seg(task_external_id)
        ))?;
        let mut body = Map::new();
        if let Some(t) = title {
            body.insert("title".into(), Value::String(t.into()));
        }
        if let Some(n) = notes {
            match n {
                Some(text) if !text.is_empty() => {
                    body.insert("notes".into(), Value::String(text.into()));
                }
                _ => {
                    body.insert("notes".into(), Value::String(String::new()));
                }
            }
        }
        if let Some(st) = status {
            body.insert("status".into(), Value::String(st.into()));
            if st == STATUS_NEEDS_ACTION {
                body.insert("completed".into(), Value::Null);
            }
        }
        if let Some(d) = due_date {
            match d.and_then(format_due_rfc3339) {
                Some(rfc) => {
                    body.insert("due".into(), Value::String(rfc));
                }
                None => {
                    body.insert("due".into(), Value::Null);
                }
            }
        }

        let resp = self
            .client
            .patch(url)
            .bearer_auth(access_token)
            .json(&Value::Object(body))
            .send()
            .map_err(map_reqwest_err)?;
        let raw: GoogleTaskRaw = parse_json_response(resp)?;
        Ok(parse_remote_task(raw))
    }

    pub fn move_task(
        &self,
        access_token: &str,
        list_external_id: &str,
        task_external_id: &str,
        parent_external_id: Option<&str>,
        previous_external_id: Option<&str>,
        destination_list_external_id: Option<&str>,
    ) -> Result<RemoteTask, GoogleTasksError> {
        let mut url = self.endpoint(&format!(
            "/lists/{}/tasks/{}/move",
            encode_seg(list_external_id),
            encode_seg(task_external_id)
        ))?;
        {
            let mut q = url.query_pairs_mut();
            if let Some(parent) = parent_external_id.filter(|s| !s.is_empty()) {
                q.append_pair("parent", parent);
            }
            if let Some(prev) = previous_external_id.filter(|s| !s.is_empty()) {
                q.append_pair("previous", prev);
            }
            if let Some(dest) = destination_list_external_id.filter(|s| !s.is_empty()) {
                q.append_pair("destinationTasklist", dest);
            }
        }
        let resp = self
            .client
            .post(url)
            .bearer_auth(access_token)
            .header("Content-Length", "0")
            .send()
            .map_err(map_reqwest_err)?;
        let raw: GoogleTaskRaw = parse_json_response(resp)?;
        Ok(parse_remote_task(raw))
    }

    pub fn delete_task(
        &self,
        access_token: &str,
        list_external_id: &str,
        task_external_id: &str,
    ) -> Result<(), GoogleTasksError> {
        let url = self.endpoint(&format!(
            "/lists/{}/tasks/{}",
            encode_seg(list_external_id),
            encode_seg(task_external_id)
        ))?;
        let resp = self
            .client
            .delete(url)
            .bearer_auth(access_token)
            .send()
            .map_err(map_reqwest_err)?;
        check_empty_response(resp)
    }

    pub fn clear_completed(
        &self,
        access_token: &str,
        list_external_id: &str,
    ) -> Result<(), GoogleTasksError> {
        let url = self.endpoint(&format!("/lists/{}/clear", encode_seg(list_external_id)))?;
        let resp = self
            .client
            .post(url)
            .bearer_auth(access_token)
            .header("Content-Length", "0")
            .send()
            .map_err(map_reqwest_err)?;
        check_empty_response(resp)
    }
}

fn encode_seg(raw: &str) -> String {
    url::form_urlencoded::byte_serialize(raw.as_bytes()).collect()
}

fn format_due_rfc3339(date: &str) -> Option<String> {
    let trimmed = date.trim();
    if trimmed.len() >= 10 && trimmed.as_bytes()[4] == b'-' && trimmed.as_bytes()[7] == b'-' {
        let ymd = &trimmed[..10];
        return Some(format!("{ymd}T00:00:00.000Z"));
    }
    None
}

fn parse_due_date(raw: Option<&str>) -> Option<String> {
    raw.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.len() >= 10 && trimmed.as_bytes()[4] == b'-' && trimmed.as_bytes()[7] == b'-' {
            Some(trimmed[..10].to_string())
        } else {
            None
        }
    })
}

fn parse_rfc3339_ms(raw: Option<&str>) -> Option<i64> {
    raw.and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.timestamp_millis())
}

fn parse_remote_list(raw: GoogleTaskListRaw) -> RemoteTaskList {
    RemoteTaskList {
        external_id: raw.id,
        etag: raw.etag,
        title: raw.title.unwrap_or_else(|| "Tasks".into()),
        updated_at_ms: parse_rfc3339_ms(raw.updated.as_deref()).unwrap_or_else(now_ms),
    }
}

fn parse_remote_task(raw: GoogleTaskRaw) -> RemoteTask {
    let status = match raw.status.as_deref() {
        Some(STATUS_COMPLETED) => STATUS_COMPLETED.into(),
        _ => STATUS_NEEDS_ACTION.into(),
    };
    RemoteTask {
        external_id: raw.id,
        etag: raw.etag,
        title: raw.title.unwrap_or_default(),
        notes: raw.notes.filter(|s| !s.is_empty()),
        status,
        external_parent_id: raw.parent.filter(|s| !s.is_empty()),
        position: raw.position.unwrap_or_default(),
        due_date: parse_due_date(raw.due.as_deref()),
        completed_at_ms: parse_rfc3339_ms(raw.completed.as_deref()),
        deleted: raw.deleted.unwrap_or(false),
        hidden: raw.hidden.unwrap_or(false),
        web_view_link: raw.web_view_link.filter(|s| !s.is_empty()),
        updated_at_ms: parse_rfc3339_ms(raw.updated.as_deref()).unwrap_or_else(now_ms),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleTaskListsResponse {
    #[serde(default)]
    items: Vec<GoogleTaskListRaw>,
    #[serde(default)]
    next_page_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleTaskListRaw {
    id: String,
    #[serde(default)]
    etag: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    updated: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleTasksResponse {
    #[serde(default)]
    items: Vec<GoogleTaskRaw>,
    #[serde(default)]
    next_page_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleTaskRaw {
    id: String,
    #[serde(default)]
    etag: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    parent: Option<String>,
    #[serde(default)]
    position: Option<String>,
    #[serde(default)]
    due: Option<String>,
    #[serde(default)]
    completed: Option<String>,
    #[serde(default)]
    deleted: Option<bool>,
    #[serde(default)]
    hidden: Option<bool>,
    #[serde(default)]
    web_view_link: Option<String>,
    #[serde(default)]
    updated: Option<String>,
}

#[derive(Deserialize)]
struct GoogleApiErrorEnvelope {
    error: Option<GoogleApiErrorBody>,
}

#[derive(Deserialize)]
struct GoogleApiErrorBody {
    #[serde(default)]
    message: String,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    errors: Vec<GoogleApiErrorItem>,
}

#[derive(Deserialize)]
struct GoogleApiErrorItem {
    #[serde(default)]
    reason: String,
}

fn map_reqwest_err(err: reqwest::Error) -> GoogleTasksError {
    GoogleTasksError::Transient(format!("Google Tasks 网络请求失败: {err}"))
}

fn parse_error_response(status: reqwest::StatusCode, text: &str) -> GoogleTasksError {
    let code = status.as_u16();
    let parsed: Option<GoogleApiErrorEnvelope> = serde_json::from_str(text).ok();
    let reason = parsed
        .as_ref()
        .and_then(|e| e.error.as_ref())
        .and_then(|b| b.errors.first())
        .map(|i| i.reason.as_str())
        .unwrap_or("");
    let g_status = parsed
        .as_ref()
        .and_then(|e| e.error.as_ref())
        .and_then(|b| b.status.as_deref())
        .unwrap_or("");
    let message = parsed
        .as_ref()
        .and_then(|e| e.error.as_ref())
        .map(|b| b.message.clone())
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| format!("HTTP {code}"));

    if code == 401 {
        return GoogleTasksError::Unauthorized(message);
    }
    if code == 403
        && (reason == "insufficientPermissions"
            || reason == "ACCESS_TOKEN_SCOPE_INSUFFICIENT"
            || g_status == "PERMISSION_DENIED"
            || message.contains("insufficient authentication scopes")
            || message.contains("Tasks API has not been used"))
    {
        return GoogleTasksError::InsufficientScope(message);
    }
    if code == 404 || code == 410 {
        return GoogleTasksError::NotFound(message);
    }
    if code == 429 || status.is_server_error() {
        return GoogleTasksError::Transient(message);
    }
    GoogleTasksError::Permanent(message)
}

fn parse_json_response<T: for<'de> Deserialize<'de>>(
    resp: Response,
) -> Result<T, GoogleTasksError> {
    let status = resp.status();
    let text = resp
        .text()
        .map_err(|e| GoogleTasksError::Transient(e.to_string()))?;
    if !status.is_success() {
        return Err(parse_error_response(status, &text));
    }
    serde_json::from_str(&text)
        .map_err(|e| GoogleTasksError::Permanent(format!("Google Tasks 响应解析失败: {e}")))
}

fn check_empty_response(resp: Response) -> Result<(), GoogleTasksError> {
    let status = resp.status();
    if status.is_success() {
        return Ok(());
    }
    let text = resp
        .text()
        .map_err(|e| GoogleTasksError::Transient(e.to_string()))?;
    Err(parse_error_response(status, &text))
}
