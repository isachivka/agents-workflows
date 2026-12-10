# Closing the zmx agents of runs that finished — plan

Spec: [2026-12-10-zmx-close-done-design.md](../specs/2026-12-10-zmx-close-done-design.md). One commit per
task; `npm test` and `npm run typecheck` green after each. All tests use the fake zmx (`test/zmx.test.ts`
style) and temp databases.

1. **zmx identity and `close`** — src/zmx.ts: `spawn` sets label `flows_spawn=<token>` (token passed in);
   `tokenOf(session)` via `zmx get`; `close(session)` runs `zmx kill <name>` in flows' ZMX_DIR. The daemon makes
   the token and puts it in the spawn's `role.bind`. Tests: the fake records `set … flows_spawn=…` and exactly
   `kill flows-p-1-dev-1`.
2. **Store** — src/store.ts: outbox column `from_event` (migration, null for old rows), `lastEventId()`,
   `turnAfter(session, fromEvent, endEvent)` (an `active` claude.status after `fromEvent`, then `completed`/`idle`
   after it and after `endEvent`); table `zmx_close (session, run, token, end_event, state, attempts, at)`; `addZmxClose`
   (INSERT OR IGNORE), `openZmxCloses()` (pending + closing), `markZmxClose`, `dropZmxClose`, and
   `lastBindOf(session)` (the newest `role.bind` event for a session, any run). Test: open an
   old database → table created; insert twice → one row.
3. **Record at the end** — src/daemon.ts `commit`: when a run becomes `done`, for each zmx session in its
   roles whose newest `role.bind` anywhere is this run's spawn with a token, `addZmxClose(session, run, token)`. A bind of the session (reopen,
   another run) drops its row. Tests: spawned → row; bound by hand / lent to a nested run → none; stopped → none.
4. **Boundary at delivery** — doFlush/spawnFor: `from_event = lastEventId()` written to the row before `type`/spawn.
   Test: a fake terminal that emits `active`+`completed` during `type` → both after the row's `from_event`.
5. **Close when ready** — tick: `pending` rows: no open run holds the session, its newest bind is still
   the spawn, no unsent outbox row of the run for that role, not `active`/`blocked` now, `turnAfter(…)`
   confirmed for the last sent row (none or no `from_event` → wait forever), then `quietMs` (60 s, small in tests); then token check via
   `tokenOf` (mismatch/missing → `skipped`), mark `closing`, `close`, mark `closed`. `closing` rows (a crash
   between): gone → closed; same token → kill again; otherwise skipped. Failures → attempts, third → failed + log.
   Tests: each case in the spec's Testing list.
6. **Kept sessions visible** — `Flowd.sessions()` lists flows' zmx sessions whenever zmx is configured; run
   page Agents shows the attach command for a zmx role (and Terminal where agterm is). Test: a stopped run's
   session in `/api/sessions`.
7. **Docs** — docs/processes.md (zmx section: flowd closes done runs' agents; the `zmx kill` last step
   is no longer needed but harmless), docs/troubleshooting.md (kept sessions, how to look and close),
   docs/http-api.md (`/api/sessions` lists zmx always), docs/architecture.md (table);
   delete docs/backlog/zmx-sessions-outlive-runs.md.

Not in this change: closing anything on another host; each flowd picks the change up with its own deploy.
