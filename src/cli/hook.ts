// Internal CLI entry that the init-installed hook command invokes:
//   somtum hook post_session
//   somtum hook pre_prompt
//
// Reads a JSON payload on stdin and dispatches to the named hook module.

import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GLOBAL_DIR } from '../config.js';
import {
  readToEnd,
  recordCaptureFailure,
  runPostSession,
  HookPayloadSchema,
  type HookPayload,
} from '../hooks/post_session.js';
import { runPrePrompt, PrePromptPayloadSchema } from '../hooks/pre_prompt.js';
import { runPreRead, PreReadPayloadSchema } from '../hooks/pre_read.js';

const HOOK_TIMEOUTS_MS: Record<string, number> = {
  post_session: 90_000,
  pre_prompt: 5_000,
  pre_read: 1_000,
};

function raceTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms).unref(),
    ),
  ]);
}

function hookLog(msg: string): void {
  try {
    const logPath = join(GLOBAL_DIR, 'hook.log');
    appendFileSync(logPath, `${new Date().toISOString()} ${msg}\n`, 'utf8');
  } catch {
    /* non-fatal */
  }
}

// Agents cancel a SessionEnd hook after a second or two, and extraction takes
// up to a minute, so the capture runs in a process of its own. The payload goes
// through a file: a pipe would close when this process exits.
function captureInBackground(raw: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'somtum-hook-'));
  try {
    const file = join(dir, 'payload.json');
    writeFileSync(file, raw, { mode: 0o600 });
    const stdin = openSync(file, 'r');
    const child = spawn(process.execPath, [process.argv[1]!, 'hook', 'post_session'], {
      detached: true,
      windowsHide: true,
      stdio: [stdin, 'ignore', 'ignore'],
      env: { ...process.env, SOMTUM_BACKGROUND: '1' },
    });
    child.on('error', (err) => hookLog(`[post_session] ERROR: ${err.message}`));
    child.unref();
    closeSync(stdin);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function hookCommand(name: string): Promise<number> {
  // Prevent re-entrant hook execution when somtum itself spawns `claude -p`
  // during extraction. Without this guard the child claude process fires
  // SessionEnd → somtum hook post_session again, causing a deadlock.
  if (process.env['SOMTUM_IN_HOOK']) {
    return 0;
  }

  const raw = await readToEnd(process.stdin);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    console.error(`[somtum] hook ${name}: invalid JSON on stdin: ${(err as Error).message}`);
    return 0;
  }

  const timeoutMs = HOOK_TIMEOUTS_MS[name] ?? 30_000;

  switch (name) {
    case 'post_session': {
      let payload: HookPayload | undefined;
      try {
        payload = HookPayloadSchema.parse(parsed);
        if (payload.hook_event_name === 'SessionEnd' && !process.env['SOMTUM_BACKGROUND']) {
          captureInBackground(raw);
          return 0;
        }
        const r = await raceTimeout(runPostSession(payload), timeoutMs, 'post_session');
        const status = r.error ? `ERROR: ${r.error}` : 'ok';
        hookLog(
          `[post_session] ${status} — extraction=${r.extraction} inserted=${r.inserted} spent=${r.tokensSpent} cache=${r.cacheEntriesAdded}`,
        );
        console.log(
          JSON.stringify({
            ok: !r.error,
            inserted: r.inserted,
            cache_entries_added: r.cacheEntriesAdded,
            summaries_generated: r.summariesGenerated,
            tokens_spent_estimated: r.tokensSpent,
            tokens_saved_total_estimated: r.tokensSavedTotal,
          }),
        );
      } catch (err) {
        const msg = (err as Error).message;
        hookLog(`[post_session] ERROR: ${msg}`);
        if (payload) recordCaptureFailure(payload, msg);
        // Exit 0: hook failures must not break the user's Claude Code session.
        if (/401|403|authentication|api.?key/i.test(msg)) {
          console.error(
            `[somtum] post_session failed: ${msg}\n  Hint: check that ANTHROPIC_API_KEY is set and valid.`,
          );
        } else {
          console.error(`[somtum] post_session failed: ${msg}`);
        }
      }
      return 0;
    }
    case 'pre_prompt': {
      try {
        const payload = PrePromptPayloadSchema.parse(parsed);
        const output = await raceTimeout(runPrePrompt(payload), timeoutMs, 'pre_prompt');
        if (output.hookSpecificOutput && !output.hit) {
          hookLog('[pre_prompt] injected memories into context');
        } else if (output.hit) {
          hookLog(`[pre_prompt] cache hit kind=${output.matchKind ?? 'exact'}`);
        }
        console.log(JSON.stringify(output));
      } catch (err) {
        console.error(`[somtum] pre_prompt failed: ${(err as Error).message}`);
      }
      return 0;
    }
    case 'pre_read': {
      try {
        const payload = PreReadPayloadSchema.parse(parsed);
        const output = runPreRead(payload);
        console.log(JSON.stringify(output));
      } catch (err) {
        console.error(`[somtum] pre_read failed: ${(err as Error).message}`);
      }
      return 0;
    }
    default:
      console.error(`[somtum] unknown hook: ${name}`);
      return 0;
  }
}
