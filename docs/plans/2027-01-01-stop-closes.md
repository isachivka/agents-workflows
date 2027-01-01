# Stop ends the run's agents — plan

Spec: [2027-01-01-stop-closes-design.md](../specs/2027-01-01-stop-closes-design.md).
Four tasks, test first, one commit each. After each: `npm test` → all pass, `npm run typecheck` → exit 0.

## Task 1 — ask on the page

Files: `ui/lib.js`, `ui/side.js`, `ui/app.js`, `ui/ask.js`, `ui/text.js`, `ui/style.css`, `test/ui-confirm.test.ts`.

Failing test first:
- no file of `ui/*.js` calls `confirm(`, `alert(` or `prompt(`;
- `asking(act)`: `ask("p#1")` sends nothing; `no()` then `yes()` sends nothing; `ask("p#1")`, `yes()`, `yes()` → one call, with `p#1`;
- `ask("p#1")`, then the target becomes `p#2`, then `yes()` → no call;
- a call that fails → its message reaches `onError`, and it can be asked again;
- both languages: `confirm.stop` names the exceptions and no longer says that terminals stay open.

Code: `asking(act, onError)`, the state without a DOM; `AskButton({target, label, question, yes, act, onError, cls})` over it, keyed by
`target`. Used for: stop (`Halt`, `Run`, `CurrentInner`), restart an agent (`Agents`, `Choices`), restart flowd, switch flows
off. `attempt` without `onError` no longer alerts: every caller passes one, and the switch banner gets an `Err`.

Command: `node --test --test-force-exit test/ui-confirm.test.ts test/ui-errors.test.ts` → the new cases fail, then all pass.

## Task 2 — stop interrupts and closes

Files: `src/daemon.ts`, `test/daemon-stop.test.ts` (new), `test/daemon.test.ts`, `test/daemon-nested.test.ts`.

Failing test first, on `FakeAgterm` (`press` and `close` in `calls`) with a small `pauseKeyDelayMs`:
- spawned, mid-turn → Esc, then `close S1` once; idle → `close` with no Esc;
- bound by hand, mid-turn → Esc, no close; idle → neither;
- bound by hand in a process with `hibernate`, stopped mid-turn, then `completed` and ticks → never closed;
- a parent that spawned S1 and lent it: stop the parent → one close; stop only the nested run → Esc, S1 stays, the parent
  needs the person as today;
- a split window: both halves the run's → one close; the right half another open run's → no close; the left half bound by hand → no close;
  `S1:right` in the tree with no role in any run → Esc to the left, no close;
- zmx: the token matches → killed; another token, or not listed → no Esc, no kill;
- the session is bound to another run between Esc and the close → not closed;
- the same run is reopened between Esc and the close (the close held back by the test) → the session stays bound, no close;
- a reopen while the close itself is under way (a `close` that hangs) → the role sleeps with its conversation, not bound to the dying session;
- the session list hangs or fails → other events go on, no close, a log line;
- a spawn that answers after the stop → its session is closed;
- a close that throws → a log line, the run is `stopped`;
- pause and `flow off` → no close;
- stop, then `reopen` with a transcript on disk → the role sleeps with its conversation, the next line resumes it.

Changed tests: "stopped and needs-human runs keep their zmx agents" becomes needs-human only. "a hung session list holds no tick"
stops a run to hand its session over: the hand-over stays what it checks, the answers it feeds the list are adapted.

Code: in `run.stop`, take the set (`childrenOf`, down the tree) before `apply`, stop every run of it in the same event, then run
`closeStopped(set)` in `background`: read `tree()`, press Esc, wait, then through `enqueue` check again and start the close without waiting for
it. The check: `lastBindIn` in the set says `by: "spawn"` (and the token, for zmx), no open run holds the session, every half in the tree passes.
Sessions being closed are kept in `closingSessions`, which `reopen` leaves out of its live ones. The stops `commit` submits for nested runs find them ended.
In `role.bind` by spawn on a `stopped` run: close that session by the same rule. In `commit`: `endedSessions` only for `done`.

Command: `node --test --test-force-exit test/daemon-stop.test.ts test/daemon-nested.test.ts test/daemon.test.ts` → the new cases fail, then all pass.

## Task 3 — the interrupted list

Files: `ui/now.js`, `ui/text.js`, `test/ui-now.test.ts` (new), `test/ui-text.test.ts`.

Failing test first:
- `endedRuns(runs, hidden)` → `{finished, interrupted}`: `done` and `stopped` apart, a hidden process in neither, newest first;
- `interruptedOpen(choice, sel)`: false at first, true with a stopped run chosen, the person's own click wins;
- `describeRun` of a stopped run → tag "Interrupted", title "Interrupted by you"; the same in Russian; a run that needs the person keeps "Stopped".

Code: both functions in `now.js`; a second fold with `Finished` inside; the words `st.stopped`, `run.stopped`, `now.ended.stopped`, `now.interrupted`.

Commands: `node --test --test-force-exit test/ui-now.test.ts test/ui-text.test.ts` → fail, then pass. `node scripts/ui-preview.ts`, then in the
browser at port 7421: stop a run with No, then Yes; the list, day and night, wide and phone → as in the spec.

## Task 4 — documentation

Files: `docs/concepts.md` (the status table, hibernate), `docs/troubleshooting.md` (zmx agents of stopped runs), `docs/processes.md` (ends of a nested run,
hibernate), `docs/http-api.md` (stop), `docs/architecture.md` (the UI map); `README.md` and the skills where they say otherwise.

Command: `npm test` (`test/docs.test.ts` among them) → all pass.

## Release

Read the commits for anything personal, `git push origin main`, `launchctl kickstart -k gui/$UID/local.flows`. Then, with the person's yes, one trial run
with one agent in the real flows inside agterm: Stop → No → still running; Stop → Yes → the terminal is gone, the run is under
"Interrupted", "Restore session" brings the conversation back.
