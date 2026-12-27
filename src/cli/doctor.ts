import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GLOBAL_CONFIG_PATH, GLOBAL_DIR, loadConfig, projectPath } from '../config.js';
import { PromptCache } from '../core/cache.js';
import { appliedVersions, hasFts5, openDb } from '../core/db.js';
import { TokenLedger } from '../core/ledger.js';
import {
  EMBEDDINGS_INSTALL_HINT,
  EMBEDDINGS_PACKAGE,
  embeddingsPackageInstalled,
} from '../core/embeddings_xenova.js';
import { CaptureFailureStore } from '../core/capture_failures.js';
import { claudeCliSignedOut, pickBackend } from '../core/llm_backend.js';
import { isSuspiciousMemory } from '../core/suspicious.js';
import { resolveProjectId } from '../core/project_id.js';
import { MemoryStore } from '../core/store.js';

export interface DoctorResult {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  /** Actionable fix instructions shown only when ok=false. */
  fix?: string[];
}

// Too few gated reads says nothing about whether gating pays off.
const GATE_VERDICT_MIN_EVENTS = 10;

export function runDoctor(opts: { cwd?: string } = {}): DoctorResult {
  const cwd = opts.cwd ?? process.cwd();
  const checks: DoctorCheck[] = [];

  // 1. Config loads without error
  let config;
  try {
    config = loadConfig({ cwd });
    checks.push({
      name: 'config',
      ok: true,
      detail: `strategy=${config.retrieval.strategy}, k=${config.retrieval.k}`,
    });
  } catch (err) {
    checks.push({
      name: 'config',
      ok: false,
      detail: `failed to parse config: ${(err as Error).message}`,
    });
    return { ok: false, checks };
  }

  // 2. Global directory exists
  checks.push({
    name: 'global_dir',
    ok: existsSync(GLOBAL_DIR),
    detail: GLOBAL_DIR,
  });

  // 3. Global config file (optional — defaults are fine if absent)
  checks.push({
    name: 'global_config',
    ok: true,
    detail: existsSync(GLOBAL_CONFIG_PATH) ? 'present' : 'absent (defaults apply)',
  });

  // 4. DB file accessible
  const projectId = resolveProjectId(cwd);
  const dbPath = join(projectPath(projectId), 'db.sqlite');
  const dbExists = existsSync(dbPath);
  checks.push({
    name: 'db_file',
    ok: dbExists,
    detail: dbExists ? dbPath : `not found at ${dbPath} — run \`somtum init\` first`,
    ...(dbExists ? {} : { fix: ['somtum init'] }),
  });

  if (!dbExists) {
    return { ok: false, checks };
  }

  // 5. DB opens & FTS5 available
  let db;
  try {
    db = openDb({ path: dbPath });
    checks.push({ name: 'db_open', ok: true, detail: 'WAL mode, foreign_keys ON' });
  } catch (err) {
    checks.push({ name: 'db_open', ok: false, detail: (err as Error).message });
    return { ok: false, checks };
  }

  try {
    const fts5 = hasFts5(db);
    checks.push({
      name: 'fts5',
      ok: fts5,
      detail: fts5 ? 'available' : 'NOT available — BM25 retrieval will not work',
    });

    // 6. All expected migrations applied
    const applied = appliedVersions(db);
    const expectedVersions = [1, 2, 3, 4];
    const missing = expectedVersions.filter((v) => !applied.includes(v));
    checks.push({
      name: 'migrations',
      ok: missing.length === 0,
      detail:
        missing.length === 0
          ? `applied: [${applied.join(', ')}]`
          : `missing migrations: [${missing.join(', ')}]`,
    });

    // 7. Memory count
    const store = new MemoryStore(db);
    const memCount = store.countByProject(projectId);
    checks.push({ name: 'memories', ok: true, detail: `${memCount} memories` });

    // 8. Metered token use, and whether file gating is paying for itself
    const ledger = new TokenLedger(db).summary(projectId);
    checks.push({
      name: 'token_overhead',
      ok: true,
      detail: `${ledger.overhead_tokens} tokens metered (extraction ${ledger.extraction.tokens}, summaries ${ledger.file_summary.tokens}, injected ${ledger.injection.tokens}); see \`somtum stats\``,
    });
    const gate = ledger.file_gate;
    if (gate.denied.events >= GATE_VERDICT_MIN_EVENTS && gate.net_tokens < 0) {
      checks.push({
        name: 'file_gating',
        ok: false,
        detail: `costing more than it saves: net ${gate.net_tokens} tokens over ${gate.denied.events} gated reads`,
        fix: ['somtum config set file_gating.enabled false'],
      });
    }

    // 9. Stale memories: older than 90 days, never confirmed via retrieval
    const staleCount = store.countStale(projectId, 90);
    checks.push({
      name: 'stale_memories',
      ok: staleCount === 0,
      detail:
        staleCount === 0
          ? 'no stale memories detected'
          : `${staleCount} memor${staleCount === 1 ? 'y' : 'ies'} older than 90 days with no retrieval — consider \`somtum purge\` or reviewing with \`somtum search\``,
      ...(staleCount === 0
        ? {}
        : {
            fix: [
              'somtum purge --older-than 90d --dry-run   # preview what would be removed',
              'somtum purge --older-than 90d             # remove stale memories',
            ],
          }),
    });

    const suspicious = store.listByProject(projectId).filter(isSuspiciousMemory);
    if (suspicious.length > 0) {
      checks.push({
        name: 'suspicious_memories',
        ok: true,
        detail: `${suspicious.length} not injected, look like instructions to the agent: ${suspicious.map((o) => o.id).join(', ')} (review with \`somtum show <id>\`)`,
      });
    }

    // 10. Cache entries
    const cache = new PromptCache(db);
    const cacheCount = cache.count();
    checks.push({ name: 'cache_entries', ok: true, detail: `${cacheCount} entries` });

    // 11. Embeddings status
    const embeddingsMissing = config.retrieval.embeddings.enabled && !embeddingsPackageInstalled();
    checks.push({
      name: 'embeddings',
      ok: !embeddingsMissing,
      ...(embeddingsMissing ? { fix: [EMBEDDINGS_INSTALL_HINT] } : {}),
      detail: embeddingsMissing
        ? `enabled, but ${EMBEDDINGS_PACKAGE} is not installed`
        : config.retrieval.embeddings.enabled
          ? `enabled (model: ${config.retrieval.embeddings.model}) — run \`somtum reindex\` to embed missing`
          : 'disabled (set retrieval.embeddings.enabled=true to enable)',
    });

    // 11. Extraction backend: Anthropic credentials, claude CLI or codex CLI
    const backend = pickBackend(config);
    const signedOut = backend === 'claude-cli' && claudeCliSignedOut();
    checks.push({
      name: 'extraction_backend',
      ok: backend !== null && !signedOut,
      detail: backend
        ? `${backend}${config.extraction.backend === 'auto' ? ' (auto)' : ''}${signedOut ? ', but the claude CLI is signed out' : ''}`
        : 'none available — extraction will fail',
      ...(backend
        ? signedOut
          ? { fix: ['claude auth login'] }
          : {}
        : {
            fix: [
              'Claude Code: which claude   (reinstall or add it to PATH if nothing prints)',
              'Codex:       which codex',
              'API key:     export ANTHROPIC_API_KEY="sk-ant-..." >> ~/.zshrc && source ~/.zshrc',
              'Docs: https://riz007.github.io/somtum/troubleshooting.html#memories-0',
            ],
          }),
    });

    const failures = new CaptureFailureStore(db).list(projectId);
    if (failures.length > 0) {
      const latestFailed = new CaptureFailureStore(db).isLatestAttemptFailed(projectId);
      const count = `${failures.length} session${failures.length === 1 ? '' : 's'} not saved`;
      checks.push({
        name: 'capture',
        ok: !latestFailed,
        detail: `${count}; last error: ${failures[0]!.error}`,
        fix: ['somtum backfill   # retry recent sessions once the cause is fixed'],
      });
    }

    // 12. Hooks: Claude Code (.claude/settings.json) and/or Codex (.codex/hooks.json)
    const hookFiles = [join('.claude', 'settings.json'), join('.codex', 'hooks.json')];
    const installedIn: string[] = [];
    const unreadable: string[] = [];
    for (const rel of hookFiles) {
      const path = join(cwd, rel);
      if (!existsSync(path)) continue;
      try {
        const hooks = (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>)['hooks'];
        if (hooks && JSON.stringify(hooks).includes('somtum')) installedIn.push(rel);
      } catch {
        unreadable.push(rel);
      }
    }
    const claudeSettings = join(cwd, '.claude', 'settings.json');
    const preReadInstalled =
      existsSync(claudeSettings) && readFileSync(claudeSettings, 'utf8').includes('hook pre_read');
    if (preReadInstalled && !config.file_gating.enabled) {
      checks.push({
        name: 'file_gating',
        ok: false,
        detail:
          'PreToolUse hook installed but file_gating.enabled is false (the default since v3.1)',
        fix: [
          'somtum config set file_gating.enabled true   # keep using it; check `somtum stats` after a few sessions',
          '# or remove the PreToolUse somtum entry from .claude/settings.json',
        ],
      });
    }

    checks.push({
      name: 'hooks_installed',
      ok: installedIn.length > 0,
      detail:
        installedIn.length > 0
          ? `somtum hooks found in ${installedIn.join(', ')}`
          : unreadable.length > 0
            ? `could not parse ${unreadable.join(', ')}`
            : 'no somtum hooks in .claude/settings.json or .codex/hooks.json',
      ...(installedIn.length > 0
        ? {}
        : {
            fix: [
              'somtum init                  # Claude Code, from the project root',
              'somtum init --agent codex    # Codex, from the project root',
            ],
          }),
    });
  } finally {
    db.close();
  }

  const ok = checks.every((c) => c.ok);
  return { ok, checks };
}

export async function doctorCommand(
  options: { json?: boolean; cwd?: string } = {},
): Promise<number> {
  const result = runDoctor({ cwd: options.cwd ?? process.cwd() });

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  for (const check of result.checks) {
    const icon = check.ok ? '✓' : '✗';
    console.log(`${icon}  ${check.name.padEnd(22)} ${check.detail}`);
    if (!check.ok && check.fix && check.fix.length > 0) {
      const indent = '               ';
      for (const line of check.fix) {
        console.log(`${indent}${line}`);
      }
    }
  }
  if (!result.ok) {
    console.log('');
    console.log('somtum doctor found issues. Fix the items marked ✗ above.');
  }
  return result.ok ? 0 : 1;
}
