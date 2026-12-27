---
'somtum': patch
---

Fixes for secrets stored unredacted, captures that failed silently, and long sessions losing their beginning.

- **Redaction.** `somtum import`, `somtum sync pull`, `somtum edit`, the prompt cache and file summaries now apply `privacy.redact_patterns`; they stored text as it was. The defaults also cover GitHub, npm and Google tokens, JWTs, private keys, passwords in connection strings, and `password=`-style values. Data stored before this release is not rewritten. A custom `redact_patterns` replaces the defaults, so add the new ones to it.
- **Failed captures are visible.** Your agent shows a one-time notice when a session couldn't be saved, and `somtum doctor` reports the error. `doctor` also fails when the `claude` CLI is signed out instead of only checking that it exists. A CLI that exits early no longer crashes the hook. Unusable model output counts as a failure rather than `ok` with 0 memories. Retry with `somtum backfill`.
- **Long sessions keep their beginning.** Sessions over 60k tokens used to be cut to their most recent part. The agent's system boilerplate is now dropped, tool output is shortened first, then the longest messages. The token limit is unchanged.
- **Memories that try to instruct the agent** ("ignore previous instructions…") are no longer injected. MCP `recall` and `get` mark them with a warning, and `somtum doctor` lists them. This catches crude attempts, not every one.
