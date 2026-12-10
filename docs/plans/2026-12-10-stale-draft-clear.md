# Plan: clear a stale draft with Ctrl+U

Spec: [2026-12-10-stale-draft-clear-design.md](../specs/2026-12-10-stale-draft-clear-design.md).

1. **Reading** — `src/input.ts`: `readDraftBox` (the reading plus the caret and `atEnd`), `shrankFromEnd`.
   `src/zmx.ts`: `screenVia` shared by `inputVia` and `draftBoxVia`; `agtermPaneDraft`; zmx terminal
   `inputBox`. `src/agterm.ts`: `Terminal.inputBox?`, agterm's `inputBox` (null for an overlay or a turn).
   Tests: `test/input.test.ts`, `test/zmx.test.ts`, `test/agterm.test.ts`. `npm test`, `npm run typecheck`.
2. **Clock and clearing** — `src/daemon.ts`: options `draftClearMs` (600 000) and `draftKeyMs` (400),
  `drafts` map of hashes, `doFlush` → `flushRows` with the set of held sessions, `handOver`.
  `src/main.ts`: `FLOWS_DRAFT_CLEAR_MS`. `test/daemon-helpers.ts`: the fake's `boxes`, `inputBox` and its
  Ctrl+U; `draftKeyMs: 1`. Tests in `test/daemon.test.ts` fail without `handOver`'s call.
3. **Docs** — `docs/concepts.md`, `docs/troubleshooting.md`, `docs/cli.md` (the variable),
  `docs/architecture.md` (the interface).
4. **Live check** — an isolated zmx session with Claude Code and test text: the series on 1, 4 and
  multi-line drafts, the caret before the end left alone.
