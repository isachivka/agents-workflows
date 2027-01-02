# Architecture

One Node 24 process, `flowd`, holds everything. TypeScript runs without a build (Node's type
stripping); state is in `node:sqlite`. The only runtime dependencies are `yaml`, `croner` and `grammy` (the Telegram adapter).

```
  agterm sessions (agents)                       you
   │  ▲  type lines, spawn,                       │ browser          terminal
   │  │  focus, tree                              ▼                    │
   │  └──────────────┐                ┌──────────────────────┐         │
   │ flow show/done… │                │        flowd         │         │
   └──────────────►  │  ┌───────────► │  http (API, SSE, UI) │ ◄───────┘ flow …
     agterm hooks ───┼──┘             │  daemon (event loop) │
     Claude hook  ───┘                │  engine · store      │
                                      │  plugins · cron      │──► gh, … (plugins)
                                      └──────────────────────┘
                                         ~/.config/flows      (definitions)
                                         ~/.local/state/flows (database, log, translations/)
```

## Modules

| File | Responsibility |
|---|---|
| `src/types.ts` | Every shared type: definitions, events, run state, engine inputs and actions. |
| `src/template.ts` | `{{path}}` substitution; a missing value throws `RenderError`. |
| `src/defs.ts` | Parse and validate steps and processes, load `$FLOWS_HOME`, read/write/delete definition files with an mtime check. |
| `src/engine.ts` | The pure state machine: `step(run, input, ctx) → {run, actions, error?}`. No I/O. |
| `src/store.ts` | SQLite: runs, events, outbox, session statuses, each run's conversation address. |
| `src/reports.ts` | Agents' reports: a copy under an unguessable link, the handler of the reports listener (files read-only, a question page's answer and draft), expiry after 30 days. |
| `src/drops.ts` | Files dropped on a message field, or chosen for it on a touch screen: a copy under `/tmp/flows` for an agent to open by its path. |
| `src/ask.ts` | `flow ask`: the question page around an agent's fragment, and the answer's shape. |
| `src/translate.ts` | Translating a step's prompt and summary for the person reading it (a prompt on request too, and ahead of time while idle, driven by `src/daemon.ts`): a local command (Codex by default), cached under the state directory's `translations/`, two at a time. |
| `src/command.ts` | Running a local model command, text in and text out: a few at a time, each in an empty directory, process groups killed on timeout and close. Behind the translator, the cards and the autopilot's check. |
| `src/cards.ts`, `src/card-keeper.ts` | [Run cards](concepts.md#run-cards): reading what was added to an agent's Claude transcript and filtering it; when to ask the model, and keeping its answer. |
| `src/agterm.ts` | The `Terminal` interface (spawn, type, press, text, tree, userInput, inputBox, focus, notify) and agterm behind it: the only caller of `agtermctl`; shell quoting. Also `flow sidebar`'s work: the UI on a row of its own, first in the sidebar, with the router's session hidden; the row's dot is `src/daemon.ts`'s, on its tick. |
| `src/zmx.ts` | The zmx terminal: headless sessions through the `zmx` CLI in flows' own socket directory. The daemon picks a session's terminal by its id (`zmx:` or not). |
| `src/transcripts.ts` | Finds a role's Claude Code conversation in `~/.claude/projects` by the step lines flowd typed into it, so a finished run's agent can be resumed. Read-only. |
| `src/presence.ts` | Whether somebody is at this Mac: idle time and the lock screen, from `ioreg`; and whether macOS showed a banner or a Focus mode muted it, from the system log. |
| `src/calls.ts` | When a call for the person is a banner, its repeat, or a message in the messenger. Pure. |
| `src/prompts.ts` | Claude Code's own question before an MCP tool runs: reading it off a screen, and whether its tool only reads. Pure. |
| `src/asked.ts` | On autopilot, whether the person asked for what a tool is about to do: what the model is shown and told, the command (Claude Sonnet), its answer. |
| `src/plugins.ts` | The plugin interface and host: loading, events, watches with backoff, actions, the active chat adapter. |
| `src/daemon.ts` | `Flowd`: the event loop, routing, executing actions, the outbox flush, ticks, cron, definition reloads, restart recovery. |
| `src/http.ts` | The JSON API, the SSE stream, the static UI, the hook endpoints, the Host/Origin/content-type guard. |
| `src/main.ts` | Starts flowd and the HTTP server. |
| `src/cli.ts`, `bin/flow` | The `flow` command. |
| `src/check.ts` | `flow check`: offline validation with the same loader and plugins. |
| `src/install.ts` | `flow install`: launchd plist, hooks, skill links. |
| `plugins/gh.ts` | The built-in GitHub plugin. |
| `plugins/telegram.ts` | The built-in Telegram chat adapter: a topic per run in a group, on grammY. |
| `ui/index.html`, `ui/app.js`, `ui/style.css` | The web UI: plain browser JavaScript, no build. `app.js` holds the shell and the run, process, start and settings pages. |
| `ui/now.js`, `ui/ask.js` | The home screen (the runs beside the chosen one, the interrupted ones folded in a list of their own); what a run shows on both it and its own page: the card, what it needs with the buttons for it, the box to write to its agent, buttons to the terminals and the links of the work (with the product's mark where the address tells it), how far along its steps it is. |
| `ui/done.js` | Finished tasks on the home screen: the ones to accept, in the list, and one of them with its report, accepting it and sending it back. |
| `ui/period.js`, `ui/chart.js` | A period chosen as in Grafana (quick ranges, dates, arrows, zooming out), and the bars over it, which zoom in when dragged over. |
| `ui/shipped.js` | The Done page: every finished task by project and day, and the numbers over them, all counted in the browser from one answer. |
| `ui/drop.js` | The message field both of them use: a file dropped on it, or chosen with the button a touch screen has, is uploaded, and its path goes into the text. |
| `ui/inbox.js` | Writing without choosing a run: the field, and what the router did with each message. |
| `ui/autopilot.js` | The autopilot switch, on the "Write" page (its position stays in the browser) and on a task's. |
| `ui/side.js` | What is behind a run: stepping in by hand (with pausing and stopping it), its data, what happened, as the panel at the right of the home screen; the run's page has the same data and history, and its agents. Remembers in the browser which blocks are open. |
| `ui/grip.js` | The edge between a list and the page beside it: dragged, moved with the arrow keys; the width is kept in the browser. |
| `ui/theme.js` | Day, night, or as the system; the choice stays in the browser. |
| `ui/text.js` | Every UI string in English and Russian, and the rules that turn a run into words. Tested by `test/ui-text.test.ts`. |
| `ui/lib.js` | Fetching, live data, routing and icons; the button that asks first, on the page itself (a page inside agterm cannot open the browser's dialogs). |
| `ui/icons/`, `ui/favicon.ico`, `ui/manifest.webmanifest` | App icons, the attention favicon and the web manifest. |
| `ui/first.js` | What each page reads before it is drawn. `app.js` waits for it (4 s at most) while `index.html` shows the empty columns, then asks for the other tabs' data; `useData` keeps each path's last answer, so a page opened again is drawn at once and then brought up to date. |
| `ui/vendor/fonts/` | The IBM Plex Sans and Mono fonts (OFL). |
| `scripts/icons.sh` | Regenerates the raster icons from the SVGs (needs `rsvg-convert` and ImageMagick). |
| `scripts/ui-preview.ts` | Runs a throwaway flowd with generic data and a fake agterm on port 7421, for looking at the UI. |
| `ui/vendor/preact-htm.js` | Preact and htm, vendored as one ES module. |

## An event's path

1. Something happens: `flow done` posts `/api/report`, a plugin calls `ctx.emit`, agterm's hook
   posts `/agterm`, a cron trigger fires. Each becomes `flowd.submit(event)`.
2. The event is stored in `events`, then processed strictly one at a time, in order, on a single
   promise chain.
3. `handle` turns internal events (`run.start`, `entry.report`, `agterm.status`, …) into engine
   inputs; `route` delivers any other event to the run it targets, or broadcasts it to waiting
   entries and triggers.
4. `engine.step` computes the new run state and a list of actions: `deliver` a line, `watch` or
   `unwatch` an event, call a `plugin-action`, `emit` an event.
5. One transaction saves the run, the outbox rows for `deliver`, and the emitted events. Then the
   watches and plugin actions run and the emitted events are queued behind the current one.
6. `flush` walks the outbox: it drops lines of stopped runs, step nudges of done runs, and lines
   whose step moved on (a done run still types a last `type` or `clear` into a live session), holds
   lines of paused and `needs-human` runs, spawns a role that has no session, waits while the
   session is `active` or `blocked` or the 2 s gap has not passed, and types the line (`agterm.type`: text, pause, Enter).
7. A line that carries a step is reported back as `entry.delivered`, which is what allows the
   agent to close that step. A session that is `active` by then has already begun its turn, so its status
   is handed to the engine again, which passed over it before the delivery.

A tick every 5 s feeds `tick` to every running run (timeouts, reminders); the outbox is also
flushed every second. The tick also asks the terminals which split panes and zmx sessions are gone
(`agtermctl tree`, `zmx list`) but does not wait for the answer: a hung terminal holds no tick, no
second asking starts while one is out, an answer that comes after `close()` is dropped, and a session
bound after the question was asked is not taken as gone by that answer.

**Calling the person.** With `away_after` set, a commit that makes a run wait for the person saves a row in `calls`.
After that commit and at every tick flowd reads `src/presence.ts` (`ioreg`: idle time, lock screen) and
`src/calls.ts` decides: a banner, its one repeat, the messenger, or nothing yet. A banner counts only once macOS's log
says it was shown, which takes about a second and 5 s at most; other calls wait behind it. The wait is checked again right before
the message is posted; a failed post is tried again after a minute. A crash after the messenger took a message and before the row says so
sends it twice. Files that go with a question are copied to `calls/` beside the database until the run stops waiting.

## Storage

`~/.local/state/flows/flows.db` (`FLOWS_STATE` overrides), in WAL mode:

| Table | Holds |
|---|---|
| `runs` | One row per run: id, process, number, status, and the engine's whole run state as JSON (iteration, vars, role bindings, per-entry status, attempts, failures, notes, the waking event, delivery and reminder marks). |
| `events` | Every event, with its run and entry, outcome, data, source, and whether it was processed. Past iterations are read back from here. Kept for good (no pruning); a run's events are found through two indexes, on `run_id` and on `data.run`, so reading them does not slow down as the table grows. |
| `outbox` | Lines to type: run, role (not session: the session is resolved when the line goes out), text, the step it carries and the round and attempt of that step it was written for (`pass`), attempts, when it was sent, the newest event id just before it began to go out (`from_event`), and a zmx spawn's token. |
| `sessions` | The last agterm status seen per session. |
| `calls` | For a run that waits for the person, with `away_after` set: which wait it is about, the message, the banner's words, a copied file's path, and when the banner, its repeat, the last failed send and the message went out. Written in the transaction that saves the run; gone when it stops waiting. |
| `zmx_close` | zmx agents flowd spawned for runs that ended done: the session, its spawn token, the event that ended the run, and where closing stands (`pending`, `closing`, `closed`, `skipped`, `failed`). |

Definitions are never stored: they are read from `$FLOWS_HOME` at start and on every change.

**Restart.** flowd can be stopped at any point. On start it loads plugins and definitions and
asks agterm for its live sessions, refreshing their statuses. It then queues, in this order, any
event that was stored but not processed, and only after them what the sessions said: each bound
session's status goes to its run (a turn that ended while flowd was down starts its reminder
clock), a bound zmx session that no longer exists is treated as closed (an agterm one only after a minute of lists
without it: agterm may still be bringing its sessions back). So a report written just
before a crash is counted before its session's close unbinds the role. Then it starts the plugins.
Only then does it fail a plugin action that was still running (`flowd restarted while the action
ran`) and re-arm the watch of every waiting entry, so a report saved before a crash wins and an
event that arrives at once cannot start an action that is then taken for a cut-off one. Lines still
in the outbox are delivered by the next flush.

## Security model

- flowd listens on `127.0.0.1` and has no authentication. `FLOWD_HOST=0.0.0.0` opens it to the
  local network (a phone on the same Wi-Fi): then anyone on that network can drive flowd, and
  through a process with an `sh` step run commands as you. Only on a network you trust.
- `FLOWD_PUBLIC_URL` adds one more name of its own: the UI served from outside by a reverse proxy.
  Requests by that name need a session from the login plugin (Telegram: OpenID Connect with PKCE,
  an ID token signed by Telegram's key, a user in `users`); with no login plugin nothing but a page saying so is served. The
  session cookie is `HttpOnly; Secure; SameSite=Lax`, stored only as its SHA-256, 30 days. Writes
  still need `Origin` to be exactly the public address, so another site cannot use the cookie. The
  UI never shares a name (an origin) with the reports. Local and LAN requests need no login.
- A reverse proxy may rewrite `Host` to this machine's IP and drop `Origin` (a Keenetic's KeenDNS
  does both, and sends no `X-Forwarded-*`); then the proxy's address, `FLOWD_PUBLIC_FROM`, is what
  marks a request as from outside. Without `Origin`, cross-site writes are still stopped: the cookie
  is `SameSite=Lax` (not sent on another site's POST), and flowd takes only JSON bodies, whose
  cross-origin requests need a preflight flowd never grants. `X-Forwarded-*` from a client is never
  trusted.
- Spawned agents usually run with `--dangerously-skip-permissions`, and run variables are pasted
  into their prompts. So anything that can drive flowd can make an agent run code.
- Web pages are kept out: a request with a foreign `Host` (DNS rebinding) or a foreign `Origin`
  (a cross-site request) is refused with 403, and a body that is not `application/json` with 415,
  which forces a CORS preflight that flowd never answers. The UI renders evidence as a link only
  for `http(s)` URLs.
- The reports listener (`FLOWS_REPORTS_URL`) is the one meant to be reachable from outside. It
  serves `GET`/`HEAD /r/<128-bit token>/<name>` from the reports folder, and for a question page's token
  only its state (`GET /r/<token>/answer`) and a JSON answer or draft of at most 64 KB
  (`POST /r/<token>/answer|draft`); nothing else. An answer is typed into the agent that asked, like a
  message from the person ([reports](reports.md#security)). Paths are
  matched by pattern, never joined from raw input. A report is protected only by its link (no
  login), so the headers keep the link from spreading (`referrer-policy: no-referrer`,
  `x-robots-tag: noindex`), the Telegram adapter sends no link previews, and copies expire after 30
  days. A report's own JavaScript runs on the reports origin, where nothing of flowd is.
- A dropped or chosen file (`POST /api/drops`) passes the same checks and login as any other write. It lands in `/tmp/flows`, which has to be a
  folder of flowd's own user, in a folder with a random name, readable by that user only; the name is reduced to letters, digits,
  `_` and `-` before its extension. Any type is taken, and flowd only stores it: it never runs or serves one. It deletes none of them: the system clears `/tmp`.
- Local processes running as you are trusted: they could edit your files anyway.

## Design records

The decisions behind this layout are in [specs/2026-10-04-flows-design.md](specs/2026-10-04-flows-design.md)
(the system) and [specs/2026-10-04-open-source-ready-design.md](specs/2026-10-04-open-source-ready-design.md)
(docs, conventions, `flow check`). Their implementation plans are in [plans/](plans/).
