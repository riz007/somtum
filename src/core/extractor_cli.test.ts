import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { claudeCodeCaller } from './extractor.js';

let bin: string;
beforeEach(() => {
  bin = mkdtempSync(join(tmpdir(), 'somtum-bin-'));
  vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(bin, { recursive: true, force: true });
});

it('reports why the CLI failed when it exits without reading its input', async () => {
  const cli = join(bin, 'claude');
  writeFileSync(cli, '#!/bin/sh\necho "not signed in" >&2\nexit 1\n');
  chmodSync(cli, 0o755);
  const user = 'x'.repeat(500_000);
  await expect(claudeCodeCaller().complete({ model: 'm', system: 's', user })).rejects.toThrow(
    'claude exited 1: not signed in',
  );
});
