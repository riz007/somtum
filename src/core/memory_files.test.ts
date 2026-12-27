import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDb } from './db.js';
import { memoriesDir, refreshMirror, writeMemoryMarkdown } from './memory_files.js';
import { MemoryStore } from './store.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'somtum-mirror-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('rewrites the memory file and index.md after an edit', () => {
  const db = openDb({ path: join(dir, 'db.sqlite') });
  const store = new MemoryStore(db);
  const obs = store.insert({
    project_id: 'p',
    session_id: 's',
    kind: 'decision',
    title: 'Use yarn',
    body: 'old body',
  });
  const file = writeMemoryMarkdown(obs, memoriesDir(dir));

  refreshMirror(db, store.update(obs.id, { title: 'Use pnpm', body: 'new body' })!, dir);
  db.close();

  expect(readFileSync(file, 'utf8')).toMatch(/# Use pnpm\n\nnew body/);
  expect(readFileSync(join(dir, 'index.md'), 'utf8')).toContain('Use pnpm');
});
