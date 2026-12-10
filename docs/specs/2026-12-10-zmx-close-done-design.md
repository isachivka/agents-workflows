# Closing the zmx agents of runs that finished

## Problem

A run with `terminal: zmx` spawns its agents into headless zmx sessions. Nothing closes them when the
run ends: `Terminal.close` is not implemented for zmx, the end-of-run close (`endedSessions`, for
`hibernate:` processes) skips sessions with a `:` in their id, and `/api/sessions` asks zmx only while
an open run holds one of its sessions, so the UI stops showing them. On the home server two agents of
`done` runs were found alive 2 and 4 days after their runs ended, until a container restart killed
them. A process can end its own session (`zmx kill "${FLOW_SESSION#zmx:}"` in its last step), but a
run that ends any other way leaves it behind.

## Goals

- flowd closes a zmx session itself when, and only when, all of these hold:
  - **flowd made it for this run, and it is still that session.** At spawn flowd puts a random token in a
    zmx label of the session (`flows_spawn=<token>`, `zmx set`) and in the `role.bind` event
    (`by: "spawn"`, `token`). Names are already unique per spawn (`flows-<run>-<role>-<outbox id>`, the id
    is AUTOINCREMENT and never reused in one database), but the token is what is checked: before any kill
    `zmx get <name>` must return that token. A missing or different token (another flowd, a person, a
    session from before this change) → skip, never kill;
  - **nobody bound it since:** the run's own newest `role.bind` of the session is that spawn (a later bind
    by hand in the same run is not), no other run, open or ended, has the session in its roles (a hand-over
    that took leaves it there; a refused bind is stored as an event but changes no run, so it does not
    count), and no open run holds it. A session lent to a nested run has no spawn event in the nested
    run, so the nested run never closes it;
  - the run ended **`done`** (an `on_fail: end` counts: it is done);
  - **its last turn is over** (below).
- **When the last turn is over: a confirmed turn, not the age of a status.** A zmx session's turns come
  from Claude's hooks as `claude.status` events (`active` on a prompt or a tool, `completed` on Stop). The
  events table numbers them in the order flowd took them in.
  - **Boundary.** Just before flowd starts delivering a line to a session (`type`, or the prompt of a
    spawn), it records the newest event id in the outbox row (`from_event`). The boundary is set before
    delivery begins, not when the send is marked, so a fast turn that starts and ends while `type` is
    still returning is counted.
  - **Confirmed end.** For the run's last sent row to that role: a `claude.status` `active` for that session
    with id > its `from_event`, then a `completed` (or `idle`) for that session with id > that `active` and
    > the id of the event that ended the run. "active, then completed, both after the line began to go out"
    is the turn the line started, ended; a stale `idle` or a `completed` from an earlier turn is before the
    boundary and does not count.
  - **A run with no final line** (its last step's agent ran `flow done` and the run ended): the last sent row
    is that step's line, whose turn is the one that reported. Its `active` is after that line's boundary,
    and its `completed` must come after the run-ending event: the turn that reported done has ended.
  - Also required: no unsent outbox row of the run for that role, and the session not `active`/`blocked`
    now.
  - **No signal, no close.** Missing hooks, a lost Stop, or a line delivered before this change (no
    `from_event`) → the session stays and is listed. 60 s after the confirmed end is only an extra delay
    (`quietMs`), not a criterion.
- **Closing is not exactly once (it is an outside operation), but never hits another session.** Each
  record goes `pending` → `closing` (written, with the token, before the kill) → `closed`. A crash between
  the kill and the mark leaves `closing`: on the next tick, after a restart too, flowd looks again: the
  name gone → `closed`; the name present without the token → `skipped`, never killed; the same token →
  every check above is made again (owner, holders, the confirmed turn) and only then is it killed again,
  otherwise it goes back to `pending`. Closing passes run one at a time (ticks can overlap), none starts
  while flowd stops, and stopping waits for the one in flight so its result is recorded.
- A pending close is dropped only by a bind that took; a refused bind leaves it.
- `/api/sessions` gives the UI's fields only (`id, name, cwd, workspace, status, title, attach`); a zmx
  session's labels, the spawn token among them, stay inside flowd. A failed kill is
  retried on the next ticks, at most three times, then `failed` and logged.
- **Kept for a look:** sessions of runs that ended `stopped`, or that are `needs-human` or failing, are
  never closed by flowd. `/api/sessions` lists flows' zmx sessions whenever zmx is in use (not only
  while an open run holds one), so the run page shows them under Agents with their terminal: the
  Terminal button (an agterm attach where agterm runs) and the `zmx attach` command to copy (a host
  without agterm).
- **No retroactive closing:** only runs that end after this change get a `pending` record; sessions
  left behind before it stay until someone closes them.

## Non-goals

- agterm sessions: unchanged (they have their own close paths and the person sees their windows).
- Closing the agents of `stopped` or failed runs, or of a container restart's victims.
- A sweep of zmx sessions no run knows about.
- A button to close a kept session by hand (outside this card).

## Decisions

- Ownership comes from the events table (`role.bind`, `by: "spawn"`, run and session), which is
  persisted and indexed by run; nothing new to keep.
- `zmx kill` targets the exact session name from the id (`zmx:<name>` → `<name>`), in flows' own
  `ZMX_DIR`; never a prefix or a pattern.
- The list is a small store table `zmx_close (session PRIMARY KEY, run, token, state, attempts, at)` (states `pending`, `closing`, `closed`, `skipped`, `failed`);
  `INSERT OR IGNORE` makes a second end of the same run (reopen, then done again) not close twice;
  a reopened run that binds the session again removes its `pending` row.
- The zmx `close` is `Terminal.close` in src/zmx.ts, so other callers (respawn, hibernate) could use it
  later; this change calls it only from the done path.

## Testing (isolated, fake zmx)

- done run, spawned session, `active` then `completed` after the last line's boundary and after the run's end,
  then the extra delay → one kill; a second tick, a restart and a
  reopen-and-done do not kill again.
- a fast turn: `active` and `completed` recorded while `type` was still running, before the send was marked →
  confirmed (they are after the boundary), closed.
- negative: the session `idle` from long ago, no hook events after the last line (hooks missing) → never
  closed, however long it waits; a `completed` that is older than the boundary → not a confirmation.
- a run with no final line: `completed` after the run-ending event → closed; only before it → not.
- a crash after the kill, before the mark (`closing` left): the name gone → closed; the same token →
  killed again; the name back without the token (a new session under that name) → skipped, not killed.
- token missing or different on the live session → skipped.
- a later bind of the session by hand (this run's role rebound and the session bound elsewhere) → not closed.
- done run whose final `type` line is still unsent, or whose agent is `active`/`blocked` now → not yet.
- stopped run, failed (needs-human) run → never closed; listed by `/api/sessions` after the run ended.
- session bound by hand, a session lent to a nested run that ends `done` while the parent is open, a
  session another open run holds → not closed.
- a run that ended before the change (no `pending` row) → not closed.
- kill fails twice then succeeds → closed; fails three times → `failed`, logged, not retried.
