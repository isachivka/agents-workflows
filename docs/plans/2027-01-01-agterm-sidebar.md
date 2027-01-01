# The flows page, first in agterm's sidebar — plan

Spec: [2027-01-01-agterm-sidebar-design.md](../specs/2027-01-01-agterm-sidebar-design.md). Each task: the test first, seen to
fail for the reason given, then the code, then `npm test` and `npm run typecheck` with no failure, then one commit.

1. **Row and page** — `src/agterm.ts` (`pinPage(session, url, { bin, socket, pollMs, waitMs })`), `test/agterm.test.ts`.
   - Tests: a session in a workspace; top-level but not first; no top-level session yet; all in place (nothing is called but
     reads); another name; the page hidden; its place taken; `loading → failed → reload → loaded`; failed twice; no such
     session; `--socket` and the session's window on every call; never `close`, `restart` or `new`.
   - Fails first with: no export named `pinPage`. Commit: `feat(agterm): a page over a session, first in the sidebar`.
2. **Typing under the page** — `test/agterm.test.ts`: a page over the left pane is no reason to hold a line, one over the
   whole session is. Expected to pass as it is; the code changes only if it does not.
3. **The command** — `src/cli.ts` (`flow sidebar`), `test/cli.test.ts`, with the CLI help, `docs/cli.md`,
   `docs/architecture.md`, `README.md`.
   - Tests: the router's session is moved and the page opened; flowd that answers late; flowd that never does; no router;
     `AGT_SOCKET` before `AGTERM_SOCKET`.
   - Fails first with: unknown command `sidebar`. Commit: `feat(cli): flow sidebar`.
