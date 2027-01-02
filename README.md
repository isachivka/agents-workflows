# flows

Local agent processes built from reusable steps, run across agterm sessions, with a CLI and a
web UI.

![Now](docs/assets/ui-runs.png)

## Why

Long agent work is a loop: pick a task, implement it in a fresh context, review it, open a PR,
wait for CI, fix it, merge, start over. Doing that by hand means typing the next prompt into the
right terminal at the right moment, clearing contexts, and noticing when CI finished. flows
writes the loop down once as a process and runs it: it moves work between agent sessions, and
outside events (CI, a merge, a message) wake it up. It runs on your machine, in terminals you can
watch and take over at any time.

## What you get

- **Steps** as Markdown prompts with `{{placeholders}}`, reused across processes.
- **Processes** as YAML: roles, order, retries, `goto` on failure, detours, waits for events,
  repeating iterations, cron and event triggers.
- **flowd**, a local daemon that types each step into the right [agterm](https://github.com/umputun/agterm)
  session (spawning it when needed), or with `terminal: zmx` into a headless zmx session you can
  attach any time, clears or compacts between steps, never interrupts a turn, and reminds an
  agent that went quiet without reporting.
- **A web UI**, day and night, on a Mac or a phone, in English or Russian. The runs are on the left: what
  waits for you, which tasks are done and wait for you to [accept them or say what is still to do](docs/concepts.md#finished-tasks), what works on its own and how far along its steps, each with its process, and, folded, what finished today and what you interrupted. Beside them is
  the one you chose: what it is for and where it stands ([run cards](docs/concepts.md#run-cards), off
  until you switch them on), the agent's question in its own words, and what you can do: open the
  review, the page, the PR or the terminal, write to the agent, retry, skip or stop. A panel at the right, which you can hide, has its variables, what happened and,
  folded, the ways to step in by hand; its blocks stay open or folded as you left them. Restarting an agent
  or moving its role to another terminal is on the run's own page. Hide whole
  processes from that page (a filter kept in the browser, with a line saying how many runs it hides
  and whether any waits for you). Look back at [what was done](docs/concepts.md#finished-tasks), project by project, with the numbers over all of them. Read each process as a story, with each step explained in a side
  panel and its prompt translated into Russian by a local Codex model, and start it. A process is
  changed in its files, not in the browser.
- **One field for anything.** Write what you want without choosing a run: a router agent starts the right process,
  passes a remark to the run it is about, or answers. Your words arrive as you wrote them
  ([the router](docs/concepts.md#the-router)). Drop a screenshot or any other file on the field and the agent gets a path it can open. The examples have a router and the process it starts: Claude plans,
  Codex argues, you approve, then the work and a check. With [autopilot](docs/concepts.md#autopilot) on, a task asks you nothing on its way.
- **Plugins** for event sources and actions, as waits or as triggers that start a process. `gh`
  is built in: required checks, reviews, and per repo merged PRs, newly opened or labelled PRs
  and CI runs on a branch.
- **A conversation per run in a messenger**: with Telegram set up, each run gets a topic in a
  group. Agents send news there (`flow say`) and what needs your decision (`flow wait --human --file report.html`),
  flowd says when a run waits for you and when it ends, and what you write in the topic reaches the agent.
  It can call you with a banner at the computer first, and write only once you are away (`away_after`).
  HTML reports arrive as links, served on a port of their own (`flow publish`), and an agent can ask
  you on a page you tick and send from the phone (`flow ask`), or have you annotate a document or a diff
  in agterm (`flow review`); a plugin can serve those pages elsewhere,
  behind its own sign-in: [reports](docs/reports.md). From
  outside, the UI behind a reverse proxy asks for a Telegram login.

## Requirements

- macOS
- [agterm](https://github.com/umputun/agterm) with `agtermctl` on `PATH`; `flow review` needs 0.50.0 or newer: restart agterm
  after updating it, the running app is still the old one
- Node.js 24 or newer
- [Claude Code](https://claude.com/claude-code)
- [GitHub CLI](https://cli.github.com) (`gh`), for the `gh` plugin
- [Codex CLI](https://github.com/openai/codex), only for the example process `task`

## Install

```bash
git clone <this repo> flows && cd flows
npm install
bin/flow install
mkdir -p ~/.config/flows && cp -Rn examples/* ~/.config/flows/
```

Then set `cwd` in `~/.config/flows/processes/router.yaml` to the folder that holds your projects: the router looks for
them there.

`flow install` changes these, and can be re-run at any time (it replaces its own entries):

- a launchd agent `local.flows` that keeps flowd running (log: `~/.local/state/flows/flowd.log`);
- two hook lines in `~/.config/agterm/hooks.conf`, so flowd knows when an agent's turn ends;
- a `PostCompact` hook in `~/.claude/settings.json` (a backup is written to `settings.json.bak-flows`);
- the skills `flow` and `flow-author` in `~/.claude/skills/`;
- `~/.local/bin/flow`.

`flow` is now at `~/.local/bin/flow`; make sure `~/.local/bin` is on your `PATH`, or call
`bin/flow` from the checkout. Then open http://127.0.0.1:7420. The UI follows the system's light or
dark mode; where it cannot see it (a web view inside another app), add `?theme=dark` or
`?theme=light` to the address, before the `#` (`?theme=auto` forgets the choice).

To have the UI as the first row in agterm's sidebar, its dot lit when a run waits for you or a task has ended, run
`flow sidebar` once the router has started
([docs/cli.md](docs/cli.md#flow-sidebar) has the hook line that brings it back after a relaunch).

## Quickstart: the demo

The `demo` process has an agent step, a compact, a clear, a wait for a signal and a human step.
It runs in `/tmp`.

```bash
flow start demo
```

1. A workspace `demo` appears in agterm with a session `demo#1 agent`. Claude starts with the line
   `▶ flow: step demo-hello …`, runs `flow show`, says hello, runs `flow set greeting=hello` and
   `flow done`.
2. flowd types `/compact`, and the run moves on when compaction ends. Then it types `/clear`.
3. The run waits: `flow ls` shows `waits signal.demo`. Wake it:

   ```bash
   flow signal demo msg=hi
   ```

   The agent gets a new line, reads `msg=hi` in `flow show` and reports done.
4. The last step is yours. The Now page lists `demo#1` under "Waiting for you"; open it and press
   **Done**. `flow ls --all` shows the run `done`.

The **Agent terminal** button on a run selects that agent's session in agterm. On an Android phone it
opens the session in [agterm-remote](https://github.com/isachivka/agterm-remote).

## A process at a glance

```yaml
description: "Sample — one task per iteration: a lead picks and reviews, a dev implements, CI is awaited, a human merges"
cwd: ~/code/my-repo
repeat: true
max_runs: 1
roles:
  lead: {spawn: "claude --dangerously-skip-permissions"}
  dev:  {spawn: "claude --dangerously-skip-permissions"}
steps:
  - {id: lead-fresh, do: clear, role: lead}
  - {step: task-pick, role: lead}
  - {id: dev-fresh, do: clear, role: dev}
  - {step: task-implement, role: dev}
  - {step: task-review, role: lead, on_fail: {goto: task-implement}}
  - {step: task-pr, role: lead}
  - {id: ci, wait_for: gh.checks, on_fail: {goto: ci-fix}}
  - {step: task-merge, role: human, wait_for: gh.merged}
  - {step: ci-fix, role: dev, detour: true, after: {goto: ci}}
```

Entries run top to bottom; each `step` names a prompt file in `steps/` and the role whose session
gets it. A failed review goes back to `task-implement`, red CI takes the `ci-fix` detour and
returns to the wait, and the merge is a human step that GitHub's merge event closes. With
`repeat: true` the next task starts when this one is merged.

![A process](docs/assets/ui-process.png)

## Agents

An agent sees one line per step:

```
▶ flow: step task-review · pr-loop#3 it.2 — run `flow show` for the instructions
```

and works with a few commands: `flow show` (the instructions), `flow done --note "…"`,
`flow failed --note "…"`, `flow set key=value`, `flow wait --note "…"` when it ends its turn
on purpose to wait for something, and `flow say "…"` to write to the run's conversation. The `flow` skill teaches an agent exactly
that. The `flow-author` skill teaches an agent to write and change steps, processes, triggers and
plugins, and to check them with `flow check`.

## Documentation

| Doc | What is in it |
|---|---|
| [docs/concepts.md](docs/concepts.md) | Steps, processes, roles, runs, events, delivery, reminders, triggers. |
| [docs/processes.md](docs/processes.md) | Every key of a step file and a process, validation messages, recipes. |
| [docs/plugins.md](docs/plugins.md) | Writing a plugin; the `gh` plugin as a worked example; chat adapters and Telegram. |
| [docs/cli.md](docs/cli.md) | Every `flow` command and environment variable. |
| [docs/http-api.md](docs/http-api.md) | Every HTTP endpoint. |
| [docs/architecture.md](docs/architecture.md) | Modules, an event's path, storage, restart recovery, security model. |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Symptom, check, fix. |

## Status

Alpha. The demo was verified end to end on a live
agterm on 2026-10-04. Known gaps are listed one per file in [docs/backlog/](docs/backlog/).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Agents working in this repo follow [CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE)
