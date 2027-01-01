# Accepting finished tasks: plan

**Goal:** finished tasks wait on the Now page until the person accepts them or sends them back to work.

**Spec:** `docs/specs/2027-01-02-accept-finished-tasks-design.md`

**Constraints:** Node 24, no new dependency, every query in `src/store.ts`, `src/engine.ts` unchanged, texts in both
dictionaries, tests in temp directories only. Test first; `npm test` and `npm run typecheck` green after each task.

## Review focus

1. The task ended again while the person was writing: the text stays, the refusal says why.
2. A double click on "Send back": one reopening.
3. An unaccepted task older than 200 runs is still listed.
4. A full stop or a bracket after a link in a report is not part of the address.
5. Nothing waits and nothing works, but there are unaccepted tasks: the list shows them.

## Task 1: store

`src/store.ts`, `test/store.test.ts`

- `ending(run): { id, at, accepted } | null`: the last `flow.run.done` event of source `flow`, by id
- `setAccepted(run, ending | null): void`; column `runs.accepted INTEGER`, added like the earlier ones
- `unaccepted(processes): RunState[]`: done, not nested, newest ending first, no limit

- [ ] Tests: an older database; the mark after reopening it; a second ending in the same ms; 200 fresher runs; nested,
  stopped, open and other processes' runs left out. `node --test test/store.test.ts` fails on `ending`, then passes
- [ ] `feat(store): which ending of a run the person accepted`

## Task 2: server

`src/daemon.ts`, `src/http.ts`, `test/remark.test.ts`

- `RunSummary.finished: { ending, at, accepted, report } | null`
- `GET /api/runs?all=1`: the list as before plus the unaccepted ones it cut, none twice
- `POST /api/runs/:id/accept {on, ending}`, `POST /api/runs/:id/remark {text, ending}`: 400 for a wrong field or an
  empty text, 409 with `code: "moved" | "off"` for a refusal

- [ ] Tests: the text word for word and `--resume`; no conversation on disk; a second remark; an old ending; two sends at
  once; accepted, sent back, ended: waits again; flows off; refusals; the list past its limit; the report
- [ ] `feat(http): finished tasks are accepted or sent back with a remark`

## Task 3: page

`ui/done.js` (new), `ui/now.js`, `ui/ask.js`, `ui/text.js`, `ui/style.css`, `test/ui-text.test.ts`

- `ui/text.js`: `toAccept(runs)`, `linked(text): { text, href? }[]`, keys `done.*`
- `ui/ask.js`: `TextForm({ label, button, send, sent })`; `WriteBox` is built on it and behaves as before
- `ui/done.js`: `DoneList({ runs, sel })`, `DoneTask({ r, reload })`
- `ui/now.js`: the block between the waiting and the working runs; the ended ones without the unaccepted

- [ ] Tests: `toAccept`'s choice and order; `linked("see https://a.b/c).")`; `javascript:` is no link; the same `done.*` keys
- [ ] A browser on a trial flowd: accept, take it back, send back, a second tab with an old report, only unaccepted
  tasks, writing to an open run's agent; day and night, both languages, 1360 and 390 wide
- [ ] `feat(ui): finished tasks wait for the person under what waits for them`

## Task 4: docs

`docs/http-api.md`, `docs/concepts.md`, `docs/processes.md`, `CLAUDE.md`, `README.md` where it describes the Now page

- [ ] `docs: accepting finished tasks`
