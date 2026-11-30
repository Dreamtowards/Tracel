//! OpenCode Go's public, read-only usage endpoint.
use crate::{Reading, Window, WindowCadence};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{io::Read, time::Duration};

const USAGE_URL: &str = "https://opencode.ai/inference/go/v1/usage";
const KEY_ENV: &str = "OPENCODE_GO_API_KEY";
const KEY_REQUIRED: &str = "请把 OpenCode Go API Key 配置到 OPENCODE_GO_API_KEY，然后重启 Tracel";
const HOUR_MS: u64 = 3_600_000;

fn configured_key() -> Option<String> {
    std::env::var(KEY_ENV).ok().filter(|key| valid_key(key))
}

fn valid_key(key: &str) -> bool {
    (16..=1024).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_graphic())
}

pub fn setup_issue() -> Option<&'static str> {
    configured_key().is_none().then_some(KEY_REQUIRED)
}

pub fn read() -> Result<Reading, (&'static str, String)> {
    let key = configured_key().ok_or(("configuration_required", KEY_REQUIRED.into()))?;
    query(&key).map_err(|error| ("query_failed", error))
}

fn query(key: &str) -> Result<Reading, String> {
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "无法建立 OpenCode Go 查询连接")?;
    let response = client
        .get(USAGE_URL)
        .bearer_auth(key)
        .send()
        .map_err(|_| "OpenCode Go 用量查询网络失败或超时")?;
    match response.status().as_u16() {
        200 => {}
        401 => return Err("OpenCode Go API Key 无效或已撤销".into()),
        403 => return Err("当前 API Key 无权读取 OpenCode Go 套餐额度".into()),
        429 => return Err("OpenCode Go 暂时限制查询频率".into()),
        status => return Err(format!("OpenCode Go 用量接口返回 HTTP {status}")),
    }
    let mut body = Vec::new();
    response
        .take(65_537)
        .read_to_end(&mut body)
        .map_err(|_| "OpenCode Go 响应读取失败")?;
    if body.len() > 65_536 {
        return Err("OpenCode Go 响应超过读取限制".into());
    }
    let value = serde_json::from_slice(&body).map_err(|_| "OpenCode Go 用量响应格式无法识别")?;
    parse(&value, key)
}

fn parse(value: &Value, key: &str) -> Result<Reading, String> {
    let mut windows = Vec::new();
    for (id, name, cycle_ms, cadence) in [
        (
            "rolling",
            "5 小时",
            Some(5 * HOUR_MS),
            WindowCadence::FiveHours,
        ),
        (
            "weekly",
            "每周",
            Some(7 * 24 * HOUR_MS),
            WindowCadence::Weekly,
        ),
        ("monthly", "每月", None, WindowCadence::Monthly),
    ] {
        let meter = &value["usage"][id];
        let Some(used) = meter["percent"]
            .as_f64()
            .filter(|used| (0. ..=100.).contains(used))
        else {
            continue;
        };
        let resets_at = meter["resetsAt"]
            .as_str()
            .and_then(|s| {
                time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339).ok()
            })
            .and_then(|t| u64::try_from(t.unix_timestamp_nanos() / 1_000_000).ok());
        windows.push(Window {
            id: id.into(),
            name: name.into(),
            remaining: 100. - used,
            resets_at,
            cycle_ms,
            cadence: Some(cadence),
            balance: None,
        });
    }
    if windows.is_empty() {
        return Err("OpenCode Go 未返回有效的额度窗口".into());
    }
    // The usage endpoint supplies no account identity. A local fingerprint keeps different keys' histories apart.
    let mut fingerprint = Sha256::new();
    fingerprint.update(b"tracel:opencode-go:");
    fingerprint.update(key.as_bytes());
    Ok(Reading {
        account_id: format!("{:x}", fingerprint.finalize()),
        account_name: String::new(),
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
    fn rejects_invalid_key_shapes_before_query() {
        assert!(valid_key("fixture-only_1234567"));
        for invalid in [
            "",
            "short",
            "fixture only_1234567",
            "fixture-only_1234567\n",
        ] {
            assert!(!valid_key(invalid));
        }
    }

    #[test]
    fn distinguishes_empty_and_exhausted_meters_and_accounts() {
        let value = json!({"usage": {
            "rolling": {"percent": 0, "resetsAt": "2026-12-01T00:00:00Z"},
            "weekly": {"percent": 100},
            "monthly": {"percent": "unknown"}
        }});
        let reading = parse(&value, "fixture-key").unwrap();
        assert_eq!(reading.windows.len(), 2);
        assert_eq!(reading.windows[0].remaining, 100.);
        assert_eq!(reading.windows[0].resets_at, Some(1_796_083_200_000));
        assert_eq!(reading.windows[1].remaining, 0.);
        assert_eq!(reading.windows[1].cadence, Some(WindowCadence::Weekly));
        assert_ne!(
            reading.account_id,
            parse(&value, "another-key").unwrap().account_id
        );
        assert!(!serde_json::to_string(&reading)
            .unwrap()
            .contains("fixture-key"));
        assert!(parse(
            &json!({"usage": {"weekly": {"percent": 120}}}),
            "fixture-key"
        )
        .is_err());
    }
}
