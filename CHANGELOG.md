# somtum

## 3.2.2

### Patch Changes

- 065ad60: Fewer wrong memories, and sessions are saved when you close them.

  - **Memories must be backed by a quote.** The extraction model now quotes the session for each memory, and Somtum drops a memory whose quote isn't there. It is also told where text was cut, not to guess, and not to record its own suggestions as your decisions. Memories can still be wrong; check them with `somtum list`.
  - **Long sessions keep every message.** Tool calls and output are shortened before any message is. 3.2.1 cut messages to a few hundred characters, which made the model fill in the gaps.
  - **Capture on session end.** Agents cancel a session-end hook after a second or two, so captures that needed longer were lost without an error. They now run in the background. Recover missed sessions with `somtum backfill`.
  - **Edits reach the files.** `somtum edit` and the MCP `update` tool now rewrite the memory's markdown file and `index.md`.

## 3.2.1

### Patch Changes

- 2669e01: Fixes for secrets stored unredacted, captures that failed silently, and long sessions losing their beginning.
  - **Redaction.** `somtum import`, `somtum sync pull`, `somtum edit`, the prompt cache and file summaries now apply `privacy.redact_patterns`; they stored text as it was. The defaults also cover GitHub, npm and Google tokens, JWTs, private keys, passwords in connection strings, and `password=`-style values. Data stored before this release is not rewritten. A custom `redact_patterns` replaces the defaults, so add the new ones to it.
  - **Failed captures are visible.** Your agent shows a one-time notice when a session couldn't be saved, and `somtum doctor` reports the error. `doctor` also fails when the `claude` CLI is signed out instead of only checking that it exists. A CLI that exits early no longer crashes the hook. Unusable model output counts as a failure rather than `ok` with 0 memories. Retry with `somtum backfill`.
  - **Long sessions keep their beginning.** Sessions over 60k tokens used to be cut to their most recent part. The agent's system boilerplate is now dropped, tool output is shortened first, then the longest messages. The token limit is unchanged.
  - **Memories that try to instruct the agent** ("ignore previous instructions…") are no longer injected. MCP `recall` and `get` mark them with a warning, and `somtum doctor` lists them. This catches crude attempts, not every one.

## 3.2.0

### Minor Changes

- f6a49fa: Branch-aware memory, `somtum backfill`, and a lighter, audit-clean install.
  - **Branch-aware memory.** Each memory records the git branch and commit it was captured on. Recall leaves out memories from another branch that still exists and isn't merged into the current one, so parallel branches that decide differently don't feed each other contradictions. Memories from the current branch, the default branch, merged branches and deleted branches (including squash-merged pull requests) stay visible, as do memories captured before 3.2. A session captured before its branch's first commit stays with that branch until the branch is deleted. When two visible memories cover the same decision, only the newer is injected, and injected memories now show their age and, if from another branch, its name. A branch can only supersede its own memories, and supersession compares dates rather than insertion order.
  - **`somtum backfill`** extracts memories from the most recent past Claude Code and Codex sessions of a project, so a new install doesn't start empty. It shows each session's token cost first, asks before sending, skips sessions already extracted, processes oldest first and keeps each session's date and branch. `--dry-run`, `--limit`, `--agent`, `--yes`.
  - **`somtum forget --branch <name>`** drops an abandoned branch's memories.
  - **`@xenova/transformers` is now an optional dependency.** Installs are about 250 MB smaller and `npm audit` reports no vulnerabilities (3.1.1 had 7 high). Semantic search needs `npm install -g @xenova/transformers`; `somtum doctor` flags it when embeddings are enabled without it.
  - **Embeddings and hybrid search now work** from `somtum search`, the dashboard and MCP `recall`. They previously failed with "No embedder configured" everywhere except the hooks. When unavailable they fall back to BM25, and `somtum search` says so.
  - Upgraded to zod 4.
  - The MCP server reports the package version instead of a hardcoded `1.4.0`.
  - `somtum import` fills in a missing `project_id` and `session_id`, and reports an invalid record as one line naming the record and field.
  - The prompt header and `somtum stats` now count injected tokens the same way.
  - The extraction transcript cap is measured in tokens rather than estimated from characters, so dense transcripts no longer exceed 60k tokens.

## 3.1.1

### Patch Changes

- b04158f: Inject fewer, better memories, and extract fewer, better ones. Tested on a real session with a real model.
  - **Recall precision.** For prompts of three or more content words, a memory must share at least two of them to be injected (`injection.min_matched_terms`, default 2). One shared word, like the project's main noun, is no longer enough. When nothing qualifies, nothing is injected rather than the weakest match.
  - **Word forms match.** Search and the injection check strip common endings and allow prefix matches on longer words, so "installed" finds "install" and "tailwind" finds "tailwindcss".
  - **Extraction keeps what the code can't say.** The extractor no longer records descriptions of how code is structured (the agent can read the code). It now keeps decisions, constraints from outside the code, user preferences, root causes and commands, merges duplicates, and returns fewer observations rather than padding. On the same real session: 10 memories with about half narrating code, became 8 that were all rules or decisions, including two it had previously missed.
  - `somtum stats` says "1 call" instead of "1 calls".
  - Running any `somtum` command (even `--version`) in a directory no longer leaves an empty folder under `~/.somtum/projects`.

## 3.1.0

### Minor Changes

- 5030be7: Meter every token Somtum spends, and stop spending where it can't pay off.
  - **Incremental extraction.** A per-session cursor sends only turns not yet extracted, so a session that compacts and then ends is extracted once, not twice. Deltas under `extraction.min_new_tokens` (default 500) make no model call and are carried to the next extraction. On three real sessions that compacted once, extraction used 35–47% fewer tokens.
  - **Token ledger.** Extraction, file summaries, injected context and file gating are recorded where they happen. `somtum stats` leads with these metered numbers (`--since 7d` for a window); the JSON adds a `ledger` object and keeps every existing field. The heuristic breakeven ratio is gone from the human output and from `somtum doctor`, which now reports metered overhead instead.
  - **File gating redesigned, now opt-in.** The first whole-file `Read` of an unchanged, summarized file in a session is answered with the summary _instead_ of the file. A second `Read` goes through. Previously the summary was added on top of the full read, so gating could only cost tokens. It is off by default: 3.0 generated file summaries at every session end even where the gating hook wasn't installed. `somtum init --file-gating` turns it on; `doctor` flags an installed hook that config has switched off, and warns when gating's metered net goes negative.
  - **`somtum init` installs recall by default** (matching Codex) and creates the project database, so `somtum doctor` passes straight after init. `--no-cache` gives capture only.
  - **Fewer irrelevant injections.** Common words are ignored when matching memories to a prompt.
  - **Cached answers are labeled with their age** and framed as something to verify. The docs no longer claim a cache hit skips the model.
  - New docs page, "What Somtum Costs", and a rewritten README and docs home page.

## 3.0.0

### Major Changes

- c7d30ed: Somtum is now memory for coding agents, not only Claude Code.

  **New**
  - Codex support: `somtum init --agent codex` installs hooks in `.codex/hooks.json` and the MCP server in `.codex/config.toml`. Claude Code and Codex share one memory per project.
  - Selectable extraction backend, `extraction.backend`: `auto` (default), `anthropic`, `claude-cli` or `codex-cli`. Anthropic-compatible providers such as GLM work through `ANTHROPIC_AUTH_TOKEN` + `ANTHROPIC_BASE_URL`.
  - `somtum doctor` checks the extraction backend and hooks for either agent.

  **Fixes**
  - Sessions that ended mid-task were sometimes continued by the extraction model instead of analyzed, and saved as 0 memories with `ok` in the log.
  - The `claude` CLI extraction path sent ~37k tokens of Claude Code's own system prompt, tools and CLAUDE.md with every call.
  - Tool-call arguments (whole files in edits) were sent to the extractor untrimmed, crowding out the conversation.
  - File summaries could push the session-end hook past its 90 s limit, so `index.md` and the warm-start file were not written.

  **Breaking**
  - `somtum doctor`: the `api_key` check is renamed `extraction_backend`. Update scripts that read `doctor --json`.
  - Extraction output differs from v2 for the same transcript (new prompt; the per-session cap is passed to the model).
  - `hook.log`: `ANTHROPIC_API_KEY not set — using claude CLI fallback` is replaced by `extraction backend: <name>`.

  Stored memories, config and database need no migration. See https://riz007.github.io/somtum/guide/upgrading-v3

## 2.3.0

### Minor Changes

- 4b4dfd5: Fix transcript parsing against real Claude Code JSONL and tighten hook hygiene.
  - **Transcript parsing (major fix):** Claude Code delivers tool results as user-role messages. Somtum previously treated them as real user prompts, which (a) truncated every cached response at the first tool call, (b) polluted the prompt cache with garbage `[tool_result …]` entries, and (c) fed tool output to the extractor as user speech. Tool-result messages are now classified as `tool` turns, `isMeta`/`isSidechain` lines are skipped, oversized tool results are truncated, and synthetic prompts (slash-command wrappers, interruption markers) are never used as cache keys.
  - **Session-scoped injection dedup:** memories already injected earlier in the same session are no longer re-injected on every prompt (injected context persists in the session's context window). State resets on a new session or after compaction.
  - **Cache retention enforced:** `cache.ttl_days` and `cache.max_entries` were config-only; the cache now prunes invalidated, expired, and least-recently-hit overflow entries at session end.
  - **Migration race fixed:** two processes opening the same fresh DB concurrently could crash with `UNIQUE constraint failed: schema_migrations.version`; migrations now re-check under the write lock.
  - **CLI fallback cost fix:** the `claude -p` extraction fallback now passes `--model`, so extraction runs on the configured Haiku model instead of the user's default (often Opus).
  - **SOMTUM_HOME respected everywhere:** session state, warm-start files, `hook.log`, and the first-session flag previously hardcoded `~/.somtum`; they now honor `SOMTUM_HOME` (the first-session flag was written to a different path than it was read from when `SOMTUM_HOME` was set). Tests are also isolated from the developer's real `~/.somtum`.

## 2.2.0

### Minor Changes

- Improve onboarding diagnostics and silent-failure detection (v2.2.0)

  **FIX-01 — Backend warning on `somtum init`**
  If neither `claude` CLI nor `ANTHROPIC_API_KEY` is available when `somtum init` runs, a prominent warning is now printed to stderr with exact fix commands. Previously the tool completed silently and users discovered the problem only after a zero-memory session.

  **FIX-02 — Shell profile detection on `somtum init`**
  If `ANTHROPIC_API_KEY` is set in the current terminal but not in `~/.zshrc`, `~/.bashrc`, or `~/.profile`, a targeted notice is printed explaining that the SessionEnd hook subprocess will not inherit the key.

  **FIX-03 — `somtum doctor` moved to Step 2 of Getting Started**
  Doctor now appears immediately after `somtum init` in the docs, before the first session. The surrounding copy explicitly tells users not to proceed until all checks pass.

  **FIX-04 — Two-path setup callout at the top of Getting Started**
  A "Before you begin" section now appears as the first content block on the Getting Started page, explaining both the Claude Code subscription path (no API key needed) and the direct API key path with equal weight.

  **FIX-05 — Auto-diagnostic after first zero-memory session**
  After the first session completes with zero memories, the next `somtum` command automatically surfaces the key doctor checks (`api_key`, `hooks_installed`) so users can self-heal without visiting the docs. Runs at most once per project. Opt out with `somtum config set diagnostics.first_session_check false`.

  **FIX-06 — Inline fix commands in `somtum doctor`**
  Every failing check now shows indented, copy-pasteable fix commands directly in the output. Affects `db_file`, `api_key`, `hooks_installed`, `breakeven_ratio`, and `stale_memories`.

  **FIX-07 — Wrong directory warning on `somtum init`**
  If no project root indicators (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `.git`) are found in the current directory, a soft warning is printed with the current path. On interactive terminals, init waits for Enter before continuing. Skip with `--yes` or `--force`.

  **FIX-10 — README quickstart improvement**
  Added a "Before you begin — pick your setup" block at the top of the README Quickstart section. Mirrors the Getting Started two-path callout so users who skip the docs still see the backend requirements before hitting a silent failure. Doctor also promoted to Step 3 in the README sequence.

  **New config key**: `diagnostics.first_session_check` (boolean, default `true`)
  **New CLI flag**: `somtum init --yes` — skip interactive prompts for scripted installs

## 2.1.0

### Minor Changes

- 3d1f0fa: **Breaking defaults — check before upgrading.**

  Several defaults changed in ways that affect existing installations silently. If you upgrade without reading this, your injection window will shrink and file-gating will turn on.

  ### What changed

  | Setting                            | Old default | New default | Impact                                                                          |
  | ---------------------------------- | ----------- | ----------- | ------------------------------------------------------------------------------- |
  | `file_gating.enabled`              | `false`     | `true`      | File reads are now intercepted and replaced with cached summaries by default    |
  | `file_gating.min_file_size_tokens` | `500`       | `300`       | More files are gated (smaller threshold)                                        |
  | `injection.k`                      | `5`         | `3`         | Fewer memories injected per prompt                                              |
  | `injection.max_chars`              | `3000`      | `1500`      | Smaller injection window                                                        |
  | `retrieval.strategy`               | `hybrid`    | `bm25`      | Hybrid required embeddings that are off by default — bm25 is the honest default |

  ### New features (non-breaking)
  - **`injection.show_budget`** (default: `true`) — Prepends a `[somtum] injected N/M memories (~X tokens)` line to every prompt so you can see exactly what is being injected.
  - **`injection.min_relevance_score`** (default: `0`) — Raise to a positive value (e.g. `1.0`) to filter out weakly-matched memories and reduce noise.
  - **Extractor retry is cheaper** — On schema-validation failure, retries now send only the bad output + error instead of the full transcript again. Halves the token cost of every failed extraction attempt.

  ### How to keep v1.x behaviour after upgrading

  Add these to `~/.somtum/config.json` (or `.somtum/config.json` in your project):

  ```json
  {
    "file_gating": { "enabled": false },
    "injection": { "k": 5, "max_chars": 3000 }
  }
  ```

  Run `somtum doctor` after upgrading to verify your config is valid.

## 1.5.1

### Patch Changes

- 598d461: Update GitHub Pages deployment workflow to build VitePress docs before deploying (`docs/.vitepress/dist/` is now the deploy artifact instead of raw `docs/`). Fix VitePress `base` to `/somtum/` for correct asset paths on GitHub Pages. Add docs link to README header.

## 1.5.0

### Minor Changes

- e2b0d42: Auto-inject memories on every prompt, `update` MCP tool, warm-start after PreCompact, false-hit detection, workspace observation scope, `suggest-claude-md` CLI command, and stale memory detection in `doctor`.
- 2122776: - **`somtum list`** — New command: lists stored memories for the current project with `--kind`, `--limit`, and `--json` filters. The fastest way to browse what Somtum has captured.
  - **`somtum reset`** — New command: permanently wipes the project DB and associated session/warm-start files. Prompts for confirmation; `--yes` skips it. Essential for debugging and starting fresh on a project.
  - **`somtum forget --all`** — New flag on the existing `forget` command: soft-deletes every active observation in the current project in one shot (recoverable via `export --include-deleted`).
  - **Embeddings timeout safety** — The fuzzy-match embedder path in `UserPromptSubmit` is now wrapped in a 2-second `Promise.race`. If the embedding model is slow to initialize (e.g. first download), it falls back to BM25 rather than hanging the hook.
  - **Config crash-resilience** — `loadConfig()` now catches malformed JSON and invalid config values, silently falling back to defaults instead of crashing the hook process. Run `somtum doctor` to surface config errors explicitly.
  - **`injection.max_chars` wired up** — The `injection.max_chars` config key (default `3000`) now actually controls the memory injection character cap. Previously the cap was hardcoded at `4000` regardless of the config.
  - **Warm-start race fix** — Warm-start files now use a `ws_<id>_<timestamp>.json` naming scheme so two Claude Code windows open on the same project no longer clobber each other's post-compaction context.
  - **Auth-error hint in hook log** — When `post_session` fails with a 401/403 or auth-related error, the hook now prints a specific hint (`check that ANTHROPIC_API_KEY is set and valid`) to stderr instead of a generic error message.

### Patch Changes

- Add multi-page VitePress documentation site under `docs/` covering getting started, how it works, CLI reference, configuration, MCP server, storage layout, dashboard, privacy & performance, troubleshooting, and contributing. Adds `docs:dev`, `docs:build`, and `docs:preview` scripts.

## 1.4.0

### Minor Changes

- **`somtum list`** — New command: lists stored memories for the current project with `--kind`, `--limit`, and `--json` filters. The fastest way to browse what Somtum has captured.

- **`somtum reset`** — New command: permanently wipes the project DB and associated session/warm-start files. Prompts for confirmation; `--yes` skips it. Essential for debugging and starting fresh on a project.

- **`somtum forget --all`** — New flag on the existing `forget` command: soft-deletes every active observation in the current project in one shot (recoverable via `export --include-deleted`).

- **Embeddings timeout safety** — The fuzzy-match embedder path in `UserPromptSubmit` is now wrapped in a 2-second `Promise.race`. If the embedding model is slow to initialize (e.g. first download), it falls back to BM25 rather than hanging the hook.

- **Config crash-resilience** — `loadConfig()` now catches malformed JSON and invalid config values, silently falling back to defaults instead of crashing the hook process. Run `somtum doctor` to surface config errors explicitly.

- **`injection.max_chars` wired up** — The `injection.max_chars` config key (default `3000`) now actually controls the memory injection character cap. Previously the cap was hardcoded at `4000` regardless of the config.

- **Warm-start race fix** — Warm-start files now use a `ws_<id>_<timestamp>.json` naming scheme so two Claude Code windows open on the same project no longer clobber each other's post-compaction context.

- **Auth-error hint in hook log** — When `post_session` fails with a 401/403 or auth-related error, the hook now prints a specific hint (`check that ANTHROPIC_API_KEY is set and valid`) to stderr instead of a generic error message.

## 1.3.0

### Minor Changes

- **Auto-inject memories on every prompt** — The `UserPromptSubmit` hook now runs a BM25 recall (top-k, < 2 ms) and injects relevant memories as `additionalContext` on every prompt, not just on cache hits. Memories surface automatically without requiring the agent to call `recall`. Configurable via `injection.enabled`, `injection.k`, `injection.max_chars`.

- **`update` MCP tool** — New tool to update an existing observation's `title`, `body`, `tags`, or `files` via MCP. Redaction is applied before storage. Agents can now correct bad captures without leaving the session.

- **Warm-start after `PreCompact`** — When Claude Code compacts a conversation, the `PostCompact` hook now writes a warm-start file (`~/.somtum/warmstart/ws_<id>.json`) containing the top-8 BM25 memories. The next `UserPromptSubmit` reads and consumes it (30-minute TTL), restoring context into the fresh conversation automatically.

- **False-hit detection** — Two mechanisms for populating `false_hit_count` on cache entries: (a) automatic — if the next prompt after a cache hit is a near-re-ask (≤ 5 min, > 60% word overlap) but a cache miss, the prior hit is flagged; (b) explicit — new `report_false_hit(cache_entry_id)` MCP tool for agent-driven feedback. Data feeds future fuzzy-threshold tuning.

- **Workspace / cross-project observation scope** — New `scope: 'project' | 'workspace' | 'global'` field on all observations (migration 004). The `remember` MCP tool accepts `scope`; `recall` and `get` return it. Workspace-scoped observations represent cross-project knowledge (team conventions, tool preferences).

- **`somtum suggest-claude-md`** — New CLI command: groups observations by kind, previews proposed CLAUDE.md additions, and asks for interactive confirmation before writing. Supports `--dry-run`, `--yes`, `--limit`. Off by default — must be explicitly invoked.

- **Stale memory detection in `somtum doctor`** — Adds a `stale_memories` check: warns when observations are older than 90 days with no confirmed retrievals (`last_confirmed_at IS NULL`). New `last_confirmed_at` column (migration 004) is bumped by `recall` and `get` on every hit. New `countStale()` and `listStale()` methods on `MemoryStore`.

## 1.2.0

### Minor Changes

- 131cefb: - Add `somtum serve` dashboard, fix hook timeout bug, migrate to h3 v2
  - New `somtum serve` command opens an interactive dashboard (memory browser, knowledge graph, analytics panel, full-text search with strategy selector)
  - Fix "agent appears stuck" bug: cap `post_session` hook at 90 s with a hard `Promise.race` timeout; set Anthropic SDK per-call timeout to 25 s (was 600 s default); run file summaries 3-at-a-time instead of serially
  - Migrate server internals from h3 v1 deprecated API (`createApp`/`createRouter`/`eventHandler`/`fromNodeMiddleware`) to h3 v2 (`new H3()`, `defineEventHandler`, `fromNodeHandler`, `toNodeHandler`) — eliminates all deprecation warnings
  - Add four new REST endpoints: `GET /api/stats/full` (kind breakdown, cache stats, retrieval usage, top files), `GET /api/search` (strategy-aware retrieval), `DELETE /api/memories/:id` (soft-delete), graph capped at 200 nodes / 500 edges to prevent browser hangs

## 1.1.0

### Minor Changes

- Add `somtum serve` dashboard, fix hook timeout bug, migrate to h3 v2
  - New `somtum serve` command opens an interactive dashboard (memory browser, knowledge graph, analytics panel, full-text search with strategy selector)
  - Fix "agent appears stuck" bug: cap `post_session` hook at 90 s with a hard `Promise.race` timeout; set Anthropic SDK per-call timeout to 25 s (was 600 s default); run file summaries 3-at-a-time instead of serially
  - Migrate server internals from h3 v1 deprecated API (`createApp`/`createRouter`/`eventHandler`/`fromNodeMiddleware`) to h3 v2 (`new H3()`, `defineEventHandler`, `fromNodeHandler`, `toNodeHandler`) — eliminates all deprecation warnings
  - Add four new REST endpoints: `GET /api/stats/full` (kind breakdown, cache stats, retrieval usage, top files), `GET /api/search` (strategy-aware retrieval), `DELETE /api/memories/:id` (soft-delete), graph capped at 200 nodes / 500 edges to prevent browser hangs

## 1.0.0

### Major Changes

- Robust multi-device sync, automated re-indexing, enhanced diagnostics, and official v1.0.0 branding.

  This release marks the transition of Somtum from an experimental tool to a production-ready, community-driven memory layer for Claude Code.
  - **License Migration:** Officially moved to the **MIT License** to encourage open-source contributions and ecosystem integration.
  - **Robust Sync:** Implemented hostname-aware syncing to prevent data loss across multiple devices.
  - **Auto-indexing:** New memories are now automatically embedded for semantic search immediately after capture.
  - **Vibrant Branding:** Introduced a Thai-style colored ASCII CLI logo and a completely redesigned, flavorful landing page.
  - **Doctor Fixes:** Corrected migration checks and added comprehensive system health diagnostics.
  - **Testing:** Significant increase in CLI test coverage to ensure long-term stability.

## 0.1.3

### Patch Changes

- 3b7dfbd: added keywords
- cf6d5a1: Add github pages and contributing guideline

## 0.1.2

### Patch Changes

- 01bd442: Initial release test.

## 0.1.1

### Patch Changes

- 9d07005: Project structure with updated README.md
