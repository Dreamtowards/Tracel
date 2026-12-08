use crate::model::{now_ms, PROVIDER_GOOGLE};
use crate::oauth::RefreshError;
use crate::provider::{CalendarProvider, ProviderError};
use crate::secrets::OAuthTokens;
use crate::store::{OutboxItem, Store};

pub trait TokenRefresher {
    fn refresh(&self, existing: &OAuthTokens) -> Result<OAuthTokens, RefreshError>;
}

#[derive(Clone, Debug, Default)]
pub struct SyncOutcome {
    pub changed: bool,
    pub last_error: Option<String>,
}

pub fn compute_backoff_ms(attempts: i64, retry_after_secs: Option<u64>, seed: i64) -> i64 {
    if let Some(secs) = retry_after_secs {
        return i64::try_from(secs.clamp(1, 3600)).unwrap_or(60) * 1000;
    }
    let exp = u32::try_from(attempts.clamp(0, 5)).unwrap_or(5);
    let base_secs = (5i64.saturating_mul(3i64.pow(exp))).min(900);
    let jitter_ms = (seed.abs() % 2000) - 1000;
    (base_secs * 1000 + jitter_ms).max(3000)
}

pub fn sync_google_account(
    store: &mut Store,
    provider: &dyn CalendarProvider,
    refresher: &dyn TokenRefresher,
    account_id: &str,
    now: i64,
) -> SyncOutcome {
    sync_google_account_with_delay(store, provider, refresher, account_id, now, 0)
}

pub fn sync_google_account_with_delay(
    store: &mut Store,
    provider: &dyn CalendarProvider,
    refresher: &dyn TokenRefresher,
    account_id: &str,
    now: i64,
    upload_delay_ms: i64,
) -> SyncOutcome {
    let mut outcome = SyncOutcome::default();
    let Some(account_row) = store.get_account_sync_row(account_id).ok().flatten() else {
        return outcome;
    };
    if account_row.account.provider != PROVIDER_GOOGLE {
        return outcome;
    }
    let Some(mut tokens) = store.load_account_tokens(account_id).ok().flatten() else {
        let msg = "未找到 Google 登录令牌，请重新连接".to_string();
        let _ = store.update_account_sync_state(account_id, "reauth_required", Some(&msg), None, None);
        outcome.last_error = Some(msg);
        return outcome;
    };

    if tokens.expires_at_ms <= now + 60_000 {
        match refresher.refresh(&tokens) {
            Ok(fresh) => {
                if let Err(e) = store.save_account_tokens(account_id, &fresh) {
                    outcome.last_error = Some(e);
                    return outcome;
                }
                tokens = fresh;
            }
            Err(RefreshError::ReauthRequired(msg)) => {
                let _ = store.update_account_sync_state(
                    account_id,
                    "reauth_required",
                    Some(&msg),
                    None,
                    None,
                );
                outcome.last_error = Some(msg);
                outcome.changed = true;
                return outcome;
            }
            Err(RefreshError::Transient(msg)) => {
                let _ = store.update_account_sync_state(
                    account_id,
                    "error",
                    Some(&msg),
                    None,
                    None,
                );
                outcome.last_error = Some(msg);
                return outcome;
            }
        }
    }

    // Step 1: Flush due Outbox items first so local changes reach remote before pulling deltas.
    let outbox_items = match store.list_ready_outbox(account_id, now, upload_delay_ms) {
        Ok(items) => items,
        Err(e) => {
            outcome.last_error = Some(e);
            return outcome;
        }
    };
    for item in outbox_items {
        match process_outbox_item(store, provider, refresher, account_id, &mut tokens, &item, now) {
            OutboxStep::Done(changed) => {
                if changed {
                    outcome.changed = true;
                }
            }
            OutboxStep::StopAccount(err) => {
                outcome.last_error = Some(err);
                outcome.changed = true;
                return outcome;
            }
            OutboxStep::ContinueWithError(err) => {
                outcome.last_error = Some(err);
                outcome.changed = true;
            }
        }
    }

    // Step 2: Pull Calendar List (incremental with syncToken, fallback to full sync on 410).
    let cal_list_token = account_row.calendar_list_sync_token.clone();
    match call_with_refresh(store, refresher, account_id, &mut tokens, |tok| {
        provider.list_calendars(tok, cal_list_token.as_deref())
    }) {
        Ok(delta) => {
            if let Err(e) = store.apply_calendar_list_delta(account_id, PROVIDER_GOOGLE, delta) {
                outcome.last_error = Some(e);
            } else {
                outcome.changed = true;
            }
        }
        Err(ProviderError::SyncTokenGone) => {
            let _ = store.clear_calendar_list_sync_token(account_id);
            match call_with_refresh(store, refresher, account_id, &mut tokens, |tok| {
                provider.list_calendars(tok, None)
            }) {
                Ok(delta) => {
                    if let Err(e) =
                        store.apply_calendar_list_delta(account_id, PROVIDER_GOOGLE, delta)
                    {
                        outcome.last_error = Some(e);
                    } else {
                        outcome.changed = true;
                    }
                }
                Err(err) => {
                    return handle_account_pull_error(store, account_id, err, outcome);
                }
            }
        }
        Err(err) => {
            return handle_account_pull_error(store, account_id, err, outcome);
        }
    }

    // Step 3: Pull Events for each visible (or primary) calendar.
    let calendars = match store.list_account_calendars_for_sync(account_id) {
        Ok(c) => c,
        Err(e) => {
            outcome.last_error = Some(e);
            return outcome;
        }
    };
    for cal_row in calendars {
        if !cal_row.calendar.visible && !cal_row.calendar.is_primary {
            continue;
        }
        let ext_cal_id = cal_row.calendar.external_id.clone();
        let sync_tok = cal_row.sync_token.clone();
        let res = call_with_refresh(store, refresher, account_id, &mut tokens, |tok| {
            provider.sync_events(tok, &ext_cal_id, sync_tok.as_deref())
        });
        match res {
            Ok(delta) => {
                if let Err(e) = store.apply_event_list_delta(
                    &cal_row.calendar.id,
                    account_id,
                    PROVIDER_GOOGLE,
                    delta,
                ) {
                    outcome.last_error = Some(e);
                } else {
                    outcome.changed = true;
                }
            }
            Err(ProviderError::SyncTokenGone) => {
                let _ = store.clear_calendar_sync_token(&cal_row.calendar.id);
                match call_with_refresh(store, refresher, account_id, &mut tokens, |tok| {
                    provider.sync_events(tok, &ext_cal_id, None)
                }) {
                    Ok(delta) => {
                        if let Err(e) = store.apply_event_list_delta(
                            &cal_row.calendar.id,
                            account_id,
                            PROVIDER_GOOGLE,
                            delta,
                        ) {
                            outcome.last_error = Some(e);
                        } else {
                            outcome.changed = true;
                        }
                    }
                    Err(err) => {
                        return handle_account_pull_error(store, account_id, err, outcome);
                    }
                }
            }
            Err(err) => {
                return handle_account_pull_error(store, account_id, err, outcome);
            }
        }
    }

    let synced_at = now_ms();
    let final_status = if outcome.last_error.is_some() {
        "error"
    } else {
        "connected"
    };
    let _ = store.update_account_sync_state(
        account_id,
        final_status,
        outcome.last_error.as_deref(),
        None,
        Some(synced_at),
    );
    outcome
}

enum OutboxStep {
    Done(bool),
    ContinueWithError(String),
    StopAccount(String),
}

fn process_outbox_item(
    store: &mut Store,
    provider: &dyn CalendarProvider,
    refresher: &dyn TokenRefresher,
    account_id: &str,
    tokens: &mut OAuthTokens,
    item: &OutboxItem,
    now: i64,
) -> OutboxStep {
    let Some(cal) = store.get_calendar(&item.calendar_id).ok().flatten() else {
        let _ = store.mark_outbox_failed(item.id, "Calendar no longer exists");
        return OutboxStep::Done(false);
    };
    let Some(event) = store.get_event(&item.event_id).ok().flatten() else {
        let _ = store.mark_outbox_failed(item.id, "Event no longer exists");
        return OutboxStep::Done(false);
    };
    let master_external_id = match event.recurring_event_id.as_deref() {
        Some(master_id) => store.get_event_external_id(master_id).ok().flatten(),
        None => None,
    };

    let result = match item.op.as_str() {
        "create" => call_with_refresh(store, refresher, account_id, tokens, |tok| {
            provider.create_event(tok, &cal.external_id, &event, master_external_id.as_deref())
        })
        .map(|remote| ("push", Some(remote))),
        "move" => {
            let Some(destination) = store.get_calendar(&event.calendar_id).ok().flatten() else {
                return OutboxStep::ContinueWithError("目标日历不存在".into());
            };
            call_with_refresh(store, refresher, account_id, tokens, |tok| {
                provider.move_event(tok, &cal.external_id, &destination.external_id, &event, item.base_etag.as_deref())
            }).map(|remote| ("move", Some(remote)))
        }
        "update" | "move_update" => {
            if let Some(ext_id) = event.external_id.as_deref() {
                call_with_refresh(store, refresher, account_id, tokens, |tok| {
                    provider.update_event(
                        tok,
                        &cal.external_id,
                        ext_id,
                        &event,
                        item.base_etag.as_deref(),
                    )
                })
                .map(|remote| ("push", Some(remote)))
            } else {
                call_with_refresh(store, refresher, account_id, tokens, |tok| {
                    provider.create_event(
                        tok,
                        &cal.external_id,
                        &event,
                        master_external_id.as_deref(),
                    )
                })
                .map(|remote| ("push", Some(remote)))
            }
        }
        "delete" => {
            if let Some(ext_id) = event.external_id.as_deref() {
                call_with_refresh(store, refresher, account_id, tokens, |tok| {
                    provider.delete_event(
                        tok,
                        &cal.external_id,
                        ext_id,
                        item.base_etag.as_deref(),
                    )
                })
                .map(|_| ("delete", None))
            } else if let Some(master_ext_id) = master_external_id.as_deref() {
                // Cancelling a single remote occurrence that did not yet have a local exception external_id:
                // create/patch the instance as status=cancelled, then keep cancelled row.
                let mut cancelled_ev = event.clone();
                cancelled_ev.status = "cancelled".into();
                call_with_refresh(store, refresher, account_id, tokens, |tok| {
                    provider.create_event(
                        tok,
                        &cal.external_id,
                        &cancelled_ev,
                        Some(master_ext_id),
                    )
                })
                .map(|remote| ("push_cancelled", Some(remote)))
            } else {
                Ok(("delete", None))
            }
        }
        other => Err(ProviderError::Permanent(format!(
            "Unknown outbox op: {other}"
        ))),
    };

    match result {
        Ok(("move", Some(remote))) => {
            match store.checkpoint_outbox_move(item, &event.calendar_id, &remote) {
                Ok(next) => process_outbox_item(store, provider, refresher, account_id, tokens, &next, now),
                Err(err) => OutboxStep::ContinueWithError(err),
            }
        }
        Ok(("push", Some(remote))) | Ok(("push_cancelled", Some(remote))) => {
            if let Err(e) = store.mark_outbox_push_succeeded(item.id, &event.id, &remote) {
                return OutboxStep::ContinueWithError(e);
            }
            OutboxStep::Done(true)
        }
        Ok(("delete", _)) => {
            let keep_cancelled = event.recurring_event_id.is_some();
            if let Err(e) = store.mark_outbox_delete_succeeded(item.id, &event.id, keep_cancelled) {
                return OutboxStep::ContinueWithError(e);
            }
            OutboxStep::Done(true)
        }
        Ok(_) => OutboxStep::Done(false),
        Err(ProviderError::Unauthorized(msg)) => {
            let _ = store.update_account_sync_state(
                account_id,
                "reauth_required",
                Some(&msg),
                None,
                None,
            );
            OutboxStep::StopAccount(msg)
        }
        Err(ProviderError::PreconditionFailed(msg)) => {
            if let Some(ext_id) = event.external_id.as_deref() {
                match call_with_refresh(store, refresher, account_id, tokens, |tok| {
                    provider.get_event(tok, &cal.external_id, ext_id)
                }) {
                    Ok(remote_snap) => {
                        let _ = store.mark_outbox_conflict(
                            item.id,
                            &event.id,
                            &cal.id,
                            &cal.provider,
                            &remote_snap,
                            &msg,
                        );
                        return OutboxStep::ContinueWithError(
                            "检测到日程版本冲突，请选择保留本地或远程版本".into(),
                        );
                    }
                    Err(fetch_err) => {
                        let next_at = now + compute_backoff_ms(item.attempts, None, now + item.id);
                        let _ = store.mark_outbox_retry(
                            item.id,
                            item.attempts + 1,
                            next_at,
                            &fetch_err.to_string(),
                        );
                        return OutboxStep::ContinueWithError(fetch_err.to_string());
                    }
                }
            }
            let _ = store.mark_outbox_failed(item.id, &msg);
            OutboxStep::ContinueWithError(msg)
        }
        Err(ProviderError::NotFound(_)) | Err(ProviderError::SyncTokenGone)
            if item.op == "move" || item.op == "move_update" =>
        {
            let msg = "无法找到要移动的日程，请同步后检查；没有创建副本";
            if item.op == "move" {
                let _ = store.fail_outbox_move(item, msg);
            } else {
                let _ = store.mark_outbox_failed(item.id, msg);
            }
            OutboxStep::ContinueWithError(msg.into())
        }
        Err(ProviderError::NotFound(_)) => {
            if item.op == "delete" {
                let keep_cancelled = event.recurring_event_id.is_some();
                let _ = store.mark_outbox_delete_succeeded(item.id, &event.id, keep_cancelled);
                return OutboxStep::Done(true);
            }
            // Remote deleted while local updated: recreate cleanly on next push or treat as recreate.
            match call_with_refresh(store, refresher, account_id, tokens, |tok| {
                provider.create_event(tok, &cal.external_id, &event, master_external_id.as_deref())
            }) {
                Ok(remote) => {
                    let _ = store.mark_outbox_push_succeeded(item.id, &event.id, &remote);
                    OutboxStep::Done(true)
                }
                Err(err) => {
                    let next_at = now + compute_backoff_ms(item.attempts, None, now + item.id);
                    let _ = store.mark_outbox_retry(
                        item.id,
                        item.attempts + 1,
                        next_at,
                        &err.to_string(),
                    );
                    OutboxStep::ContinueWithError(err.to_string())
                }
            }
        }
        Err(ProviderError::RateLimited {
            retry_after_secs,
            message,
        }) => {
            let next_at = now + compute_backoff_ms(item.attempts, retry_after_secs, now + item.id);
            let _ = store.mark_outbox_retry(item.id, item.attempts + 1, next_at, &message);
            OutboxStep::ContinueWithError(message)
        }
        Err(ProviderError::Transient(msg)) => {
            let next_at = now + compute_backoff_ms(item.attempts, None, now + item.id);
            let _ = store.mark_outbox_retry(item.id, item.attempts + 1, next_at, &msg);
            OutboxStep::ContinueWithError(msg)
        }
        Err(ProviderError::Permanent(msg)) => {
            if item.op == "move" {
                let _ = store.fail_outbox_move(item, &msg);
            } else {
                let _ = store.mark_outbox_failed(item.id, &msg);
            }
            OutboxStep::ContinueWithError(msg)
        }
        Err(ProviderError::SyncTokenGone) => OutboxStep::ContinueWithError("Unexpected 410".into()),
    }
}

fn call_with_refresh<T>(
    store: &Store,
    refresher: &dyn TokenRefresher,
    account_id: &str,
    tokens: &mut OAuthTokens,
    mut f: impl FnMut(&str) -> Result<T, ProviderError>,
) -> Result<T, ProviderError> {
    match f(&tokens.access_token) {
        Err(ProviderError::Unauthorized(_)) => {
            let fresh = refresher.refresh(tokens).map_err(|err| match err {
                RefreshError::ReauthRequired(m) => ProviderError::Unauthorized(m),
                RefreshError::Transient(m) => ProviderError::Transient(m),
            })?;
            store
                .save_account_tokens(account_id, &fresh)
                .map_err(ProviderError::Transient)?;
            *tokens = fresh;
            f(&tokens.access_token)
        }
        other => other,
    }
}

fn handle_account_pull_error(
    store: &Store,
    account_id: &str,
    err: ProviderError,
    mut outcome: SyncOutcome,
) -> SyncOutcome {
    let msg = err.to_string();
    let status = match err {
        ProviderError::Unauthorized(_) => "reauth_required",
        _ => "error",
    };
    let _ = store.update_account_sync_state(account_id, status, Some(&msg), None, None);
    outcome.last_error = Some(msg);
    outcome.changed = true;
    outcome
}
