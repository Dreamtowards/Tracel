//! Version-gated `/usage` command, never a model prompt or a local-auth workaround.
use crate::{
    process::{agy_output, AgyOperation},
    Reading, Window,
};
use serde_json::Value;
use std::{
    path::Path,
    sync::{atomic::AtomicBool, Arc},
};

pub fn read(path: &Path, cancelled: Arc<AtomicBool>) -> Result<Reading, String> {
    let version = agy_output(path, AgyOperation::Version, cancelled.clone())?;
    if !supports_usage(&String::from_utf8_lossy(&version)) {
        return Err(
            "额度查询需要正式版 agy 1.1.11 或更高版本；无法确认版本时不会执行 /usage".into(),
        );
    }
    let bytes = agy_output(path, AgyOperation::Usage, cancelled)?;
    let value: Value =
        serde_json::from_slice(&bytes).map_err(|_| "Antigravity CLI 未返回有效的额度 JSON")?;
    parse(&value)
}

fn supports_usage(text: &str) -> bool {
    text.split_whitespace()
        .filter_map(|token| {
            let parts: Vec<_> = token.trim_start_matches('v').split('.').collect();
            if parts.len() != 3 {
                return None;
            }
            Some((
                parts[0].parse::<u32>().ok()?,
                parts[1].parse::<u32>().ok()?,
                parts[2].parse::<u32>().ok()?,
            ))
        })
        .any(|version| version >= (1, 1, 11))
}

fn parse(value: &Value) -> Result<Reading, String> {
    if value["status"] != "SUCCESS"
        || value["command"]["name"] != "usage"
        || value["num_turns"].as_u64().is_some_and(|n| n != 0)
        || value["usage"]["total_tokens"]
            .as_u64()
            .is_some_and(|n| n != 0)
    {
        return Err("Antigravity CLI 未返回成功的只读 usage 命令报告".into());
    }
    let groups = value["command"]["data"]["groups"]
        .as_array()
        .ok_or("Antigravity CLI 额度分组缺失")?;
    let mut windows = Vec::new();
    let mut ids = std::collections::HashSet::new();
    for group in groups.iter().take(64) {
        let group_name = group["name"].as_str().unwrap_or("额度");
        for bucket in group["buckets"].as_array().into_iter().flatten().take(64) {
            if bucket["disabled"].as_bool() == Some(true) {
                continue;
            }
            let Some(remaining) = bucket["remaining_fraction"]
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=1.0).contains(n))
            else {
                continue;
            };
            let Some(id) = bucket["id"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 200)
            else {
                continue;
            };
            if !ids.insert(id.to_string()) {
                return Err("Antigravity CLI 额度窗口标识重复".into());
            }
            let resets_at = bucket["reset_time"]
                .as_str()
                .and_then(|s| {
                    time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                        .ok()
                })
                .and_then(|t| u64::try_from(t.unix_timestamp_nanos() / 1_000_000).ok());
            windows.push(Window {
                id: id.into(),
                name: format!(
                    "{} · {}",
                    group_name.chars().take(100).collect::<String>(),
                    bucket["name"]
                        .as_str()
                        .unwrap_or(id)
                        .chars()
                        .take(100)
                        .collect::<String>()
                ),
                remaining: remaining * 100.0,
                resets_at,
                cycle_ms: None,
                cadence: None,
                balance: None,
            });
        }
    }
    if windows.is_empty() {
        return Err("Antigravity CLI 没有返回可用的额度读数（缺失、禁用或格式变化）".into());
    }
    // The official print report has no verified account identity. Do not invent an email/plan.
    Ok(Reading {
        account_id: "cli-local-unverified".into(),
        account_name: "本机 CLI（未提供账号身份）".into(),
        plan: String::new(),
        windows,
        reset_credits: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn version_gate_rejects_unknown_old_and_prerelease() {
        for text in ["", "1.1.10", "1.2.2-preview", "some 1.2"] {
            assert!(!supports_usage(text));
        }
        for text in ["1.1.11", "agy version v1.2.2", "2.0.0"] {
            assert!(supports_usage(text));
        }
    }
    fn report() -> Value {
        json!({"status":"SUCCESS","num_turns":0,"command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-weekly","name":"每周","remaining_fraction":0.86,"reset_time":"2026-12-01T12:00:00Z"},{"id":"gemini-5h","remaining_fraction":0.0},{"id":"disabled","disabled":true,"remaining_fraction":1.0},{"id":"missing"}]}]}}})
    }
    #[test]
    fn measured_buckets_preserve_zero_and_unknown_identity() {
        let reading = parse(&report()).unwrap();
        assert_eq!(reading.windows.len(), 2);
        assert_eq!(reading.windows[0].remaining, 86.0);
        assert_eq!(reading.windows[1].remaining, 0.0);
        assert!(reading.windows[0].resets_at.is_some());
        assert!(reading.windows[1].resets_at.is_none());
        assert!(reading.reset_credits.is_none());
        assert_eq!(reading.account_id, "cli-local-unverified");
    }
    #[test]
    fn refuses_prompt_output_failed_commands_and_invalid_percentages() {
        let mut value = report();
        value["command"]["name"] = json!("credits");
        assert!(parse(&value).is_err());
        let mut value = report();
        value["num_turns"] = json!(1);
        assert!(parse(&value).is_err());
        let mut value = report();
        value["status"] = json!("ERROR");
        assert!(parse(&value).is_err());
        let mut value = report();
        value["command"]["data"]["groups"][0]["buckets"] =
            json!([{"id":"bad","remaining_fraction":1.2}]);
        assert!(parse(&value).is_err());
    }
}
