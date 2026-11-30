# Desktop island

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
