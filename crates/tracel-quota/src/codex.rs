use super::{process::Rpc, Reading, ResetCredit, Window};
use serde_json::{json, Value};

pub fn read(
    path: &std::path::Path,
    cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<Reading, String> {
    let mut rpc = Rpc::start(path, cancelled)?;
    rpc.request(0,"initialize",json!({"clientInfo":{"name":"tracel_quota","title":"Tracel quota monitor","version":"0.1.0"},"capabilities":{}}))?;
    rpc.send(json!({"method":"initialized","params":{}}))?;
    let account = rpc.request(1, "account/read", json!({"refreshToken":false}))?;
    let rates = rpc.request(2, "account/rateLimits/read", Value::Null)?;
    parse(&account, &rates)
}

pub fn parse(account: &Value, rates: &Value) -> Result<Reading, String> {
    let a = &account["account"];
    if a["type"].as_str() != Some("chatgpt") {
        return Err("当前 Codex 未使用 ChatGPT 订阅账号，无法读取订阅额度".into());
    }
    let email = a["email"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 254)
        .ok_or("Codex 未返回可识别的账号，未保存余额以免混入其他账号")?;
    let id = a["id"]
        .as_str()
        .or_else(|| a["accountId"].as_str())
        .unwrap_or(email);
    let mut windows = Vec::new();
    let fallback = rates.get("rateLimits").filter(|v| v.is_object());
    let buckets: Vec<(String, &Value)> = if let Some(map) = rates
        .get("rateLimitsByLimitId")
        .and_then(Value::as_object)
        .filter(|m| !m.is_empty())
    {
        map.iter().map(|(k, v)| (k.clone(), v)).collect()
    } else {
        fallback
            .into_iter()
            .map(|v| (v["limitId"].as_str().unwrap_or("codex").into(), v))
            .collect()
    };
    for (bucket, data) in buckets {
        if bucket.len() > 200 {
            return Err("Codex 额度标识过长".into());
        }
        for key in ["primary", "secondary"] {
            let Some(w) = data.get(key).filter(|v| v.is_object()) else {
                continue;
            };
            let used = w["usedPercent"]
                .as_f64()
                .filter(|n| n.is_finite() && *n >= 0. && *n <= 100.)
                .ok_or("Codex 返回了无效的额度百分比")?;
            let minutes = w["windowDurationMins"]
                .as_u64()
                .filter(|n| *n > 0)
                .ok_or("Codex 未提供额度周期")?;
            let label = match minutes {
                300 => "5 小时".into(),
                10080 => "每周".into(),
                n if n % 1440 == 0 => format!("{} 天", n / 1440),
                n => format!("{n} 分钟"),
            };
            let resets_at = w["resetsAt"].as_u64().and_then(|n| n.checked_mul(1000));
            windows.push(Window {
                id: format!("{bucket}:{minutes}"),
                name: format!(
                    "{} · {label}",
                    data["limitName"].as_str().unwrap_or(&bucket)
                ),
                remaining: 100. - used,
                resets_at,
                cycle_ms: minutes.checked_mul(60_000),
                cadence: match minutes {
                    300 => Some(crate::WindowCadence::FiveHours),
                    1440 => Some(crate::WindowCadence::Daily),
                    10080 => Some(crate::WindowCadence::Weekly),
                    43200 => Some(crate::WindowCadence::ThirtyDays),
                    _ => None,
                },
                balance: None,
            });
        }
    }
    windows.sort_by(|a, b| a.id.cmp(&b.id));
    if windows.windows(2).any(|w| w[0].id == w[1].id) {
        return Err("Codex 返回了重复的额度窗口".into());
    }
    if windows.is_empty() {
        return Err("Codex 已连接，但没有返回有效额度窗口".into());
    }
    let count = rates["rateLimitResetCredits"]["availableCount"]
        .as_u64()
        .filter(|n| *n <= 10000)
        .map(|n| n as usize);
    let reset_credits = if let Some(cards) = rates["rateLimitResetCredits"]["credits"].as_array() {
        let mut credits: Vec<_> = cards
            .iter()
            .filter(|c| c["status"].as_str() == Some("available"))
            .map(|c| ResetCredit {
                expires_at: c["expiresAt"].as_u64().and_then(|v| v.checked_mul(1000)),
            })
            .collect();
        // Detail rows can be capped; the service's availableCount is authoritative.
        if let Some(count) = count {
            credits.resize(count, ResetCredit { expires_at: None });
        }
        Some(credits)
    } else {
        count.map(|n| (0..n).map(|_| ResetCredit { expires_at: None }).collect())
    };
    Ok(Reading {
        account_id: id.into(),
        account_name: email.into(),
        plan: a["planType"].as_str().unwrap_or("").into(),
        windows,
        reset_credits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn available_count_is_preserved_when_credit_details_are_missing_or_capped() {
        let account = json!({"account":{"type":"chatgpt","email":"test@example.invalid"}});
        let mut rates = json!({"rateLimits":{"primary":{"usedPercent":20,"windowDurationMins":300}}});
        for summary in [
            json!({"availableCount":2,"credits":null}),
            json!({"availableCount":2,"credits":[]}),
            json!({"availableCount":2,"credits":[{"status":"available","expiresAt":123}]}),
        ] {
            rates["rateLimitResetCredits"] = summary;
            let credits = parse(&account, &rates).unwrap().reset_credits.unwrap();
            assert_eq!(credits.len(), 2);
            assert_eq!(credits[1].expires_at, None);
        }
        rates["rateLimitResetCredits"] = json!({"availableCount":0,"credits":[{"status":"available","expiresAt":123}]});
        assert!(parse(&account, &rates).unwrap().reset_credits.unwrap().is_empty());
    }
    #[test]
    fn parses_independent_windows_zero_and_reset_expirations_without_tokens() {
        let a = json!({"account":{"type":"chatgpt","email":"a@test.invalid","planType":"pro"}});
        let r = json!({"rateLimitsByLimitId":{"codex":{"primary":{"usedPercent":100,"windowDurationMins":300,"resetsAt":123},"secondary":{"usedPercent":25,"windowDurationMins":10080}}},"rateLimitResetCredits":{"credits":[{"status":"available","expiresAt":456},{"status":"expired","expiresAt":1}]}});
        let parsed = parse(&a, &r).unwrap();
        assert_eq!(parsed.windows.len(), 2);
        assert!(parsed
            .windows
            .iter()
            .any(|w| w.remaining == 0. && w.resets_at == Some(123000)));
        assert_eq!(parsed.reset_credits.unwrap()[0].expires_at, Some(456000));
        assert!(parse(
            &a,
            &json!({"rateLimits":{"primary":{"usedPercent":110,"windowDurationMins":300}}})
        )
        .is_err());
        assert!(parse(&json!({"account":null}), &r).is_err());
    }
}
