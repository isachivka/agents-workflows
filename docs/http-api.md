# HTTP API

flowd serves JSON on `127.0.0.1:7420` (`FLOWD_PORT`, `FLOWD_HOST` override), with no
authentication: by default it is reachable only from this machine, and the checks below keep web
pages out. The web UI and the
`flow` CLI use exactly this API (`src/http.ts`).

## Conventions

- Bodies are JSON objects sent with `content-type: application/json`. Any other content type on
  a `POST` or `PUT` gets **415**: a browser cannot send JSON cross-site without a preflight,
  which flowd never answers.
- A request whose `Host` is not `127.0.0.1` or `localhost` (any port), or whose `Origin` is set
  and is not flowd's own, gets **403**. That stops DNS rebinding and cross-site requests. With
  `FLOWD_HOST` set to anything but loopback, an IPv4 literal (`192.168.1.20:7420`) is accepted
  too: a name can be rebound, an IP cannot.
- Path ids are URI-encoded: run `pr-loop#3` is `/api/runs/pr-loop%233`.
- Errors: `{"error": "…"}` with **409** (the engine refused, for example `step c is not the
  current step`), **404** (no such run, process or step, or no route), **400** (bad JSON, a malformed request target, a path segment
  whose `%` escape does not decode, missing `type`); `{"errors": ["…"]}` with **409** (the definition changed on disk since `mtime`),
  **422** (the definition is invalid) or **404** (deleting a definition that does not exist). An unexpected error gives **500** `{"error": "…"}`.

## Definitions

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/processes` | | `[{name, label, labels, valid, errors, description, descriptions, repeat, maxRuns, cwd, triggers, roles, path, workspace, terminal, roleDefs, entries, openRuns, triggerErrors}]`, every file in `processes/`, each entry `{id, kind, role, waitFor, detour, step, summary, summaries, do, onFail, after, waitMs, sh, timeoutMs, retries, hold, with, waitWith, waitWhere, text, cwd, skills}`; `descriptions`: the description in each language it was written in (`{en, ru}`, `null` for a single line), `description` the first of them; `roleDefs`: `[{name, agent: claude|codex|other, beside, cwd}]`; paths under the home directory start with `~`; `with` is a plugin action's arguments, `waitWith`/`waitWhere` the wait's conditions; `triggerErrors` lists `"<type>: <error>"` for each of its trigger subscriptions that fails |
| GET | `/api/processes/:name` | | `{name, path, text, mtime, errors, object}` (`object`: the parsed YAML, or `null`) |
| PUT | `/api/processes/:name` | `{text, mtime}` or `{object, mtime}` | `{mtime}`. `mtime` is the one the edit was based on, `null` for a new file. `object` is re-serialised (comments lost). |
| DELETE | `/api/processes/:name` | `?mtime=` | `{}` |
| GET | `/api/steps` | | `[{id, valid, errors, summary, usedBy}]` |
| GET | `/api/steps/:id` | | `{name, path, text, mtime, errors, summary, body}` |
| PUT | `/api/steps/:id` | `{text, mtime}` or `{summary, body, mtime}` | `{mtime}` |
| DELETE | `/api/steps/:id` | `?mtime=` | `{}` |
| POST | `/api/steps/:id/preview` | `{body, run?}` | `{text}`: `body` rendered against that run (current entry's event included), or with no data; 409 `{error}` on a render error |
| POST | `/api/steps/:id/translate` | `{lang: "ru" \| "en"}` | `{text}`: the step's prompt translated for the person reading it (Codex gpt-6-luna by default, cached under the state directory's translations/, at most two at once, 2-minute limit). 400 bad lang, 404 unknown step, 502 `{error}` when the translator fails, with the last lines of its stderr |

A saved file is validated with the same loader as `flow check`; an invalid one is not written.

## Runs

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/runs` | `?all=1` adds finished runs; `?status=` keeps only those statuses (below) | `RunSummary[]`: without a query every open run, oldest first; with `?all=1` one list of at most 200, open runs first, each group by last update, newest first — older finished runs are not returned, except the ones the person still has to accept ([Finished tasks](concepts.md#finished-tasks)), which follow the list. 400 `{error}` for an unknown status |
| POST | `/api/runs` | `{process, bind?: {role: session}, vars?: {key: value}, inner?: [process \| "none", …]}` (vars are set before the first entry; `inner`: what runs in its `inner` entry, then in that one's — see "Nested runs" in processes.md) | `{run}`, plus `queued: {position, open, max}` when the process was at `max_runs` and the run waits in line |
| GET | `/api/runs/:id` | | `RunSummary` plus `entries` (per-entry state), `events` (newest first) and `sessions` (`{sessionId: agterm status}`) |
| POST | `/api/runs/:id/pause` · `/resume` · `/stop` | | `{run}`. A stop also interrupts the run's agents and closes the terminals flowd opened for it, after the answer ([what a stop closes](concepts.md#what-a-stop-closes)) |
| POST | `/api/runs/:id/ping` | | `{run}`; types a request to nudge whoever the current step waits on (a review, a merge) into the step's agent, or any agent of the run with a session for a human step; the run does not change. Refused (409) unless the run is running and its current step waits for an event |
| POST | `/api/runs/:id/message` | `{text}` | `{run}`; types what the person wrote on the run's page into its agent once its turn ends, like a reply in the run's messenger conversation: to the agent of the current step, else to the one that worked last. 409 when the run has ended or has no agent yet |
| GET | `/api/done` | | every finished task, accepted or not, however old, the newest ending first ([Finished tasks](concepts.md#finished-tasks)): `[{id, process, label, labels, vars, created, first, remarks, finished}]`. `vars` has only `title`, `project` and `pr`, `first` is when the run first ended (ms), `remarks` how many times a remark sent it back to work, `finished` the same as in `RunSummary` |
| POST | `/api/runs/:id/accept` | `{on, ending}` | `{run}`; the person accepts a finished task, or with `on: false` takes that back ([Finished tasks](concepts.md#finished-tasks)). `ending` is the run's `finished.ending`. 409 `{error, code: "moved"}` when the run went back to work or ended again since; 409 without a code for a run that is not accepted at all |
| POST | `/api/runs/:id/remark` | `{text, ending}` | `{run}`; a finished task back to work at its process's `remark` entry, `text` kept as it is. 400 for an empty text; 409 as for `accept`, and with `code: "off"` while flows is off |
| POST | `/api/runs/:id/autopilot` | `{on}` | `{run}`; turns a task's [autopilot](concepts.md#autopilot) on or off; on over an open question withdraws it. 400 when `on` is not a boolean, 404 for no such run, 409 for a run that is no task or has ended |
| GET | `/api/inbox` | | `{on, messages}`: `on` is whether a process takes messages (`inbox: true`), `messages` the last 50, newest first: `{id, text, created, state, run, note, answer, autopilot}`, `state` one of `new`, `started`, `passed`, `offered`, `answered` |
| POST | `/api/inbox` | `{text, autopilot?}` | `{id}`; keeps what the person wrote without choosing a run and types it to the router ([The router](concepts.md#the-router)); `autopilot: true` goes to the task it starts or reaches. 409 with no such process or while flows is off |
| POST | `/api/inbox/:id/send` | | `{run}`; the person sends an `offered` message to its run |
| POST | `/api/drops` | `{name, data}`: a file's name and its bytes in base64 | `{path}`: where flowd put its copy, for a message to name (`/tmp/flows/<random>/<name>`). Any type of file, an empty one too. **413** over 16 MB, without keeping the body; 409 when all drops together would pass 256 MB, or `/tmp/flows` is not a folder of flowd's user |
| POST | `/api/route` | `{session, ids, start? \| to? \| offer? \| reply?, vars?, note?}` | `{run?}`; `flow route`: exactly one of the four, from the router's session only; `to` an ended run reopens it at its process's `remark` entry, 409 without one |
| POST | `/api/runs/:id/nest` | `{process}` | `{run}` of the nested run; starts `process` in the run's current `inner` entry, on that entry's agent. Refused (409) when the run is not waiting on a bare `inner`, or the process cannot run there (no matching role, invalid, repeating); the `inner` keeps waiting |
| POST | `/api/runs/:id/vars` | `{vars: {k: v}}` | `{run}` |
| POST | `/api/runs/:id/entries/:entry/done` · `/failed` | `{note?, evidence?, iteration?, attempt?}` | `{run}`; closes the entry as the human (`failed` needs a note). `iteration` and `attempt` (the run's `iteration` and `currentAttempt` the person saw) pin it: when the run has moved on to another round or attempt, it is refused instead of closing that one. The UI always sends them |
| POST | `/api/runs/:id/entries/:entry/skip` | `{note}` | `{run}`; a skip needs a reason |
| POST | `/api/runs/:id/entries/:entry/retry` · `/goto` | | `{run}` |
| POST | `/api/runs/:id/reopen` | `{entry, note?}` | `{run}`; an ended run back to work at `entry`, its agents asleep with their conversations until the run next needs them (`flow reopen`). 409 on an open run (`goto` there; a `goto` on an ended run is refused and points here), a nested run, an unknown entry |
| POST | `/api/skip` | `{session? \| run?, note}` | `{run}`; skips the current step of `run`, or of the session's top run (`flow skip`) |
| GET | `/api/runs/:id/entries/:entry/prompt` | | `{text}`, what `flow show` prints for that entry |
| POST | `/api/runs/:id/roles/:role/rebind` | `{session}` | `{run}`. 409 when the session holds another role of this run (one session plays one role of a run) or is bound to another open run |
| POST | `/api/runs/:id/roles/:role/respawn` | | `{run}`; a new agent takes the role's step, and the agterm session it replaces is closed |
| POST | `/api/runs/:id/roles/:role/restore` | | `{session}`; reopens the role's conversation in a new agterm session and focuses it: Claude with `<spawn> --resume <id>` (found in `~/.claude/projects`), Codex with `<spawn> resume <id>` (found in `~/.codex/sessions`), by the step lines flowd typed into it; an open session is just focused. The run does not change, except that a role asleep (`hibernate`) is bound to the new session: awake again. In a process with [`restore`](processes.md#process-keys) an ended run is open again at that step and holds the session. There it also answers 409 when agterm cannot list every session (nothing is opened), for a role with `beside`, a nested run, and an ended one while flows is off. 409 when the role is not Claude or Codex in agterm, or no conversation is found |

**Runs by status.** `GET /api/runs?status=queued` (several: `status=queued,paused`). The statuses are
`queued`, `running`, `paused`, `needs-human` (open) and `done`, `stopped` (finished). With only open
statuses the filter runs over every open run (no limit, oldest first). With `done` or `stopped` among
them it runs over the list of 200, so a finished run past it is not returned; open runs
asked for in the same request come in that list's order. `all` is ignored when `status` is given; an empty
`status=` (or empty items, `status=queued,`) is no filter. An unknown status is
`400 {"error": "unknown run status \"x\": use queued, running, paused, needs-human, done or stopped"}`.
`flow ls --status` sends the same parameter.

`RunSummary`: `{id, name, label, labels, process, asleep, iteration, status, pausedBy, reason, current, currentStatus, currentKind, currentAttempt,
waitingOn, roles, vars, needsYou, agentWait, waitUntil, card, said, review, parent, child, heldBy, lineHeld, queue, finished, returned, inbox, agents, resumable, autopilot, restores, created, updated, plan}`, where `created` and
`updated` are ms, when the run was created and last saved, `name` what a person calls the run
(`<title> · <label>`, else `<label> · DD.MM HH:MM`), `label` its process's `label` (else its name), `labels` that name in each language it was written in (`{en, ru}`, `null` when there is only one), `asleep` the roles `hibernate` put to sleep, `plan` lists every entry as
`{id, kind, role, detour, waitFor, status, step, summary, summaries, do, startedAt, note, onFail, after, waitMs, sh, child}`
(`summary`: the step's summary, `null` for actions and waits; `summaries`: its translations so far, under `ru` and `en`; `onFail`: `"human"`, `"retry"`,
`"end"` or `{goto}`; `after`: `{goto}` or `null`), `agentWait` is `{note, human, since}` while the
current entry's agent declared a wait (else `null`), `waitUntil` is when a pause entry ends (ms),
`heldBy` is `{hold, run}` while the current entry queues for a `hold` (`run`: who has it), `lineHeld` is
`{role, reason, since}` while the run stands still and that is what it waits for the person with: a line for that agent has waited 10 minutes
(`reason`: `covered`, `draft`, `preview`, `unclear`, `unreachable` or `missing`), or the agent has waited that long for an answer in its terminal (`asks`); else `null`, `queue`
is `{position, open, max}` for a run with status `queued` (waiting for a free slot), `finished`
is `{ending, at, accepted, report}` for a run that is `done`, not nested, and whose process has [`remark`](processes.md#process-keys) (`ending`: the id of
its last `flow.run.done` event, `at` when that was, `report` the note of the agent step that finished last, or `null`; else `null`), `returned` is `{text}`, the person's words, from a remark until the run's first agent begins on it (else `null`), `inbox` is true for the router's run, `autopilot` is `true` or `false` for an open task, else `null` ([Autopilot](concepts.md#autopilot)), `agents` is `{role: "claude" | "codex" | "other"}`, `resumable`
lists the roles a `restore` can bring back, `card` is `{texts, made}` (`texts`: `{goal, now, done}` under `ru` and under `en`, `done` may be `null`; `made` is ms) and `said` the end
of the agent's last message, both `null` while cards are off or nothing was read yet ([Run cards](concepts.md#run-cards)), `review` the id of the
open `flow review` the run waits on (else `null`), `parent` is the run a nested run works in (else
`null`), `child` the nested run open on the current `inner` entry (also per entry in `plan`), (Claude and Codex agents in agterm), and `needsYou` is true for a `needs-human`
run, one standing on an open human step, one whose agent waits with `human: true`, one waiting
on an `inner` entry with nothing nested and nothing chosen by `--inner`, or one that stands still (`lineHeld`).

## Agents and events

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/show` | `?session=` or `?run=&entry=` | `{text}` |
| POST | `/api/report` | `{session?, run?, entry?, outcome: "done"\|"failed", note?, evidence?, human?}` | `{run}`. Without `run` and `entry` the step is found from `session`. `human: true` reports as the human and then needs `run` and `entry`: it is refused without them. |
| POST | `/api/vars` | `{session? \| run?, vars}` | `{run}` |
| POST | `/api/wait` | `{session? \| run+entry, note, human?, links?, file?}` | `{run}`. The agent ends its turn on purpose (`flow wait`); `links` and `file` go to the person with the note, need `human`, and are checked as in `/api/say`; refused like `/api/report` for anything but the caller's active, delivered agent step, or without a `note`. |
| POST | `/api/publish` | `{file}` | `{url}`. A copy of the file under an unguessable link on the reports listener (`flow publish`). 400 without `file`; 409 when reports are not served, the file is missing, not a file, or too big. |
| POST | `/api/ask` | `{session? \| run? + entry?, file \| link, note}` | `{url, chat?}`; `flow ask`: publishes the fragment as a question page (the reports listener, or the pages adapter makes it), posts it, sets the step's human wait; `chat` says why the link was not posted. `link` is a page the agent made, read by the pages adapter. 400 without `file` or `link`, or `note`; 409 with neither a pages adapter nor the reports listener, `link` without an adapter, both `file` and `link`, the adapter's error, for a whole page, outside an agent's step |
| POST | `/api/review` | `{session? \| run? + entry?, note, file \| diff: {cwd, revs, paths}, cards?}` | `{id, chat?}`; `flow review`: opens the review over the role's agterm session and sets the step's human wait; `chat` says why the conversation was not told. 400 without a note or with a malformed diff, 409 when refused |
| POST | `/api/say` | `{session? \| run?, text, file?, links?}` | `{}`. Writes to the run's conversation in the messenger (`flow say`); an `.html` file goes as a link when reports are served; each of `links` on a line of its own after the text; the root run's conversation for a nested run, opened if needed. 400 without `text` or with `links` not a list of strings; 409 with no messenger set up, no such run, a missing file, a link that is not http(s) or that the pages adapter refuses, or the messenger's error. |
| POST | `/api/events` | `{type, run?, entry?, outcome?, data?}` | `{}` or `{run}`. Without `run` the event is a broadcast. |

## Sessions, plugins, the daemon

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/sessions` | | `[{id, name, cwd, workspace, status?, title?}]` from `agtermctl tree --json`, then flows' zmx sessions (`zmx list` in its own directory; also those of ended runs, kept for a look), a zmx session with `attach` (the command that attaches a terminal). Only these fields: a zmx session's labels stay inside flowd |
| POST | `/api/sessions/:id/focus` | | `{}`; selects that session in agterm and brings agterm to the front in macOS (`open -a agterm`) |
| GET | `/api/sidebar` | | what [`flow sidebar`](cli.md#flow-sidebar) needs: `{row, router}`, its row's session or `null`, and the router's `{session, name}` or `null` |
| POST | `/api/sidebar` | `{session}` | flowd sets that row's dot from now on; 409 for a session it does not see in its agterm or an agent's, 400 without one |
| GET | `/api/switch` | | `{off}`: when flows was switched off (ms), or `null` while it is on ([Flows off](concepts.md#flows-off)) |
| POST | `/api/switch` | `{on: true\|false}` | `{off}` after the switch; anything but a boolean is 400 |
| GET | `/api/cards` | | `{on, error}`: whether [run cards](concepts.md#run-cards) are written, and the last failure still standing, `{text, at}` or `null` |
| POST | `/api/cards` | `{on: true\|false}` | the same after the change; 400 for anything else |
| GET | `/api/plugins` | | `{core: [core event types], plugins: [{name, source, events, actions, lastError, lastErrorAt, watches}]}`; `lastError` is the newest error still standing (`null` once what failed works again), `lastErrorAt` when it happened (ms); each watch is `{run, entry, type, processes, error}`, with `run` and `entry` null and `processes` set for a trigger subscription |
| POST | `/api/restart` | | `{}`, then flowd exits; launchd starts it again |
| GET | `/api/stream` | | Server-sent events: `data: runs` when any run changed, `data: defs` when definitions were reloaded. The web UI re-fetches its live lists on them at most once a second (the first at once), so a busy run does not make an open page download the whole runs list per event |

## Logging in (public name only)

Only for requests whose `Host` is `FLOWD_PUBLIC_URL`'s ([Logins](plugins.md#logins)):

| Method | Path | Returns |
|---|---|---|
| GET | `/login` | The login page: the login plugin's button, or how to set one up. |
| GET | `/auth/<plugin>` | The provider's callback: on a pass, the `flows_session` cookie and `302 /`; else 403 with the reason. |
| POST | `/logout` | `{}`; ends the session and clears the cookie. |

Without a session every other page redirects to `/login` and `/api/*` answers 401.

## Hook endpoints

Called by `flow agterm-hook` and `flow claude-hook`. Both answer `{}` at once and process the
event afterwards.

| Method | Path | Body |
|---|---|---|
| POST | `/agterm` | `{kind, status, session}`: `kind` `session.closed` closes the session; anything else records `status` (`active`, `completed`, `idle`, `blocked`) |
| POST | `/claude` | `{event: "compacted", session}` |

## Static files

Any other `GET` outside `/api/` serves a file from `ui/` (`/` is `index.html`). Served types: html, js, css, svg, json, png, ico, webmanifest, woff2.
