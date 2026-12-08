use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use tracel_calendar::model::{
    CalendarDraft, CalendarEvent, ConflictResolution, EditScope, EventDraft, EventPatch,
    DEFAULT_LOCAL_CALENDAR_ID, PROVIDER_GOOGLE,
};
use tracel_calendar::oauth::RefreshError;
use tracel_calendar::provider::{
    CalendarListDelta, CalendarProvider, EventListDelta, ProviderError, RemoteCalendar, RemoteEvent,
};
use tracel_calendar::secrets::OAuthTokens;
use tracel_calendar::store::Store;
use tracel_calendar::sync::{sync_google_account, TokenRefresher};

fn temp_db(name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!(
        "tracel-cal-test-{name}-{}-{}",
        std::process::id(),
        tracel_calendar::model::now_ms()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let db = dir.join("calendar.sqlite3");
    (dir, db)
}

#[derive(Default)]
struct MockProviderState {
    calendar_deltas: VecDeque<Result<CalendarListDelta, ProviderError>>,
    event_deltas: VecDeque<Result<EventListDelta, ProviderError>>,
    creates: VecDeque<Result<RemoteEvent, ProviderError>>,
    updates: VecDeque<Result<RemoteEvent, ProviderError>>,
    moves: VecDeque<Result<RemoteEvent, ProviderError>>,
    deletes: VecDeque<Result<(), ProviderError>>,
    gets: VecDeque<Result<RemoteEvent, ProviderError>>,
    seen_tokens: Vec<String>,
    seen_if_match: Vec<Option<String>>,
    seen_sync_tokens: Vec<Option<String>>,
    seen_moves: Vec<(String, String, String)>,
    seen_update_calendars: Vec<String>,
    create_calls: usize,
}

struct MockProvider(Arc<Mutex<MockProviderState>>);

impl CalendarProvider for MockProvider {
    fn list_calendars(
        &self,
        access_token: &str,
        sync_token: Option<&str>,
    ) -> Result<CalendarListDelta, ProviderError> {
        let mut s = self.0.lock().unwrap();
        s.seen_tokens.push(access_token.into());
        s.seen_sync_tokens.push(sync_token.map(str::to_string));
        s.calendar_deltas.pop_front().unwrap_or_else(|| {
            Ok(CalendarListDelta {
                items: vec![],
                next_sync_token: Some("cal-tok-default".into()),
                is_full_sync: sync_token.is_none(),
            })
        })
    }

    fn sync_events(
        &self,
        access_token: &str,
        _calendar_external_id: &str,
        sync_token: Option<&str>,
    ) -> Result<EventListDelta, ProviderError> {
        let mut s = self.0.lock().unwrap();
        s.seen_tokens.push(access_token.into());
        s.seen_sync_tokens.push(sync_token.map(str::to_string));
        s.event_deltas.pop_front().unwrap_or_else(|| {
            Ok(EventListDelta {
                items: vec![],
                next_sync_token: Some("evt-tok-default".into()),
                is_full_sync: sync_token.is_none(),
            })
        })
    }

    fn get_event(
        &self,
        access_token: &str,
        _calendar_external_id: &str,
        _event_external_id: &str,
    ) -> Result<RemoteEvent, ProviderError> {
        let mut s = self.0.lock().unwrap();
        s.seen_tokens.push(access_token.into());
        s.gets
            .pop_front()
            .unwrap_or_else(|| Err(ProviderError::NotFound("missing".into())))
    }

    fn create_event(
        &self,
        access_token: &str,
        _calendar_external_id: &str,
        _event: &CalendarEvent,
        _master_external_id: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError> {
        let mut s = self.0.lock().unwrap();
        s.seen_tokens.push(access_token.into());
        s.create_calls += 1;
        s.creates
            .pop_front()
            .unwrap_or_else(|| Err(ProviderError::Permanent("no mock create".into())))
    }

    fn update_event(
        &self,
        access_token: &str,
        calendar_external_id: &str,
        _event_external_id: &str,
        _event: &CalendarEvent,
        if_match_etag: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError> {
        let mut s = self.0.lock().unwrap();
        s.seen_tokens.push(access_token.into());
        s.seen_if_match.push(if_match_etag.map(str::to_string));
        s.seen_update_calendars.push(calendar_external_id.into());
        s.updates
            .pop_front()
            .unwrap_or_else(|| Err(ProviderError::Permanent("no mock update".into())))
    }

    fn delete_event(
        &self,
        access_token: &str,
        _calendar_external_id: &str,
        _event_external_id: &str,
        if_match_etag: Option<&str>,
    ) -> Result<(), ProviderError> {
        let mut s = self.0.lock().unwrap();
        s.seen_tokens.push(access_token.into());
        s.seen_if_match.push(if_match_etag.map(str::to_string));
        s.deletes.pop_front().unwrap_or(Ok(()))
    }

    fn move_event(
        &self,
        _access_token: &str,
        source_calendar_id: &str,
        destination_calendar_id: &str,
        event: &CalendarEvent,
        if_match_etag: Option<&str>,
    ) -> Result<RemoteEvent, ProviderError> {
        let mut s = self.0.lock().unwrap();
        s.seen_moves.push((source_calendar_id.into(), destination_calendar_id.into(), event.external_id.clone().unwrap()));
        s.seen_if_match.push(if_match_etag.map(str::to_string));
        s.moves.pop_front().unwrap_or_else(|| Err(ProviderError::Permanent("no mock move".into())))
    }
}

struct MockRefresher(Mutex<VecDeque<Result<OAuthTokens, RefreshError>>>);

impl TokenRefresher for MockRefresher {
    fn refresh(&self, _existing: &OAuthTokens) -> Result<OAuthTokens, RefreshError> {
        self.0
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| Err(RefreshError::ReauthRequired("no token".into())))
    }
}

fn sample_remote_event(ext_id: &str, etag: &str, title: &str) -> RemoteEvent {
    RemoteEvent {
        external_id: ext_id.into(),
        ical_uid: Some(format!("{ext_id}@google.com")),
        etag: Some(etag.into()),
        title: title.into(),
        description: None,
        location: None,
        is_all_day: false,
        start_ms: 1_800_000_000_000,
        end_ms: 1_800_003_600_000,
        start_date: None,
        end_date: None,
        timezone: "UTC".into(),
        rrule: None,
        exdates: vec![],
        external_recurring_event_id: None,
        original_start_ms: None,
        original_start_date: None,
        status: "confirmed".into(),
        color_override: None,
        updated_at_ms: 1_800_000_000_000,
    }
}

fn setup_google_account(store: &mut Store) -> (String, String) {
    let acc = store
        .upsert_google_account(
            "alice@example.com",
            "Alice",
            &OAuthTokens {
                access_token: "tok-1".into(),
                refresh_token: Some("ref-1".into()),
                expires_at_ms: i64::MAX / 2,
                scope: None,
            },
        )
        .unwrap();
    store
        .apply_calendar_list_delta(
            &acc.id,
            PROVIDER_GOOGLE,
            CalendarListDelta {
                items: vec![RemoteCalendar {
                    external_id: "primary".into(),
                    name: "Alice".into(),
                    color: "#5b9bd5".into(),
                    timezone: "UTC".into(),
                    is_primary: true,
                    read_only: false,
                    etag: Some("cal-etag".into()),
                    deleted: false,
                }],
                next_sync_token: Some("cal-sync-1".into()),
                is_full_sync: true,
            },
        )
        .unwrap();
    let cal = store
        .list_calendars()
        .unwrap()
        .into_iter()
        .find(|c| c.account_id == acc.id)
        .unwrap();
    (acc.id, cal.id)
}

#[test]
fn unsupported_calendar_moves_leave_event_and_outbox_unchanged() {
    let (dir, db) = temp_db("unsupported-move");
    let mut store = Store::open(&db).unwrap();
    let (account_id, calendar_id) = setup_google_account(&mut store);
    store.apply_event_list_delta(&calendar_id, &account_id, PROVIDER_GOOGLE, EventListDelta {
        items: vec![sample_remote_event("remote-event", "etag-1", "Eat")],
        next_sync_token: None,
        is_full_sync: false,
    }).unwrap();
    let event = store.query_events_for_range(1_790_000_000_000, 1_810_000_000_000).unwrap().pop().unwrap();
    let error = store.update_event_scoped(&event.id, EventPatch {
        calendar_id: Some(DEFAULT_LOCAL_CALENDAR_ID.into()),
        title: Some("Also renamed".into()),
        ..Default::default()
    }, EditScope::All, None, None).unwrap_err();
    assert!(error.contains("同一账号"));
    assert_eq!(store.get_event(&event.id).unwrap().unwrap(), event);
    assert_eq!(store.sync_summary(false).unwrap().pending_outbox_count, 0);
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn store_initializes_default_local_calendar_and_handles_local_crud() {
    let (dir, db) = temp_db("local-crud");
    let mut store = Store::open(&db).unwrap();
    let cals = store.list_calendars().unwrap();
    assert_eq!(cals.len(), 1);
    assert_eq!(cals[0].id, DEFAULT_LOCAL_CALENDAR_ID);

    let extra_cal = store
        .create_calendar(CalendarDraft {
            name: "Focus".into(),
            color: "#76b99a".into(),
            timezone: Some("Asia/Shanghai".into()),
        })
        .unwrap();
    assert_eq!(extra_cal.name, "Focus");

    let ev = store
        .create_event(EventDraft {
            calendar_id: extra_cal.id.clone(),
            title: "Deep work".into(),
            description: Some("Write calendar engine".into()),
            location: None,
            is_all_day: false,
            start_ms: 1_800_000_000_000,
            end_ms: 1_800_003_600_000,
            start_date: None,
            end_date: None,
            timezone: "Asia/Shanghai".into(),
            rrule: None,
            color_override: None,
        })
        .unwrap();
    assert_eq!(ev.sync_status, "local");
    assert_eq!(store.sync_summary(false).unwrap().pending_outbox_count, 0);

    let loaded = store
        .query_events_for_range(1_799_999_000_000, 1_800_010_000_000)
        .unwrap();
    assert_eq!(loaded.len(), 1);
    assert_eq!(loaded[0].title, "Deep work");

    store
        .delete_event_scoped(&ev.id, EditScope::All, None, None)
        .unwrap();
    assert!(store
        .query_events_for_range(1_799_999_000_000, 1_800_010_000_000)
        .unwrap()
        .is_empty());

    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn outbox_coalesces_create_update_and_create_delete() {
    let (dir, db) = temp_db("outbox-coalesce");
    let mut store = Store::open(&db).unwrap();
    let (acc_id, cal_id) = setup_google_account(&mut store);

    let ev = store
        .create_event(EventDraft {
            calendar_id: cal_id.clone(),
            title: "Draft".into(),
            description: None,
            location: None,
            is_all_day: false,
            start_ms: 1_800_000_000_000,
            end_ms: 1_800_003_600_000,
            start_date: None,
            end_date: None,
            timezone: "UTC".into(),
            rrule: None,
            color_override: None,
        })
        .unwrap();
    assert_eq!(store.list_due_outbox(&acc_id, i64::MAX).unwrap().len(), 1);

    // Updating an unsynced create keeps a single 'create' outbox item.
    store
        .update_event_scoped(
            &ev.id,
            EventPatch {
                title: Some("Draft v2".into()),
                ..Default::default()
            },
            EditScope::All,
            None,
            None,
        )
        .unwrap();
    let outbox = store.list_due_outbox(&acc_id, i64::MAX).unwrap();
    assert_eq!(outbox.len(), 1);
    assert_eq!(outbox[0].op, "create");

    // Deleting an unsynced create removes both the outbox item and local row completely.
    store
        .delete_event_scoped(&ev.id, EditScope::All, None, None)
        .unwrap();
    assert!(store.list_due_outbox(&acc_id, i64::MAX).unwrap().is_empty());
    assert!(store.get_event(&ev.id).unwrap().is_none());

    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn automatic_upload_batches_local_edits_without_delaying_retries() {
    let (dir, db) = temp_db("upload-delay");
    drop(Store::open(&db).unwrap());
    rusqlite::Connection::open(&db).unwrap()
        .execute_batch("DROP TABLE calendar_sync_preferences;")
        .unwrap();
    let mut store = Store::open(&db).unwrap();
    assert_eq!(store.bootstrap(false, None).unwrap().sync_upload_delay_seconds, 10);
    store.set_sync_upload_delay_seconds(30).unwrap();
    assert!(store.set_sync_upload_delay_seconds(61).is_err());
    let (account, calendar) = setup_google_account(&mut store);
    let draft = EventDraft {
        calendar_id: calendar,
        title: "Pending".into(),
        description: None,
        location: None,
        is_all_day: false,
        start_ms: 1_800_000_000_000,
        end_ms: 1_800_003_600_000,
        start_date: None,
        end_date: None,
        timezone: "UTC".into(),
        rrule: None,
        color_override: None,
    };
    let first = store.create_event(draft.clone()).unwrap();
    let second = store.create_event(draft).unwrap();
    let conn = rusqlite::Connection::open(&db).unwrap();
    conn.execute("UPDATE calendar_outbox SET updated_at_ms = 1000 WHERE event_id = ?1", [&first.id]).unwrap();
    conn.execute("UPDATE calendar_outbox SET updated_at_ms = 15000 WHERE event_id = ?1", [&second.id]).unwrap();
    drop(conn);

    let delay = 30_000;
    let due = 45_000;
    assert_eq!(store.next_due_outbox_ms(delay).unwrap(), Some(due));
    assert!(store.list_ready_outbox(&account, due - 1, delay).unwrap().is_empty());
    let manual = store.list_due_outbox(&account, due - 1).unwrap();
    assert_eq!(manual.len(), 2);
    assert_eq!(store.list_ready_outbox(&account, due, delay).unwrap().len(), 2);

    store.mark_outbox_retry(manual[0].id, 1, 40_000, "rate limited").unwrap();
    assert_eq!(store.next_due_outbox_ms(delay).unwrap(), Some(40_000));
    assert_eq!(store.list_due_outbox(&account, 39_999).unwrap().len(), 1);
    assert_eq!(store.list_ready_outbox(&account, 40_000, delay).unwrap()[0].event_id, first.id);
    drop(store);
    let reopened = Store::open(&db).unwrap();
    assert_eq!(reopened.sync_upload_delay_seconds().unwrap(), 30);
    assert_eq!(reopened.list_ready_outbox(&account, due, delay).unwrap().len(), 2);
    drop(reopened);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn sync_handles_incremental_sync_token_410_resync_and_out_of_order_exceptions() {
    let (dir, db) = temp_db("sync-token-410");
    let mut store = Store::open(&db).unwrap();
    let (acc_id, cal_id) = setup_google_account(&mut store);

    // Exception arrives BEFORE its master in the delta!
    let mut exc = sample_remote_event("g-master_20261205T090000Z", "etag-exc", "Moved Occ");
    exc.external_recurring_event_id = Some("g-master".into());
    exc.original_start_ms = Some(1_800_100_000_000);
    let mut master = sample_remote_event("g-master", "etag-master", "Weekly Sync");
    master.rrule = Some("FREQ=WEEKLY;BYDAY=SA".into());

    let state = Arc::new(Mutex::new(MockProviderState::default()));
    {
        let mut s = state.lock().unwrap();
        s.calendar_deltas.push_back(Ok(CalendarListDelta {
            items: vec![RemoteCalendar {
                external_id: "primary".into(),
                name: "Alice".into(),
                color: "#5b9bd5".into(),
                timezone: "UTC".into(),
                is_primary: true,
                read_only: false,
                etag: Some("cal-etag".into()),
                deleted: false,
            }],
            next_sync_token: Some("cal-sync-2".into()),
            is_full_sync: false,
        }));
        s.event_deltas.push_back(Ok(EventListDelta {
            items: vec![exc, master],
            next_sync_token: Some("evt-sync-1".into()),
            is_full_sync: true,
        }));
    }
    let provider = MockProvider(state.clone());
    let refresher = MockRefresher(Mutex::new(VecDeque::new()));
    let out1 = sync_google_account(&mut store, &provider, &refresher, &acc_id, 1_800_000_000_000);
    assert!(out1.last_error.is_none());

    let events = store
        .query_events_for_range(1_790_000_000_000, 1_810_000_000_000)
        .unwrap();
    assert_eq!(events.len(), 2);
    let stored_master = events.iter().find(|e| e.external_id.as_deref() == Some("g-master")).unwrap();
    let stored_exc = events.iter().find(|e| e.external_id.as_deref() == Some("g-master_20261205T090000Z")).unwrap();
    assert_eq!(stored_exc.recurring_event_id.as_deref(), Some(stored_master.id.as_str()));

    // Next sync receives 410 Gone for events -> clears syncToken and performs full pull removing deleted items.
    {
        let mut s = state.lock().unwrap();
        s.calendar_deltas.push_back(Ok(CalendarListDelta {
            items: vec![],
            next_sync_token: Some("cal-sync-3".into()),
            is_full_sync: false,
        }));
        s.event_deltas.push_back(Err(ProviderError::SyncTokenGone));
        s.event_deltas.push_back(Ok(EventListDelta {
            items: vec![sample_remote_event("g-master", "etag-master-2", "Weekly Sync")],
            next_sync_token: Some("evt-sync-2".into()),
            is_full_sync: true,
        }));
    }
    let out2 = sync_google_account(&mut store, &provider, &refresher, &acc_id, 1_800_000_010_000);
    assert!(out2.last_error.is_none());
    let remaining = store
        .query_events_for_range(1_790_000_000_000, 1_810_000_000_000)
        .unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].etag.as_deref(), Some("etag-master-2"));
    assert_eq!(
        store
            .list_account_calendars_for_sync(&acc_id)
            .unwrap()
            .into_iter()
            .find(|c| c.calendar.id == cal_id)
            .unwrap()
            .sync_token
            .as_deref(),
        Some("evt-sync-2")
    );

    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn etag_412_conflict_detects_and_resolves_keep_local_or_keep_remote() {
    let (dir, db) = temp_db("conflict-412");
    let mut store = Store::open(&db).unwrap();
    let (acc_id, cal_id) = setup_google_account(&mut store);

    store
        .apply_event_list_delta(
            &cal_id,
            &acc_id,
            PROVIDER_GOOGLE,
            EventListDelta {
                items: vec![sample_remote_event("g-1", "etag-v1", "Original")],
                next_sync_token: Some("evt-tok-1".into()),
                is_full_sync: true,
            },
        )
        .unwrap();
    let local_ev = store
        .query_events_for_range(1_790_000_000_000, 1_810_000_000_000)
        .unwrap()
        .pop()
        .unwrap();

    // Local edit creates outbox update with base_etag = etag-v1.
    store
        .update_event_scoped(
            &local_ev.id,
            EventPatch {
                title: Some("Local Edit".into()),
                ..Default::default()
            },
            EditScope::All,
            None,
            None,
        )
        .unwrap();

    let state = Arc::new(Mutex::new(MockProviderState::default()));
    {
        let mut s = state.lock().unwrap();
        s.updates
            .push_back(Err(ProviderError::PreconditionFailed("etag mismatch".into())));
        s.gets
            .push_back(Ok(sample_remote_event("g-1", "etag-v2", "Remote Edit")));
        s.calendar_deltas.push_back(Ok(CalendarListDelta {
            items: vec![],
            next_sync_token: Some("cal-sync-2".into()),
            is_full_sync: false,
        }));
        s.event_deltas.push_back(Ok(EventListDelta {
            items: vec![],
            next_sync_token: Some("evt-tok-2".into()),
            is_full_sync: false,
        }));
    }
    let provider = MockProvider(state.clone());
    let refresher = MockRefresher(Mutex::new(VecDeque::new()));
    sync_google_account(&mut store, &provider, &refresher, &acc_id, 1_800_000_000_000);

    assert_eq!(store.sync_summary(false).unwrap().conflict_count, 1);
    let conflicted = store.get_event(&local_ev.id).unwrap().unwrap();
    assert_eq!(conflicted.sync_status, "conflict");
    assert_eq!(conflicted.title, "Local Edit");
    assert_eq!(
        conflicted.remote_snapshot.as_ref().unwrap().title,
        "Remote Edit"
    );

    // Resolve KeepLocal -> re-queues outbox with new etag-v2 and pushes cleanly.
    let kept = store
        .resolve_conflict(&local_ev.id, ConflictResolution::KeepLocal)
        .unwrap();
    assert_eq!(kept.sync_status, "pending");
    assert_eq!(kept.etag.as_deref(), Some("etag-v2"));
    {
        let mut s = state.lock().unwrap();
        s.updates
            .push_back(Ok(sample_remote_event("g-1", "etag-v3", "Local Edit")));
        s.calendar_deltas.push_back(Ok(CalendarListDelta {
            items: vec![],
            next_sync_token: Some("cal-sync-3".into()),
            is_full_sync: false,
        }));
        s.event_deltas.push_back(Ok(EventListDelta {
            items: vec![],
            next_sync_token: Some("evt-tok-3".into()),
            is_full_sync: false,
        }));
    }
    sync_google_account(&mut store, &provider, &refresher, &acc_id, 1_800_000_001_000);
    assert_eq!(store.sync_summary(false).unwrap().conflict_count, 0);
    assert_eq!(store.sync_summary(false).unwrap().pending_outbox_count, 0);
    assert_eq!(
        store.get_event(&local_ev.id).unwrap().unwrap().etag.as_deref(),
        Some("etag-v3")
    );

    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn unauthorized_refreshes_token_and_transient_429_schedules_backoff() {
    let (dir, db) = temp_db("refresh-backoff");
    let mut store = Store::open(&db).unwrap();
    let (acc_id, cal_id) = setup_google_account(&mut store);

    let ev = store
        .create_event(EventDraft {
            calendar_id: cal_id,
            title: "Retryable".into(),
            description: None,
            location: None,
            is_all_day: false,
            start_ms: 1_800_000_000_000,
            end_ms: 1_800_003_600_000,
            start_date: None,
            end_date: None,
            timezone: "UTC".into(),
            rrule: None,
            color_override: None,
        })
        .unwrap();

    let state = Arc::new(Mutex::new(MockProviderState::default()));
    {
        let mut s = state.lock().unwrap();
        s.creates
            .push_back(Err(ProviderError::Unauthorized("expired".into())));
        s.creates.push_back(Err(ProviderError::RateLimited {
            retry_after_secs: Some(45),
            message: "Too many requests".into(),
        }));
    }
    let provider = MockProvider(state.clone());
    let refresher = MockRefresher(Mutex::new(VecDeque::from([Ok(OAuthTokens {
        access_token: "tok-refreshed".into(),
        refresh_token: Some("ref-1".into()),
        expires_at_ms: i64::MAX / 2,
        scope: None,
    })])));

    let now = 1_800_000_000_000;
    sync_google_account(&mut store, &provider, &refresher, &acc_id, now);

    // Token was refreshed and retried; 429 scheduled next_retry_at_ms = now + 45_000.
    assert!(state.lock().unwrap().seen_tokens.contains(&"tok-refreshed".to_string()));
    assert!(store.list_due_outbox(&acc_id, now + 10_000).unwrap().is_empty());
    assert_eq!(store.list_due_outbox(&acc_id, now + 45_000).unwrap().len(), 1);
    assert_eq!(store.get_event(&ev.id).unwrap().unwrap().sync_status, "pending");

    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn recurring_following_split_truncates_master_and_creates_successor() {
    let (dir, db) = temp_db("following-split");
    let mut store = Store::open(&db).unwrap();
    let master = store
        .create_event(EventDraft {
            calendar_id: DEFAULT_LOCAL_CALENDAR_ID.into(),
            title: "Standup".into(),
            description: None,
            location: None,
            is_all_day: false,
            start_ms: 1_800_000_000_000,
            end_ms: 1_800_001_800_000,
            start_date: None,
            end_date: None,
            timezone: "UTC".into(),
            rrule: Some("FREQ=DAILY;COUNT=10".into()),
            color_override: None,
        })
        .unwrap();

    let occ3_ms = master.start_ms + 2 * 86_400_000;
    let successor = store
        .update_event_scoped(
            &master.id,
            EventPatch {
                title: Some("Standup v2".into()),
                ..Default::default()
            },
            EditScope::Following,
            Some(occ3_ms),
            None,
        )
        .unwrap();

    let updated_master = store.get_event(&master.id).unwrap().unwrap();
    let rrule = updated_master.rrule.unwrap();
    assert!(!rrule.contains("COUNT="));
    assert!(rrule.contains("UNTIL="));
    assert_eq!(successor.title, "Standup v2");
    assert_eq!(successor.start_ms, occ3_ms);

    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn concurrent_open_reads_and_writes_never_return_database_locked() {
    let (dir, db) = temp_db("concurrent-lock");
    let _ = Store::open(&db).unwrap();
    let barrier = Arc::new(std::sync::Barrier::new(8));
    let mut handles = Vec::new();
    for worker_idx in 0..8 {
        let db_path = db.clone();
        let b = barrier.clone();
        handles.push(std::thread::spawn(move || {
            b.wait();
            for iter in 0..10 {
                let mut store = Store::open(&db_path).unwrap();
                let _boot = store.bootstrap(false, None).unwrap();
                let _events = store
                    .query_events_for_range(1_790_000_000_000, 1_810_000_000_000)
                    .unwrap();
                store
                    .create_event(EventDraft {
                        calendar_id: DEFAULT_LOCAL_CALENDAR_ID.into(),
                        title: format!("Concurrent {worker_idx}-{iter}"),
                        description: None,
                        location: None,
                        is_all_day: false,
                        start_ms: 1_800_000_000_000 + (iter as i64) * 60_000,
                        end_ms: 1_800_003_600_000 + (iter as i64) * 60_000,
                        start_date: None,
                        end_date: None,
                        timezone: "UTC".into(),
                        rrule: None,
                        color_override: None,
                    })
                    .unwrap();
            }
        }));
    }
    for h in handles {
        h.join().unwrap();
    }
    let store = Store::open(&db).unwrap();
    let all = store
        .query_events_for_range(1_790_000_000_000, 1_810_000_000_000)
        .unwrap();
    assert_eq!(all.len(), 80);
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}


fn setup_move(store: &mut Store) -> (String, String, String, CalendarEvent) {
    let (account, source) = setup_google_account(store);
    store.apply_calendar_list_delta(&account, PROVIDER_GOOGLE, CalendarListDelta {
        items: vec![RemoteCalendar {
            external_id: "secondary".into(), name: "Work".into(), color: "#5b9bd5".into(), timezone: "UTC".into(),
            is_primary: false, read_only: false, etag: None, deleted: false,
        }],
        next_sync_token: None, is_full_sync: false,
    }).unwrap();
    let destination = store.list_calendars().unwrap().into_iter().find(|c| c.external_id == "secondary").unwrap().id;
    store.apply_event_list_delta(&source, &account, PROVIDER_GOOGLE, EventListDelta {
        items: vec![sample_remote_event("move-me", "etag-1", "Original")], next_sync_token: None, is_full_sync: false,
    }).unwrap();
    let event = store.query_events_for_range(1_790_000_000_000, 1_810_000_000_000).unwrap().pop().unwrap();
    (account, source, destination, event)
}

fn queue_move(store: &mut Store, event: &CalendarEvent, destination: &str) {
    store.update_event_scoped(&event.id, EventPatch {
        calendar_id: Some(destination.into()), title: Some("Moved and renamed".into()), ..Default::default()
    }, EditScope::All, None, None).unwrap();
}

fn quiet_move_pulls(state: &mut MockProviderState) {
    for _ in 0..2 {
        state.event_deltas.push_back(Ok(EventListDelta { is_full_sync: false, ..Default::default() }));
    }
}

#[test]
fn google_move_keeps_identity_and_applies_edits_on_destination_without_creating() {
    let (dir, db) = temp_db("move-success");
    let mut store = Store::open(&db).unwrap();
    let (account, source, destination, event) = setup_move(&mut store);
    queue_move(&mut store, &event, &destination);
    let queued = store.list_due_outbox(&account, i64::MAX).unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].op, "move");
    assert_eq!(queued[0].calendar_id, source);
    assert_eq!(store.get_event(&event.id).unwrap().unwrap().calendar_id, destination);
    assert!(store.delete_event_scoped(&event.id, EditScope::All, None, None).is_err());
    assert!(store.update_event_scoped(&event.id, EventPatch::default(), EditScope::All, None, None).is_err());

    let state = Arc::new(Mutex::new(MockProviderState::default()));
    {
        let mut s = state.lock().unwrap();
        s.moves.push_back(Ok(sample_remote_event("move-me", "etag-moved", "Original")));
        s.updates.push_back(Ok(sample_remote_event("move-me", "etag-updated", "Moved and renamed")));
        quiet_move_pulls(&mut s);
    }
    let outcome = sync_google_account(&mut store, &MockProvider(state.clone()), &MockRefresher(Mutex::new(VecDeque::new())), &account, 1_800_000_000_000);
    assert_eq!(outcome.last_error, None);
    let moved = store.get_event(&event.id).unwrap().unwrap();
    assert_eq!(moved.calendar_id, destination);
    assert_eq!(moved.title, "Moved and renamed");
    assert_eq!(moved.external_id, event.external_id);
    assert_eq!(moved.ical_uid, event.ical_uid);
    assert_eq!(moved.sync_status, "synced");
    let mut tombstone = sample_remote_event("move-me", "etag-cancelled", "Original");
    tombstone.status = "cancelled".into();
    store.apply_event_list_delta(&source, &account, PROVIDER_GOOGLE, EventListDelta { items: vec![tombstone], ..Default::default() }).unwrap();
    store.apply_event_list_delta(&destination, &account, PROVIDER_GOOGLE, EventListDelta {
        items: vec![sample_remote_event("move-me", "etag-updated", "Moved and renamed")], ..Default::default()
    }).unwrap();
    assert_eq!(store.query_events_for_range(1_790_000_000_000, 1_810_000_000_000).unwrap().len(), 1);
    let s = state.lock().unwrap();
    assert_eq!(s.seen_moves, vec![("primary".into(), "secondary".into(), "move-me".into())]);
    assert_eq!(s.seen_update_calendars, vec!["secondary"]);
    assert_eq!(s.seen_if_match, vec![Some("etag-1".into()), Some("etag-moved".into())]);
    assert_eq!(s.create_calls, 0);
    drop(s); drop(store); std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn move_retry_survives_restart_and_ignores_sync_echoes_in_both_calendars() {
    let (dir, db) = temp_db("move-retry");
    let mut store = Store::open(&db).unwrap();
    let (account, source, destination, event) = setup_move(&mut store);
    queue_move(&mut store, &event, &destination);
    let state = Arc::new(Mutex::new(MockProviderState::default()));
    {
        let mut s = state.lock().unwrap();
        s.moves.push_back(Err(ProviderError::Transient("response lost".into())));
        quiet_move_pulls(&mut s);
    }
    let provider = MockProvider(state.clone());
    let refresher = MockRefresher(Mutex::new(VecDeque::new()));
    sync_google_account(&mut store, &provider, &refresher, &account, 1_800_000_000_000);
    for calendar in [&source, &destination] {
        store.apply_event_list_delta(calendar, &account, PROVIDER_GOOGLE, EventListDelta {
            items: vec![sample_remote_event("move-me", "etag-moved", "Original")], ..Default::default()
        }).unwrap();
    }
    assert_eq!(store.sync_summary(false).unwrap().conflict_count, 0);
    assert_eq!(store.query_events_for_range(1_790_000_000_000, 1_810_000_000_000).unwrap().len(), 1);
    drop(store);
    let mut store = Store::open(&db).unwrap();
    assert_eq!(store.list_due_outbox(&account, i64::MAX).unwrap()[0].calendar_id, source);
    {
        let mut s = state.lock().unwrap();
        s.moves.push_back(Ok(sample_remote_event("move-me", "etag-moved", "Original")));
        s.updates.push_back(Ok(sample_remote_event("move-me", "etag-final", "Moved and renamed")));
        quiet_move_pulls(&mut s);
    }
    assert_eq!(sync_google_account(&mut store, &provider, &refresher, &account, 1_800_001_000_000).last_error, None);
    assert_eq!(store.get_event(&event.id).unwrap().unwrap().calendar_id, destination);
    assert!(store.list_due_outbox(&account, i64::MAX).unwrap().is_empty());
    assert_eq!(state.lock().unwrap().create_calls, 0);
    drop(store); std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn successful_move_is_checkpointed_before_retrying_destination_update() {
    let (dir, db) = temp_db("move-checkpoint");
    let mut store = Store::open(&db).unwrap();
    let (account, _, destination, event) = setup_move(&mut store);
    queue_move(&mut store, &event, &destination);
    let state = Arc::new(Mutex::new(MockProviderState::default()));
    {
        let mut s = state.lock().unwrap();
        s.moves.push_back(Ok(sample_remote_event("move-me", "etag-moved", "Original")));
        s.updates.push_back(Err(ProviderError::Transient("offline".into())));
        quiet_move_pulls(&mut s);
    }
    let provider = MockProvider(state.clone());
    let refresher = MockRefresher(Mutex::new(VecDeque::new()));
    sync_google_account(&mut store, &provider, &refresher, &account, 1_800_000_000_000);
    drop(store);
    let mut store = Store::open(&db).unwrap();
    let queued = store.list_due_outbox(&account, i64::MAX).unwrap().pop().unwrap();
    assert_eq!(queued.op, "move_update");
    assert_eq!(queued.calendar_id, destination);
    assert_eq!(queued.base_etag.as_deref(), Some("etag-moved"));
    {
        let mut s = state.lock().unwrap();
        s.updates.push_back(Ok(sample_remote_event("move-me", "etag-final", "Moved and renamed")));
        quiet_move_pulls(&mut s);
    }
    sync_google_account(&mut store, &provider, &refresher, &account, 1_800_001_000_000);
    assert_eq!(state.lock().unwrap().seen_moves.len(), 1);
    assert_eq!(store.get_event(&event.id).unwrap().unwrap().sync_status, "synced");
    drop(store); std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn denied_or_missing_moves_restore_source_and_never_recreate() {
    for (name, error) in [("denied", ProviderError::Permanent("Forbidden".into())), ("missing", ProviderError::NotFound("missing".into())), ("gone", ProviderError::SyncTokenGone)] {
        let (dir, db) = temp_db(name);
        let mut store = Store::open(&db).unwrap();
        let (account, source, destination, event) = setup_move(&mut store);
        queue_move(&mut store, &event, &destination);
        let state = Arc::new(Mutex::new(MockProviderState::default()));
        { let mut s = state.lock().unwrap(); s.moves.push_back(Err(error)); quiet_move_pulls(&mut s); }
        let outcome = sync_google_account(&mut store, &MockProvider(state.clone()), &MockRefresher(Mutex::new(VecDeque::new())), &account, 1_800_000_000_000);
        assert!(outcome.last_error.is_some());
        let restored = store.get_event(&event.id).unwrap().unwrap();
        assert_eq!(restored.calendar_id, source);
        assert_eq!(restored.title, "Moved and renamed");
        assert_eq!(restored.external_id, event.external_id);
        assert_eq!(state.lock().unwrap().create_calls, 0);
        assert!(store.list_due_outbox(&account, i64::MAX).unwrap().is_empty());
        drop(store); std::fs::remove_dir_all(dir).unwrap();
    }
}

#[test]
fn move_conflict_accepting_remote_restores_source_calendar() {
    let (dir, db) = temp_db("move-conflict");
    let mut store = Store::open(&db).unwrap();
    let (account, source, destination, event) = setup_move(&mut store);
    queue_move(&mut store, &event, &destination);
    let state = Arc::new(Mutex::new(MockProviderState::default()));
    {
        let mut s = state.lock().unwrap();
        s.moves.push_back(Err(ProviderError::PreconditionFailed("changed".into())));
        s.gets.push_back(Ok(sample_remote_event("move-me", "etag-2", "Remote title")));
        quiet_move_pulls(&mut s);
    }
    sync_google_account(&mut store, &MockProvider(state), &MockRefresher(Mutex::new(VecDeque::new())), &account, 1_800_000_000_000);
    assert_eq!(store.sync_summary(false).unwrap().conflict_count, 1);
    let accepted = store.resolve_conflict(&event.id, ConflictResolution::KeepRemote).unwrap();
    assert_eq!(accepted.calendar_id, source);
    assert_eq!(accepted.title, "Remote title");
    assert_eq!(store.sync_summary(false).unwrap().pending_outbox_count, 0);
    drop(store); std::fs::remove_dir_all(dir).unwrap();
}


#[test]
fn move_selection_rejects_read_only_or_recurring_and_retargets_unsynced_creates() {
    let (dir, db) = temp_db("move-selection");
    let mut store = Store::open(&db).unwrap();
    let (account, source, destination, event) = setup_move(&mut store);
    store.apply_calendar_list_delta(&account, PROVIDER_GOOGLE, CalendarListDelta {
        items: vec![RemoteCalendar {
            external_id: "readonly".into(), name: "Read only".into(), color: "#5b9bd5".into(), timezone: "UTC".into(),
            is_primary: false, read_only: true, etag: None, deleted: false,
        }], next_sync_token: None, is_full_sync: false,
    }).unwrap();
    let read_only = store.list_calendars().unwrap().into_iter().find(|c| c.external_id == "readonly").unwrap();
    assert!(store.update_event_scoped(&event.id, EventPatch {
        calendar_id: Some(read_only.id), ..Default::default()
    }, EditScope::All, None, None).is_err());
    assert_eq!(store.get_event(&event.id).unwrap().unwrap(), event);
    let mut recurring = sample_remote_event("move-me", "etag-2", "Original");
    recurring.rrule = Some("FREQ=DAILY".into());
    store.apply_event_list_delta(&source, &account, PROVIDER_GOOGLE, EventListDelta { items: vec![recurring], ..Default::default() }).unwrap();
    assert!(store.update_event_scoped(&event.id, EventPatch {
        calendar_id: Some(destination.clone()), ..Default::default()
    }, EditScope::All, None, None).unwrap_err().contains("重复"));
    assert!(store.list_due_outbox(&account, i64::MAX).unwrap().is_empty());
    let draft = store.create_event(EventDraft {
        calendar_id: source, title: "New draft".into(), description: None, location: None,
        is_all_day: false, start_ms: event.start_ms, end_ms: event.end_ms, start_date: None, end_date: None,
        timezone: "UTC".into(), rrule: None, color_override: None,
    }).unwrap();
    queue_move(&mut store, &draft, &destination);
    let queued = store.list_due_outbox(&account, i64::MAX).unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].op, "create");
    assert_eq!(queued[0].calendar_id, destination);
    drop(store); std::fs::remove_dir_all(dir).unwrap();
}
