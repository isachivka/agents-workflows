# Troubleshooting

Symptom, what to check, what to do. flowd's log is `~/.local/state/flows/flowd.log`.

## `flow: flowd is not running`

- Check: `launchctl print gui/$UID/local.flows` (look at `state` and `last exit code`), and the
  end of the log.
- Fix: `launchctl kickstart -k gui/$UID/local.flows`. If the agent is not loaded at all, run
  `flow install`. To run flowd by hand instead, stop the agent
  (`launchctl bootout gui/$UID/local.flows`) and run `flow daemon` in a terminal.

## flowd exits at start with `EADDRINUSE`

- Check: `lsof -iTCP:7420 -sTCP:LISTEN`. Another flowd (a `flow daemon` in a terminal) or another
  program holds the port.
- Fix: stop it, or run flowd on another port with `FLOWD_PORT` and point the CLI at it with
  `FLOWD_URL`.

## An agent never got its line

- Check `flow ls`: is the run `paused` or `needs-human`? The reason is at the end of the line.
- Is the session busy? flowd types only into a session whose agterm status is neither `active`
  nor `blocked`, so a line waits for the agent's turn to end, and for a permission prompt to be
  answered. A session that stays `active` or `blocked` holds its lines.
- Is the run among those that wait for you, with `flows cannot write to <role> since …`? It gets there, with the
  reason, once a line has waited 10 minutes; flowd's log has it too (`a line has waited 10 min for <session>: covered |
  draft | preview | unclear | unreachable | missing | asks`; `asks`: the agent waits for an answer in its terminal).
- Was the session just spawned? Nothing is typed into it for 15 s.
- Is the role bound? The run page shows each role's session and its agterm status. A role whose
  session was closed gets a new one on its next line.

## A line was typed but not submitted

The line sits in the agent's input box and nothing happens. flowd sends the text and the Enter
separately with a 500 ms pause; for a line of several lines it presses Enter again while the composer
still holds text, and for one line while Claude Code's input box is seen to hold exactly that line as
typed text (at most twice). It cannot confirm that in an input it does not recognise (Codex, a shell),
from plain text in a box of several rows, or when the caret or the screen cannot be read: there it
presses nothing more, and a slow terminal can still miss
the Enter. Two minutes later the start watchdog stops the run with "the agent has not started" (next
section).

- Fix: press Enter in that session, or `printf '\n' | agtermctl session type --stdin --target <session>`.
  The agent then runs `flow show` and carries on, and the run resumes by itself.

## A line is queued but never typed while you work in the session

flowd does not type into a session while you are typing in it (the input box holds typed, not dim,
text wherever the caret is; read through the zmx daemon behind the pane, else by the caret and, for
a box of several rows, as maybe a draft), while the caret is in Claude Code's preview of a file, or while it has an overlay
open (a review viewer, for example), so a reminder cannot get glued to your half-written message.
A greyed suggestion in an empty input box does not count. The line
goes out within a second after you send or clear the draft, or close the overlay. A Claude Code
draft nobody has touched for 10 minutes, with the caret at its end, is cleared with Ctrl+U and the
line goes out (see [concepts](concepts.md); `FLOWS_DRAFT_CLEAR_MS=0` turns it off). flowd's log says
`cleared a draft of N row(s)`, or why it stopped and left the line waiting (`stopped clearing`, `the
caret before its end`). An untouched file preview is left with Escape after the same time (`a file preview untouched for
N min … pressed Escape`), unless a comment is begun in it; to do it yourself, press Esc there.

- Check: `agtermctl surface cursor --target surface:<session id>:left` prints 2 for an empty
  input box; `agtermctl tree --json` shows the session's `overlay`.

## A run stopped with "role … session closed" and the session is there

agterm took longer than a minute to bring its sessions back after a restart, and flowd took this one for closed.

- Fix: on the run page hand the role to its session again (**rebind**), the role of the current step last: its
  line is typed again and the run goes on.

## A window is left in agterm after its run ended

In a process with [`restore`](processes.md#process-keys) flowd closes what it opened itself, and what was bound to the run by hand
in the process's own workspace; with `hibernate` only what it opened itself.

- Check: `~/.local/state/flows/flowd.log` says `closing <session> failed` when it tried. Nothing there: no run was ever given the
  session, it was bound by hand in another workspace, was recognised only by its name, has a split pane that is not the run's, or its agent is still in a turn.
- Fix: close it in agterm; the conversation stays on disk.

## A run stopped with "the agent has not started 2 min after its line was delivered"

flowd typed (or spawned with) the step's line, and the agent's session never went `active`.
Something in that terminal holds the agent: a dialog, a login or update prompt, a line that did
not submit, an agent that crashed on start.

- Check: open the session (`↗` on the run page) and look.
- Fix: deal with whatever is on the screen. As soon as the agent starts its turn the run resumes
  by itself. If the session is gone, use **respawn** on the run page.

## A run stopped with "Claude Code (or Codex) asks whether to trust <folder> and flowd could not …"

flowd answers the folder-trust dialog by itself: Claude's with Down, then Enter on "Yes, I trust
this folder"; Codex's with Enter on "Trust and continue". This stop means it could not: the dialog
looked different, the selection did not move, or `agtermctl` failed.

- Fix: open the session (`↗`), choose "Yes, I trust this folder" ("Trust and continue" in Codex).
  The agent starts and the run resumes by itself. The agent remembers the folder, so the next spawn
  there does not ask.
- The same stop about "its hooks" is Codex's "Hooks need review": choose "Trust all and continue" there.

## `compact` never finishes

The entry stays active and fails after 10 minutes.

- Check: `grep -n "claude-hook compacted" ~/.claude/settings.json`. The `PostCompact` hook must
  call this checkout's `src/cli.ts` with a node that exists.
- Fix: `flow install` (it replaces its own hook entry).

## Turns are not tracked (no reminders, lines wait forever)

- Check: `agtermctl hooks list`. The two `… agterm-hook` lines must be there, without failures.
- Fix: `flow install`, which rewrites them and runs `agtermctl hooks reload`.
- A zmx session (`terminal: zmx`) gets its turns from Claude Code's hooks instead: `~/.claude/settings.json`
  must have flows' `claude-hook start|active|completed|blocked|idle` entries. `flow install` writes them;
  a Claude already running keeps the hooks it started with.

## Looking at a zmx session

- List them: `ZMX_DIR=~/.local/state/flows/zmx zmx list` (agterm's zmx is
  `/Applications/agterm.app/Contents/MacOS/zmx`). Each is labelled with its run and role.
- Watch or take over one: the run's terminal button, or
  `env -u ZMX_SESSION ZMX_DIR=~/.local/state/flows/zmx zmx attach flows-<process>-<n>-<role>-<k>`
  (inside an agterm pane `ZMX_SESSION` names agterm's own session, and attach would follow it); detach with zmx's
  detach key, which leaves the agent running.
- An agent flowd spawned for a run that ended **done** is closed by flowd (`zmx kill`) once its last turn is
  confirmed over: Claude's hooks reported a turn that began after the run's last line started to go out and
  ended after the run did, then a minute passed. Without that signal (hooks missing, a lost Stop) it stays.
  The agents of a run that was **stopped** are interrupted and closed at once ([what a stop
  closes](concepts.md#what-a-stop-closes)). Agents of runs that need you, and sessions bound by hand, are never closed:
  the run page lists them under Agents with the `zmx attach` command; `zmx kill <name>` ends one by hand.
- Never point agterm's own zmx commands (`zmx prune`) at this directory, or flows' at agterm's
  `/tmp/agterm-zmx-*`: prune kills sessions no agterm pane claims.

## After a node upgrade (nvm) nothing works

The plist and the hooks call node by its absolute path, which nvm changes with every version.

- Fix: `flow install` again. It replaces flows' own hooks and links.

## A trigger on a plugin event never starts the process

- Check the Processes page (or `GET /api/processes`): a trigger whose plugin refused it shows
  `trigger: <type>: <error>` under the process, for example `gh.checks needs a PR …; to start on
  CI results use gh.ci`. Settings → Plugins lists the subscription as `trigger · <process>`.
- Plugin triggers see only what happens after their first poll: an older merge or a CI run that
  finished before flowd started (or while it was down) never fires.
- For `gh`: `gh auth status` must pass for the user flowd runs as, and the process `cwd` must be
  inside the repository, or the trigger must name it with `with: {repo: owner/name}`. Polls run
  every 60 s by default (`interval_ms` in `plugins.yaml`). `gh …: cwd <path> does not exist` means the
  process `cwd` (a copied example's, another Mac's) is not there: gh runs in it even for a PR URL.
  `gh is not installed or not on PATH` means flowd cannot find `gh` at all.
- `where` must match the event's data exactly (values compared as strings), for example
  `where: {conclusion: failure}` for `gh.ci`.
- `max_runs` reached: an event trigger's run is `queued` and starts when a run of the process ends;
  a cron trigger is skipped and `flow.trigger.skipped` is recorded.

## A run stopped with "the agent ended its turn N times without flow done/failed"

The agent ended its turn three times without reporting. Often it was waiting on purpose (a
background review, the user reading a PR) but did not say so.

- Fix the step's prompt: before the agent ends its turn to wait, it must run
  `flow wait --note "<what for>"` (`--human` when the user acts).
- Then move the run on from the run page: **retry** the step, or **done** if the work is finished.

## A process shows as invalid

- Check: `flow check <name>` prints every problem, one per line. The messages are explained in
  [processes.md](processes.md#validation).
- An invalid process cannot start. An edit that broke a process or a step that was valid is not
  taken: its open runs go on with the last good version until the file is fixed. A process missing
  since flowd started, or a deleted file, stops its open runs (`needs-human`, `process X is invalid
  or missing`); they go on by themselves once the file is back and valid.

## `flow start` says a session is busy or already bound

`dev is busy with tracker#4 at step tracker-find; a nested process can start when it reaches
inner`: that agent works for another run whose `inner` for it is already behind (a start while it
is still ahead is taken as the choice for it). `tracker#4 already runs pr inside when it reaches
inner`: a process is chosen for that `inner` already. `pr cannot keep --var until …`: start it
when the run reaches `inner`, or without `--var`. `session X is already
bound to Y`: Y has no `inner` entry, so nothing can run nested in it; use another session or no
`--bind`. See "Nested runs" in [processes.md](processes.md).

## A run is stuck at a step whose entry was removed

The run is `needs-human` with `entry X no longer exists`. Use **goto** on the run page (or
`POST /api/runs/:id/entries/:entry/goto`) to move it to an entry that exists, or stop it.

## Translate shows an error (502)

- Check: the error text carries the translator's last stderr lines. Common causes: `codex` is not
  on the login shell's `PATH`; Codex is not signed in (run `codex login`); the model name is unknown.
- The original text stays readable. Translations are cached under the state directory's
  `translations/`; delete a file there to translate that text again.
- flowd also translates every step ahead of time (`FLOWS_PRETRANSLATE`). Such a pass stops at its
  first failure and logs `translating steps ahead stopped: …` in `flowd.log`; it tries again after
  the next step change or restart.

## A run has no card, or an old one

- Check `GET /api/cards`: `on` must be true, `error` says why the last one failed. Common causes: `claude` is not
  on the login shell's `PATH`, or not signed in.
- A card comes after the end of a turn, or some two minutes into a long one, of a Claude agent that has run `flow show` since cards appeared in
  flows; until then flowd does not know its conversation.

## `flow say` says "no chat is set up", or the conversation does not work

- `no chat is set up`: `$FLOWS_HOME/plugins.yaml` has no section for a chat adapter
  (`telegram:`), or flowd was not restarted after it was added.
- `two chat adapters are set up`: keep one section ([chat adapters](plugins.md#chat-adapters)).
- Telegram `not enough rights to manage topics`, `chat not found`, `the chat is not a forum`: the
  bot is not an admin with "Manage topics", the group id is wrong (a supergroup's starts with
  -100), or Topics are off. Settings → Plugins shows the last error.
- `409 Conflict` in the plugin's error: another flowd (or anything else) polls with the same bot
  token. Give each flowd its own bot.
- Your messages do not reach the agent: your Telegram id is not in `users` (flowd's log says
  `… who is not in users, is ignored`), or you wrote outside the run's topic. A message waits in
  the outbox while the agent works and while you type in its terminal.

## No banner at the computer, or the messenger stays silent

Both are about [`away_after`](plugins.md#chat-adapters) in the messenger's section of `plugins.yaml`.

- No banner, the message comes at once: `away_after` is missing or wrong (Settings → Plugins shows the error), flowd was
  not restarted after it was added, the run has no agterm session, or agterm's Settings → Notifications → Show
  notification banners is off.
- No banner, the message comes within seconds: Do Not Disturb or another Focus mode muted it (flowd's log: `no banner (macOS muted
  it …)`). Turn the mode off, or allow agterm in it, to see banners. With `macOS's log did not say that it was shown` flowd could not
  tell, and writes rather than lose the call; if that is in the log each time, macOS has changed what `bannerShown` in
  `src/presence.ts` reads.
- A banner you missed and no message: while you use the computer the messenger stays silent on purpose; the banner
  repeats once, after 15 minutes. The message comes once there was no input for `away_after`.
- A question reached the messenger although you were at the computer: its step sends it with `flow say` first. Put it
  into `flow wait --human --note "…" [--link URL] [--file PATH]`.

## A report link does not open

(Setting the listener up: [reports](reports.md).)

- `flow publish` says `reports are not served`: `FLOWS_REPORTS_URL` is not in flowd's environment
  (the launchd plist), or flowd was not restarted after it was added.
- The link answers 404: the report is older than 30 days, or the link was cut (it is
  `/r/<32 hex>/<name>`). Publish it again.
- The link does not answer at all: check the listener locally,
  `curl -I http://127.0.0.1:7430/r/<token>/<name>`, then the reverse proxy's upstream (this
  machine's LAN address and `FLOWS_REPORTS_PORT`). flowd's log names the listener at start.

## Logging in from outside fails

- From outside the UI opens with no login at all: the proxy rewrites `Host` (check what flowd gets),
  so set `FLOWD_PUBLIC_FROM` to the proxy's address and restart flowd. Until then keep the proxy's
  own login on.

- The login page says `no login is set up`: `plugins.yaml` has no `telegram:` section (or two logins).
- Telegram says the redirect URI is not allowed: add `<FLOWD_PUBLIC_URL>/auth/telegram` under
  BotFather → the bot → Login Widget → Redirect URIs, exactly.
- `telegram needs client_secret`: copy it from the same screen into `plugins.yaml`.
- `Telegram did not give a token: …`: a wrong `client_secret`, or the code was already used.
- `this login link is old or was used`: open `/login` again (a login page is good for 10 minutes,
  once, and flowd forgets it on restart). `is not in users`: add your Telegram id to `users`.
- A login that bounces back to the page: the browser drops the cookie — it is `Secure`, so the
  public name must be HTTPS.

## Starting over

Runs and their history live in one SQLite file. To start from nothing:

```bash
launchctl bootout gui/$UID/local.flows
for f in ~/.local/state/flows/flows.db*; do mv "$f" "$f.old"; done
flow install
```

Definitions in `~/.config/flows` are not touched.
