# Autopilot for tasks: plan

Spec: [2027-01-02-autopilot-design.md](../specs/2027-01-02-autopilot-design.md). Five tasks, test first, one commit each.
In each: `node --test --test-force-exit <files>` → the new cases fail; the code; the same command → all pass;
`npm test` → all pass; `npm run typecheck` → exit 0.

## Task 1: flowd does not ask

Files: `src/daemon.ts`, `test/daemon-autopilot.test.ts` (new).
Tests: with `autopilot=yes` on the run, or on the task above a nested one, `review`, `ask` and a human wait give the refusal, and no review, page, wait
or call is made; a plain `flow wait` works; without it all three work as before; `run.set` of `autopilot` from the CLI → refused.
Code: one check, `onAutopilot(run)` over `rootOf`, in `review`, `ask` and the `entry.wait` case.

## Task 2: the switch of a task

Files: `src/daemon.ts`, `src/engine.ts`, `src/http.ts`, `test/daemon-autopilot.test.ts`, `test/engine-runtime.test.ts`, `test/http.test.ts`.
Tests: `POST /api/runs/:id/autopilot {on}`: on and off; `on` not a boolean → 400, no such run → 404, a run that is no task or has ended → 409, a foreign
Origin → refused. On over an open review → it is ended in the store, then cancelled, one line typed, `needsYou` false, its late result types nothing; over a
question page → a late answer is refused; over a plain human wait → one line; a wait inside a nested run → that run's agent gets the line; with nothing open → no line.
Code: `setAutopilot(run, on)` inside `enqueue`; the run summary's `autopilot: boolean | null` (null: not a task).

## Task 3: from the message to the task

Files: `src/store.ts`, `src/types.ts`, `src/daemon.ts`, `src/http.ts`, `test/inbox.test.ts`, `test/store.test.ts`.
Tests: a message with `autopilot: true` → the started run has the variable before its first step; passed to a running task, offered and then sent, and to an ended one
brought back → it is on; without it → a new task is off, a task on autopilot stays on; `flow route --var autopilot=yes` → refused; an older database opens.
Code: `inbox.autopilot INTEGER NOT NULL DEFAULT 0`; `routeMessages` and `sendOffered` apply it.

## Task 4: the pages

Files: `ui/inbox.js`, `ui/now.js`, `ui/text.js`, `ui/style.css`, `test/ui-autopilot.test.ts` (new), `test/ui-text.test.ts`.
Tests: the position kept in `localStorage`, off when there is none or it cannot be read; it is sent with the message; the words in both languages; no switch
on a run that is no task. Then look at it in a browser: both languages, both themes, 320 wide.

## Task 5: the sample task, the skill, the docs

Files: `examples/processes/task.yaml`, `examples/steps/task-{grill,argue,work,report}.md`, `skills/flow/SKILL.md`, `docs/cli.md`, `docs/concepts.md`,
`docs/processes.md`, `docs/http-api.md`, `docs/architecture.md`, `README.md`, `test/examples.test.ts`.
Tests: the sample process goes from `task-trim` to `task-work` with the variable and to `task-show` without it.
Texts: grill decides its questions itself; argue leaves disputes to Claude, who settles them at the start of the work; the report names what was decided without the person.
Check: `node --test --test-force-exit test/docs.test.ts test/examples.test.ts` → all pass; `flow check` → no errors.

Then: the commits checked for anything personal, push, flowd restarted, the live check.
