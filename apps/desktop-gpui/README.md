# Tracel GPUI experiment

Windows-only, independent Rust client pinned to GPUI 0.2.2. Its own Cargo workspace,
lockfile and target directory isolate experimental dependencies from production builds.
The existing Tauri and Web applications remain the production clients.

From the repository root:

```powershell
npm run dev:desktop:gpui
# Open only the island:
npm run dev:desktop:gpui -- --island
# Optional explicit archive path:
npm run dev:desktop:gpui -- C:\path\to\activity.sqlite3
npm run check:gpui
npm run test:gpui
npm run smoke:gpui
# Exercise all charts using a labeled, temporary test archive (deleted on exit):
npm run smoke:gpui -- --smoke-fixture
npm run build:desktop:gpui
```

The default entry is a resizable main window with an Activity timeline. The island
is available from its sidebar or through `--island`.

The main timeline reads up to 24 hours through the existing bounded, read-only
`query_timeline` API on one worker. CPU, RAM, foreground, AFK, media and every
application-presence row share the same time axis. Application rows scroll without
silently hiding extra applications. Navigation supports 15-minute/1-hour/6-hour/
24-hour ranges, previous/next, oldest/latest record and live following. Zoom buttons
and Ctrl+wheel change the viewport (one minute to 24 hours); pointer zoom anchors
to the cursor. Drag to select a range and click its footer action to zoom. Arrow
keys navigate, +/- zoom, Escape clears selection.

CPU covers only confirmed preceding intervals of at most six seconds; RAM uses
bounded sample-and-hold support. Zero remains measured zero and gaps stay empty.
The reader precomputes 1,200 display bins per numeric lane with time-weighted means
and extrema; narrow gaps below a bin width cannot be resolved at that zoom. Hover
uses raw supported intervals, not aggregated values; cached summary means exclude
missing time and expose each metric's coverage. State bars use archived intervals. No duration is interpreted as CPU usage
by an application. Pending navigation coalesces into the latest requested range;
old replies cannot replace newer views, and old data is cleared when the axis changes.
Queries fail explicitly at existing storage limits rather than truncating history.

The default archive is `%LOCALAPPDATA%\com.tracel.activity\activity.sqlite3`.
Keep Tauri running with CPU/RAM collection enabled to see recent recorded values.
The prototype opens existing archives read-only through `tracel-storage`; it does
not create/migrate databases, start collectors, change preferences or fetch quota.
The island reads the preceding six seconds every two seconds on a background thread.
The UI rejects stale/future samples, preserves measured zero, and clears readings
on query failure. Values reflect committed archive observations, not the Tauri
in-memory snapshot; disabling collection may leave the last reading for six seconds.
Closing the prototype wakes and joins its worker (a current SQLite read can take
up to the existing two-second busy timeout).

Drag the clock to move; Expand/Collapse animates the native window size over
220 ms with a cubic ease-out; repeated clicks cancel and reverse from the current
size. The header keeps its height during transitions. × exits.
The popup stays on top and uses a transparent window with a rounded, translucent
surface. The material button compares translucent and opaque surfaces. This first
slice does not claim OS Acrylic parity, edge docking,
persistence, media controls or Timeline parity. A Windows rounded input region
tracks window size/DPI changes and a native topmost flag keeps the popup above apps.
Win32 region/position changes are deferred until the current GPUI update releases
the window, avoiding synchronous native message re-entry. The window has an explicit
title for diagnostics. `smoke:gpui` opens the main window, asserts rendering,
changes zoom/range, waits for the query to finish and exits. Add `--island` to
the underlying run command for the island expand/collapse smoke check. Neither
smoke check enables collection. Timeline export, multi-day LOD, editing collection
preferences, category rules and quota are not implemented in this experiment.

Acceptance on Windows: check Chinese text, clock dragging, expand/collapse, quit,
mixed-DPI movement and transparent corner input behavior. Compare Release builds
using the entire process tree: cold startup, idle private memory, CPU/GPU, expanded
rendering, sleep/resume and multiple monitors. No performance improvement is claimed
before measurement. The experiment has no installer or production release packaging.
