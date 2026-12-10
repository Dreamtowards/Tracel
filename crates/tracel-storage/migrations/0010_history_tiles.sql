CREATE TABLE history_display_tiles (
    id INTEGER PRIMARY KEY,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    budget INTEGER NOT NULL,
    gpu_display INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    payload BLOB NOT NULL,
    UNIQUE (start_ms, end_ms, budget, gpu_display, revision)
);

-- Archive writes own sample and interval updates in the same transaction. A
-- late sample can change either series in the six-second support window.
CREATE TRIGGER history_display_tiles_invalidate AFTER INSERT ON system_samples
BEGIN
    DELETE FROM history_display_tiles
    WHERE start_ms > NEW.captured_at_ms - 90006000
      AND start_ms <= NEW.captured_at_ms + 6000
      AND end_ms > NEW.captured_at_ms - 6000;
END;
