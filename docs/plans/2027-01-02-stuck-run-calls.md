# A run that is stuck calls the person: plan

Spec: [2027-01-02-stuck-run-calls-design.md](../specs/2027-01-02-stuck-run-calls-design.md). Each task: the failing tests,
the code, `npm test` and `npm run typecheck` without errors, a commit.

1. **Read the preview.** `src/input.ts`, `src/agterm.ts`; `test/input.test.ts`, `test/agterm.test.ts`, `test/zmx.test.ts`. A state and
   a hold `preview`; `leave` says whether Escape only goes back. Tests: both places, a comment begun, the caret back in
   the input, a draft.
2. **Leave it.** `src/daemon.ts` (`handOver`); `test/daemon.test.ts`. Tests: 9 and 10 minutes, a change, a comment, a draft after
   Escape, one press only.
3. **`run.stuck`.** `src/types.ts`, `src/engine.ts`, `src/daemon.ts`; `test/daemon-stuck.test.ts`. Tests: every case of the
   spec's last paragraph, and that the call is dropped.
4. **The page.** `ui/text.js`, `ui/ask.js`, `ui/app.js`; `test/ui-text.test.ts`, `test/ui-ask.test.ts`. Then a look in a browser.
5. **Documentation.** `docs/concepts.md`, `docs/troubleshooting.md`, `docs/http-api.md`, `docs/architecture.md`.
6. **Ship.** Commits checked for anything personal, `git push origin main`, `launchctl kickstart -k gui/$UID/local.flows`.
