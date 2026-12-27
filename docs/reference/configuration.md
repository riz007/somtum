# Configuration

Global config lives at `~/.somtum/config.json`. Per-project config at `.somtum/config.json` overrides it (deep merge).

## Common settings

```bash
# Enable semantic (embedding-based) search — downloads a 30 MB model once
npm install -g @xenova/transformers   # optional dependency, needed once
somtum config set retrieval.embeddings.enabled true
somtum reindex

# Switch to hybrid retrieval (BM25 + embeddings, fused) for best recall
somtum config set retrieval.strategy hybrid

# Use LLM-based retrieval (no embeddings required, costs one Haiku call per query)
somtum config set retrieval.index.enabled true
somtum config set retrieval.strategy index

# File gating is off by default. `somtum init --file-gating` turns it on and installs its hook.
# It answers the first whole-file Read of a summarized file with the summary instead.
somtum config set file_gating.enabled true

# Skip extraction when a session has fewer new tokens than this (default: 500)
somtum config set extraction.min_new_tokens 1500

# Limit observations extracted per session (default: 10)
somtum config set extraction.max_observations_per_session 5

# Pin the extraction backend (default: auto) and the model codex exec uses
somtum config set extraction.backend codex-cli
somtum config set extraction.codex_model <model>

# Control automatic memory injection on every prompt (default: on)
somtum config set injection.enabled false     # turn off auto-inject
somtum config set injection.k 5              # inject more memories (default: 3)
somtum config set injection.max_chars 3000   # raise injection size cap (default: 1500)
```

## Full config reference

```jsonc
{
  "extraction": {
    "model": "claude-haiku-4-5-20251001",   // used by the anthropic and claude-cli backends
    "backend": "auto",                       // auto | anthropic | claude-cli | codex-cli
    // "codex_model": "<model>",             // codex-cli only; unset uses Codex's default
    "trigger": ["SessionEnd", "PreCompact"],
    "max_observations_per_session": 10,
    "min_new_tokens": 500                    // no extraction call below this many new tokens
  },
  "cache": {
    "enabled": true,
    "fuzzy_match": true,
    "fuzzy_threshold": 0.92,   // raise to 0.95 once you have false-hit signal
    "max_entries": 10000,
    "ttl_days": 90
  },
  "retrieval": {
    "strategy": "bm25",          // bm25 | embeddings | index | hybrid
    "k": 8,
    "rerank_model": "claude-haiku-4-5-20251001",
    "bm25": { "enabled": true },
    "embeddings": {
      "enabled": false,          // needs `npm install -g @xenova/transformers` first
      "model": "Xenova/bge-small-en-v1.5"
    },
    "index": {
      "enabled": false,          // set true to use Haiku as the retriever
      "model": "claude-haiku-4-5-20251001"
    }
  },
  // Auto-inject: BM25-retrieved memories prepended to every UserPromptSubmit.
  // Uses the hot path (< 2 ms at 1k memories). Disable if you prefer pull-only.
  "injection": {
    "enabled": true,
    "k": 3,                   // max memories injected per prompt
    "max_chars": 1500,        // hard cap on injected text
    "min_relevance_score": 0, // raise (e.g. 1.0) to only inject high-scoring matches
    "min_matched_terms": 2,      // a memory must share this many prompt words (prompts of 3+ words)
    "show_budget": true       // prepend "[somtum] injected N/M memories (~X tokens)" line
  },
  "file_gating": {
    "enabled": false,         // opt-in: first whole-file Read per session gets the summary instead
    "min_file_size_tokens": 300,
    "exclude_globs": ["**/*.env", "**/secrets/**"]
  },
  "privacy": {
    "telemetry": false,
    "redact_patterns": [
      "api[_-]?key\\s*[:=]\\s*[\"']?[A-Za-z0-9_\\-]{8,}[\"']?",
      "bearer\\s+[A-Za-z0-9_\\-.]+",
      "sk-[A-Za-z0-9_\\-]{20,}",
      "xox[baprs]-[A-Za-z0-9-]{10,}",
      "AKIA[0-9A-Z]{16}"
      // ...and more: see the defaults in src/core/schema.ts. Setting this replaces the whole list.
    ]
  },
  "sync": {
    "enabled": false,
    "backend": "ssh",
    "remote": null    // e.g. "user@host:/home/user/.somtum/projects/<id>"
  }
}
```

## Retrieval strategy comparison

| Strategy | How it works | Best for | Cost |
| --- | --- | --- | --- |
| **`bm25`** | Keyword search (SQLite FTS5, no dependencies) | Exact terms, offline setups | Near-zero |
| **`embeddings`** | Semantic similarity, local 30 MB ONNX model | "What did we decide about auth?" | ~5 ms at 10k memories |
| **`index`** | Haiku picks relevant IDs from a compact catalog | Paraphrased or fuzzy queries | 1 Haiku API call |
| **`hybrid`** | BM25 + embeddings, merged by reciprocal rank fusion | General case (best recall) | BM25 + embeddings, no model call |

::: warning Hybrid requires embeddings
Setting `retrieval.strategy = "hybrid"` without enabling embeddings causes a silent fallback to BM25 while paying hybrid overhead. `somtum doctor` will surface this as `strategy=hybrid` / `embeddings: disabled`.

Always enable embeddings first when using hybrid:

```bash
npm install -g @xenova/transformers   # optional dependency, needed once
somtum config set retrieval.embeddings.enabled true
somtum reindex   # downloads ~30 MB ONNX model once
somtum config set retrieval.strategy hybrid
```

If you don't have an `ANTHROPIC_API_KEY` or prefer offline operation, use `bm25` instead.
:::
