import type { DB } from './db.js';

// Agents delete old transcripts after about a month; past that a failure
// can't be repaired, so there is no point reporting it.
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ERROR_CHARS = 300;

export interface CaptureFailure {
  session_id: string;
  error: string;
  failed_at: number;
}

export class CaptureFailureStore {
  constructor(private readonly db: DB) {}

  record(projectId: string, sessionId: string, error: string, now = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO capture_failures (session_id, project_id, error, failed_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           error = excluded.error, failed_at = excluded.failed_at, notified = 0`,
      )
      .run(sessionId, projectId, error.slice(0, MAX_ERROR_CHARS), now);
    this.db.prepare(`DELETE FROM capture_failures WHERE failed_at < ?`).run(now - RETENTION_MS);
  }

  clear(sessionId: string): void {
    this.db.prepare(`DELETE FROM capture_failures WHERE session_id = ?`).run(sessionId);
  }

  // Newest first.
  list(projectId: string): CaptureFailure[] {
    return this.db
      .prepare(
        `SELECT session_id, error, failed_at FROM capture_failures
         WHERE project_id = ? ORDER BY failed_at DESC`,
      )
      .all(projectId) as CaptureFailure[];
  }

  // The newest failure the user hasn't been told about. Marks all as told.
  takeUnnotified(projectId: string): CaptureFailure | null {
    const row = this.db
      .prepare(
        `SELECT session_id, error, failed_at FROM capture_failures
         WHERE project_id = ? AND notified = 0 ORDER BY failed_at DESC LIMIT 1`,
      )
      .get(projectId) as CaptureFailure | undefined;
    if (!row) return null;
    this.db.prepare(`UPDATE capture_failures SET notified = 1 WHERE project_id = ?`).run(projectId);
    return row;
  }

  // True when nothing has been captured since the newest failure.
  isLatestAttemptFailed(projectId: string): boolean {
    const [latest] = this.list(projectId);
    if (!latest) return false;
    const { at } = this.db
      .prepare(`SELECT MAX(updated_at) AS at FROM session_progress WHERE project_id = ?`)
      .get(projectId) as { at: number | null };
    return at === null || latest.failed_at > at;
  }
}
