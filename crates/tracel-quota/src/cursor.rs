//! Cursor's own session is read-only and is sent only to its two fixed HTTPS endpoints.
//! No cookie cache, refresh-token access, token logging, or model requests.
use super::{Reading, Window};
use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use serde_json::Value;
use std::io::Read;

fn decode_bytes(bytes: &[u8], key: &[u8]) -> Result<String, String> {
    if !bytes.starts_with(b"v10") || bytes.len() < 31 {
        return Err("Cursor 会话加密格式暂不支持".into());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Cursor 本机密钥格式无效")?;
    let plain = cipher
        .decrypt(Nonce::from_slice(&bytes[3..15]), &bytes[15..])
        .map_err(|_| "无法解码 Cursor 本机会话")?;
    String::from_utf8(plain).map_err(|_| "Cursor 会话编码无效".into())
}
#[cfg(windows)]
fn unprotect(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output: CRYPT_INTEGER_BLOB = unsafe { std::mem::zeroed() };
    unsafe {
        if CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        ) == 0
        {
            return Err("Windows 无法解码 Cursor 的本机密钥".into());
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(result)
    }
}
#[cfg(not(windows))]
fn unprotect(_bytes: &[u8]) -> Result<Vec<u8>, String> {
    Err("当前会话解码适配仅支持 Windows".into())
}

pub fn read() -> Result<Reading, String> {
    let root = std::env::var_os("APPDATA")
        .map(std::path::PathBuf::from)
        .ok_or("找不到 Cursor 用户数据目录")?
        .join("Cursor");
    let file = root.join("User/globalStorage/state.vscdb");
    let has_sidecars = ["-wal", "-shm"]
        .iter()
        .any(|suffix| std::path::PathBuf::from(format!("{}{suffix}", file.display())).exists());
    let mut uri = reqwest::Url::from_file_path(&file).map_err(|_| "Cursor 数据库路径无效")?;
    uri.query_pairs_mut().append_pair("mode", "ro");
    if !has_sidecars {
        uri.query_pairs_mut().append_pair("immutable", "1");
    }
    let db = rusqlite::Connection::open_with_flags(
        uri.as_str(),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI,
    )
    .map_err(|_| "Cursor 本机账号数据库不可读")?;
    db.busy_timeout(std::time::Duration::from_secs(1))
        .map_err(|_| "Cursor 数据库正忙")?;
    let token: String = db
        .query_row(
            "SELECT value FROM ItemTable WHERE key='cursorAuth/accessToken'",
            [],
            |r| r.get(0),
        )
        .map_err(|_| "Cursor 未提供可读取的本机会话")?;
    let token = if let Some(encoded) = token.strip_prefix("cursor-safe-storage:v1:") {
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| "Cursor 加密会话格式无效")?;
        let file = root.join("Local State");
        if std::fs::metadata(&file)
            .map_err(|_| "Cursor 本地密钥文件不可读")?
            .len()
            > 4_194_304
        {
            return Err("Cursor 本地状态文件超过读取限制".into());
        }
        let state: Value =
            serde_json::from_slice(&std::fs::read(file).map_err(|_| "Cursor 本地密钥文件不可读")?)
                .map_err(|_| "Cursor 本地密钥格式无效")?;
        let wrapped = STANDARD
            .decode(
                state["os_crypt"]["encrypted_key"]
                    .as_str()
                    .ok_or("Cursor 未提供本地密钥")?,
            )
            .map_err(|_| "Cursor 本地密钥格式无效")?;
        let key = unprotect(
            wrapped
                .strip_prefix(b"DPAPI")
                .ok_or("Cursor 本地密钥格式暂不支持")?,
        )?;
        decode_bytes(&bytes, &key)?
    } else {
        token
    };
    let parts: Vec<_> = token.split('.').collect();
    if parts.len() != 3 {
        return Err("Cursor 会话格式暂不支持".into());
    }
    let claims: Value = serde_json::from_slice(
        &URL_SAFE_NO_PAD
            .decode(parts[1])
            .map_err(|_| "Cursor 会话格式无效")?,
    )
    .map_err(|_| "Cursor 会话格式无效")?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    if claims["exp"].as_u64().is_none_or(|exp| exp <= now + 60) {
        return Err("Cursor 本机会话已过期".into());
    }
    let id = claims["sub"]
        .as_str()
        .and_then(|s| s.rsplit('|').next())
        .filter(|s| {
            !s.is_empty()
                && s.len() < 256
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        })
        .ok_or("Cursor 未提供有效账号标识")?;
    let cookie = format!("WorkosCursorSessionToken={id}%3A%3A{token}");
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|_| "无法建立 Cursor 查询连接")?;
    let get = |url: &str| -> Result<Value, String> {
        let r = client
            .get(url)
            .header("Cookie", &cookie)
            .send()
            .map_err(|_| "Cursor 用量查询网络失败或超时")?;
        if !r.status().is_success() {
            return Err(format!("Cursor 用量接口返回 HTTP {}", r.status().as_u16()));
        }
        let mut bytes = Vec::new();
        r.take(1_048_577)
            .read_to_end(&mut bytes)
            .map_err(|_| "Cursor 响应读取失败")?;
        if bytes.len() > 1_048_576 {
            return Err("Cursor 响应超过读取限制".into());
        }
        serde_json::from_slice(&bytes).map_err(|_| "Cursor 用量响应格式无法识别".into())
    };
    let me = get("https://cursor.com/api/auth/me")?;
    let summary = get("https://cursor.com/api/usage-summary")?;
    parse(&me, &summary)
}

pub fn parse(me: &Value, summary: &Value) -> Result<Reading, String> {
    let id = me["id"]
        .as_str()
        .or_else(|| me["sub"].as_str())
        .ok_or("Cursor 未返回账号标识")?;
    let name = me["email"].as_str().ok_or("Cursor 未返回账号信息")?;
    let plan = &summary["individualUsage"]["plan"];
    if plan["enabled"].as_bool() != Some(true) {
        return Err("Cursor 没有返回可计量的套餐额度".into());
    }
    let timestamp = |key: &str| {
        summary[key]
            .as_str()
            .and_then(|s| {
                time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339).ok()
            })
            .and_then(|d| u64::try_from(d.unix_timestamp_nanos() / 1_000_000).ok())
    };
    let reset = timestamp("billingCycleEnd");
    let cycle_ms = reset
        .zip(timestamp("billingCycleStart"))
        .and_then(|(end, start)| end.checked_sub(start))
        .filter(|length| *length > 0);
    let mut windows = Vec::new();
    for (field, label) in [
        ("totalPercentUsed", "套餐总额度"),
        ("autoPercentUsed", "Auto"),
        ("apiPercentUsed", "API 模型"),
    ] {
        if let Some(used) = plan[field].as_f64().filter(|v| v.is_finite() && *v >= 0.) {
            windows.push(Window {
                id: field.into(),
                name: label.into(),
                remaining: (100. - used).clamp(0., 100.),
                resets_at: reset,
                cycle_ms,
                cadence: Some(crate::WindowCadence::Monthly),
                balance: None,
            });
        }
    }
    if windows.is_empty() {
        return Err("Cursor 未返回有效的额度百分比".into());
    }
    Ok(Reading {
        account_id: id.into(),
        account_name: name.into(),
        plan: summary["membershipType"].as_str().unwrap_or("").into(),
        windows,
        reset_credits: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn parses_reported_percent_without_confusing_dollar_limit_or_fraction() {
        let r=parse(&json!({"id":"a","email":"a@test.invalid"}),&json!({"membershipType":"pro","billingCycleEnd":"2026-12-09T15:00:39.000Z","individualUsage":{"plan":{"enabled":true,"used":2000,"limit":2000,"totalPercentUsed":43.9848,"apiPercentUsed":0}}})).unwrap();
        assert!((r.windows[0].remaining - 56.0152).abs() < 0.0001);
        assert_eq!(r.windows[1].remaining, 100.);
        assert!(r.windows[0].resets_at.is_some());
        assert!(r.reset_credits.is_none());
        assert!(parse(&json!({"id":"a","email":"a"}), &json!({})).is_err());
    }
    #[test]
    fn refuses_unknown_encryption_and_wrong_keys() {
        assert!(decode_bytes(b"v20-unknown", &[0; 32]).is_err());
        let cipher = Aes256Gcm::new_from_slice(&[7; 32]).unwrap();
        let nonce = [3; 12];
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&nonce), b"synthetic-session".as_slice())
            .unwrap();
        let mut envelope = b"v10".to_vec();
        envelope.extend_from_slice(&nonce);
        envelope.extend(encrypted);
        assert_eq!(
            decode_bytes(&envelope, &[7; 32]).unwrap(),
            "synthetic-session"
        );
        assert!(decode_bytes(&envelope, &[8; 32]).is_err());
        *envelope.last_mut().unwrap() ^= 1;
        assert!(decode_bytes(&envelope, &[7; 32]).is_err());
    }
}
