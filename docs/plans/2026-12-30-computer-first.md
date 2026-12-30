# The computer first, then the messenger — plan

Spec: [2026-12-30-computer-first-design.md](../specs/2026-12-30-computer-first-design.md). Each task: the test first, seen
to fail for the reason given, then the code, then `npm test` and `npm run typecheck` with no failure, then one commit.
One file runs with `node --test test/<name>.test.ts`.

1. **Presence** — `src/presence.ts`, `test/presence.test.ts`.
   - Interface: `interface Presence { idleMs: number; locked: boolean }`; `parsePresence(hid: string, root: string): Presence | null`;
     `readPresence(run?): Promise<Presence | null>` runs `ioreg -c IOHIDSystem -d 4` and `ioreg -n Root -d1 -a` with a 2 s timeout.
   - Tests: `"HIDIdleTime" = 134804625` is 134 ms (nanoseconds); `IOConsoleLocked` true and false; no idle time, no lock key, or a
     command that fails → `null`; another platform → `null` with no command run.
   - Fails first with: cannot find module `src/presence.ts`. Commit: `feat(presence): idle time and the lock screen`.
2. **Banner** — `src/agterm.ts` (`Terminal.notify?(session, { title, body, sound }): Promise<boolean>`), `test/agterm.test.ts`, `FakeAgterm`.
   - Tests: the arguments (`notify BODY --title T --target ID --json`, a split pane targets its session, a body that starts with `-`);
     `result.text` about banners being off or a snoozed session → `false`; any other answer → `true`; a failure rejects; `sound` runs
     `afplay` and its failure is ignored; not shown → no sound.
   - Fails first with: `notify` is not a function. Commit: `feat(agterm): a banner on a session`.
3. **Setting** — `src/plugins.ts` (`ActiveChat.awayMs`, 0 when off), `test/plugins.test.ts`.
   - Tests: absent, `0`, `1m`, `5m`; `30s`, `soon` and `-1` are off with a `lastError` naming `away_after`.
   - Fails first with: `awayMs` is undefined. Commit: `feat(plugins): away_after in the messenger's section`.
4. **When** — `src/calls.ts` (`decide(call, presence, now, awayMs): "wait" | "banner" | "repeat" | "send"`), `test/calls.test.ts`.
   - Tests: every row of the spec's table and both sides of each limit; no second repeat; `1m`.
   - Fails first with: cannot find module `src/calls.ts`. Commit: `feat(calls): when a call goes where`.
5. **Content with the wait** — `src/types.ts` (`AgentWait.say?: { text?: string; links?: string[]; file?: string }`), `src/engine.ts`,
   `src/daemon.ts`, `src/http.ts` (`/api/wait`), `src/cli.ts`, `ui/app.js`; `test/engine-runtime.test.ts`, `test/cli.test.ts`,
   `test/http.test.ts`, `test/daemon-chat.test.ts`.
   - Tests: `flow wait --human --note T --link A --link B --file F` reaches the API; `--link` or `--file` without `--human`, a bad link and a
     missing file are refused; the links survive a custom `waits_text` and are not doubled; the file posted is the copy, also after the
     original is replaced; the run's page shows links and path. Works with the setting off too: one message, at once.
   - Fails first with: unknown option `--link` for `wait`, or its value dropped. Commit: `feat(wait): links and a file go with the question`.
6. **Calls in the database** — `src/store.ts` (table `calls`: `run_id` primary key, `key`, `text`, `note`, `file`, `created`, `bannered`,
   `repeated`, `tried`, `sent`), `src/daemon.ts` (`commit`); `test/store.test.ts`, `test/daemon-chat.test.ts`.
   - Tests: written with the run and gone with the wait; a rolled-back transaction leaves neither; human A → human B replaces it; a second
     question on the same step replaces it; a commit that changes nothing about the wait keeps it; a run that was already waiting when the
     setting was turned on gets none; `notify: false` and `waits: false`.
   - Fails first with: no such table `calls`. Commit: `feat(daemon): a call is saved with the run's state`.
7. **Banner, repeat, messenger** — `src/daemon.ts` (`FlowdOptions.presence`, `callsNow()` after a commit and in `tickNow`; with the setting on
   `announce` leaves waits to it, and `ask` and `review` hand their content over), `src/main.ts` (`readPresence`);
   `test/daemon-chat.test.ts`, `test/daemon-pages.test.ts`, `test/daemon-review.test.ts`, `test/daemon-helpers.ts` (presence unknown by default).
   - Tests: the daemon cases of the spec's Testing section; `ask` and `review` give one message when away and none when answered;
     a restart between commit and banner; copies left by a crash are removed at start.
   - Fails first with: the message is in the chat log at once. Commit: `feat(daemon): the computer first, then the messenger`.
8. **Docs and skills** — `docs/concepts.md`, `processes.md`, `plugins.md`, `architecture.md`, `cli.md`, `http-api.md`, `reports.md`,
   `troubleshooting.md`, `README.md`, `CLAUDE.md` (map), CLI help, `skills/flow`, `skills/flow-author`: a question goes with `flow wait
   --human --note … --link …`, `flow say` is for news and answers. Commit: `docs: the computer first, then the messenger`.
9. **Turn it on** — outside this repository, already allowed by the person: `away_after: 5m` in their `plugins.yaml`, and their steps that
   `flow say` a question and then wait. A copy of each file first; `flow check` finds nothing new; flowd restarted. Seen live on the next
   real wait: the banner and its click. The repeat and the messenger are proved by the tests of task 7.
