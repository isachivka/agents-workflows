# The flows row says when the person is needed — plan

Spec: [2027-01-02-sidebar-row-status-design.md](../specs/2027-01-02-sidebar-row-status-design.md). Each task: the test first, seen
to fail, then the code, then `npm test` and `npm run typecheck`, then one commit.

1. **flowd lights the row** — `src/daemon.ts` (`sidebar`, `setSidebar`, `lightRow` on the tick), `src/store.ts` (`doneSince`),
   `src/agterm.ts` (`lastSelected` in the tree, `setStatus`), `src/http.ts` (`GET`, `POST /api/sidebar`);
   `test/daemon-sidebar.test.ts`, `test/agterm.test.ts`.
   - Tests: no row, nothing written; the router's turns; a run waits, then does not; a task ended, seen; both, answered first
     and seen first; a run sent back to work; a nested run, a process without `remark`, a task from before the row; a restart; a
     session flowd does not see; the router blocked holds its lines and gets them after.
2. **A row of its own** — `src/agterm.ts` (`pinPage`), `src/cli.ts`; `test/agterm.test.ts`, `test/cli.test.ts`, `test/sidebar-helpers.ts`.
   - Tests: a new row; the change from the old layout; a repeat changes nothing; the row closed; the page that fails; the router
     never closed, restarted or typed into; another agterm; an id flowd refuses; the router blocked before, on a repeat and
     between the check and the hiding.
   - With the CLI help, `docs/cli.md`, `docs/http-api.md`, `docs/architecture.md`, `docs/concepts.md`, `README.md`.
3. **Live** — restart flowd, `flow sidebar`, compare the router before and after.
