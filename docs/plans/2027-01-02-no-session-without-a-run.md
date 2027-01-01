# No session without a run — plan

Spec: [2027-01-02-no-session-without-a-run-design.md](../specs/2027-01-02-no-session-without-a-run-design.md). Five tasks, test first, one commit each.
After each: `npm test` → all pass, `npm run typecheck` → exit 0. Starts once the stop work has landed on main.

## Task 1 — the `restore` key
Files: `src/types.ts`, `src/defs.ts`, `test/restore.test.ts` (new).
Failing test: `restore: talk` naming a human step loads; an unknown entry, a list, or an agent's step is refused with a text that names the key.
Code: `PROCESS_KEYS`, a check beside the one for `remark`, the field on the process.
Run: `node --test --test-force-exit test/restore.test.ts` → fails, then passes.

## Task 2 — restoring brings the run back
Files: `src/daemon.ts`, `src/agterm.ts`, `test/restore.test.ts`, `test/agterm.test.ts`.
Failing tests, on the fake agterm:
- ended run → one spawn with `--resume`, run `running` at the entry, role bound to the new window by spawn; accepted is not shown for it;
- two restores at once → one spawn, both answer with the same session;
- the run cannot be reopened → the window just opened is closed, the error comes back;
- a `beside` role, ended or asleep → refused, no spawn;
- window closed during the talk, restored again → a new window, bound to the open run;
- ended with an empty binding → restored;
- the session list fails, or is only the front window's → refused, no spawn, binding unchanged;
- a process without `restore` → as today.
Code: for a process with `restore`, `restoreSession` runs in `enqueue`: check the role, list, show or spawn, `reopen` at the entry, `role.bind` by spawn. `tree()` says when its list is partial.
Run: `node --test --test-force-exit test/restore.test.ts test/agterm.test.ts test/daemon.test.ts` → the new cases fail, then all pass.

## Task 3 — windows without a run close
Files: `src/daemon.ts`, `src/store.ts`, `test/restore.test.ts`.
Failing tests: done and idle → one close; mid-turn in either half → none until the turn ends; flowd restarted before the close → closed; a close that throws → tried on the next tick;
an old definition, then a reload that adds `restore`, then the run ends → closed; a window replaced by a respawn or a rebind → closed; bound by hand → never; a namesake a retried spawn took over → never, by a stop neither; a half that is not flowd's → never; reopened before the close → stays; flows off → none; no `restore` → none.
Code: `role.bind` from a retry's match carries `found: true`, which `spawnedFor` refuses for agterm; a pass beside `hibernate()`, the last bind of a session across runs from the store, the close through `closeWindow` inside `enqueue`.
Run: `node --test --test-force-exit test/restore.test.ts test/daemon-stop.test.ts` → the new cases fail, then all pass.

## Task 4 — the page
Files: `ui/ask.js`, `ui/side.js`, `ui/text.js`, `test/restore.test.ts`.
Failing tests: an ended run with an empty binding offers the restore; a `beside` role offers neither restore nor wake; both languages say that the task comes back too.
Code: `resumable` in the run's summary lists only what the daemon would restore; `goneAgents` takes an empty binding.

## Task 5 — the sample task and the docs
Files: `examples/processes/task.yaml`, `examples/steps/task-talk.md`, `test/examples.test.ts`, `docs/processes.md`, `docs/concepts.md`, `docs/troubleshooting.md`, `docs/http-api.md`, `skills/flow-author/SKILL.md`.
Failing test: the sample's `restore` is `task-talk`, a human detour that ends the run.
Run: `npm test`; `flow check` on the examples → valid.

## Then
Check the commits for anything personal, push main, restart flowd, install the same change in the live process, look at a real restore and a real ending.
