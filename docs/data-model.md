# Data model

## Multi-resolution LoD rollups and staged numeric tail, schema 11

Schema 11 drops the derived `cpu_overview_minutes` and `history_display_tiles` caches and their invalidation triggers, slims `system_samples` to `(id, captured_at_ms, interval_start_ms, activity_present, background_observed, idle_ms, error_set_id)`, and adds three tables:

- `numeric_tail_rows(id, payload)`: stages individual binary-encoded numeric observations until 256 rows accumulate, then seals one zlib-compressed `numeric_blocks` entry and clears the staged rows. `compact::Reader` transparently checks `numeric_blocks` and `numeric_tail_rows`.
- `metric_rollups(level, metric_key, bucket_start_ms, weighted_sum, covered_ms, min_val, max_val)` (`WITHOUT ROWID`): stores exact additively mergeable L1 (60s), L2 (900s), and L3 (3600s) summaries in native units for rate and finalized gauge metrics, plus canonical per-adapter `gpu:<lower_id>:total|dedicated|shared` keys so GPU software-adapter filtering and name simplification remain dynamic read-time choices. The single globally latest sample's gauge tail stays un-finalized until the next observation arrives and is folded on read, preventing double counting and preserving live `now_ms` clipping. Out-of-order or overlapping writes recompute affected L1 minutes using the newly-covered-tail union rule and cascade to L2/L3.
- `app_activity_rollups(level, bucket_start_ms, application_id, foreground_ms, active_ms)` (`WITHOUT ROWID`): stores L2 (900s) and L3 (3600s) per-application foreground and AFK-excluded active durations, maintained from `foreground_intervals` and `idle_intervals`.

Upgrading from schema <= 10 creates a timestamped `.backup.sqlite3` hot backup first and backfills `metric_rollups` and `app_activity_rollups` inside one atomic transaction.

## Retired CPU frequency

CPU frequency is no longer archived or projected into Timeline tracks. The island performance DTO and lightweight `{capturedAtMs, cpuFrequencyMhz}` compact-widget DTO share nullable `cpuFrequencyMhz` from the live Actual Frequency counter; it is transient and never filled from this archive field. The optional `cpuFrequencyMhz` observation field and schema/codec slots remain for lossless access to existing archives and raw exports; new readings leave it null. The removed `cpuFrequency` collection preference is ignored when loading older settings. No history is deleted and no schema migration is required.

## Calendar local store and sync state (`calendar.sqlite3`, schema 1)

`calendar.sqlite3` stores `calendar_accounts`, `calendar_secrets` (Windows DPAPI-encrypted OAuth tokens and client config), `calendars`, `calendar_events`, and `calendar_outbox` with WAL and `synchronous = FULL`. A default `local` account and `local-default` calendar are seeded on initialization. Events support timed UTC millisecond ranges (`start_ms`/`end_ms`), all-day ISO date spans (`start_date`/`end_date` with padded `start_ms`/`end_ms` bounds for range indexing), IANA `timezone`, RFC 5545 `rrule`/`exdates_json`, recurring exception links (`recurring_event_id`, `external_recurring_event_id`, `original_start_ms`/`original_start_date`, `status = 'cancelled'`), `etag`, `sync_status` (`local`/`pending`/`synced`/`conflict`), and `remote_snapshot_json`. Mutations on remote calendars atomically coalesce into `calendar_outbox` (`create`, `update`, `delete`, `move`, `move_update`) with exponential backoff retries (`attempts`, `next_retry_at_ms`) and `paused_conflict` handling on HTTP 412 ETag mismatches.

For same-account Google moves, `calendar_events.calendar_id` holds the optimistic destination while the `move` outbox row retains the source in its `calendar_id`. A successful Google move atomically checkpoints the returned external ID/ETag and changes the outbox row to `move_update` on the destination; this second phase applies edits without repeating the move. A definitively rejected move restores the source and retains any other local edits as a failed update for review/retry. Unsynced creates simply change their target calendar. These operations use the existing schema without a database migration.

`calendar_sync_preferences` stores the shared upload delay. The worker batches new pending rows using the latest `updated_at_ms` for their account. Retried rows keep using `next_retry_at_ms`. Older clients can continue reading schema 1 when the preference table is present.

## Island lyrics preference and transient lyrics cache

`IslandPreferences` adds `islandLyrics` (boolean, default `true`) to control collapsed single-line synced lyrics on the island pill. `MediaTrack` adds optional `songId?: number | null` (transient in-memory SMTC/NetEase identifier, never persisted to SQLite). `media_lyrics` stores parsed synchronized lyrics (`{ synced, lines, plain, source }`, with optional `translation` per line) and 7-day `.none` negative markers in `app_local_data_dir/lyrics-cache`.

## Island inset migration and media freshness (0.2.55)

The legacy island `padding` preference is normalized to a fixed 18 logical pixels and has no UI control. `compactMedia` now controls paused-media retention in fixed presentation; active playback is always shown. Read and control errors are separate transient states. Retained media metadata is labeled stale on a failed read or after ten seconds, without extrapolating progress or presenting a live spectrum. No database/schema changes.

## GPUI Activity projection

The experimental main window consumes existing read-only archive DTOs without
schema changes. CPU support is its confirmed preceding interval (at most six
seconds); RAM support ends at the next observation or six seconds. Both are clipped
to the selected range, retain zeros and leave missing periods unsupported. Numeric
support overlaps are clipped before calculating cached weighted means/coverage.
Up to 1,200 display bins retain weighted means and extrema; hover reads supported
source intervals. Foreground, AFK, media and app-presence bars use stored intervals,
with no invented continuity or per-app CPU attribution. Presentation selection,
viewport and live-follow state are transient; the GPUI client writes no archive.

## Automatic island presentation and placement (0.2.54)

Island UI preferences add default-on `automatic`, `eventHints` and `avoidFullscreen` booleans. Layout undo captures automatic mode; older saved layouts migrate as fixed layouts. Short event baselines/cards are transient and bounded to one visible card. Interactive media snapshots optionally include `outputDevice: { id, name }`, never archived. The native config file `island-placement.json` holds only monitor name, normalized horizontal center/vertical top and an optional edge; reads reject files over 8 KiB and invalid fractions. Foreground full-screen checks are transient geometry decisions with no database/schema changes.

## Scene and activity presentation state (0.2.53)

Island preferences add `startPage`, `compactMedia` (legacy default true), `quotaWindows` keyed by supported source, and a bounded `layoutHistory` of widget/layout/page/music-visibility selections. `previousLayout` mirrors the restore target and migrates earlier development preferences. Provider widget IDs are explicit `quota:<provider>` values. Quota pins follow the source's current account and select a published window ID; missing windows stay unknown.

Activity queue candidates and dismissal/snooze rules are bounded transient UI state, never archived events. Dismissals last only for a continuously active condition; quota IDs include account identity. Reset countdowns use source dates without changing measured balances or projections. No database schema changes.

## Island live summaries (0.2.52)

`battery` and `quota` extend the optional resident widget IDs. CPU/RAM trend points are bounded UI memory containing source UTC timestamps and nullable original percentages, with explicit missing-data gaps. Battery values respect source enablement and freshness; quota usage is 100 minus the selected window's measured remaining percentage. No database schema or collection settings change.

## Output spectrum presentation (0.2.51)

`output_spectrum` returns a transient `{ capturedAtMs, bands, error }` frame. Eight finite normalized bands represent measured system-output FFT peaks; null means unavailable and zero means silence. Samples remain in bounded native ring buffers and are not serialized. No database or collection schema changes.

## Island presentation state (0.2.49)

Island snapshots add optional `microphone: { apps, available }` from current-user OS privacy usage metadata. Names and LRC lyrics are transient UI data, not archived observations. Missing/inaccessible privacy metadata is unknown. Lyrics are associated with the SMTC track identity and cleared on song changes; manual timing offsets affect presentation only. No database schema changes.

## Display curve metadata (0.2.29)

Optional `MetricSample.interpolation` contains a display curve kind, endpoint time and endpoint values. The derived quota render capture uses `gapEstimate` to dim the parts of each curve that fill an unobserved interval. Step mode holds a reading, and linear and smoothstep stay bounded by the two readings. A global quota preference selects the interpolation mode, and gap connection is independently opt-in. Gap estimates end at the next observation.

## Quota view projection (0.2.28)

`QuotaAccount.lastKnownResetCredits` retains the last complete dated reset-card inventory and its sample time for tooltip reference when a later read lacks dates. It is derived from the loaded account-specific history, clears after a confirmed empty inventory, and never supplies current countdowns or future expiration markers. Current known dates remain in `resetExpiriesMs`; native snapshots and the database schema are unchanged.

`QuotaAccount.resetExpiriesMs` carries every known current reset-card expiration, including known dates when other cards have unknown expiration. The earliest-expiration badge stays unknown in that mixed case. In the quota view projection, `breakInterpolation` marks observed account switches and `resetAtByTrack` retains each reading's reported reset for drawing jumps across gaps. Unknown-identity agy reports use an explicitly unidentified local-source key. Connecting a gap on this track estimates continuity between local readings; its account identity remains unverified.

## Local quota archive, schema 1

The existing snapshot row ID is the ingestion cursor. The Desktop timeline first reads the last 30 days in pages of up to 4,096 rows and then requests committed IDs after its cursor. Each refresh stops at the latest committed ID observed in collector status so a concurrent insert is picked up on the next poll. Earlier calendar dates load one local day on demand using an exclusive end timestamp. History reads use a read-only SQLite connection. The diagnostic screen reads status alone. Existing archives need no schema migration.

The connected view derives freshness per account and retains the last measured balance per track. A failed check is attributed to the provider's last observed account. Its balance stays labeled as a previous reading, and the corresponding time range remains a gap. The account header shows its age after two sampling intervals or when the latest check fails. A later successful reading for that account clears the failure state.

Each quota window can now carry a structured cadence and a balance with a declared unit. Qoder keeps the actual available credits and limit with each snapshot. Current and retained balances show the measured amount alongside the percentage. Historical charts still use the normalized percentage, so a later plan change does not reinterpret earlier readings. Existing snapshot JSON can omit these fields.

`quota.sqlite3` is independent of `activity.sqlite3`, including migrations and write transactions. `quota_snapshots(at, provider, payload)` stores a typed snapshot of an attempt: duration, detected executable, normalized error or account identity/plan, independent windows with measured remaining percentage/reset timestamp, and optional available-reset inventory with individual expirations. No raw RPC responses, secrets, reset redemption IDs or credentials are stored. `quota_settings(provider, enabled)` persists opt-in sampling before the runtime activates it. Zero is an exhausted measured balance; missing inventory is distinct from zero cards. Failed attempts have no reading and never fabricate a zero balance.

Records are retained. Projection uses a stable epoch, distinct provider/account/window identities and explicit support intervals capped at five minutes and cut by the next attempt for the same provider, including failures and account switches. An unrelated provider's attempt does not interrupt another track. Clock-only refreshes reuse prebuilt metric arrays and clip visible support at the current time. The main chart can show zero, one or six display-only five-hour estimates after a source-reported future reset. The optional Codex tooltip applies the stated 16% scenario to paired windows before the reported weekly reset. These estimates have no balance and no archive rows. The CSV writes measured windows and failed attempts with UTC timestamps and numbered accounts, without including derived estimates or fills.

## Quota demonstration

Web quota records use UTC Unix milliseconds, stable account IDs and independent quota-window IDs. Account metadata contains current enabled/draining/disabled status, plan, optional available Reset count and optional `resetExpiresAtMs` (earliest expiry among available Reset credits). Expiry is supplied by the source, never inferred from a cycle-reset event; unknown expiry remains unspecified. Five-minute samples store timestamps and numeric readings only; resets are separate confirmed/projected events. Percent values use 0–100, balance/credits retain their units, null means missing and zero is observed exhaustion. Optional capacity supports absolute amounts in historical tooltips. These are explicit examples, not persisted account records.

The Web adapter converts UTC timestamps to Capture epoch-relative seconds, sets a five-minute support limit, and supplies `metricGroups`, `metricOverrides` and `metricMarkers`. Shared Activity/desktop contracts are additive and existing system captures are unchanged. Quota range statistics use original samples and show coverage, boundary readings and minimum; changes include resets and are not presented as consumption. Completed reset markers are hidden in the quota presentation while source events remain available.

## Shared collector errors, schema 8

Identical nonempty collector-error arrays are stored once in `collector_error_sets`. A sample references its array by ID and still returns the original messages, in order, in archive reads. The transactional upgrade preserves sample IDs, timestamps, numeric blocks and state intervals. It drops the unused process-first presence index and preserves the time and tail indexes. New observations write directly to the compact numeric representation. Freed SQLite pages are available for reuse, and offline maintenance can return them to the filesystem. See [storage compaction](storage-compaction.md).

## Compact numeric archive, schema 7

Desktop 0.2.24 retires GPU engine history; adapter utilization and dedicated/shared memory remain. `gpu_adapters` interns identity/name pairs. All numeric observations are losslessly delta-coded and compressed in `numeric_blocks` of at most 256 rows. Original sample IDs, UTC timestamps, interval starts, missing/zero distinctions, errors and state tables are preserved. Identical values reuse a baseline; small CPU/GPU (0.1 percentage point) and RAM/VRAM (1 MiB) changes use exact residuals rather than being dropped. All numeric values, peaks and partial-range statistics remain recoverable. Legacy numeric/JSON columns become NULL after conversion; `numeric_encoded` identifies converted rows. Query DTOs remain compatible, with empty archived engine arrays. Startup backs up pre-7 archives before transactional migration. VACUUM is explicit offline maintenance, not automatic startup work. See [storage compaction](storage-compaction.md). Schema 4–6 descriptions below document the older physical layout.

## Range history display projection

Native Desktop history now uses a stable Unix epoch coordinate system and an archive-wide axis, with hour-block queries that may span multiple local dates. Source UTC timestamps, database tables and retention are unchanged. `query_timeline` provides a presentation union of contiguous/overlapping presence for the same process, while the existing raw query retains writer-session boundaries.

Cross-block foreground assembly coalesces adjacent intervals with the same app, process instance, window ID and title. Matching context intervals are joined across the query seam without mutating cached captures. Title/window changes and unrecorded gaps remain separate. A refresh projects state intervals even when numeric observations are absent; display LOD never supplies the authoritative range statistics.

Wide display captures have `detailLevel: "aggregate"`. Their metric samples contain weighted means with optional per-key `coverage` (covered seconds) and `extrema` (observed min/max); empty bins/keys remain absent, and zero remains observed. These fields describe display bins, not fabricated raw samples. State cells contain a representative observed state and are explicitly labelled coarse. Exact range analytics are calculated on original records before reduction, not inferred from partially selected coarse bins. Narrowing the viewport requests original intervals. Exported wide display samples retain their aggregation metadata/source label and exact matching statistics; they are not a raw-archive export. An incomplete range cannot be exported.

Schema 9 adds `cpu_overview_minutes`, with time-weighted CPU totals for fully covered UTC minutes. Schema 10 adds `history_display_tiles`, with compressed daily display captures and exact whole-tile statistics. Its key includes UTC bounds, quantized display budget, GPU display preferences and projection revision. The cache is limited to 512 tiles and 16 MiB of compressed payloads. Archive inserts invalidate affected summaries in the same transaction. Before publishing a derived tile, the writer checks the source cursor under the SQLite write lock. Older archives populate derived tiles on demand. Original measurements and state intervals remain the source for detailed views and partial-tile statistics.

`timeline_overview` accepts up to 31 ordered time ranges and retains foreground/AFK-excluded totals and sample counts for each. Its additional `cpu` projection contains at most 320 `{startMs,endMs,value}` bins across the requested envelope. CPU uses the preceding confirmed interval (at most six seconds) and time-weighted means. Each bin retains its longest contiguous observed run; missing spans stay missing and zero is valid. The client plots these numeric CPU bins as a line and area with the same top boundary, rather than drawing daily active-time bars. This preview is display data only; range statistics still use original records. The overview coordinate range follows the viewport synchronously, independently of the debounced query, and loading/aggregate status shares its single heading row. There is no independent 7/30-day selector competing with timeline zoom.

The UI labels `Capture.background` as Apps (应用). It represents observed desktop application presence regardless of foreground focus; foreground intervals never subtract from these lifetimes. Expanded rows use compact 16px defaults and thin continuous bars. Hover resolves only the application's containing presence interval, including duration and start/end times, and stays empty across unobserved gaps. Existing archive/JSON field names remain unchanged. Presence still does not imply exact process start/exit or background CPU work.

## Current UI/demo

packages/timeline/src/model.ts preserves Capture, application, foreground/context, AFK, background lifetime, system samples, playback and events. Capture.epoch anchors seconds relative to that epoch. Demo data covers October 8–14, 2026 at a 30-second sample period. Existing date labels remain demo-specific.

Ranges are half-open [start,end); analytics clip to selection. AFK can overlap foreground. Background lifetime means running, not measured CPU work. Null samples mean missing, zero means observed zero. UI units are CPU/GPU/audio percent, RAM GB, and network/disk MB/s; sample-and-hold throughput is integrated to MB. Audio signal and media playback metadata are separate.

## Native foundation

tracel-core uses UTC Unix milliseconds, System/Process/Application/Device subjects, typed metrics, source and quality. The generic interval model supports memory bytes and byte totals. The current collector DTO instead stores network/disk rates in bytes per second. The Desktop adapter converts (native_timestamp_ms - epoch_ms) / 1000 and binary units (GiB and MiB/s), retaining intervals, gaps and per-metric coverage. These are compatible semantics, not a serialized copy of UI Capture.

tracel-query currently aggregates gauges from non-overlapping observations per subject/metric. It clips weights and excludes missing/non-finite values; zero remains valid. Byte totals and LOD are deferred. Migration 4 replaces the unused migration-1 reservation with typed system_samples and normalized state interval tables. SQLite user_version applies migrations transactionally. Newer unknown schema versions are rejected without overwriting their data.

## Desktop measured observations

Desktop 0.2 serializes `SystemObservation` from `tracel-core` (re-exported by `tracel-agent`) as `capturedAtMs` (UTC Unix milliseconds), nullable `cpuPercent`, nullable `memoryUsedBytes` / `memoryTotalBytes` (bytes), and an `errors` array. CPU is a utilization gauge averaged between consecutive counter reads; RAM is an instantaneous physical-memory gauge. Disabled, failed and warm-up values stay null rather than becoming zero. The nominal period is 2,000 ms; timestamps carry actual observation spacing. `intervalStartMs` identifies the preceding measured interval, or is null after resets/warm-up. The DTO is persisted without inventing source values.

System metrics renders and exports the latest 1,800 observations. Native Timeline queries persisted days and constructs an epoch-relative Capture with explicit end times, nullable values per metric, and real date labels; Web/browser preview retain the demo Capture. Charts break across missing readings and gaps over six seconds; they do not interpolate interrupted collection. Only measured GPU values are inserted; no simulated readings or activity intervals are inserted into real measurements. CPU/network/disk apply to [intervalStartMs,capturedAtMs). RAM/audio/media are sample-and-hold estimates, ending at the next continuous sample or at most two seconds after the last isolated sample. Missing periods are never bridged. Media intervals merge only adjacent identical title/artist/application/status snapshots, so displayed playback duration is an estimate, not a player-reported listening log. Weighted analytics and throughput integrals use each metric's covered time; zero and missing remain distinct.

## Identity and future work

Application, process instance and window instance IDs must be distinct and durable; PID/HWND are reusable. Foreground, context, AFK, lifetime and playback remain separate intervals. Discrete switches, sleep/wake, interruptions and rollups should retain source/quality, min/max, time-weighted means, coverage and byte totals. Per-process metrics are deferred and may use separate tables. System is not an application. Process I/O is not physical disk throughput; CPU utilization is not power draw.

Native observations additionally carry nullable `networkReceiveBytesPerSecond` / `networkSendBytesPerSecond` and `diskReadBytesPerSecond` / `diskWriteBytesPerSecond` (bytes per second), nullable `audioPeakPercent` (0–100 sampled output peak amplitude), and nullable `media` (`title`, `artist`, `application`, `playbackStatus`). Network rates use actual monotonic spacing and physical-interface byte deltas; PDH provides physical-disk rates. These are rates, not accumulated byte totals. Warm-up/disabled/failed measurements remain null; a genuine zero remains zero. Audio is a momentary endpoint-meter reading, not a period average. SMTC metadata is an observed snapshot converted into estimated intervals; absence and failures are distinguished using errors. JSON exports retain units, raw metadata and missing values.

## SQLite archive, schema 4

`activity.sqlite3` remains in Tauri app_local_data_dir. WAL, FULL synchronization and foreign keys are enabled. One append batch atomically commits metrics, normalized metadata and interval changes. No server or new dependency is introduced. Timeline queries run on separate read-only connections in a single consistent read transaction.

| Table | Purpose |
| --- | --- |
| system_samples | UTC observation/interval timestamps, nullable numeric metrics, errors, idle milliseconds and observed-source flags |
| applications | Executable identity/path; pathless observations use process identity |
| process_instances | Application reference, collector process-creation identity, PID and name |
| windows | Process instance and observed HWND |
| strings | Unique title, artist and media-source text |
| media_items | Title/artist/source references, shared across playback visits |
| app_presence_intervals | Each observed process instance's desktop-app presence |
| foreground_intervals | Focused window intervals, independent of title changes |
| window_title_intervals | Observed foreground title changes; unchanged text is reused |
| media_intervals | Media-item reference and playback status over time |
| idle_intervals | Observed AFK support after five minutes without input |

All state ranges use half-open UTC milliseconds `[start_ms,end_ms)`, an estimated quality marker and first/last sample IDs. An unchanged state extends its existing end rather than repeating its metadata per sample. A change creates an interval; recurring titles and media reuse entity IDs. Continuous support requires the collector's interval start to match the preceding sample, positive spacing of at most six seconds and the same writer session. Gaps, missing states and writer restarts break continuity. An isolated or final observation supports at most two seconds. Boundaries remain sampling estimates, not exact process-launch, focus or playback events.

Process instances are collected identities, not separate UI tracks. Apps combines overlapping/adjacent instances of the same executable for display, including time spent in the foreground. It measures observed desktop windows, not all running processes. PID reuse is distinguished by creation identity. HWND reuse within a process is not yet tracked as a distinct window lifetime. Only existing foreground titles are collected; this schema does not add background-window title collection.

Numeric CPU/RAM/network/disk/audio samples retain their measured cadence, including zero; missing values remain null. No delta threshold or lossy compression is applied. Errors still use JSON, but media/window/application snapshots no longer repeat in numeric rows. Rollups, retention, exact lifecycle events and per-process metrics remain deferred.

Queries return incremental numeric rows using row-ID cursors and a complete bounded interval set for the requested local day on every poll. Returning the interval set independently of the numeric cursor ensures that extending an existing tail is visible. Timestamp/overlap and interval-tail indexes support reads and writes. Queries reject more than 50,000 numeric observations or 50,000 state intervals instead of silently truncating. The Desktop adapter clips ranges to the day and selection. Cross-day LOD is deferred; no universal performance improvement is claimed.

Migration 4 streams legacy observations in ID order inside one transaction, preserving numeric values, Unicode metadata and row IDs while constructing intervals. Legacy observations/activity_values tables are removed only if conversion succeeds; failure rolls back the migration. Existing history is not discarded. Large archives can take longer on first startup. The database file may retain reusable free pages after migration; no automatic VACUUM or deletion is performed. Older application versions cannot read schema 4.

`archived_observations` is a reconstruction view, used only to restore the latest 1,800 full observations into the metrics memory ring at startup. It is not another copy of the stored data, and Timeline does not read reconstructed per-sample JSON. Failed writes are reported and remain only in the bounded memory ring; there is no retrospective retry. The CLI one-shot sampler does not persist this archive. Browser/Web previews continue to use demo data.

## Hardware observations, schema 5

Nullable `cpuFrequencyMhz`, `gpus` and `battery` are backward-compatible additions to SystemObservation. Schema 5 adds `cpu_frequency_mhz`, `gpus_json` and `battery_json` to system_samples and updates the recent-ring reconstruction view. Existing rows remain NULL; the migration is transactional and preserves IDs, numeric history and all state intervals. JSON holds the variable per-adapter/per-engine array and the small nullable power-state snapshot; it does not reintroduce application/window metadata snapshots.

Each GPU has adapter/physical identity, a display name, nullable overall utilization percentage, physical engine ID/name/utilization entries, and nullable dedicated/shared used bytes. Source is Windows PDH GPU Engine and GPU Adapter Memory; display names are DXGI metadata. LUID identities are session-specific; a reboot can yield separate historical adapter identities. Overall is the maximum physical-engine utilization after summing process contributions per engine, never an engine or adapter sum. The Timeline's overall GPU analytics summary uses the maximum observed adapter utilization; per-adapter tracks/analytics/export retain their separate values. Missing engines are absent, never padded with zeros.

GPU utilization and engines cover the preceding confirmed sample interval. GPU memory, frequency, battery percentage and power flags use the existing bounded sample-and-hold support. GPU memory is converted to GiB and frequency to GHz only in the UI. Battery presence, percentage, pluggedIn and charging are independently nullable; absent batteries have no invented charge level. The Timeline maps known booleans to 0/1 for plotting, labels hover as Yes/No and retains null gaps. CPU frequency is the arithmetic mean Windows-reported logical-processor MHz, not an effective-clock measurement. Independent collection switches default off for old preferences; disabling a source skips its OS query.

## Microphone observation, schema 6

`audioInputPeakPercent` is a nullable 0–100 default-capture-endpoint peak meter reading, separate from existing output `audioPeakPercent`. Schema 6 adds a nullable `audio_input_peak` REAL column and extends the recent-ring view and bounded numeric query without rewriting previous values or intervals. Old rows deserialize as missing. Input follows the same capped sample-and-hold support as output audio; zero is valid, null breaks coverage. Shared Capture uses `audioInput` as the metric key and percent as the unit. Exported measurements retain the original nullable percent field, while range exports contain clipped support and weighted input analytics.

## Timeline CPU overview coverage and navigation

The bounded CPU preview reads intervals in start-time order and unions overlapping coverage within each display bucket. Only each interval's newly covered tail contributes to the duration-weighted mean; duplicate coverage cannot inflate its weight or introduce a false gap. Actual uncovered time still breaks the curve. Isolated runs narrower than two SVG view units render as dots rather than filled vertical strips. These are display calculations only; archived observations remain unchanged.

Overview navigation keeps its existing time domain while either handle or the selected window moves, including after release. Main Timeline navigation, presets, dates and live following derive a fresh overview domain. Pointer focus does not draw an extra keyboard focus outline; keyboard navigation retains its visible focus indicator.

## GPU display identity normalization

Desktop's view adapter compares GPU IDs case-insensitively and uses the canonical lowercase ID for metric keys. Existing archive JSON and raw exports remain unchanged. Resolved names replace historical fallback labels for the same identity within the loaded data; no schema migration or cross-session identity merging is performed. Missing names use short GPU-number display labels.

## GPU display preferences

Desktop defaults to simplified GPU names (remove GeForce and a trailing Graphics/GPU, preserving manufacturer/model/Laptop) and hides adapters named Microsoft Basic Render Driver. Both preferences persist with appearance settings and are accessible under GPU display in the track-header context menu. They never change collection switches, archived names/measurements or raw exports. Filtering uses resolved full names per canonical identity across the loaded range, including older fallback-only rows, and applies to Timeline tracks, range analytics and System metrics cards. The overall displayed GPU summary excludes hidden adapters; enabling the software-adapter option restores them. Unresolved and other adapter names are retained rather than assuming they are software. Memory subtitles contain only the selected display name; axes/hover/export still carry GiB. Web/demo and native collector APIs are unchanged.

## Quota display preferences

Quota readers may include a cycle duration in the existing snapshot payload. Older snapshots remain readable. The timeline uses the reported or recognized cycle for reset-badge color and leaves the badge neutral when the cycle is unknown. Local display preferences store the alias and identity visibility per account. Provider-reported identity stays hidden by default in account headings and is omitted from copied source diagnostics.

## Radar website data (independent cloud schema)

`supabase/migrations/20261022000100_radar.sql` creates radar_sites, radar_site_members, radar_events and radar_sessions. Site IDs scope every event and session; RLS restricts private reads to members. The public script uses a non-secret siteKey. Event IDs deduplicate retries; the event insertion and session update are atomic. Heartbeats update the latest observed activity without becoming page views. Online is a session with last_seen within 60 seconds; distinct visitors and page views are separate 24-hour counts. Events, including heartbeat IDs, and sessions expire after 30 days. Missing geo remains missing; approximate coordinates are rounded to degrees. Raw IPs and full URLs are not stored. This schema has no relationship with Desktop Capture or SQLite. See [radar-development.md](radar-development.md) for bounded API and time semantics.
