import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'somtum-hook-test-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it.skipIf(process.platform === 'win32')(
  'returns before a slow SessionEnd capture finishes, and still captures',
  async () => {
    const reply = JSON.stringify({
      observations: [{ kind: 'decision', title: 'Use pnpm', body: 'Because of workspaces.' }],
    });
    writeFileSync(join(dir, 'claude'), `#!/bin/sh\ncat >/dev/null\nsleep 2\necho '${reply}'\n`);
    chmodSync(join(dir, 'claude'), 0o755);
    const transcript = join(dir, 't.jsonl');
    const turn = (role: string, content: string) =>
      JSON.stringify({ type: role, message: { role, content } });
    writeFileSync(
      transcript,
      [
        turn('user', `Which package manager? ${'We have many packages. '.repeat(200)}`),
        turn('assistant', 'pnpm, because of workspaces.'),
      ].join('\n'),
    );

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SOMTUM_HOME: dir,
      PATH: `${dir}:${process.env['PATH']}`,
      NODE_OPTIONS: `--import ${resolve('node_modules/tsx/dist/loader.mjs')}`,
    };
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'SOMTUM_IN_HOOK']) delete env[k];

    const log = join(dir, 'hook.log');
    const done = () => existsSync(log) && /inserted=1/.test(readFileSync(log, 'utf8'));
    const r = spawnSync(process.execPath, [resolve('src/cli/index.ts'), 'hook', 'post_session'], {
      input: JSON.stringify({
        session_id: 's1',
        cwd: dir,
        transcript_path: transcript,
        hook_event_name: 'SessionEnd',
      }),
      env,
      encoding: 'utf8',
    });

    expect(r.status, r.stderr).toBe(0);
    expect(done()).toBe(false);
    await vi.waitFor(() => expect(done()).toBe(true), { timeout: 10_000, interval: 200 });
  },
  15_000,
);
