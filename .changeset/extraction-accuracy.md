---
'somtum': patch
---

Fewer wrong memories, and sessions are saved when you close them.

- **Memories must be backed by a quote.** The extraction model now quotes the session for each memory, and Somtum drops a memory whose quote isn't there. It is also told where text was cut, not to guess, and not to record its own suggestions as your decisions. Memories can still be wrong; check them with `somtum list`.
- **Long sessions keep every message.** Tool calls and output are shortened before any message is. 3.2.1 cut messages to a few hundred characters, which made the model fill in the gaps.
- **Capture on session end.** Agents cancel a session-end hook after a second or two, so captures that needed longer were lost without an error. They now run in the background. Recover missed sessions with `somtum backfill`.
- **Edits reach the files.** `somtum edit` and the MCP `update` tool now rewrite the memory's markdown file and `index.md`.
