# Held lines: plan

Spec: [2027-01-01-held-lines-design.md](../specs/2027-01-01-held-lines-design.md). Each task: the failing tests, the
code, then `npm test` and `npm run typecheck` without errors, then a commit.

1. **What holds the line.** `src/agterm.ts`, `src/zmx.ts`, `src/daemon.ts`; `test/agterm.test.ts`,
   `test/zmx.test.ts`, `test/daemon.test.ts`, `test/daemon-helpers.ts`. `userInput` returns `Hold | null`.
   Tests: the read fails while `type` works: nothing typed, then once; an overlay: no Ctrl+U; Enter again after a
   paste only with text seen; a pane not drawn yet does not hold.
2. **A minute until "closed".** `src/daemon.ts`; `test/daemon.test.ts`, `test/daemon-helpers.ts`. `missingSince` by
   session, fed by the check at start and the tick; the count of failed typings goes.
   Tests: agterm away for longer than three typings; a half list at start; a split pane that comes back, one that
   does not; gone, gone, there, gone; really gone.
3. **The reason on the page.** `src/daemon.ts`, `ui/text.js`, `ui/app.js`; `test/daemon.test.ts`,
   `test/ui-text.test.ts`. `lineHeld` in the summary, one log line.
   Tests: nothing before 10 minutes, the reason after, one log line, nothing once the line went out.
4. **Documentation.** `docs/concepts.md`, `docs/troubleshooting.md`, `docs/http-api.md`, `docs/architecture.md`.
5. **Ship.** No uncommitted changes of others in `src/`, `plugins/`, `ui/`; commits checked for anything personal;
   `git push origin main`; `launchctl kickstart -k gui/$UID/local.flows`; open runs are still there.
