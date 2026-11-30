//! Runs the official Agent SDK in an empty workspace, using the CLI's local login.
use crate::{process, Reading, Window, WindowBalance};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::Duration,
};

const SDK_PACKAGE: &str = "node_modules/@qoder-ai/qoder-agent-sdk";
const SDK_ENTRY: &str = "dist/index.js";
pub const CLI_REQUIRED: &str =
    "未找到原生 Qoder CLI，请安装并登录，或用 TRACEL_QODER_CLI_PATH 指定 CLI 的绝对路径";

pub fn executable() -> Option<PathBuf> {
    let configured = std::env::var_os("TRACEL_QODER_CLI_PATH").map(PathBuf::from);
    configured
        .into_iter()
        .chain(
            ["qodercli", "qoder"]
                .into_iter()
                .filter_map(process::executable),
        )
        .find(|path| path.is_absolute() && path.is_file() && native_executable(path))
}

fn native_executable(path: &Path) -> bool {
    !cfg!(windows)
        || path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
}

fn sdk_entry(node: &Path) -> Option<PathBuf> {
    let configured = std::env::var_os("TRACEL_QODER_SDK_PATH").map(PathBuf::from);
    configured
        .into_iter()
        .chain(
            std::env::var_os("APPDATA")
                .map(|appdata| PathBuf::from(appdata).join("npm").join(SDK_PACKAGE)),
        )
        .chain(node.parent().map(|dir| dir.join(SDK_PACKAGE)))
        .filter(|root| root.is_absolute())
        .map(|root| root.join(SDK_ENTRY))
        .find(|entry| entry.is_file())
}

fn runtime() -> Result<(PathBuf, PathBuf), &'static str> {
    let node = process::executable("node")
        .filter(|path| native_executable(path))
        .ok_or("Qoder 额度查询需要 Node.js 18 或更新版本，且 node.exe 可从 PATH 找到")?;
    let sdk = sdk_entry(&node)
        .ok_or("未找到 Qoder Agent SDK。请安装官方 SDK，或用 TRACEL_QODER_SDK_PATH 指定 SDK 包目录后重启 Tracel")?;
    Ok((node, sdk))
}

pub fn setup_issue(has_cli: bool) -> Option<&'static str> {
    if has_cli {
        runtime().err()
    } else {
        Some(CLI_REQUIRED)
    }
}

pub fn read(path: &Path, cancelled: Arc<AtomicBool>) -> Result<Reading, (&'static str, String)> {
    let (node, sdk) = runtime().map_err(|error| ("configuration_required", error.into()))?;
    let mut command = Command::new(node);
    command
        .args([
            "--input-type=module",
            "--eval",
            include_str!("qoder_bridge.mjs"),
            "--",
        ])
        .arg(sdk)
        .arg(path);
    for key in [
        "NODE_OPTIONS",
        "NODE_PATH",
        "QODER_PERSONAL_ACCESS_TOKEN",
        "OPENCODE_GO_API_KEY",
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "GOOGLE_API_KEY",
        "GEMINI_API_KEY",
    ] {
        command.env_remove(key);
    }
    let bytes = process::bounded_output(command, "Qoder SDK", Duration::from_secs(30), cancelled)
        .map_err(|error| ("query_failed", error))?;
    let value = serde_json::from_slice(&bytes).map_err(|_| {
        (
            "query_failed",
            "Qoder SDK 未返回额度；请确认已在终端登录 Qoder CLI，且 SDK 与 CLI 版本兼容".into(),
        )
    })?;
    parse(&value).map_err(|error| ("query_failed", error))
}

fn parse(value: &Value) -> Result<Reading, String> {
    let account_id = value["userId"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control))
        .ok_or("Qoder 未返回有效的账号标识；请检查 CLI 登录状态")?;
    let mut windows = Vec::new();
    for (id, name) in [
        ("userQuota", "套餐积分"),
        ("addOnQuota", "加量包"),
        ("orgResourcePackage", "组织资源包"),
    ] {
        let bucket = &value[id];
        if bucket["available"].as_bool() == Some(false) {
            continue;
        }
        let Some(total) = bucket["total"].as_f64().filter(|total| *total > 0.) else {
            continue;
        };
        let Some(remaining) = bucket["remaining"]
            .as_f64()
            .filter(|remaining| (0. ..=total).contains(remaining))
        else {
            continue;
        };
        windows.push(Window {
            id: id.into(),
            name: name.into(),
            remaining: remaining / total * 100.,
            resets_at: None,
            cycle_ms: None,
            cadence: None,
            balance: Some(WindowBalance::Credits {
                remaining,
                limit: total,
            }),
        });
    }
    if windows.is_empty() {
        return Err("Qoder 未返回可计量的账户积分".into());
    }
    let plan = value["userType"]
        .as_str()
        .filter(|plan| plan.len() <= 64 && !plan.chars().any(char::is_control))
        .unwrap_or("");
    Ok(Reading {
        account_id: account_id.into(),
        account_name: String::new(),
        plan: plan.into(),
        windows,
        reset_credits: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn missing_native_cli_is_reported_before_runtime_checks() {
        assert_eq!(setup_issue(false), Some(CLI_REQUIRED));
    }

    #[test]
    fn distinguishes_quota_buckets_from_session_totals() {
        let usage = json!({
            "userId": "fixture-user", "userType": "pro",
            "userQuota": {"total": 500, "remaining": 125},
            "addOnQuota": {"total": 30, "remaining": 0},
            "orgResourcePackage": {"total": 100, "remaining": 80, "available": false}
        });
        let reading = parse(&usage).unwrap();
        assert_eq!(reading.windows.len(), 2);
        assert_eq!(reading.windows[0].remaining, 25.);
        assert_eq!(reading.windows[1].remaining, 0.);
        assert_eq!(
            reading.windows[1].balance,
            Some(WindowBalance::Credits {
                remaining: 0.,
                limit: 30.
            })
        );
        let wire = serde_json::to_value(&reading).unwrap();
        assert_eq!(
            wire["windows"][0]["balance"],
            json!({"unit": "credits", "remaining": 125.0, "limit": 500.0})
        );
        assert!(reading
            .windows
            .iter()
            .all(|bucket| bucket.resets_at.is_none()));
        assert!(
            parse(&json!({"userId": "fixture-user", "session": {"total_credits": 17}})).is_err()
        );
    }
}
