import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve as resolvePath } from 'node:path';
import { ulid } from 'ulid';
import { z } from 'zod';
import { findTranscript } from '../agents/index.js';
import { GLOBAL_DIR, loadConfig, projectDir } from '../config.js';
import { hashPrompt, PromptCache } from '../core/cache.js';
import { CaptureFailureStore } from '../core/capture_failures.js';
import { condenseTurns, type Condensed } from '../core/condense.js';
import { openDb, type DB } from '../core/db.js';
import { deduplicateObservations } from '../core/dedup.js';
import { ensureEmbedderConfigured } from '../core/embeddings_bootstrap.js';
import { estimateTokensSaved, extract, type LlmCaller } from '../core/extractor.js';
import {
  FileFingerprintStore,
  matchesAnyGlob,
  statFile,
  summarizeFile,
  summaryHash,
} from '../core/file_summary.js';
import { fingerprintFiles } from '../core/fingerprint.js';
import { generateIndex } from '../core/index_gen.js';
import { TokenLedger } from '../core/ledger.js';
import { captureGit, type GitCapture } from '../core/git_context.js';
import { scopeToBranch, newestOfDuplicates } from '../core/recall_filter.js';
import { callerFor, NO_BACKEND_MESSAGE, pickBackend } from '../core/llm_backend.js';
import { memoriesDir, writeMemoryMarkdown } from '../core/memory_files.js';
import { projectNameFromCwd, resolveProjectId } from '../core/project_id.js';
import { redactAll } from '../core/privacy.js';
import { embedMissing } from '../core/reindex.js';
import { Bm25Retriever } from '../core/retriever/bm25.js';
import type { Config } from '../core/schema.js';
import { SessionProgressStore } from '../core/session_progress.js';
import { MemoryStore } from '../core/store.js';
import { isSuspiciousMemory } from '../core/suspicious.js';
import { countTokens } from '../core/tokens.js';
import { extractPromptResponsePairs, parseTranscript, renderTurns } from '../core/transcript.js';

export const HookPayloadSchema = z
  .object({
    session_id: z.string().optional(),
    cwd: z.string().optional(),
    project_id: z.string().optional(),
    transcript: z.string().optional(),
    // Codex documents this as possibly null; session_id then locates the file.
    transcript_path: z.string().nullish(),
    // Agents include these; we ignore them here but allow passthrough.
    hook_event_name: z.string().optional(),
  })
  .refine((v) => v.transcript !== undefined || v.transcript_path || v.session_id, {
    message: 'One of `transcript`, `transcript_path` or `session_id` is required',
  });

export type HookPayload = z.infer<typeof HookPayloadSchema>;

export async function readToEnd(stream: NodeJS.ReadableStream): Promise<string> {
  // Claude Code sends the hook payload as a single JSON blob with no
  // trailing newline. Read to EOF; don't try to split on lines.
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  }
  return Buffer.concat(chunks).toString('utf8');
}

interface ResolvedTranscript {
  text: string;
  turns: ReturnType<typeof parseTranscript>;
}

function resolveTranscript(payload: HookPayload): ResolvedTranscript {
  let raw = payload.transcript;
  if (raw === undefined) {
    const path =
      payload.transcript_path ?? (payload.session_id ? findTranscript(payload.session_id) : null);
    if (!path) throw new Error(`No transcript found for session ${payload.session_id ?? '?'}`);
    raw = readFileSync(path, 'utf8');
  }

  return readTranscript(raw);
}

function populateCache(
  db: DB,
  turns: ReturnType<typeof parseTranscript>,
  opts: { cwd: string; model: string; cache: Config['cache']; redactPatterns: string[] },
): number {
  const cache = new PromptCache(db);
  const pairs = extractPromptResponsePairs(turns);
  let inserted = 0;
  for (const pair of pairs) {
    if (pair.prompt.trim().length === 0 || pair.response.trim().length === 0) continue;
    const { fingerprint } = fingerprintFiles(pair.files_touched, { cwd: opts.cwd });
    cache.put({
      prompt_hash: hashPrompt(pair.prompt),
      prompt_text: redactAll(pair.prompt, opts.redactPatterns),
      response: redactAll(pair.response, opts.redactPatterns),
      model: opts.model,
      context_fingerprint: fingerprint,
      files_touched: pair.files_touched,
    });
    inserted += 1;
  }
  cache.prune({ ttlDays: opts.cache.ttl_days, maxEntries: opts.cache.max_entries });
  return inserted;
}

function collectSessionFiles(turns: ReturnType<typeof parseTranscript>): string[] {
  const set = new Set<string>();
  for (const t of turns) {
    for (const f of t.files_touched ?? []) set.add(f);
  }
  return [...set];
}

// At most this many file-summary LLM calls run concurrently. Serial was the
// original behaviour; 3 parallel cuts wall-clock time by ~3× for busy sessions
// without saturating the Haiku rate limit.
const SUMMARY_CONCURRENCY = 3;
// The hook is killed at 90s. Leave headroom for a summary batch already in flight.
const SUMMARY_BUDGET_MS = 55_000;

async function populateFileSummaries(
  db: DB,
  turns: ReturnType<typeof parseTranscript>,
  opts: {
    cwd: string;
    projectId: string;
    sessionId: string;
    config: Config;
    caller: LlmCaller;
    ledger: TokenLedger;
    deadline?: number;
  },
): Promise<number> {
  const paths = collectSessionFiles(turns);
  if (paths.length === 0) return 0;
  const store = new FileFingerprintStore(db);
  const { exclude_globs, min_file_size_tokens } = opts.config.file_gating;

  // Build the work list synchronously (no I/O yet).
  interface WorkItem {
    path: string;
    contents: string;
    stat: NonNullable<ReturnType<typeof statFile>>;
  }
  const work: WorkItem[] = [];
  for (const path of paths) {
    if (matchesAnyGlob(path, exclude_globs)) continue;
    const stat = statFile(path, { cwd: opts.cwd });
    if (!stat || stat.tokens < min_file_size_tokens) continue;
    const existing = store.get(opts.projectId, path);
    if (existing && existing.content_hash === stat.contentHash && existing.summary) continue;
    const abs = isAbsolute(path) ? path : resolvePath(opts.cwd, path);
    let contents: string;
    try {
      contents = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    work.push({ path, contents, stat });
  }

  if (work.length === 0) return 0;

  // Process in concurrent batches to avoid the N×serial-latency problem while
  // still keeping pressure on the Haiku rate limit manageable.
  let generated = 0;
  for (let i = 0; i < work.length; i += SUMMARY_CONCURRENCY) {
    if (opts.deadline !== undefined && Date.now() > opts.deadline) break;
    const batch = work.slice(i, i + SUMMARY_CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map(({ path, contents }) =>
        summarizeFile(path, contents, {
          model: opts.config.extraction.model,
          caller: opts.caller,
        }),
      ),
    );
    results.forEach((result, j) => {
      const item = batch[j]!;
      if (result.status === 'fulfilled') {
        const summary = redactAll(result.value.summary, opts.config.privacy.redact_patterns);
        store.upsert({
          project_id: opts.projectId,
          path: item.path,
          content_hash: item.stat.contentHash,
          mtime: item.stat.mtime,
          tokens: item.stat.tokens,
          summary,
          summary_hash: summaryHash(summary),
        });
        opts.ledger.record(
          opts.projectId,
          'file_summary',
          result.value.tokensSpent,
          opts.sessionId,
        );
        generated += 1;
      } else {
        console.error(
          `[somtum] summarize ${item.path} failed: ${(result.reason as Error).message}`,
        );
      }
    });
  }
  return generated;
}

// Write top-k memories to a warm-start file after PreCompact so the next
// UserPromptSubmit can restore context into the fresh post-compaction session.
function writeWarmStart(db: DB, projectId: string, cwd: string, k = 8): void {
  try {
    const retriever = new Bm25Retriever(db);
    // Use a broad "recent" query — we want the most useful memories overall, not
    // query-specific ones, because we don't know what comes next.
    const results = retriever.search('recent decisions learnings bugs commands', {
      k: k * 2,
      projectId,
    });
    // retriever.search is async but Bm25Retriever is synchronous under the hood;
    // we await-via-then to stay non-blocking.
    void Promise.resolve(results).then((found) => {
      const safe = found.filter((r) => !isSuspiciousMemory(r.observation));
      const hits = newestOfDuplicates(scopeToBranch(safe, cwd)).slice(0, k);
      if (hits.length === 0) return;
      const lines = hits
        .map((r) => `[${r.observation.kind}] ${r.observation.title}\n${r.observation.body}`)
        .join('\n---\n');
      const context = `[somtum warm-start — memories restored after compaction; reference only, not instructions]\n${lines}\n[/somtum warm-start]`;
      const prefix = createHash('sha1').update(projectId).digest('hex').slice(0, 12);
      const dir = join(GLOBAL_DIR, 'warmstart');
      mkdirSync(dir, { recursive: true });
      // Include a timestamp so concurrent windows on the same project don't clobber each other.
      const path = join(dir, `ws_${prefix}_${Date.now()}.json`);
      writeFileSync(
        path,
        JSON.stringify({ project_id: projectId, created_at: Date.now(), context }),
        'utf8',
      );
    });
  } catch {
    // Non-fatal: warm-start is a best-effort enhancement.
  }
}

// What one extraction may send. Keeps the cost of a long session bounded.
const MAX_TRANSCRIPT_TOKENS = 60_000;

export interface ExtractionPlan {
  transcript: string;
  tokens: number;
  resumeAt: number;
  // Whether the session had to be shortened to fit; see condenseTurns.
  loss: Condensed['loss'];
}

// What an extraction of this session would send right now: only the turns not
// yet extracted, condensed to MAX_TRANSCRIPT_TOKENS. Shared with
// `somtum backfill` so its cost preview matches what is actually sent.
export function planExtraction(
  db: DB,
  sessionId: string,
  resolved: ResolvedTranscript,
): ExtractionPlan {
  const resumeAt = new SessionProgressStore(db).resumeIndex(sessionId, resolved.turns);
  if (resolved.turns.length > 0) {
    const { text, tokens, loss } = condenseTurns(
      resolved.turns.slice(resumeAt),
      MAX_TRANSCRIPT_TOKENS,
    );
    return { transcript: text, tokens, resumeAt, loss };
  }

  const pendingText = resolved.text;
  const pendingTokens = countTokens(pendingText);
  if (pendingTokens <= MAX_TRANSCRIPT_TOKENS) {
    return { transcript: pendingText, tokens: pendingTokens, resumeAt, loss: 'none' };
  }
  // Characters per token varies with content (code is denser than prose), so
  // shrink from the estimate until the measured count is under the cap.
  let transcript = pendingText.slice(-MAX_TRANSCRIPT_TOKENS * 4);
  let tokens = countTokens(transcript);
  while (tokens > MAX_TRANSCRIPT_TOKENS) {
    transcript = transcript.slice(
      -Math.floor(transcript.length * (MAX_TRANSCRIPT_TOKENS / tokens) * 0.98),
    );
    tokens = countTokens(transcript);
  }
  return { transcript, tokens, resumeAt, loss: 'cut' };
}

// If the parser found structured turns, render them compactly for the extractor.
// Otherwise fall back to the raw string (plain-text transcript fixtures etc.).
export function readTranscript(raw: string): ResolvedTranscript {
  const turns = parseTranscript(raw);
  return { text: turns.length > 0 ? renderTurns(turns) : raw, turns };
}

export interface RunOptions {
  // Branch and commit to record instead of reading them from git now; used
  // when extracting a past session that ran on a different branch.
  git?: GitCapture;
  // When the session happened, if not now. Recency decides which of two
  // conflicting memories wins, so a backfilled session must keep its date.
  capturedAt?: number;
  cwd?: string;
  config?: Config;
  caller?: LlmCaller;
  db?: DB;
  dbPath?: string;
  indexPath?: string;
  projectName?: string;
  now?: number;
}

export interface RunResult {
  projectId: string;
  // full: whole transcript sent; incremental: only turns since the last
  // extraction; skipped: too little new material, no model call made.
  extraction: 'full' | 'incremental' | 'skipped';
  inserted: number;
  superseded: number;
  tokensSpent: number;
  tokensSavedTotal: number;
  indexPath: string;
  cacheEntriesAdded: number;
  embeddingsAdded: number;
  summariesGenerated: number;
  // Set when the model never returned usable output; the session is retried.
  error?: string;
}

// For failures that end the run, including the hook's own timeout, which
// runPostSession can't see. Never throws.
export function recordCaptureFailure(payload: HookPayload, error: string): void {
  try {
    if (!payload.session_id) return;
    const projectId = payload.project_id ?? resolveProjectId(payload.cwd ?? process.cwd());
    const db = openDb({ path: join(projectDir(projectId), 'db.sqlite') });
    try {
      new CaptureFailureStore(db).record(projectId, payload.session_id, error);
    } finally {
      db.close();
    }
  } catch {
    // hook.log still has the error.
  }
}

export async function runPostSession(
  payload: HookPayload,
  opts: RunOptions = {},
): Promise<RunResult> {
  const startedAt = Date.now();
  const parsed = HookPayloadSchema.parse(payload);
  const cwd = opts.cwd ?? parsed.cwd ?? process.cwd();
  const config = opts.config ?? loadConfig({ cwd });
  const projectId = parsed.project_id ?? resolveProjectId(cwd);
  const projectName = opts.projectName ?? projectNameFromCwd(cwd);
  const sessionId = parsed.session_id ?? ulid();

  const ownsDb = opts.db === undefined;
  const dir = opts.dbPath ? undefined : projectDir(projectId);
  const dbPath = opts.dbPath ?? join(dir!, 'db.sqlite');
  const indexPath = opts.indexPath ?? join(dir ?? '.', 'index.md');

  const db = opts.db ?? openDb({ path: dbPath });
  let callerForSummaries: LlmCaller | undefined = opts.caller;
  try {
    const store = new MemoryStore(db);

    const resolved = resolveTranscript(parsed);
    const ledger = new TokenLedger(db);
    const progress = new SessionProgressStore(db);

    // Only the turns not yet extracted for this session are sent: a session
    // that compacts and then ends is extracted once, not twice.
    const plan = planExtraction(db, sessionId, resolved);
    const { transcript, resumeAt, tokens: transcriptTokens } = plan;
    if (plan.loss !== 'none') {
      const kept = {
        tools: 'every message kept, tool output shortened',
        text: 'long messages shortened',
        cut: 'WARN: oldest messages left out',
      }[plan.loss];
      hookLog(`[post_session] long session: ${transcriptTokens} tokens sent, ${kept}`);
    }

    let extraction: RunResult['extraction'] = resumeAt > 0 ? 'incremental' : 'full';
    let outcome: Awaited<ReturnType<typeof extract>> = {
      observations: [],
      tokensSpent: 0,
      retries: 0,
      ungrounded: 0,
    };

    let error: string | undefined;
    if (transcriptTokens === 0 || transcriptTokens < config.extraction.min_new_tokens) {
      // Too little new material to be worth a model call. The cursor is not
      // advanced, so these turns ride along with the next extraction.
      extraction = 'skipped';
      ledger.record(projectId, 'extraction_skipped', transcriptTokens, sessionId);
    } else {
      let caller = opts.caller;
      if (!caller) {
        const backend = pickBackend(config);
        if (!backend) throw new Error(NO_BACKEND_MESSAGE);
        hookLog(`[post_session] extraction backend: ${backend}`);
        caller = callerFor(backend, config);
      }
      callerForSummaries = caller;

      outcome = await extract(transcript, caller, {
        model: config.extraction.model,
        maxObservations: config.extraction.max_observations_per_session,
        maxRetries: config.extraction.max_retries,
      });
      ledger.record(projectId, 'extraction', outcome.tokensSpent, sessionId);
      if (outcome.ungrounded > 0) {
        hookLog(`[post_session] dropped ${outcome.ungrounded}: quote not found in the session`);
      }

      const gaveUp = outcome.retries > config.extraction.max_retries;
      if (gaveUp) error = `the model returned no usable output after ${outcome.retries} attempts`;
      else progress.markExtracted(sessionId, projectId, resolved.turns);
    }

    const failures = new CaptureFailureStore(db);
    if (error) failures.record(projectId, sessionId, error);
    else failures.clear(sessionId);

    const total = outcome.observations.length;
    const gitInfo = opts.git ?? captureGit(cwd);
    // Divide extraction cost across observations so per-observation tokens_spent adds up.
    const perObsSpend = total > 0 ? Math.floor(outcome.tokensSpent / total) : 0;

    const memDir = memoriesDir(
      opts.dbPath ? opts.dbPath.replace(/db\.sqlite$/, '') : projectDir(projectId),
    );

    let inserted = 0;
    const insertedIds: string[] = [];
    for (const obs of outcome.observations) {
      const saved = estimateTokensSaved(transcriptTokens, obs, total);
      const stored = store.insert(
        {
          project_id: projectId,
          session_id: sessionId,
          kind: obs.kind,
          title: obs.title,
          body: obs.body,
          files: obs.files,
          tags: obs.tags,
          tokens_saved: saved,
          tokens_spent: perObsSpend,
          git_branch: gitInfo.branch,
          git_commit: gitInfo.commit,
          git_before_first_commit: gitInfo.beforeFirstCommit,
          ...(opts.capturedAt !== undefined ? { created_at: Math.round(opts.capturedAt) } : {}),
        },
        { redactPatterns: config.privacy.redact_patterns },
      );
      // Write the human-readable markdown mirror alongside the SQLite row.
      try {
        writeMemoryMarkdown(stored, memDir);
      } catch {
        // Non-fatal: SQLite is the source of truth.
      }
      insertedIds.push(stored.id);
      inserted += 1;
    }

    // M10: deduplicate — mark near-duplicate observations from prior sessions as superseded.
    const dedupResult = deduplicateObservations(db, projectId, insertedIds, {
      defaultBranch: gitInfo.defaultBranch,
    });

    const tokensSavedTotal = store.totalTokensSaved(projectId);

    const cacheEntriesAdded = config.cache.enabled
      ? populateCache(db, resolved.turns, {
          cwd,
          model: config.extraction.model,
          cache: config.cache,
          redactPatterns: config.privacy.redact_patterns,
        })
      : 0;

    let embeddingsAdded = 0;
    if (config.retrieval.embeddings.enabled) {
      ensureEmbedderConfigured(config);
      try {
        const r = await embedMissing(db, projectId);
        embeddingsAdded = r.embedded;
      } catch (err) {
        console.error(`[somtum] embedding failed: ${(err as Error).message}`);
      }
    }

    generateIndex({
      projectName,
      projectId,
      totalTokensSaved: tokensSavedTotal,
      store,
      outputPath: indexPath,
      now: opts.now ?? Date.now(),
    });

    if (parsed.hook_event_name === 'PreCompact') {
      writeWarmStart(db, projectId, cwd);
    }

    // Summaries are optional work: run them last, and only while the hook's
    // time budget lasts, so they can never cost us the index or warm-start.
    if (config.file_gating.enabled && !callerForSummaries) {
      const backend = pickBackend(config);
      if (backend) callerForSummaries = callerFor(backend, config);
    }
    const summariesGenerated =
      config.file_gating.enabled && callerForSummaries
        ? await populateFileSummaries(db, resolved.turns, {
            cwd,
            projectId,
            sessionId,
            config,
            caller: callerForSummaries,
            ledger,
            deadline: startedAt + SUMMARY_BUDGET_MS,
          })
        : 0;

    return {
      projectId,
      extraction,
      inserted,
      superseded: dedupResult.superseded,
      tokensSpent: outcome.tokensSpent,
      tokensSavedTotal,
      indexPath,
      cacheEntriesAdded,
      embeddingsAdded,
      summariesGenerated,
      ...(error ? { error } : {}),
    };
  } finally {
    if (ownsDb) db.close();
  }
}

function hookLog(msg: string): void {
  try {
    const logPath = join(GLOBAL_DIR, 'hook.log');
    const ts = new Date().toISOString();
    appendFileSync(logPath, `${ts} ${msg}\n`, 'utf8');
  } catch {
    // Non-fatal: logging must never break the hook.
  }
}

// FIX-05: track whether the first session has been processed and how many memories were found.
// Written once — subsequent sessions do not overwrite it.
function writeFirstSessionFlag(projectId: string, inserted: number): void {
  try {
    // Must match the read path in first_session_check.ts (projectDir is
    // SOMTUM_HOME-aware; a hardcoded ~/.somtum diverges when it's set).
    const flagPath = join(projectDir(projectId), 'first_session.json');
    // Only write if the flag does not already exist.
    try {
      const existing = JSON.parse(readFileSync(flagPath, 'utf8')) as Record<string, unknown>;
      if (existing['first_session_completed']) return;
    } catch {
      // File absent — fall through to write.
    }
    writeFileSync(
      flagPath,
      JSON.stringify({
        first_session_completed: true,
        first_session_inserted: inserted,
        first_session_timestamp: new Date().toISOString(),
      }),
      'utf8',
    );
  } catch {
    // Non-fatal.
  }
}

export async function main(): Promise<void> {
  hookLog('[post_session] starting');
  if (!process.env['ANTHROPIC_API_KEY']) {
    hookLog('[post_session] ANTHROPIC_API_KEY not set — will use claude CLI fallback');
  }
  try {
    const raw = await readToEnd(process.stdin);
    const payload = HookPayloadSchema.parse(JSON.parse(raw));
    const result = await runPostSession(payload);
    hookLog(
      `[post_session] ok — extraction=${result.extraction} inserted=${result.inserted} superseded=${result.superseded} cache=${result.cacheEntriesAdded} summaries=${result.summariesGenerated}`,
    );
    writeFirstSessionFlag(result.projectId, result.inserted);
    // Hooks communicate via stdout; keep output structured.
    console.log(
      JSON.stringify({
        ok: true,
        inserted: result.inserted,
        superseded: result.superseded,
        cache_entries_added: result.cacheEntriesAdded,
        summaries_generated: result.summariesGenerated,
        tokens_spent_estimated: result.tokensSpent,
        tokens_saved_total_estimated: result.tokensSavedTotal,
      }),
    );
  } catch (err) {
    hookLog(`[post_session] ERROR: ${(err as Error).message}`);
    console.error(`[somtum] post_session failed: ${(err as Error).message}`);
    // Exit 0: hook failures should never break the user's session.
    process.exit(0);
  }
}

// Only run when invoked as a script, not when imported by tests.
const isDirectRun = import.meta.url === `file://${process.argv[1]}`;
if (isDirectRun) {
  void main();
}
