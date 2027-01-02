# Steps and processes reference

Every key of a step file and a process file, how a run moves through them, and what the
validator checks. The ideas behind them are in [concepts.md](concepts.md).

## Files

Definitions live in `$FLOWS_HOME` (default `~/.config/flows`; the `FLOWS_HOME` environment
variable overrides it). It may be a git repository.

```
$FLOWS_HOME/
  steps/<id>.md            a reusable step
  processes/<name>.yaml    a process
  plugins/<name>.ts        your plugins (see plugins.md)
  plugins.yaml             plugin configuration, one mapping per plugin name
```

Step ids, process names and an entry's explicit `id:` match `^[a-z0-9][a-z0-9-]*$`: lowercase
letters, digits and dashes, not starting with a dash (`review-pr`, not `review pr`). An entry id
flowd computes from `do` or `wait_for` keeps its dot (`slack.post`, `gh.merged`). flowd notices saved files by itself (within about 300 ms) and the UI
updates.

## Step files

```markdown
---
summary: The lead reviews the dev's commits
---
Review the new commits in {{vars.worktree}} against "{{vars.task}}". Run the tests yourself.
Something to fix: `flow failed --note "<what to fix>"`. Good: `flow done --note "<verdict>"`.
```

- `summary` (required): the headline a person reads for that step in the UI. Write it as a plain sentence saying who does what ("The dev fixes red CI"), not a label.
- `notify` (optional): what the run's conversation in the messenger is told about this step — see
  [Messages to the person](#messages-to-the-person).
- `skills` (optional): the skills the agent needs for the step, `[deliver, aqa]` (`plugin:skill` for a plugin's). A skill named only in the prompt arrives inside `flow show`'s output, where an agent reads it as text and may not load it. These are named in the line flowd types, the person's own message, as the agent loads them: `/deliver /aqa` for Claude, `$deliver $aqa` for Codex. `flow show` lists them too.
- The body is the prompt an agent reads with `flow show`. It must not be empty.

Placeholders, substituted when the step starts (`src/template.ts`, `renderData` in `src/engine.ts`):

| Placeholder | Value |
|---|---|
| `{{run.id}}` | `pr-loop#3` |
| `{{run.process}}` | `pr-loop` |
| `{{run.iteration}}` | `2` |
| `{{run.date}}` | `2026-10-08`, the local day the run started |
| `{{vars.<key>}}` | a run variable set with `flow set key=value` |
| `{{event.type}}` | the type of the event that woke this entry |
| `{{event.outcome}}` | `done` or `failed`, if the event had one |
| `{{event.data.<key>}}` | a field of that event's data |

There is no logic, only substitution. An object renders as JSON. A missing value is an error: the
step does not start and the run goes `needs-human` with `{{vars.x}} has no value`. Only an entry
that an event woke has `{{event.*}}`: an agent step or action with its own `wait_for`, or the first
entry of a run that an `on:` trigger started, in its first iteration. A human step's event closes
it, so its prompt never has one.
The validator rejects `{{event.*}}` in any other step body or `text` (also on the first entry
when the process repeats), and in a string of any `with` (an action's or a `wait_for`'s), where it never
works: `with` is rendered from the run and its vars only. A manual or
cron start of a triggered process, or a `goto` back to its first entry, has no event either: the
step then stops the run with a render error.

## Standard variables

Names every process and agent uses the same way, so the UI and plugins can rely on them.

| Name | Holds | Read by |
|---|---|---|
| `pr` | the URL of the run's pull request (GitHub) or merge request | the UI's "Open the PR" button on every run card and the run page, and, for a run without `project`, the repository name (without its owner) beside the process's; `gh.checks`, `gh.merged`, `gh.review` waits (as their default PR); a run started by a `gh` trigger gets it automatically |
| `project` | the folder of the project the run works in (`~/code/shop`), not a worktree's | the UI: its last part (`shop`) stands beside the process's name wherever a run is listed or open |
| `slack_thread` | the link to the Slack thread about this work, once there is one | the UI's "Slack thread" button on run cards, on a human step and in Finished today |
| `issue` | the key of the run's issue in a tracker (`AB-123`), for steps' commands | the UI's issue button and the run's details, linked to `issue_url` |
| `issue_url` | the link to that issue's page | the UI: the issue button on run cards and the run page, and `issue` in the details links there. Without it the UI takes the first variable holding a tracker-issue link (`…/browse/AB-123`) |
| `title` | what the run works on, in words: the PR's title, or the task's before there is a PR | the UI and the run's name in the messenger, to tell runs apart. flowd fills it from the PR (through the `gh` plugin's `title`) when `pr` is set and re-reads it every 10 minutes, so a renamed PR renames the run; a run started by a `gh` trigger has it from the event. Before a PR, an agent sets it: `flow set title="…"` |

Agents set `pr` the moment the work has a PR (`flow set pr=<url>`), and `slack_thread` the moment
a Slack thread about it appears, whether or not the step asks; the `flow` skill tells them so, and
`flow set` hints when such a link goes under another name. When a
run has no `pr`, the UI falls back to the first variable holding a PR-shaped URL (`…/pull/<n>`,
`…/merge_requests/<n>`), never to any other link; likewise for `slack_thread` and
`https://<team>.slack.com/archives/…` links.

## Process keys

| Key | Type | Default | Meaning |
|---|---|---|---|
| `label` | string or `{en, ru}` | the process name | What a person calls it, in their language (`Frontend errors, daily`), or in both of the UI's languages: `{en: Daily errors, ru: Ошибки за день}`. The UI shows the one in its own language; the first one written is the name everywhere else, and in the UI when its language is missing. The UI shows it for the process, and a run's name is built from it: `<title> · <label>`, or `<label> · DD.MM HH:MM` (when the run was created) for a run without a title. A messenger's conversation for the run carries that name. |
| `description` | string or `{en, ru}` | required | One line that says what it does, shown in the UI, or one in both of the UI's languages: `{en: Finds errors, ru: Ищет ошибки}`. The UI shows the one in its own language; the first one written is the description everywhere else, and in the UI when its language is missing. |
| `cwd` | string | required | Working directory of spawned agents. `~` is expanded. |
| `workspace` | string | the process name | The agterm workspace its roles spawn into, free text (`Log sync`). Several processes may share one. |
| `window` | string | the window that holds `workspace`, else the frontmost | The agterm window, by name, its roles spawn into (`Reels`): a factory's sessions stay out of the window the person works in. When no open window has that name, flowd makes one, minimized to the Dock, so it never comes in front; a closed window of that name (its sessions are gone) is deleted first. Not for `terminal: zmx`. |
| `terminal` | `agterm` or `zmx` | `agterm` | Where its roles' agents run: agterm sessions, or headless zmx sessions flowd runs itself (named `flows-<process>-<n>-<role>-<k>`; the terminal button attaches one in agterm; see [Sessions and roles](concepts.md#sessions-and-roles)). Only new spawns follow an edit. |
| `repeat` | boolean | `false` | Start a new iteration after the last entry instead of finishing. |
| `inbox` | bool | `false` | This process is the router: its one run takes what the person writes on the home screen without choosing a run, and sends it on with [`flow route`](cli.md#flow-route). It has exactly one step, with an agent role, that never ends; no `wait_for`, no `repeat`, `terminal: agterm`. flowd starts the run with the first message and brings it back, with its conversation, when it was closed. See [The router](concepts.md#the-router). |
| `talk` | role | | Who gets what the person writes to a running run, whoever's step it is (a second agent's, a wait). Without it, and when the run has stopped for the person, the step's agent gets it, or the one that worked last. |
| `remark` | entry id | | Where an ended run takes the person's remark and goes on. The router's [`flow route … --to RUN`](cli.md#flow-route), or the person's own words under the finished run on the home screen ([Finished tasks](concepts.md#finished-tasks)), then reopens the run at this entry, as [`flow reopen`](cli.md#flow-reopen) does, with the words in `vars.remark`, the router's note in `vars.note` (empty when there is none) and the remark's number, from 1, in `vars.remarks`; failures of that entry and the ones after it are counted from zero. Without the key such a message is refused, and a finished run does not wait to be accepted. |
| `restore` | entry id | | A human step: where an ended run goes back to when the person restores its agent's session. The run is open again and holds the window; the person talks to the agent there and closes the step. With the key no window of flowd's is left without a run: one it opened for a run of this process, and that no open run holds, closes once its agents' turns are over, whichever way the run ended, also after a restart of flowd or a close that failed. So does one the person bound to the run by hand, if it stands in the process's `workspace` and the run kept it to the end. A window in another workspace, one no run was given, or one a retried spawn only recognised by its name, stays. Only a role with a window of its own is restored, not one with `beside`. Not for `terminal: zmx`. See [A session and its run](concepts.md#a-session-and-its-run). |
| `notify` | mapping or `false` | | What the run's conversation is told when the run ends: `{end, done_text, stopped_text}`; `false` silences all of flowd's notices for its runs. See [Messages to the person](#messages-to-the-person). |
| `max_runs` | integer ≥ 1 | `1`; none with `max_working` | Runs open at once. A start by hand or by an event beyond it is `queued` and starts by itself, oldest first, when one of them ends; a cron start is skipped. |
| `max_working` | integer ≥ 1 | | Runs *working* at once: a run parked — on a wait (`wait_for`, a pause, a nested run), queued for a `hold`, at a human step, after `flow wait --human`, paused or stopped for the person — does not count, so a queued run starts as soon as one parks. A parked run that wakes goes on even over the limit. For a factory whose runs wait long on a person (a review): `max_working: 4` keeps four agents busy however many runs wait. With `max_runs` too, both apply. |
| `hibernate` | duration | | Opt-in, only for the process that declares it (or an entry: its own `hibernate` wins where the run is parked). A run parked (as for `max_working`) longer than this has each Claude or Codex agent idle that long since its last turn ended put to sleep (an agent woken by Wake or the person's message while the run stays parked gets the full time again): flowd finds its conversation on disk, records it in the run, unbinds the role and closes the session. The next line to that role — its next step, a `do:` action, the person's message — opens a new session with `claude --resume <id>` (`codex resume <id>`) and the line, so the agent goes on with its whole context. The run page shows the role as asleep, with Wake. When a run of such a process ends done, its agents' sessions close once their last turn is over (a stop closes [what flowd opened](concepts.md#what-a-stop-closes), at once). Not for `terminal: zmx`, split-pane roles, nested runs or runs with one inside; an agent mid-turn or in a plain `flow wait` stays awake. An agent waiting for the person never sleeps, even under a `pause_on` pause: its step is in `flow wait --human`, or the run needs the person; its terminal is the conversation the person is in. For factories whose runs wait hours on a person. |
| `respawn_lost` | boolean | `false` | Opt-in. An agent whose session closes within the first 10 minutes of its step, before it reported or waited, is started again once instead of the run stopping for you (`role … session closed`): for factories where something else may close a fresh session. A second loss in the same step stops the run as usual. |
| `pause_on` | `{on, with?, where}` | | Opt-in. A standing subscription to a plugin event, like a trigger's: an event that matches `where` pauses the process — its running runs pause (marked as the switch's), an agent mid-turn gets Esc and a line to tidy up and end its turn, idle agents sleep at the next tick, new starts queue — and one that does not match resumes it: only the runs it paused go on, an agent stopped mid-step is told to carry on, the queue moves. `pause_on: {on: reels.switch, where: {allowed: false}}`. Time paused (by this or by the person) does not count toward a step's timeout. After a flowd restart the pause holds until the plugin reports the switch, and an agent that starts working in a run the switch paused is stopped too. |
| `triggers` | list | none | Automatic starts, see below. Manual starts always work, and `flow start <name> --var k=v` gives them vars before the first step. |
| `roles` | mapping | none | Agent roles, see below. |
| `steps` | list | required | The entries, in order. Must not be empty. |

## Roles

```yaml
roles:
  lead: {spawn: "claude --dangerously-skip-permissions"}
  dev:  {spawn: "claude --model sonnet", cwd: "{{vars.worktree}}"}
```

| Key | Meaning |
|---|---|
| `spawn` | Required. The command that starts the agent. It runs as `/bin/zsh -lc '<spawn> <first line>'`: a login shell, so `claude` is on `PATH`, but your `.zshrc` aliases are not loaded. Write `--dangerously-skip-permissions` yourself if you want it. The program decides how flowd talks to it: `claude` (Claude Code), `codex` (Codex CLI: `codex --dangerously-bypass-approvals-and-sandbox`), or anything else, typed to the same way. A Codex agent is started with `--no-daemon` (Codex's shared background server keeps the environment of the session that started it, so `flow` in the agent would see another session), gets `$flow` and the step's skills as `$name` in each step line, its folder-trust question answered, `/clear` as for Claude, and no `do: compact` (Codex reports no end of a compaction; `flow check` refuses it). Codex's turns reach flowd through agterm's Codex status hook, so a Codex role needs `terminal: agterm`. |
| `cwd` | Optional template, rendered when the role is spawned. Defaults to the process `cwd`. |
| `name` | Optional template for the agterm session name, rendered when the role is spawned: `run` (with `{{run.date}}`), `vars` and `{{role}}`. Defaults to `{{run.id}} {{role}}`. A daily run reads well as `"sync {{run.date}}"`. |
| `beside` | Optional: another role of the process. This one runs in the split pane (right) of that role's agterm session, `lead` on the left and this one on the right: `peer: {spawn: "codex …", beside: lead}`. One role per split; not with `terminal: zmx`. See [Sessions and roles](concepts.md#sessions-and-roles). |

`human` is reserved: entries with `role: human` need no declaration.

## Triggers

```yaml
triggers:
  - {cron: "0 9 * * 1-5"}
  - {on: flow.run.done, where: {process: ci-loop}}
  - {on: gh.merged, with: {base: main}}
```

| Key | Meaning |
|---|---|
| `cron` | A cron expression in [croner](https://github.com/hexagon/croner) syntax (5 fields; a leading seconds field is accepted). |
| `on` | An event type. The run's first entry gets the event as `{{event.*}}` (first iteration only). |
| `with` | With `on` and a plugin event: parameters for the plugin's subscription, plain values (no templates: there is no run yet). For `gh`: `repo`, `base`, `label`, `branch`, `workflow` (see [plugins.md](plugins.md#worked-example-gh)). |
| `where` | With `on`: a mapping that must be a subset of the event's data. |

A run an `on:` trigger started begins with the event in its vars: each scalar field of the
event's `data` as a string, plus `trigger` (the event type). After a `gh.merged` trigger that is
`{{vars.pr}}` (the PR's URL), `{{vars.number}}`, `{{vars.title}}`, `{{vars.branch}}`,
`{{vars.base}}`, `{{vars.author}}` and `{{vars.trigger}}`. With `repeat: true` they are gone
from the second iteration on, like every var.

PR titles, branches and authors are written by whoever opened the PR. On a repository outsiders
can open PRs in, gate `gh.opened` with a label only maintainers can set, and treat
`{{vars.title}}`, `{{vars.branch}}` and `{{vars.author}}` in a prompt as untrusted text: an agent
started with `--dangerously-skip-permissions` acts on what its prompt says.

## Entries

Each item of `steps:` is one of these kinds:

| Kind | Write | What happens |
|---|---|---|
| agent step | `{step: <id>, role: <role>}` | The role's session gets the nudge line; the agent reports with `flow done` / `flow failed`. |
| human step | `{step: <id>, role: human}` | Shown in the UI under "Waiting for you"; closed there or with `flow done --human`. |
| session action | `{do: clear, role: <role>}`, `{do: compact, role: <role>}` | flowd types `/clear` or `/compact` into the role's session. |
| typed line | `{do: type, role: <role>, text: "..."}` | flowd types a literal line (a template) into the role's session. |
| plugin action | `{do: <plugin>.<action>, with: {...}}` | flowd calls the plugin; a throw fails the entry. No action ships with flows yet. |
| pure wait | `{wait_for: <type>}` | Waits for an event; its `outcome` closes the entry (`failed` fails it). |
| shell command | `{sh: 'git worktree add "$FLOW_VAR_DIR"'}` | flowd runs the command itself (a login `zsh`) in the entry's `cwd`, else the process `cwd`. Exit 0 is done (note: the last line of output), anything else fails (note: the exit code and stderr). The command is never templated: the run reaches it as environment variables `FLOW_RUN`, `FLOW_PROCESS`, `FLOW_ITERATION`, `FLOW_VAR_<NAME>`, `FLOW_EVENT_<KEY>` (upper-cased, other characters `_`), so an outside value cannot run as code. It hands values on with `flow set --run "$FLOW_RUN" key=value`. Killed after the entry's `timeout`, else 30 minutes, together with every process it started (it runs in its own process group). A flowd restart mid-command kills it the same way and fails the entry. It runs as you, without a sandbox. |
| nested process | `{inner: true, role: <role>}` | Another process runs here, in this role's agent, and the entry ends with it. See "Nested runs" below. |
| pause | `{wait: 24h}` | Waits that long, then is done and the run moves on. The clock is kept in the database, so a flowd restart does not reset it. A human can end it early (`done`, `skip`) or restart it (`retry`). |

Keys on any entry:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | the `step`, else the `do`, else the `wait_for` type, else `wait`, else `sh`, else `inner` | Unique in the process; `goto` targets it. Two entries with the same step or action need explicit ids. An explicit id is a name: lowercase letters, digits and dashes. |
| `step` | string | | A step id (a file in `steps/`). |
| `role` | string | | A declared role, or `human`. |
| `do` | string | | `clear`, `compact`, `type`, or `<plugin>.<action>`. |
| `text` | string | | The line for `do: type`. |
| `with` | mapping | `{}` | Arguments for a plugin action. String values are templates over `run` and `vars` (no `{{event.*}}`). |
| `wait_for` | string or mapping | | An event type, or `{on: <type>, where: {...}, with: {...}}`. On an agent step or an action it waits, then the step starts. On a human step the event closes it (`failed` fails it), and a human can close it first. Alone it is the entry's whole job. `with` (templates over `run` and `vars`) goes to the plugin's watch, for example `{pr: "{{vars.pr}}"}`. |
| `on_fail` | `human`, `retry`, `end` or `{goto: <id>}` | `human` | What a failure does: stop for a human, run the entry again, end the iteration quietly ("nothing to do"), or jump. |
| `retries` | integer ≥ 0 | `3` | Failures of this entry allowed per iteration. One more stops the run for a human, whatever `on_fail` says (except `end`, which never counts). |
| `after` | `{goto: <id>}` | | When the entry is done, jump there instead of advancing. |
| `detour` | boolean | `false` | Normal advancing skips this entry; only a `goto` reaches it. A detour needs `after`. |
| `sh` | string | | A shell command flowd runs (see the kinds above). Only on its own (no `step`, `do`, `wait`, `role`); a `wait_for` before it is allowed. |
| `cwd` | string | the process `cwd` | For `sh` only: where the command runs. A template over `run` and `vars`. |
| `wait` | duration | | A pause: `30s`, `10m`, `2h`, `1d`. Only on its own (no `step`, `do`, `wait_for`). |
| `timeout` | duration | none | `30s`, `10m`, `2h`, `1d`. An entry `active` or `waiting` longer than this fails. Time queued for a `hold` does not count. |
| `hold` | name | | Something only one run at a time may use, such as a shared test environment: `hold: desk-1`. See "Holds" below. |
| `hibernate` | duration | the process's | How long a run parked on this entry keeps its idle agents before they sleep (see the process's `hibernate`); over the process's value, and opt-in on its own: `hibernate: 0s` on a review wait closes the agent as soon as its turn ends there. |
| `notify` | mapping | | What the run's conversation is told about this entry: `{waits, waits_text, done, done_text}`, over the step file's `notify` key by key; works on every kind of entry. See [Messages to the person](#messages-to-the-person). |
| `inner` | `true` | | Another process runs here, in the agent of this entry's `role` (a nested run). With `role`, and optionally `timeout`, `on_fail`, `retries`, `after`, `detour`; nothing else. See "Nested runs" below. |

## Messages to the person

With a messenger set up ([chat adapters](plugins.md#chat-adapters)), flowd itself tells the run's
conversation three things. Each can be turned off and worded with a template:

| Message | When | Switch | Default |
|---|---|---|---|
| waits | the run comes to need the person: its current entry is a human step, an agent's `flow wait --human`, a bare `inner`, the run stopped for the person, or it [stands still](concepts.md#delivery-to-agents) | `notify.waits` of the step file or the entry | on — `<run.id> waits for you: <note>`, then `vars.pr` on its own line when set |
| done | an entry's status turns `done` (not `skipped` or `failed`) | `notify.done` of the step file or the entry | off — `<run.id>: <step.id> done[: <note>]` |
| end | a root run ends, if it has a conversation; the conversation is closed after it either way | `notify.end` of the process | on — `<run.id> is done`, `<run.id> was stopped[: <reason>]` |

`notify: false` on a process turns all three off for its runs: flowd opens no conversation for them
(a factory of many small runs), and no banner calls the person. An agent's `flow say` is refused too (`<process> keeps out of
<messenger> (notify: false): nothing was sent`): the process stays out of the messenger entirely.

`notify.waits: false` silences a plain wait. One whose agent gave the person something to look at (`flow ask`,
`flow review`, `flow wait --human` with `--link` or `--file`) still reaches them. Links a `waits_text` does not hold
are put under it. That content is the agent's own word: in a nested run it goes by the root process's `notify: false`,
as `flow say` does, not by the nested one's. With [`away_after`](plugins.md#chat-adapters) set, "waits" goes to the computer first, as a banner.

```yaml
# steps/plan.md
---
summary: The lead writes the plan
notify: {waits_text: "{{run.title}}: план ждёт тебя — {{note}}", done: true, done_text: "План готов: {{note}}"}
---
```

```yaml
# processes/weekly.yaml
notify: {end: true, done_text: "Неделя {{vars.week}} посчитана", stopped_text: "{{run.id}} остановлен: {{reason}}"}
steps:
  - {id: apply, sh: './apply', notify: {done: true, done_text: "Применено: {{note}}"}}
```

Texts are templates, as in prompts:

| Path | Value |
|---|---|
| `run.id`, `run.process`, `run.n`, `run.iteration`, `run.date`, `run.title` | the run (`run.title` is `vars.title`, empty when unset) |
| `vars.<name>` | the run's vars |
| `step.id`, `step.summary` | the entry (the summary is the step file's, empty for others) |
| `note` | waits: the wait's note, else the stop reason, else the step's summary; done: the report's note; stopped: the reason |
| `reason` | the run's reason (stopped, stopped for the person), empty otherwise |

A text that cannot be rendered (a missing var) falls back to the default and flowd logs which
placeholder was missing, so a typo never silences a notice. An entry's `notify` overrides its step
file's key by key. A nested run posts into its root's conversation with its own settings; its end is
not posted (the root goes on). What agents write themselves (`flow say`) is the prompt's business.

## How a run moves

From `src/engine.ts`:

- **Advance.** When an entry is done, the run goes to the next entry that is not a detour, or to
  `after.goto`. Past the last entry the iteration ends.
- **Fail.** `on_fail` applies. `end` ends the iteration as if past the last entry: the run is
  `done`, or with `repeat` the next iteration starts; nobody is asked. `retry` enters the entry again. `{goto: X}` resets X and every
  entry from X through the failed one to `pending` (for a forward goto, X only), keeping their
  attempt and failure counts, then enters X. More than `retries` failures of one entry in an
  iteration stops the run.
- **Holds.** An open run holds a name while its current entry has that `hold`, whatever the
  entry's status: running, waiting, failed and waiting for you, or paused. Consecutive entries
  with the same `hold` keep it. Another run (of any process) entering an entry with that name
  queues: the entry is `waiting`, nothing reaches its agent, no watch or pause starts, and the UI
  and `flow ls` say who has the name. When the holder moves past its holding entries, finishes or
  is stopped, the run that queued first takes the name and its entry starts as usual.
- **Iteration end.** Without `repeat` the run is `done` and emits `flow.run.done`. With
  `repeat: true` it emits `flow.iteration.done`, bumps the iteration, resets every entry and
  clears the vars. What a process must remember between iterations belongs in its project's
  files. A repeating iteration that finishes without waiting for anything (for example only a
  `clear` on a role with no session) stops the run instead of looping. So does a `goto` loop of
  entries that finish at once (`type`, `clear`, a skipped `inner`): the run needs a person, with
  `<entries> go round without waiting for anything …` as its reason, and nothing the loop would have
  typed goes out. A loop that passes through an entry that waits (an agent step, `wait_for`, `sh`,
  a delay) is fine.
- **Human overrides**: mark the current entry done or failed (UI, or `flow done|failed --human`),
  skip it (a skip needs a reason), retry it, or go to any entry (UI or HTTP API). An ended run
  comes back with `flow reopen RUN --at ENTRY`: vars kept, that entry on starts over, its agents
  resume their own conversations when the run next sends them a line ([cli](cli.md#flow-reopen)).
  A process with `remark` also takes a remark on an ended run from the router, and on a finished one from the home screen (see Process keys).
- **Nested runs.** See the next section.
- **Back on track by talking to the agent.** An agent step that failed and stopped the run stays
  the agent's: tell the agent in its session how to go on, and once it is done its own
  `flow done` resumes the run at the next entry.

## Nested runs

Several processes can drive one agent, one inside the other, without a process per combination.
A process marks the place with an `inner` entry; which process runs there is chosen at start or
later:

```yaml
# tracker.yaml: find the issue, let any process do the work, move the issue on
steps:
  - {step: tracker-find, role: dev}          # flow set issue=KEY
  - {inner: true, role: dev}
  - {step: tracker-transition, role: dev}    # reads {{vars.issue}} and {{vars.pr}}
```

```sh
flow start tracker --inner pr --bind dev=$AGTERM_SESSION_ID   # pr runs at inner
flow start tracker --bind dev=$AGTERM_SESSION_ID               # waits at inner …
flow start pr --bind dev=$AGTERM_SESSION_ID                    # … until a run starts on that agent
flow skip --note "nothing to nest"                             # … or it is skipped
```

- **The stack.** A run on an `inner` entry lends that role's session to one nested run, which is
  bound to the same session. The session's events and commands (turn ends, `flow done/set/wait`,
  `flow show`, ping) belong to the top run: the nested one while it is open. Nesting goes as deep
  as the processes have `inner` entries.
- **Choosing.** `--inner` names the processes in order, outer to inner: `flow start a --inner b
  --inner c` runs `b` in `a`'s `inner` and `c` in `b`'s. `none` skips that `inner`. A chain that
  cannot be placed is refused at start. Without `--inner` the run waits at `inner`; a start with
  `--bind <role>=<that session>` then becomes the nested run. Such a start made earlier, while the
  run has not reached its `inner` yet, is taken as the choice for it, as `--inner` would have been:
  nothing starts then, `flow start` prints `<process> will run inside <run> when it reaches inner`,
  and the nested run starts there. It is refused when something is already chosen, with `--var`
  (those could not be kept), or when no `inner` for that agent is ahead.
- **Roles.** The nested run takes the agent in its role named like the `inner` entry's role, else
  in its only role; otherwise the `inner` fails. Its other roles spawn sessions as usual.
- **Variables.** The nested run starts with a copy of its parent's vars (and its own `--var`).
  When it ends done, the vars it set or changed are copied back.
- **Ends.** Nested run done → `inner` done (note: `<run> done`). Stopped → `inner` fails with
  that reason and its `on_fail` decides. Stopping the parent stops the nested run; pausing does
  not. Stopping only the nested run interrupts the agent it borrowed and leaves its terminal to the parent. An `inner` with an open nested run cannot be skipped, retried or left by goto: stop the
  nested run first. Its `timeout` counts only until a nested run starts. A nested run over its
  `max_runs` queues; the parent keeps waiting.
- **In the UI.** On Now a nested run is one card, and the runs under it peek out above it as
  tabs ("under it · tracker #4 · then: …"). A run waiting on a bare `inner` is under "Waiting for
  you" with a process picker (the processes that can take that agent), **Start on agent …** and
  **Skip**; its run page has the same. A parent's run page shows the nested run's steps inside
  the `inner` step and **Stop** for it; a nested run's page says what it lies on and what happens
  when it ends.
- **Refused in a nested run:** a `do: clear` on the borrowed role (it would wipe the context the
  parent still needs; `compact` is fine), and processes with `repeat: true` (they never end).

## Validation

`flow check`, flowd and the UI's save all use the same loader (`src/defs.ts`). An invalid
process is listed with its errors and cannot start; other processes are unaffected. Messages
name the entry as `steps[N]` (counting from 1) or by id:

| Rule | Message |
|---|---|
| step id, process name | `step id X must match …`, `process name X must match …` |
| step frontmatter | `missing --- frontmatter --- block`, `frontmatter must be a mapping`, `unknown key X`, `summary is required`, `skills must be a list of skill names (deliver, plugin:skill)`, `body is empty` |
| YAML | `yaml: …`, `a process file must be a YAML mapping` |
| process keys | `unknown key X`, `description is required`, `description must be a line, or one in each language: {en: …, ru: …}`, `cwd is required`, `repeat must be true or false`, `max_runs must be an integer >= 1`, `workspace must be a name`, `terminal must be agterm or zmx` |
| roles | `roles must be a mapping`, `role name human is reserved`, `role X: spawn is required`, `role X: cwd must be a string`, `role X: unknown key Y` |
| beside | `role X: beside names no role Y`, `role X: beside Y, which itself runs beside another role`, `role X: beside Y, whose split pane role Z already takes`, `role X: beside needs terminal: agterm (zmx sessions have no split pane)` |
| codex | `steps[N]: do: compact needs a Claude agent; role X runs codex`, `role X runs codex, which needs terminal: agterm (its turns reach flowd through agterm)` |
| triggers | `triggers must be a list`, `trigger N: needs cron or on`, `trigger N: cron …: <parse error>`, `trigger N: unknown event type X`, `trigger N: where must be a mapping`, `trigger N: with must be a mapping`, `trigger N: with only applies to on: triggers` |
| entry shape | `steps must be a non-empty list`, `steps[N]: must be a mapping`, `steps[N]: unknown key X`, `steps[N]: needs step, do, wait_for, wait or sh`, `steps[N]: wait is a pause on its own; it cannot go with step, do or wait_for`, `steps[N]: sh must be a command`, `steps[N]: sh runs on its own; it cannot go with step, do, wait or role`, `steps[N]: cwd on a step is only for sh, and must be a path`, `steps[N]: step and do are exclusive` |
| inner | `steps[N]: inner must be true`, `steps[N]: inner needs a declared agent role`, `steps[N]: inner runs another process; it cannot go with step, do, wait_for, wait, sh or hold` |
| steps and roles | `steps[N]: steps/X.md is missing or invalid`, `steps[N]: step needs a role`, `steps[N]: undeclared role X` |
| actions | `steps[N]: do: clear needs a declared agent role`, `steps[N]: do: type needs text`, `steps[N]: unknown action X` |
| events | `steps[N]: unknown event type X`, `steps[N]: wait_for must be an event type or {on, where, with}`, `steps[N]: wait_for.where must be a mapping`, `steps[N]: wait_for.with must be a mapping`, `X: step Y uses {{event.*}}, but only an agent step or action with wait_for (or the first entry of a non-repeating run an on: trigger started) gets an event` |
| failure handling | `steps[N]: with must be a mapping`, `steps[N]: on_fail must be retry, human, end or {goto: id}`, `steps[N]: retries must be an integer >= 0`, `steps[N]: hold must be a name: lowercase letters, digits, dashes`, `steps[N]: after must be {goto: id}`, `steps[N]: bad duration …` |
| restore | `restore must name one of the process's human steps: …`, `restore brings back agterm windows: not for terminal: zmx` |
| detours and ids | `steps[N]: detour must be true or false`, `steps[N]: a detour needs after.goto`, `at least one entry must not be a detour`, `duplicate entry id X (give one an explicit id)`, `steps[N]: id "X" must be lowercase letters, digits and dashes (…): write x`, `X: goto target Y does not exist` |

An event type is known when a loaded plugin declares it (`gh.checks`), when it is a core
`flow.*` event, or when it starts with `signal.`.

## Editing live

- Edits apply to open runs from their next entry. An entry that is waiting picks up an edited
  `wait_for` at once. If the entry a run stands on was removed, the run goes `needs-human` with
  `entry X no longer exists`.
- An edit with an error (a typo, a save halfway) is not taken: open runs go on with the last good
  version of the process or step, new starts are refused with the errors until it is fixed.
- A role added by an edit can be used by open runs.
- A definition may be a symlink into another directory (a repo shared by several machines): flowd
  watches that directory too, so a `git pull` there is an edit, and the UI saves into the file the link
  points to, keeping the link. Plugins are loaded at start: a changed plugin needs a flowd restart.
- The UI's process form re-serialises the YAML and loses comments. Its YAML tab saves the text
  as written. A save based on an older copy of the file is refused (`the file changed on disk`).

## Recipes

Each of these passes `flow check` (with step files of the same names).

**CI loop with a fix-up detour.** The agent sets `vars.pr` in `open-pr`; red CI goes to the
detour, which jumps back to the wait.

```yaml
description: Open a PR, wait for CI, fix it until green
cwd: ~/code/my-repo
roles:
  dev: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: implement, role: dev}
  - {step: open-pr, role: dev}          # the agent runs `flow set pr=<url>`
  - {id: ci, wait_for: gh.checks, on_fail: {goto: fix-ci}}
  - {step: fix-ci, role: dev, detour: true, after: {goto: ci}}
```

**Review loop.** The reviewer's `flow failed` sends the work back to the writer, up to five times.

```yaml
description: A writer and a reviewer, back and forth until the review passes
cwd: ~/code/my-repo
roles:
  writer: {spawn: "claude --dangerously-skip-permissions"}
  reviewer: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: write-code, role: writer}
  - {step: review-code, role: reviewer, on_fail: {goto: write-code}, retries: 5}
```

**Every weekday morning.**

```yaml
description: A report every weekday morning
cwd: ~/code/my-repo
triggers:
  - {cron: "0 9 * * 1-5"}
roles:
  reporter: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {do: clear, role: reporter}
  - {step: morning-report, role: reporter, timeout: 30m}
```

**Chaining processes, with a human gate.** Starts when a `ci-loop` run finishes; a human approves
before the agent acts.

```yaml
description: Cut a release after ci-loop finishes, once a human approves
cwd: ~/code/my-repo
triggers:
  - {on: flow.run.done, where: {process: ci-loop}}
roles:
  dev: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: approve-release, role: human}
  - {step: cut-release, role: dev}
```

**Release notes for every PR merged into main.** One run per merge; three may be open at once.

```yaml
description: Release notes for every PR merged into main
cwd: ~/code/my-repo
triggers:
  - {on: gh.merged, with: {base: main}}
roles:
  writer: {spawn: "claude --dangerously-skip-permissions"}
max_runs: 3
steps:
  - {step: release-notes, role: writer}   # the prompt reads {{vars.pr}}, {{vars.title}}
  - {step: approve-notes, role: human}
```

**An agent picks up every PR labelled `ready-for-agent`.** The trigger fills `vars.pr`, so the CI
wait needs no `flow set`.

```yaml
description: An agent picks up every PR labelled ready-for-agent
cwd: ~/code/my-repo
triggers:
  - {on: gh.opened, with: {label: ready-for-agent}}
roles:
  dev: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: pick-up-pr, role: dev}
  - {id: ci, wait_for: gh.checks}
```

**Wait for the requested reviewer.** The agent answers each review and, when it has pushed its
fixes, runs `flow failed --note "waiting for re-review"` to wait again; bots, the PR's author and
other people's comments never wake it. It finishes with `flow done` when the event it was woken
by is an approval (`{{event.data.state}}` is `APPROVED`). `already: true` catches a review that
lands between the agent's push and its `flow failed`, without firing again on the one it answered.

```yaml
description: Address the requested reviewer's feedback until they approve
cwd: ~/code/my-repo
roles:
  dev: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: open-pr, role: dev}            # the agent runs `flow set pr=<url>`
  - {step: address-review, role: dev, wait_for: {on: gh.review, with: {from: requested, already: true}}, on_fail: retry, retries: 10}
  - {step: merge-pr, role: human}
```

The same with a pure wait on the decision: an approval moves on, requested changes go to a fix
detour and back. `already: true` also catches an approval that came before the wait armed, and
never fires twice on the same review.

```yaml
description: Wait for the requested reviewer's decision; fix and wait again on requested changes
cwd: ~/code/my-repo
roles:
  dev: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: open-pr, role: dev}
  - {id: approval, wait_for: {on: gh.review, with: {from: requested, only: decisions, already: true}}, on_fail: {goto: fix-review}, retries: 10}
  - {step: merge-pr, role: human}
  - {step: fix-review, role: dev, detour: true, after: {goto: approval}}
```

**Fix main when its CI fails.** `where` keeps only failed runs.

```yaml
description: Fix main when its CI fails
cwd: ~/code/my-repo
triggers:
  - {on: gh.ci, with: {branch: main}, where: {conclusion: failure}}
roles:
  dev: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: fix-main, role: dev}         # the prompt reads {{vars.run}}, {{vars.sha}}
```

**Keep the session for a day after the merge, then clean up.** A pause survives flowd restarts.

```yaml
steps:
  - {step: review, role: reviewer}
  - {id: merged, wait_for: gh.merged}
  - {id: tail, wait: 24h}                # late findings still reach the reviewer's session
  - {step: reap, role: reviewer}         # git worktree remove, then close the terminal
```

**Mechanical steps without an agent.** Shell entries prepare and clean up; values go back with
`flow set`. Quote every variable: it may hold anything.

```yaml
steps:
  - {id: worktree, sh: 'git -C ~/code/repo worktree add "$HOME/wt/pr-$FLOW_VAR_NUMBER" "$FLOW_VAR_BRANCH" && flow set --run "$FLOW_RUN" dir="$HOME/wt/pr-$FLOW_VAR_NUMBER"'}
  - {step: review, role: reviewer}
  - {id: tail, wait: 24h}
  - {id: cleanup, sh: 'git -C ~/code/repo worktree remove --force "$FLOW_VAR_DIR"', on_fail: retry, retries: 2}
```

**One test environment, several runs.** Only the entries that use the environment hold it; the
rest of each run goes on in parallel. A second run queues in front of `deploy` until the first has
finished `autotests`, failures included.

```yaml
max_runs: 3
steps:
  - {step: open-pr, role: dev}
  - {step: deploy, role: dev, hold: desk-1, timeout: 1h}
  - {step: autotests, role: dev, hold: desk-1, timeout: 4h}
  - {step: review, role: dev}
```

**A review queue: one pull request at a time, each reviewed once.** GitHub's list of review
requests is the queue; a cron run takes the next PR no run has had yet. While a run is open
`max_runs` skips the cron tick and the PR waits for the next one, so nothing is lost. When there is
nothing new, `on_fail: end` finishes the run without asking anyone.

```yaml
description: Review the pull requests I am asked to review, one at a time
cwd: ~/code/my-repo
max_runs: 1
triggers: [{cron: "*/10 * * * *"}]
roles:
  reviewer: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - id: pick
    sh: |
      for u in $(gh search prs --review-requested=@me --state=open --json url -q '.[].url'); do
        flow ls --all --process "$FLOW_PROCESS" --where pr="$u" >/dev/null && continue
        flow set --run "$FLOW_RUN" pr="$u"; exit 0
      done
      exit 1
    on_fail: end
  - {step: review, role: reviewer}       # the prompt reads {{vars.pr}}
```

One run per PR, not `repeat: true`: vars are cleared between iterations, so a repeating run
would forget which PRs it had. `flow ls --all` sees up to 200 runs total (open runs first; most
recently updated first within each group): with a cron this frequent, a PR reviewed more than about
a day ago may be past that list and get picked again.

**Act on the runs waiting in line.** `GET /api/runs?status=queued` (or `flow ls --status queued`)
lists them; a step that must tell "nothing queued" from "flowd could not be asked" uses the HTTP form:

```yaml
steps:
  - id: queued
    # this process's runs waiting in line: an empty answer is not an error, a failed request is
    sh: |
      if ! out=$(curl -sS --fail-with-body "${FLOWD_URL:-http://127.0.0.1:7420}/api/runs?status=queued"); then
        echo "could not ask flowd: $out" >&2; exit 2
      fi
      ids=$(printf '%s' "$out" | jq -r --arg p "$FLOW_PROCESS" '[.[] | select(.process == $p) | .id] | join(" ")')
      if [ -z "$ids" ]; then echo "nothing queued"; exit 0; fi
      flow set --run "$FLOW_RUN" queued="$ids"
  - {step: drain, role: dev}             # the prompt reads {{vars.queued}}
```

**Close the agent's terminal when the work is done.** Closing is just the last thing a step
tells the agent to do, after it reports. Each role is spawned into a workspace named after the
process, so when the process runs one run at a time the workspace can go entirely:

```yaml
description: Rescan the docs and push them, then clean up
cwd: ~/code/my-repo
roles:
  writer: {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {step: rescan, role: writer}
  - {step: push-and-close, role: writer}
```

```markdown
---
summary: Push the docs, then close this terminal
---
Push the commit. Pushed: `flow done --note "<sha>"`. Could not push: `flow failed --note "<the
error>"` and leave the session open, so a person can see what happened.

After a successful `flow done`, run as your very last command:
`agtermctl workspace delete --target "$AGTERM_WORKSPACE_ID"`
```

A process with [`restore`](#process-keys) needs none of this: flowd closes the windows it opened itself.

The run is over by then, so flowd takes the closed session calmly. The conversation is not lost:
under "Recently finished" the UI offers **Restore session**, which opens it again with
`claude --resume` (`codex resume` for a Codex agent) in a new session. When the workspace is shared
— `max_runs` above 1, or a `workspace:` other processes use too — close only your own session
instead: `agtermctl session close --target "$AGTERM_SESSION_ID"`.

A process that may run nested must not close the agent it borrowed: the run around it goes on in
that session, and its next step finds the session closed (`role dev session closed`). Have the step
check first: `flow ls --all | grep -q "^{{run.id}} .*↳"` succeeds for a nested run — with `--all`,
since after `flow done` the run is no longer in plain `flow ls`.

With `terminal: zmx` there is no window to close. flowd closes the agents it spawned for a run that
ended **done**, once their last turn is over (see troubleshooting.md), and of a stopped run at once; a step can still end its own session as its last command: its session inherits `ZMX_DIR` and
`FLOW_SESSION`, so `/Applications/agterm.app/Contents/MacOS/zmx kill "${FLOW_SESSION#zmx:}"` (or
`zmx kill …` with zmx on `PATH`).

The shipped examples are in [`examples/`](../examples/): `demo` (an agent step, compact, clear, a signal wait
and a human step, for a first run), `pr-loop` (two roles, CI, a human merge, a detour),
`merged-followup` (started by a merge into main), `router` ([the router](concepts.md#the-router); set its `cwd` to the
folder that holds your projects) and `task`, which it starts: Claude works out the request and plans, Codex argues and
trims, the person approves the plan in `flow review` (on [autopilot](concepts.md#autopilot) nobody is asked), then the work, a check by Codex and the project's own ending. `task`
needs the Codex CLI and agterm 0.50.0 or newer.
