# Tracel GPUI experiment

Windows-only, independent Rust client pinned to GPUI 0.2.2. Its own Cargo workspace,
lockfile and target directory isolate experimental dependencies from production builds.
The existing Tauri and Web applications remain the production clients.

From the repository root:

```powershell
npm run dev:desktop:gpui
# Optional explicit archive path:
npm run dev:desktop:gpui -- C:\path\to\activity.sqlite3
npm run check:gpui
npm run test:gpui
npm run smoke:gpui
npm run build:desktop:gpui
```

The default archive is `%LOCALAPPDATA%\com.tracel.activity\activity.sqlite3`.
Keep Tauri running with CPU/RAM collection enabled to see recent recorded values.
The prototype opens existing archives read-only through `tracel-storage`; it does
not create/migrate databases, start collectors, change preferences or fetch quota.
It reads the preceding six seconds every two seconds on a background thread.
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
title for diagnostics. `smoke:gpui` opens a real window, expands/collapses twice,
asserts it rendered and reached the final size, then exits and joins its reader.

Acceptance on Windows: check Chinese text, clock dragging, expand/collapse, quit,
mixed-DPI movement and transparent corner input behavior. Compare Release builds
using the entire process tree: cold startup, idle private memory, CPU/GPU, expanded
rendering, sleep/resume and multiple monitors. No performance improvement is claimed
before measurement. The experiment has no installer or production release packaging.
