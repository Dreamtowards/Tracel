use crate::model::now_ms;
use crate::secrets::{GoogleOAuthClientConfig, OAuthTokens};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::blocking::Client;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use url::Url;

const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL: &str = "https://www.googleapis.com/oauth2/v3/userinfo";
pub const GOOGLE_TASKS_SCOPE: &str = "https://www.googleapis.com/auth/tasks";
const GOOGLE_CALENDAR_SCOPE: &str =
    "https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks openid email profile";

pub fn has_tasks_scope(tokens: &OAuthTokens) -> bool {
    tokens
        .scope
        .as_deref()
        .map(|s| s.split_whitespace().any(|part| part == GOOGLE_TASKS_SCOPE))
        .unwrap_or(false)
}

#[derive(Clone, Debug)]
pub struct ConnectedGoogleUser {
    pub email: String,
    pub display_name: String,
    pub tokens: OAuthTokens,
}

#[derive(Debug)]
pub enum RefreshError {
    ReauthRequired(String),
    Transient(String),
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default = "default_expires_in")]
    expires_in: i64,
    #[serde(default)]
    scope: Option<String>,
}

fn default_expires_in() -> i64 {
    3600
}

#[derive(Deserialize)]
struct OAuthErrorBody {
    #[serde(default)]
    error: String,
    #[serde(default)]
    error_description: String,
}

#[derive(Deserialize)]
struct UserInfoResponse {
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

fn random_base64url(len: usize) -> Result<String, String> {
    let mut bytes = vec![0u8; len];
    getrandom::fill(&mut bytes).map_err(|e| format!("无法生成随机安全令牌: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(&bytes))
}

fn build_http_client() -> Result<Client, String> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

pub fn connect_google_pkce(
    config: &GoogleOAuthClientConfig,
    cancelled: Arc<AtomicBool>,
) -> Result<ConnectedGoogleUser, String> {
    let client_id = config.client_id.trim();
    if client_id.is_empty() {
        return Err("请先配置 Google OAuth Client ID".into());
    }

    let verifier = random_base64url(32)?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let expected_state = random_base64url(24)?;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("无法启动本地 OAuth 回调监听: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("无法配置 OAuth 回调套接字: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/oauth/callback");

    let mut auth_url = Url::parse(GOOGLE_AUTH_URL).map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", GOOGLE_CALENDAR_SCOPE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &expected_state)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");

    open_google_auth_browser(auth_url.as_str())?;

    let code = wait_for_oauth_callback(&listener, &expected_state, &cancelled)?;
    let tokens = exchange_code_for_tokens(config, &code, &verifier, &redirect_uri)?;
    let (email, display_name) = fetch_userinfo(&tokens.access_token)?;
    Ok(ConnectedGoogleUser {
        email,
        display_name,
        tokens,
    })
}

fn open_google_auth_browser(auth_url: &str) -> Result<(), String> {
    if !auth_url.starts_with("https://accounts.google.com/") {
        return Err("Invalid OAuth authorization URL".into());
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                wide("open").as_ptr(),
                wide(auth_url).as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result as isize <= 32 {
            return Err("无法打开系统浏览器完成 Google 登录".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = auth_url;
        Err("当前平台暂不支持自动拉起系统浏览器 OAuth".into())
    }
}

fn wait_for_oauth_callback(
    listener: &TcpListener,
    expected_state: &str,
    cancelled: &AtomicBool,
) -> Result<String, String> {
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        if cancelled.load(Ordering::Relaxed) {
            return Err("已取消 Google 账号授权".into());
        }
        if Instant::now() >= deadline {
            return Err("Google 授权超时，请重试".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 8192];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let target = first_line.split_whitespace().nth(1).unwrap_or("/");
                if !target.starts_with("/oauth/callback") {
                    let _ = stream.write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    continue;
                }
                let parsed = Url::parse(&format!("http://127.0.0.1{target}"));
                let Ok(url) = parsed else {
                    write_html_response(&mut stream, 400, "无效的授权回调参数。");
                    return Err("OAuth 回调参数解析失败".into());
                };
                let mut code: Option<String> = None;
                let mut state: Option<String> = None;
                let mut err: Option<String> = None;
                for (k, v) in url.query_pairs() {
                    match k.as_ref() {
                        "code" => code = Some(v.into_owned()),
                        "state" => state = Some(v.into_owned()),
                        "error" => err = Some(v.into_owned()),
                        _ => {}
                    }
                }
                if let Some(error_code) = err {
                    write_html_response(
                        &mut stream,
                        400,
                        "授权未完成，你可以关闭此标签页并返回 Tracel。",
                    );
                    return Err(format!("Google 授权被拒绝或中断 ({error_code})"));
                }
                if state.as_deref() != Some(expected_state) {
                    write_html_response(&mut stream, 400, "安全状态校验失败，请返回 Tracel 重试。");
                    return Err("OAuth state 校验失败".into());
                }
                let Some(auth_code) = code.filter(|c| !c.is_empty()) else {
                    write_html_response(&mut stream, 400, "未收到授权码，请返回 Tracel 重试。");
                    return Err("Google 未返回授权码".into());
                };
                write_html_response(
                    &mut stream,
                    200,
                    "Tracel Calendar connected — you can close this tab.",
                );
                return Ok(auth_code);
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => return Err(format!("OAuth 回调接收失败: {e}")),
        }
    }
}

fn write_html_response(stream: &mut impl Write, status: u16, message: &str) {
    let reason = if status == 200 { "OK" } else { "Bad Request" };
    let body = format!(
        "<!doctype html><html><head><meta charset='utf-8'><title>Tracel Calendar</title><style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#111114;color:#ededf0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}}.box{{padding:24px 28px;border:1px solid rgba(255,255,255,.1);border-radius:10px;background:#161619;font-size:14px}}</style></head><body><div class='box'>{message}</div></body></html>"
    );
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn exchange_code_for_tokens(
    config: &GoogleOAuthClientConfig,
    code: &str,
    verifier: &str,
    redirect_uri: &str,
) -> Result<OAuthTokens, String> {
    let client = build_http_client()?;
    let mut form = vec![
        ("grant_type", "authorization_code"),
        ("client_id", config.client_id.trim()),
        ("code", code),
        ("code_verifier", verifier),
        ("redirect_uri", redirect_uri),
    ];
    let secret = config.client_secret.trim();
    if !secret.is_empty() {
        form.push(("client_secret", secret));
    }
    let encoded = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(form)
        .finish();
    let resp = client
        .post(GOOGLE_TOKEN_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(encoded)
        .send()
        .map_err(|e| format!("无法连接 Google 授权服务器: {e}"))?;
    let status = resp.status();
    let text = resp.text().map_err(|e| e.to_string())?;
    if !status.is_success() {
        let parsed: Option<OAuthErrorBody> = serde_json::from_str(&text).ok();
        let detail = parsed
            .map(|e| {
                if e.error_description.is_empty() {
                    e.error
                } else {
                    format!("{}: {}", e.error, e.error_description)
                }
            })
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!("Google Token 交换失败: {detail}"));
    }
    let token: TokenResponse =
        serde_json::from_str(&text).map_err(|e| format!("Token 响应解析失败: {e}"))?;
    Ok(OAuthTokens {
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        expires_at_ms: now_ms() + token.expires_in.max(60) * 1000,
        scope: token.scope,
    })
}

pub fn refresh_access_token(
    config: &GoogleOAuthClientConfig,
    existing: &OAuthTokens,
) -> Result<OAuthTokens, RefreshError> {
    let Some(refresh_token) = existing.refresh_token.as_deref().filter(|s| !s.is_empty()) else {
        return Err(RefreshError::ReauthRequired(
            "缺少 Refresh Token，请重新授权 Google 账号".into(),
        ));
    };
    let client = build_http_client().map_err(RefreshError::Transient)?;
    let mut form = vec![
        ("grant_type", "refresh_token"),
        ("client_id", config.client_id.trim()),
        ("refresh_token", refresh_token),
    ];
    let secret = config.client_secret.trim();
    if !secret.is_empty() {
        form.push(("client_secret", secret));
    }
    let encoded = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(form)
        .finish();
    let resp = client
        .post(GOOGLE_TOKEN_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(encoded)
        .send()
        .map_err(|e| RefreshError::Transient(format!("刷新 Google 令牌网络失败: {e}")))?;
    let status = resp.status();
    let text = resp
        .text()
        .map_err(|e| RefreshError::Transient(e.to_string()))?;
    if !status.is_success() {
        let parsed: Option<OAuthErrorBody> = serde_json::from_str(&text).ok();
        let err_code = parsed.as_ref().map(|e| e.error.as_str()).unwrap_or("");
        if err_code == "invalid_grant" || status.as_u16() == 400 || status.as_u16() == 401 {
            return Err(RefreshError::ReauthRequired(
                "Google 授权已过期或被撤销，请重新登录".into(),
            ));
        }
        return Err(RefreshError::Transient(format!(
            "刷新令牌失败 (HTTP {})",
            status.as_u16()
        )));
    }
    let token: TokenResponse = serde_json::from_str(&text)
        .map_err(|e| RefreshError::Transient(format!("令牌响应解析失败: {e}")))?;
    Ok(OAuthTokens {
        access_token: token.access_token,
        refresh_token: token
            .refresh_token
            .or_else(|| existing.refresh_token.clone()),
        expires_at_ms: now_ms() + token.expires_in.max(60) * 1000,
        scope: token.scope.or_else(|| existing.scope.clone()),
    })
}

fn fetch_userinfo(access_token: &str) -> Result<(String, String), String> {
    let client = build_http_client()?;
    let resp = client
        .get(GOOGLE_USERINFO_URL)
        .bearer_auth(access_token)
        .send()
        .map_err(|e| format!("获取 Google 用户信息失败: {e}"))?;
    if resp.status().is_success() {
        if let Ok(info) = resp.json::<UserInfoResponse>() {
            if let Some(email) = info.email.filter(|s| !s.trim().is_empty()) {
                let display = info
                    .name
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| email.clone());
                return Ok((email, display));
            }
        }
    }
    // Fallback to primary calendar metadata when userinfo email is absent.
    let cal_resp = client
        .get("https://www.googleapis.com/calendar/v3/users/me/calendarList/primary")
        .bearer_auth(access_token)
        .send()
        .map_err(|e| format!("读取主日历信息失败: {e}"))?;
    if !cal_resp.status().is_success() {
        return Err("无法确认 Google 账号邮箱".into());
    }
    let json: serde_json::Value = cal_resp.json().map_err(|e| e.to_string())?;
    let email = json["id"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Google 未返回账号标识".to_string())?
        .to_string();
    let display = json["summary"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&email)
        .to_string();
    Ok((email, display))
}
