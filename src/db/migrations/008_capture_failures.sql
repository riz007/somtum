-- 008_capture_failures.sql
-- Sessions whose extraction failed, so the failure can be shown to the user.
-- A row is removed when its session is captured successfully.

CREATE TABLE IF NOT EXISTS capture_failures (
  session_id  TEXT    PRIMARY KEY,
  project_id  TEXT    NOT NULL,
  error       TEXT    NOT NULL,
  failed_at   INTEGER NOT NULL,
  notified    INTEGER NOT NULL DEFAULT 0
);
