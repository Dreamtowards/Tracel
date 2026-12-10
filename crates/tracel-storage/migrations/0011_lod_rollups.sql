-- Multi-resolution LoD rollups and staged numeric tail rows.
DROP TRIGGER IF EXISTS cpu_overview_invalidate_insert;
DROP TABLE IF EXISTS cpu_overview_minutes;
DROP TRIGGER IF EXISTS history_display_tiles_invalidate;
DROP TABLE IF EXISTS history_display_tiles;

CREATE TABLE numeric_tail_rows (
    id INTEGER PRIMARY KEY,
    payload BLOB NOT NULL
);

CREATE TABLE metric_rollups (
    level INTEGER NOT NULL CHECK (level IN (1, 2, 3)),
    metric_key TEXT NOT NULL,
    bucket_start_ms INTEGER NOT NULL CHECK (bucket_start_ms >= 0),
    weighted_sum REAL NOT NULL,
    covered_ms INTEGER NOT NULL CHECK (covered_ms > 0),
    min_val REAL NOT NULL,
    max_val REAL NOT NULL,
    PRIMARY KEY (level, metric_key, bucket_start_ms)
) WITHOUT ROWID;

CREATE TABLE app_activity_rollups (
    level INTEGER NOT NULL CHECK (level IN (2, 3)),
    bucket_start_ms INTEGER NOT NULL CHECK (bucket_start_ms >= 0),
    application_id INTEGER NOT NULL REFERENCES applications(id),
    foreground_ms INTEGER NOT NULL CHECK (foreground_ms >= 0),
    active_ms INTEGER NOT NULL CHECK (active_ms >= 0),
    PRIMARY KEY (level, bucket_start_ms, application_id)
) WITHOUT ROWID;
