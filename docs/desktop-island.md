# Desktop island

## Live summaries and recent system trends (0.2.52)

State now shows battery/charging status, a named quota window's used percentage and a two-minute CPU/RAM trace. Quota selects the smallest remaining percentage among fresh enabled windows (all windows are considered); older retained data is explicitly labeled and never triggers a low-quota notice. The Quota page exposes used and remaining values with a bounded scrolling list. Battery and Quota are also optional resident widgets in Island settings. Adding widgets never enables collection.

Low battery (20% or less, confirmed running on battery) and low quota (10% remaining or less, fresh data only) create a small side indicator inside the capsule and actionable status chips when expanded. These navigate to the State/Quota pages; they are not OS toasts or extra windows. Unknown power state, disabled sources and stale readings do not produce alerts.

Trend history holds at most 120 transient points over two minutes, deduplicates source timestamps, preserves measured zeros and source flags, and breaks lines at missing observations or gaps over six seconds. No history is invented or loaded from the database, and unmounting clears the trace. Spectrum polling now lives in the visible spectrum component so its 15 fps updates do not rerender the entire island. Range gestures hold the island open; seek gestures retain their original track identity and cannot seek a newly selected track. Pending controls keep their selected values until native completion.


## Top navigation and measured output spectrum (0.2.51)

Expanded pagination is now centered in the header; the two-line clock/date sits on the left. Tabs retain keyboard navigation and are inert while collapsed. The former bottom navigation space is removed. Network and disk use a left icon and an explicit two-row value grid on the right (upload/download and read/write), even for older preferences that saved only one member of a pair. Missing collection data remains unknown.

`spectrum.rs` / `spectrum_windows.rs` own a separate on-demand WASAPI shared-mode output loopback reader on an MTA worker. While a visible island has a playing SMTC session, the UI renews a 500 ms lease and requests eight bands at most 15 times per second. The worker reads the default multimedia rendering endpoint, keeps only a 2048-sample ring per channel (up to eight), and computes Hann-windowed FFT power across 50 Hz–16 kHz. Channel powers combine after transformation to preserve opposite-phase stereo. Audio samples never leave native memory, are never archived or uploaded, and are discarded on inactivity; neither microphone capture nor existing audio diagnostics/collector preferences are changed.

This is the **default system output mix**, not isolated SMTC-player audio. Unsupported formats, unavailable/protected streams and device failures produce unavailable or silent bands instead of synthetic animation. Silence clears retained samples after 150 ms without packets. Endpoint changes are detected within two seconds and the reader is recreated. Hidden documents and paused/ended media stop renewing the lease; the reader is released after at most the current bounded processing interval plus the lease. App exit wakes and joins the worker. Frequency separation, silence/invalid inputs, opposite-phase stereo, native read-only loopback and worker shutdown are tested.


## Music and lyric refinements (0.2.50)

Media stays mounted when switching tabs, retaining imported lyrics, manual sync and panel state. Manual wheel/touch/keyboard browsing suspends lyric following until “回到当前歌词”; centering scrolls only the lyric container. Timestamped lines can seek through the existing validated media control when supported. Manual sync is bounded to ±30 seconds. Imports accept UTF-8, BOM-tagged UTF-16 LE/BE and legacy GB18030, retaining the 500 KB byte limit. Network responses are capped while streaming. Nonfinite lyric offsets and positions cannot poison synchronization.

Hidden documents suspend media polling and discard obsolete reads; becoming visible requests fresh state. Artwork URLs are tied to their source object and revoked on replacement/unmount, preventing an old song's cover from flashing during track changes. Expanded microphone app names move into a separate status row, keeping header controls clear. Existing databases and collection preferences are unchanged.

The development-only `tests/fixtures/island.html` exercises the real Island component with explicitly labeled fake Windows IPC and synthetic song/recording data. It is not a production build entry. Browser verification covered compact long-title music, expanded controls, glass styling and multiple microphone applications. Automated file chooser and native launch did not return usable results; neither is claimed as passed. Parser, legacy decoding and bounded response streaming have automated tests.


## Music, lyrics and live status (0.2.49)

Design references: [WinIslands](https://github.com/JudeKwong/WinIslands) for compact music metadata and synchronized lyrics; [Crest](https://github.com/andrealo20/crest) for lens highlights over a glass surface; [Sumi](https://github.com/Rateur/sumi) for live music and microphone indicators. These changes are independently implemented; no source from those repositories is copied.

The island now shares one media hook between its compact summary and expanded controls. SMTC remains the source for title, artist, album, artwork and transport capabilities. The compact view shows cover/title/artist and a playback-status animation (decorative, not an audio spectrum). Missing artwork has an icon fallback. Media reads continue while the island is collapsed so status can update.

Lyrics support user-selected UTF-8 LRC/text files (500 KB limit), multiple timestamps, same-time translation lines, file offsets, synchronized scrolling and a per-song manual offset. Lyrics are session-only and cleared when the SMTC track changes. Online lookup is explicit: the button sends title, artist, album and available duration to the fixed HTTPS LRCLIB endpoint. It has a timeout, track-change cancellation, no credentials and no background requests. Unavailable/unmatched lyrics remain explicit. Word-level TTML and direct player-specific lyric adapters are not implemented.

Microphone status reads current-user Windows ConsentStore usage timestamps every island snapshot. Only applications with nonzero start and zero stop timestamps are shown, capped at 16; nonpackaged paths are reduced to executable names. This is best-effort OS privacy metadata, not proof of saved recording or audible input. Unsupported/inaccessible records are unknown, not a negative assertion. No microphone device is opened and no audio is recorded. These observations are not stored in either database.

Glass adds a clipped optical rim and directional sheen over the existing native Composition backdrop. It does not implement desktop refraction; existing glass/shader settings remain independent and unchanged. Playback animation honors reduced motion.

Acceptance: check a real SMTC player, long/Unicode titles, missing artwork, paused playback, seek and song switching; import bilingual LRC, adjust sync, switch track while lookup is pending; check microphone use/release with a real recording app; test both themes and glass on a patterned desktop, attached edges and mixed DPI. Native glass and privacy metadata vary with Windows configuration.


## 0.2.47

The preceding iteration was committed as `313f4f6`. The Windows 11 whole-window Acrylic path is removed: its system backdrop could extend across the reserved HWND despite the island's hit region, exposing a frosted rectangle and nonclient artifacts. `island_glass.rs` now enables a Composition host-backdrop brush and draws only coalesced scanline spans inside the current capsule/notch outline. There are no backdrop visuals in the reserved exterior. Whole-window system material is explicitly cleared, the host uses no redirection bitmap and its unused window title is empty. Material changes force a region/visual refresh. The original native mouse region and separate input-transparent shadow are retained.

The new path targets Windows 11 host-backdrop support. Root Rust tests include a hidden, non-activating HWND probe that creates the Composition target, applies a clipped host backdrop and clears it. This verifies native API creation without replacing the user's app; actual desktop pixels, animation and DWM composition still require the user's acceptance. Span geometry tests exclude capsule corners and the exterior.

Preview controls sit above the preview canvas, so attached mode can meet its actual top/bottom boundary without covering header controls. CPU/GPU remain compact labels, memory is RAM, and network/disk each use one Lucide icon beside vertically stacked values: upload/write first, download/read second. Existing single-direction preferences remain readable. Newly adding network or disk adds both directions; add/remove/order/drag actions operate on each visual group. Source measurement semantics are unchanged.

Root typecheck/tests/build and Rust check/tests pass. Isolated browser checks cover paired row order, five visual groups from seven source IDs, group drag-add/reorder/removal, RAM naming and preview edge contact, while retaining shader, automatic height and drag-retention checks. Screenshots and the check script are under ignored `target/island-0.2.47-*` and `target/island-47-review.mjs`. No running client is switched.

## 0.2.46

The 0.2.45 work was checkpointed in `65df2a9` before this iteration. Settings now keep theme, frosted glass and animated background independent. Glass requests Windows Acrylic on the transparent island WebView; turning it off removes the effect and restores the theme's opaque clear color. Windows controls the native Acrylic radius. The two 0–32px controls affect the generated background and its overlay separately, with zero disabling that blur. CSS backdrop filtering approximates the material inside the settings preview. Native composition is still a user acceptance item: Tauri's effect helper may silently ignore an unsupported OS effect, and Windows transparency settings can affect it.

`IslandBackdrop.tsx` supplies an optional procedural WebGL fragment shader, capped at 24fps and 1.5 device-pixel ratio. It pauses while the document is hidden, freezes for reduced-motion preference and releases its animation/listeners/GL objects on unmount. A static gradient remains if WebGL is unavailable. Effects are clipped below text and controls, including floating rounded corners and attached notch shapes; neither blur applies to foreground text.

Collapsed widgets include CPU, highest-adapter GPU utilization, RAM, network receive/send and disk read/write. Settings support click-to-add/remove, dragging palette items into the preview, reordering by drop or arrows, and inline/compact layouts. These preferences and their order are shared with the native island. Values use only already enabled, fresh in-memory observations; zero stays zero and disabled/missing/stale sources show a dash. Adding a widget never enables collection. The main and island WebViews disable Tauri's native file-drop interception so HTML drag/drop works on Windows.

Height is no longer stored or selectable. The natural content height drives the visible island, including volume/lyrics and page changes, without internal scrollbars. Only horizontal resize handles remain. The backing WebView keeps a high-water height to accommodate old animation frames while the native hit region follows the actual visible shape; exterior pixels remain outside native hit testing. Expanded dragging survives pointer leave and blur until the mouse is released. The time/date/weekday line is centered with 6px gaps and 12px date/weekday text. Header pin/settings and lyrics actions use standard Lucide Pin/PinOff, Settings and ListMusic icons; media transport remains filled.

Root typecheck/tests/build and Rust check/tests pass. Production-bundle browser checks cover saved independent materials/blur, actual WebGL frame changes, real mouse drag-to-add, ordering, seven live-fixture widgets, centered header, auto height (media 243px, volume 267px, lyrics 295px), no panel scrollbars and drag retention across blur/leave. Screenshots and the isolated mock-IPC script are under ignored `target/island-0.2.46-*` and `target/island-46-review.mjs`. No running client is replaced; the versioned portable EXE is for the user's native glass, drag, shadow and mixed-DPI acceptance.

## 0.2.45

The header pin now switches between outline and solid without a selected background. The gear is an eight-fold symmetric path bounded within its SVG view box. Date/weekday are 13px beside the 15px clock. Pagination has 18px button spacing; the selected indicator is a 12×6 capsule beside 6×6 dots.

Lyrics open as a right column, with the player occupying the left half. Transport stays above a second row of volume/lyrics icons in that mode, preserving controls at the minimum width. The lyrics column uses the available height and retains only the empty placeholder, with no lookup/import/backend added.

Attached shapes add the 12px shoulder width to the user's content inset, so the actual body retains the requested padding on both sides. Header icon hit areas are tighter for optical alignment. Shape measurements use local ResizeObserver border-box dimensions, avoiding oversized clipping when the main client's UI zoom scales the preview. Settings add width/height controls and a floating/attached preview switch. All three settings sliders now use the Radix Slider primitive in a Desktop-owned shadcn-style composition; the earlier native range input is removed from settings. Playback ranges keep their separate hover-only-thumb presentation.

Windows shadows use a separate owned, non-activating, mouse-transparent layered popup with a blurred black alpha mask and fully transparent interior. It follows move events without re-rasterizing, caches unchanged geometry, and is destroyed with the island. It adds no WebView, collector or background loop. This avoids enabling the native framed-window shadow, which would introduce a white border. The existing OS island hit region still excludes exterior input. See [Microsoft's layered-window hit-testing documentation](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features#layered-windows).

Root typecheck/tests/build and Rust check/tests passed, including shadow-mask transparency and falloff. Isolated browser checks verify outline/solid pin state with no background, symmetric gear bounds, smaller date text, equal-width lyrics columns, Radix keyboard input and saved settings, corrected clipping at the main client's zoom, attached content inset and compact pagination. Final screenshots are under ignored `target/island-0.2.45-*.png`. Actual shadow composition, desktop input pass-through, movement and attached-window acceptance remain for the user; no running client is switched.

## 0.2.44

Media transport, speaker, lyrics, pin and gear controls use filled SVG silhouettes. The expanded header exposes pin/unpin; pinning keeps the island expanded. The collapsed capsule shows only the clock. Its Latin numerals use 15px alongside 14px Chinese date/weekday text for optical balance. Settings persist a 12–32px horizontal content inset; old preferences default to 20px. Additional configurable resident widgets remain future work.

The progress track uses a solid elapsed section and dim remainder. Its matching 7px thumb appears only on hover or keyboard focus. Volume is an icon that reveals a slider and mute action; there is no visible system-volume caption. Lyrics remain a UI placeholder.

Dragging within 18 logical pixels of a monitor work-area edge and releasing attaches the island to that edge, including bottom/left/right. Concave shoulders and rounded free corners share a sampled outline between CSS clipping and Windows `SetWindowRgn`. Subsequent expand/collapse/resize updates keep the attached edge aligned; dragging detaches it. Placement is session-only and choosing top/bottom resets it. The work area avoids covering the taskbar. Mixed-DPI moves refresh the hit region; display hot-plug still needs hardware acceptance.

The white outline is removed, the OS region no longer extends an extra pixel beyond the surface, and the WebView clear color follows the island theme. The OS region supplies exterior transparency and click-through. This addresses possible resize/move exposure of the WebView clear surface; the user's reported native white flash still needs real-device verification.

Root typecheck/tests/build and Rust check/tests pass. Added geometry tests cover all four outline orientations, sizes, padding migration, nearest-edge selection, negative display coordinates and scaled snap thresholds. Isolated production-bundle checks cover clock-only collapse, filled icons, pin/unpin, saved inset, on-demand volume, elapsed-track fill and all four clip outlines through a simulated IPC bridge. Rest/hover screenshots verify the progress thumb. No current app or actual audio endpoint is controlled; native drag/edge behavior is left for the user to test in the versioned portable EXE.

## 0.2.43

The sidebar uses a capsule icon. Time/date/weekday use the same font size, with time slightly heavier. The expanded header has a settings button. Drag the header to move the native window; drag any edge or corner to resize the expanded island. Dimensions persist; selecting top/bottom docking resets placement to that display edge. The media page is first, followed by status, quota and focus, selected with bottom dots.

Media includes a cover/icon area, title, artist/album, progress, previous/play-pause/next, system volume/mute and a lyrics toggle. Supported Windows media publishers supply metadata and controls. The lyrics area is a placeholder only: LRC import and lyrics lookup are intentionally absent; Apple Music integration is future work. Native drag/resize and actual-player acceptance are left to the user; no running app is replaced automatically.

Root typecheck/tests/build and Rust check/tests passed. Isolated browser checks verified equal header font sizes, Media selected first, four bottom dots, the settings/transport/progress/volume controls, the lyrics-only placeholder, and pointer resizing from 460×320 to 520×360 with saved dimensions. Screenshots are under ignored `target/island-0.2.43-*.png`. Playback and volume writes were not exercised against the user's real player or audio endpoint.

The Desktop sidebar's **灵动岛** page contains an interactive preview and **开启**. The overlay supports a collapsed capsule, hover expansion, delayed collapse, pinning, top/bottom docking, dark/light themes, system metrics, existing AI quota readings and a 25-minute focus timer. Open-app actions return to the existing Timeline, AI quota or data-source page. Escape dismisses an unpinned/focused panel. Opening the overlay does not enable any collector or provider.

Version 0.2.41 replaces the green presentation with neutral black/white surfaces, white primary text and readable gray secondary text on dark backgrounds. Settings retain only the title, open/close action, preview, appearance and position. Marketing copy, implementation labels, decorative backgrounds, character art, greetings and repeated interaction hints are removed. The stored `midnight`/`cream` identifiers remain compatible and now select neutral dark/light surfaces.

The 0.2.41 presentation was checked in an isolated headless browser against the production bundle: settings title/labels and dark-island text/numbers compute to white (`#ffffff`), the dark surface is `#080808`, and the light theme uses `#1d1d1f` on `#f5f5f7`. Dark, light and focus screenshots are stored under ignored `target/island-0.2.41-*.png`; there were no page errors. This does not replace native-window hit-testing acceptance.

Version 0.2.42 puts time first, then date, then weekday with explicit spacing. The header has no icons or close button. Three small dots at the bottom select State, Quota and Focus; labels appear on hover or keyboard focus. A right-click menu provides open-client, pin, settings and close-island actions. The overlay sets an explicit transparent WebView background as well as disabling OS decorations. On its first successful hit-region/reveal, the main client minimizes; closing the overlay through its menu restores the main client. The user is performing native acceptance; the agent does not switch the running client automatically.

The 0.2.42 production bundle passed isolated browser checks for header order/spacing, bottom pagination placement, hidden-until-hover labels, mouse/keyboard switching, context-menu availability and collapse. Expanded, collapsed, focus and menu screenshots are under ignored `target/island-0.2.42-*.png`. Root TypeScript/tests/build and Rust check/tests passed. No live native-window interaction was performed for this release at the user's request.

The overlay requires the native Windows client for positioning and click-through. `npm run dev:desktop:ui` also serves `/island.html` for isolated UI work; browser previews have no fabricated native measurements. `npm run dev:desktop` runs the native application. The overlay opens manually each session. Closing just the overlay leaves the main client running; closing the main client exits both. Focus deadlines are local UI state, not scheduled OS alarms; no sound or notification is emitted when the app is closed.

## Reference

The user requested a Tauri implementation inspired by [Daozai](https://github.com/Renly1994/xiaotang-daozai). A shallow reference checkout is stored under ignored `target/reference/xiaotang-daozai`, inspected at commit `d7659dc647293a3465897c13800e5dc9f9a778fb`. In particular, `src/anim.rs`, `src/shape.rs` and `src/native.rs` informed the interaction/shape/OS-hit-region investigation. Daozai is MIT licensed, copyright 2026 小唐的Token and Daozai contributors; the reference checkout retains its license. This implementation uses original React/CSS presentation and a new Tauri host module; no Daozai source, character assets, shaders or plugin packages are bundled. No compatibility with its plugin SDK is claimed.

## Validation

Automated coverage checks that disabled/expired/future samples are never shown as live, observed zero remains zero, focus deadlines do not drift after throttling, disabled quota providers are excluded, retained readings are marked stale, invalid appearance settings fall back, and invalid native hit rectangles are rejected. Run the repository's root typecheck, tests, build, Rust check and Rust tests.

Native acceptance covers opening without focus theft, transparent-margin and rounded-corner click-through, hover expansion/collapse (including pointer reversal), pin/unpin, dragging, edge snapping, resize, media control, tab interaction, focus pause/resume/reset, shared theme/dock updates, returning to the main client, closing/reopening and main-window shutdown. Multi-monitor hot-plug and mixed-DPI configurations need hardware validation; fullscreen auto-avoidance, actual lyrics, weather, plugins and true desktop glass materials remain outside this prototype.

For this implementation, root typecheck, unit tests, production build, Rust check/tests and the Windows release EXE build passed. The user opted to perform interactive acceptance themselves, so native visual behavior and click-through are not yet manually verified. The previously running 0.2.39 client was not closed or replaced by the agent.
