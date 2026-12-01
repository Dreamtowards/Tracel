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

Drag the clock to move; Expand/Collapse changes the native window size; × exits.
The popup stays on top and uses a transparent window with a rounded, translucent
surface. The material button compares translucent and opaque surfaces. This first
slice does not claim OS Acrylic parity, animated resizing, edge docking,
persistence, media controls or Timeline parity. A Windows rounded input region
tracks window size/DPI changes and a native topmost flag keeps the popup above apps.

Acceptance on Windows: check Chinese text, clock dragging, expand/collapse, quit,
mixed-DPI movement and transparent corner input behavior. Compare Release builds
using the entire process tree: cold startup, idle private memory, CPU/GPU, expanded
rendering, sleep/resume and multiple monitors. No performance improvement is claimed
before measurement. The experiment has no installer or production release packaging.
