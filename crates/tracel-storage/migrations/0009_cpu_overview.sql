-- Derived display data only. Each row covers a complete UTC minute.
CREATE TABLE cpu_overview_minutes (
    start_ms INTEGER PRIMARY KEY CHECK (start_ms >= 0 AND start_ms % 60000 = 0),
    weighted_percent_ms REAL NOT NULL CHECK (weighted_percent_ms BETWEEN 0 AND 6000000)
);

-- A late observation can change an already summarized minute, including after
-- a wall-clock jump. The source row and its invalidation commit together.
CREATE TRIGGER cpu_overview_invalidate_insert AFTER INSERT ON system_samples
WHEN NEW.interval_start_ms >= 0
    AND NEW.interval_start_ms < NEW.captured_at_ms
    AND NEW.interval_start_ms >= NEW.captured_at_ms - 6000
BEGIN
    DELETE FROM cpu_overview_minutes
    WHERE start_ms BETWEEN (NEW.interval_start_ms / 60000) * 60000
                       AND ((NEW.captured_at_ms - 1) / 60000) * 60000;
END;
