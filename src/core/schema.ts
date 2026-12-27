import { z } from 'zod';

export const ObservationKind = z.enum([
  'decision',
  'learning',
  'bugfix',
  'file_summary',
  'command',
  'other',
]);
export type ObservationKind = z.infer<typeof ObservationKind>;

export const ObservationScope = z.enum(['project', 'workspace', 'global']);
export type ObservationScope = z.infer<typeof ObservationScope>;

export const ObservationSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  session_id: z.string().min(1),
  kind: ObservationKind,
  title: z.string().min(1).max(80),
  body: z.string(),
  files: z.array(z.string()),
  tags: z.array(z.string()),
  created_at: z.number().int().nonnegative(),
  tokens_saved: z.number().int().nonnegative(),
  tokens_spent: z.number().int().nonnegative(),
  superseded_by: z.string().nullable(),
  embedding: z.instanceof(Buffer).nullable(),
  deleted_at: z.number().int().nullable(),
  scope: ObservationScope.default('project'),
  last_confirmed_at: z.number().int().nullable(),
  git_branch: z.string().nullable().default(null),
  git_commit: z.string().nullable().default(null),
  git_before_first_commit: z.boolean().default(false),
});
export type Observation = z.infer<typeof ObservationSchema>;

export const ObservationInputSchema = z.object({
  id: z.string().min(1).optional(),
  project_id: z.string().min(1),
  session_id: z.string().min(1),
  kind: ObservationKind,
  title: z.string().min(1).max(80),
  body: z.string(),
  files: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  created_at: z.number().int().nonnegative().optional(),
  tokens_saved: z.number().int().nonnegative().default(0),
  tokens_spent: z.number().int().nonnegative().default(0),
  scope: ObservationScope.default('project'),
  git_branch: z.string().nullable().optional(),
  git_commit: z.string().nullable().optional(),
  git_before_first_commit: z.boolean().optional(),
});
export type ObservationInput = z.input<typeof ObservationInputSchema>;

export const ObservationUpdateSchema = z.object({
  title: z.string().min(1).max(80).optional(),
  body: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
  files: z.array(z.string()).optional(),
});
export type ObservationUpdate = z.infer<typeof ObservationUpdateSchema>;

export const CacheEntrySchema = z.object({
  id: z.string(),
  prompt_hash: z.string(),
  prompt_text: z.string(),
  prompt_embedding: z.instanceof(Buffer).nullable(),
  response: z.string(),
  model: z.string(),
  context_fingerprint: z.string(),
  fingerprint_version: z.number().int().nonnegative(),
  created_at: z.number().int(),
  last_hit_at: z.number().int(),
  hit_count: z.number().int().nonnegative(),
  false_hit_count: z.number().int().nonnegative(),
  invalidated: z.boolean(),
  files_touched: z.array(z.string()).default([]),
});
export type CacheEntry = z.infer<typeof CacheEntrySchema>;

export const CacheEntryInputSchema = z.object({
  prompt_hash: z.string(),
  prompt_text: z.string(),
  response: z.string(),
  model: z.string(),
  context_fingerprint: z.string(),
  files_touched: z.array(z.string()).default([]),
});
export type CacheEntryInput = z.input<typeof CacheEntryInputSchema>;

export const FileFingerprintSchema = z.object({
  path: z.string(),
  project_id: z.string(),
  content_hash: z.string(),
  mtime: z.number().int(),
  tokens: z.number().int(),
  summary: z.string().nullable(),
  summary_hash: z.string().nullable(),
});
export type FileFingerprint = z.infer<typeof FileFingerprintSchema>;

export const ExtractedObservationSchema = z.object({
  kind: ObservationKind,
  title: z.string().min(1).max(80),
  body: z.string().min(1),
  files: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  // A quote from the transcript backing the main claim. Checked, not stored.
  evidence: z.string().optional(),
});
export type ExtractedObservation = z.infer<typeof ExtractedObservationSchema>;

export const ExtractorResponseSchema = z.object({
  observations: z.array(ExtractedObservationSchema),
});
export type ExtractorResponse = z.infer<typeof ExtractorResponseSchema>;

export const RetrievalStrategy = z.enum(['index', 'bm25', 'embeddings', 'hybrid']);
export type RetrievalStrategy = z.infer<typeof RetrievalStrategy>;

export const ConfigSchema = z.object({
  extraction: z
    .object({
      model: z.string().default('claude-haiku-4-5-20251001'),
      // auto: Anthropic API (key or token) → claude CLI → codex CLI.
      backend: z.enum(['auto', 'anthropic', 'claude-cli', 'codex-cli']).default('auto'),
      // Model for the codex-cli backend. Unset uses Codex's configured default.
      codex_model: z.string().optional(),
      trigger: z.array(z.string()).default(['SessionEnd', 'PreCompact']),
      max_observations_per_session: z.number().int().positive().default(10),
      max_retries: z.number().int().nonnegative().default(1),
      // Skip the extraction call when the not-yet-extracted part of a session is
      // smaller than this. The turns are kept and sent with the next extraction.
      min_new_tokens: z.number().int().nonnegative().default(500),
    })
    .prefault({}),
  cache: z
    .object({
      enabled: z.boolean().default(true),
      fuzzy_match: z.boolean().default(true),
      fuzzy_threshold: z.number().min(0).max(1).default(0.92),
      max_entries: z.number().int().positive().default(10_000),
      ttl_days: z.number().int().positive().default(90),
    })
    .prefault({}),
  retrieval: z
    .object({
      strategy: RetrievalStrategy.default('bm25'),
      k: z.number().int().positive().default(8),
      rerank_model: z.string().default('claude-haiku-4-5-20251001'),
      bm25: z.object({ enabled: z.boolean().default(true) }).prefault({}),
      embeddings: z
        .object({
          enabled: z.boolean().default(false),
          model: z.string().default('Xenova/bge-small-en-v1.5'),
        })
        .prefault({}),
      index: z
        .object({
          enabled: z.boolean().default(false),
          model: z.string().default('claude-haiku-4-5-20251001'),
        })
        .prefault({}),
    })
    .prefault({}),
  file_gating: z
    .object({
      // Opt-in: summaries cost extraction tokens and only pay off when the
      // PreToolUse hook is installed (`somtum init --file-gating` sets this).
      enabled: z.boolean().default(false),
      min_file_size_tokens: z.number().int().positive().default(300),
      exclude_globs: z.array(z.string()).default(['**/*.env', '**/secrets/**']),
    })
    .prefault({}),
  privacy: z
    .object({
      telemetry: z.boolean().default(false),
      redact_patterns: z.array(z.string()).default([
        'api[_-]?key\\s*[:=]\\s*["\']?[A-Za-z0-9_\\-]{8,}["\']?',
        'bearer\\s+[A-Za-z0-9_\\-.]+',
        'sk-[A-Za-z0-9_\\-]{20,}',
        'xox[baprs]-[A-Za-z0-9-]{10,}',
        'AKIA[0-9A-Z]{16}',
        'gh[pousr]_[A-Za-z0-9]{30,}',
        'github_pat_[A-Za-z0-9_]{20,}',
        'npm_[A-Za-z0-9]{36}',
        'AIza[A-Za-z0-9_\\-]{35}',
        'eyJ[A-Za-z0-9_\\-]{10,}\\.eyJ[A-Za-z0-9_\\-]{5,}\\.[A-Za-z0-9_\\-]{5,}',
        '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)',
        // The password in scheme://user:password@host.
        '(?<=://[^\\s:/@]{0,64}:)[^\\s/@]+(?=@)',
        // Needs a digit, so prose like "password: required" is left alone.
        '(?<=(?:password|passwd|pwd|secret|(?:access|auth)[_-]?token)["\']?\\s{0,3}[:=]\\s{0,3}["\']?)(?=[^\\s"\',;]*\\d)[^\\s"\',;]{8,}',
      ]),
    })
    .prefault({}),
  sync: z
    .object({
      enabled: z.boolean().default(false),
      backend: z.string().default('ssh'),
      remote: z.string().nullable().default(null),
    })
    .prefault({}),
  injection: z
    .object({
      enabled: z.boolean().default(true),
      k: z.number().int().positive().default(3),
      max_chars: z.number().int().positive().default(1500),
      // Minimum BM25 relevance score to inject a memory (0 = inject all results).
      min_relevance_score: z.number().min(0).default(0),
      // Distinct prompt words a memory must contain to be injected, once the
      // prompt has at least 3 content words (shorter prompts need 1).
      min_matched_terms: z.number().int().positive().default(2),
      // Prepend a one-line token budget summary to every injection.
      show_budget: z.boolean().default(true),
    })
    .prefault({}),
  diagnostics: z
    .object({
      // Set false to suppress the auto-doctor check after a zero-memory first session.
      first_session_check: z.boolean().default(true),
    })
    .prefault({}),
});
export type Config = z.infer<typeof ConfigSchema>;
export type ConfigInput = z.input<typeof ConfigSchema>;
