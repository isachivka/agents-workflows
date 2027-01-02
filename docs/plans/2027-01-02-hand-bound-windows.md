# A window bound by hand closes with its run — plan

Spec: [2027-01-02-hand-bound-windows-design.md](../specs/2027-01-02-hand-bound-windows-design.md). After each task `npm test` → all pass, `npm run typecheck` → exit 0.

## Task 1 — refused binds do not count, hand-bound windows close
Files: `src/daemon.ts`, `src/store.ts`, `test/restore.test.ts`, `docs/concepts.md`, `docs/processes.md`, `docs/troubleshooting.md`.
Failing tests:
- bound by hand in the process's workspace: closes after an end, a stop and a restart of flowd, not while its agent works;
- one half flowd's, the other bound by hand → closes;
- flowd's window, a bind of it to another run refused, its own run ends → closes.
Tests that hold the line (they pass before and after):
- another workspace; bound by mistake and replaced; a split half nobody bound; a process without the key → stay;
- a window known only by its name, then a bind of it to a second role: refused, still queued, or refused without the mark → stays.
Code: `Store.markRefused`; `lastBindIn` and `lastBinder` skip marked binds, `lastBindIn` also returns `role` and `processed`; `process()` marks a bind
by hand that got an error; `leftBehind` takes a hand-bound window by the spec's rule.
Run: `node --test --test-force-exit test/restore.test.ts test/daemon-stop.test.ts` → the failing ones fail, then all pass.

## Task 2 — a real look
Each condition of the rule broken in turn → a test fails. A dry run over a copy of the live database and the real window list → only
windows of ended runs are listed. Restart flowd → the log says it closed them.
