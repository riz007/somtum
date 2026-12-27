import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CaptureFailureStore } from './capture_failures.js';
import { openDb, type DB } from './db.js';
import { SessionProgressStore } from './session_progress.js';

const DAY = 24 * 60 * 60 * 1000;
let db: DB;
let store: CaptureFailureStore;

beforeEach(() => {
  db = openDb({ path: ':memory:' });
  store = new CaptureFailureStore(db);
});
afterEach(() => db.close());

describe('CaptureFailureStore', () => {
  it('keeps one row per session and drops it once captured', () => {
    store.record('p', 's1', 'first', 1000);
    store.record('p', 's1', 'second', 2000);
    expect(store.list('p')).toEqual([{ session_id: 's1', error: 'second', failed_at: 2000 }]);
    store.clear('s1');
    expect(store.list('p')).toEqual([]);
  });

  it('reports each failure to the user once', () => {
    store.record('p', 's1', 'boom');
    expect(store.takeUnnotified('other')).toBeNull();
    expect(store.takeUnnotified('p')?.error).toBe('boom');
    expect(store.takeUnnotified('p')).toBeNull();
    store.record('p', 's1', 'boom again');
    expect(store.takeUnnotified('p')?.error).toBe('boom again');
  });

  it('knows whether a later session was captured', () => {
    store.record('p', 's1', 'boom', 1000);
    expect(store.isLatestAttemptFailed('p')).toBe(true);
    new SessionProgressStore(db).markExtracted('s2', 'p', [{ role: 'user', text: 'hi' }], 2000);
    expect(store.isLatestAttemptFailed('p')).toBe(false);
  });

  it('forgets failures too old to repair', () => {
    store.record('p', 'old', 'boom', 0);
    store.record('p', 'new', 'boom', 31 * DAY);
    expect(store.list('p').map((f) => f.session_id)).toEqual(['new']);
  });
});
