# Concepts

How flows thinks about work. For every key of the files see [processes.md](processes.md); for
the moving parts inside the daemon see [architecture.md](architecture.md).

## The pieces

| Piece | What it is |
|---|---|
| **step** | A reusable prompt in `steps/<id>.md`: a one-line `summary` and a body with `{{placeholders}}`. |
| **process** | An ordered list of entries in `processes/<name>.yaml`, plus the roles that run them. |
| **role** | A named agent in a process (`lead`, `dev`). Each role is one agterm session per run. `human` is the built-in role for you. |
| **run** | One instance of a process, id `<process>#<n>` (`pr-loop#3`). It has an iteration number, vars and role bindings. |
| **entry** | One line of a process's `steps:` list: an agent step, a human step, a session action, a plugin action or a pure wait. |
| **event** | Anything that happens: an agent report, a plugin event, a session status change, a UI action. Every event is stored. |
| **plugin** | A TypeScript module that emits events (`gh.checks`) and offers actions. See [plugins.md](plugins.md). |
| **flowd** | The daemon. It holds the engine, the database, the plugins, the HTTP API and the web UI. |
| **`flow`** | The CLI that agents and you use to talk to flowd. See [cli.md](cli.md). |

## A run's life

Run statuses (`src/types.ts`):

| Status | Meaning |
|---|---|
| `running` | The engine moves it forward. |
| `paused` | Nothing is delivered or spawned; events are still recorded and applied, lines queue until resume. |
| `needs-human` | Stopped with a reason (a failed step, a closed session, a template error, exhausted retries). Like `paused`, nothing is delivered or spawned until a human override moves it on. |
| `done` | The last entry finished and the process does not repeat. |
| `stopped` | Stopped by a human; the UI calls it interrupted. Its agents are interrupted and the terminals flowd opened for it close ([what a stop closes](#what-a-stop-closes)). |

```
            start
              │
              ▼
   pause ┌─────────┐  a step fails, a session closes,   ┌─────────────┐
 ┌──────►│ running │───────────────────────────────────►│ needs-human │
 │       └─────────┘◄───────────────────────────────────└─────────────┘
 │   resume │  │ ▲      done / skip / retry / goto / rebind     │
 └──────────┘  │ └──────────────────────────────────────────────┘
               │ past the last entry (repeat: false)
               ▼
            ┌──────┐          stop (from any open status) → stopped
            │ done │
            └──────┘
```

Entry statuses, per iteration: `pending` → `waiting` (for an event) or `active` → `done`,
`failed` or `skipped`.

### What a stop closes

A stop ends the run and every run nested in it, then looks at each terminal session their roles hold:

- One flowd spawned for them: an agent in the middle of a turn gets Esc, then the session closes.
- One bound by hand, or lent by a run that goes on: Esc in the middle of a turn, and the stop leaves it open. With `restore` one
  bound by hand may close a moment later: [A session and its run](#a-session-and-its-run).
- One another open run works in: left alone.
- A split window closes only when flowd spawned both halves for the stopped runs.
- A zmx session is touched only while its label carries the token of flowd's spawn.

With no session list from the terminal nothing closes, and a close that fails is only logged (with `restore`, it is tried again): the run is stopped all the
same. The conversation stays on disk, so **Restore session** and `flow reopen` bring it back. In the UI the run is under
**Interrupted**, a list of its own at the left, folded. Pausing and switching flows off close nothing.

### A session and its run

In a process with [`restore`](processes.md#process-keys) (the sample `task`) a window flowd opened always belongs to an open run:

- **The run ended:** its window closes by itself once the agents in it have ended their turns. A close that failed is tried
  again at the next tick, a few seconds later.
- **Restore session** brings the run back with the conversation, at the human step `restore` names. The run waits for the person
  there; **Done** ends it, and the window closes. Pressed twice it shows the window already open.
- When agterm cannot say which sessions are open, nothing is opened: press it again.
- **A window bound by hand** (**rebind**) was handed to the run, so it closes with it too, if it stands in the process's own
  workspace and the run kept it to the end.
- Any other window stays: one in another workspace, one no run was given, one with a split pane that is not the run's.

In other processes restoring opens the conversation alone: the run stays ended, and the window is the person's to close.

## Delivery to agents

flowd never pastes a whole prompt into a session: a newline would submit it half-typed. The
session gets one line:

```
▶ flow: step task-review · pr-loop#3 it.2 — run `flow show` for the instructions
```

and `flow show` prints the rendered prompt, the event that woke the step, the vars and how to
report. A step with `skills:` gets them at the end of that line, `· skills for this step: /deliver /aqa
(follow them)` (`$deliver $aqa` for Codex): words the agent takes as the person's, which a skill
named inside `flow show`'s output is not. The rules (`src/daemon.ts`, `src/agterm.ts`, `src/engine.ts`):

- Each role has an outbox. A line goes out only when the session's agterm status is neither
  `active` nor `blocked` (at a permission prompt), so nothing lands mid-turn or answers a dialog.
- The text and the Enter are two `agtermctl session type --stdin` calls with a 500 ms pause
  between them. Claude's composer treats a newline typed together with the text as text. A line of
  several lines (an answer, the person's message) arrives as a paste, and Claude swallows the first
  Enter after a paste: while the composer still holds text, flowd presses Enter again, up to three times
  (only while it is seen to hold text: not over an open window, nor when the box or the terminal cannot be read).
  A one-line line (a step's line, a reminder) is read back after its Enter, and Enter (never the
  text) is pressed again, at most twice, only while the input box is seen to hold exactly that line
  as typed text (spaces count; only the terminal's wrap is forgiven). A person's draft, a suggestion,
  a turn under way, another agent's input or anything it cannot read gets no key. A line flowd starts
  an agent with goes on its command line and needs no Enter.
- Lines to one session are at least 2 s apart. Nothing is typed into a freshly spawned session
  for 15 s.
- flowd never types over the user. A line waits while the session has an overlay open (agterm's
  `overlay`), or while the user is typing in it: the caret of the session's main surface
  (`agtermctl surface cursor`) is past column 2, right after the prompt mark `❯ ` / `› `. The
  caret alone is not enough: Claude Code indents a wrapped or second row of its input by two, so a long
  draft with the caret at such a row's start, or any draft with the caret moved back to its start,
  reads as empty. So flowd reads the input box the way it is drawn: through the zmx daemon that backs an
  agterm pane (or the zmx session itself) it gets the rows with their attributes and the caret's row.
  Claude Code draws a suggestion dim and typed text plain: dim text with the caret at its start is a
  suggestion (the line goes out), plain text anywhere is a draft (the line waits), and anything it
  cannot tell for sure (the caret hidden, dim and plain mixed) waits too. Where only plain text can be
  read, a box of several rows is ambiguous (a long draft, or a suggestion a narrow pane wraps) and the
  line waits as well. An input that is not Claude Code's (Codex, a shell) is judged by the caret as
  before. Send or clear the draft and the line goes out within a second. A pane agterm has not drawn since it
  started (a hidden split), or lists without a surface, gives no caret: its zmx daemon's caret decides, and without one the line waits
  until the pane is shown.
- flowd types only into an input it knows to be free: when agterm does not answer, or takes no text, the
  line waits too, for as long as that lasts.
- Claude Code shows a Markdown file it wrote in a preview of its own, and the caret can be in there instead of the input
  box. flowd knows that preview by its last line (`esc to go back`) and holds the line.
- **A run that stands still calls the person.** Once a line has waited 10 minutes, whatever holds it (a window over the
  terminal, unsent text, the caret in a file preview, an input box flowd cannot read, agterm not answering), or the
  current step's agent has waited that long for an answer in its own terminal (agterm's `blocked`), the run is among
  those that wait for the person, with the role, since when, and why, and they are called as for any other wait.
  It goes on by itself once the line is out or the agent works again. An agent at work is never counted, however
  long it takes. A question the agent asked with `flow wait --human` or `flow review` comes first and is not called
  twice; only when the person's own answer is the line held back are they told that. The clock goes on when what holds
  the line changes, and a turn of the agent ends it. It is in memory, so a restart of flowd starts it over; once the
  person was called, that is kept with the run.
- A draft left for long does not hold a line forever. When a line has waited behind the same Claude Code
  draft (read with attributes: plain text, same rows, same caret) for 10 minutes (`FLOWS_DRAFT_CLEAR_MS`;
  `0` turns it off), and the caret is right after the draft's last character, flowd reads the box once
  more and presses Ctrl+U, reading the box after each press. Each Ctrl+U must only take a tail off the
  draft (a row, part of one, or a line break); a 4-row draft takes about four. Once the box reads empty
  or shows its grey suggestion, the line is typed. Any change in the draft restarts the 10 minutes. flowd
  stops and leaves the line queued when the box cannot be read with attributes, is a suggestion or
  unknown, the caret is anywhere but at the end (Ctrl+U would cut the head and leave the tail), or a
  press leaves anything but a shorter draft. After such a stop it does not try again until the box
  changes. This is a sequence of ordinary keystrokes, not one atomic step: a key typed between two
  presses is seen at the next reading at best. flowd never presses Ctrl+C, Escape or Backspace for this.
  The draft's text is never logged or stored; the clock keeps only a hash of it, in memory, and a
  restart starts it over.
- A file preview left open does not hold a line forever either. When neither the screen above its last line nor the
  caret changed for the same 10 minutes, flowd presses Escape once, which puts the caret back into the input box and
  leaves the preview open, reads again, and types only into a free box. With a comment begun in the preview (`esc to
  cancel`) Escape would throw it away, so flowd presses nothing and the person is called.
- A line whose step moved on before it went out is dropped, and so is one written for an earlier round or
  attempt of the same step (a retry before the first line went out): only the newest line is typed.
- Besides step lines a session can get notices that ask nothing of the step: its place in a
  run queue, or a ping. The UI's **Ping** button, on a run whose step waits for an event (a
  review, a merge, CI), types a line asking the agent to nudge whoever the run waits on, with the
  wait's age, `vars.pr` and `vars.slack_thread`. It goes to the step's agent, or for a human step
  to any agent of the run with a session. The run does not change: the agent nudges and ends its
  turn, the step keeps waiting.
- An agent can close a step only after its line was typed: an early `flow done` is refused with
  `step <id> has not reached the agent yet`. This stops a double `flow done` from closing the next
  step of the same role.

## Sessions and roles

- A role without a session is spawned when its first line is due:
  `agtermctl session new --command "/bin/zsh -lc '<spawn> <first line>'"` in the process's
  `workspace` (default: its name), session name from the role's `name` (default `<run> <role>`).
  The first line is the agent's first prompt. A login shell puts `claude` on `PATH`, but your
  `.zshrc` aliases are not loaded. A failed spawn is retried up to three times; a retry first looks
  for a session of that workspace and name that no open run has (one an earlier attempt opened
  before its answer was lost, say to a flowd crash) and takes it instead of starting a second agent.
- A role with `beside: <role>` runs in the split pane of that role's agterm session: flowd opens
  the split (`agtermctl session split on`), waits for its shell to be at the prompt and types
  `cd <cwd> && /bin/zsh -lc '<spawn> <first line>'` there (`zsh -lc`, as in a main pane: that
  shell is interactive, and an alias of yours would otherwise change the command). When that role has no session yet, its agent is
  started first with no line. The split pane is the session `<agterm id>:right`: typing, reading the
  screen and keys go to `--pane right`, and agterm's status events say which pane set a status, so
  the two agents' turns never mix (the hook reads the pane from the event on its stdin). agterm shows
  one status per session and announces only its changes, so one agent's turn can end unannounced while
  the other works; flowd takes such turns from the tree's `activePanes` on the tick. A closed
  session closes both panes; a split pane that is gone (agterm reports a closed split only as
  hidden) is found on the tick, a minute after it went.
- A process with `terminal: zmx` spawns into a headless [zmx](https://github.com/neurosnap/zmx)
  session instead: `zmx run flows-<process>-<n>-<role>-<k> -d exec /bin/zsh -lc 'p=$FLOW_PROMPT;
  unset FLOW_PROMPT; exec <spawn> "$p"'` in the role's cwd, with `ZMX_DIR=~/.local/state/flows/zmx`
  (never agterm's own socket directory). Only that fixed line is typed into the session's shell:
  the first line travels in `FLOW_PROMPT`, `FLOW_SESSION` names the session. `<k>` is new for each
  spawn, so a respawn never types into the old agent. Its id is `zmx:flows-<process>-<n>-<role>-<k>`,
  which also says which terminal it lives in, so a later edit of `terminal` leaves live sessions
  alone. It is labelled
  `run=<process>.<n> role=<role>`. flowd types into it with `zmx type`, reads it with `zmx screen`,
  and treats it as closed once it is gone from `zmx list` (checked every tick while a run holds
  one). The terminal button opens `zmx attach` in a new agterm session; without agterm, the error
  it shows is the command to run.
- Turns: agterm reports an agterm session's turns. A zmx session has no agterm, so Claude Code's
  own hooks report them (`flow claude-hook`, wired by `flow install`): `UserPromptSubmit` and
  `PostToolUse` mean active, `Stop` completed, a `permission_prompt` notification blocked, and an
  `idle_prompt` notification (Claude idle at its prompt for a minute) ends a turn flowd still
  holds as active — a `Stop` missed while flowd restarted, or a turn cut short with Esc. flowd
  follows the Claude session id its agent reported first (kept in its database across restarts)
  and moves to a new one only on a `SessionStart` from a compaction, or from `/clear` or a resume
  while the agent is not mid-turn, so a `claude -p` the agent runs inside its session cannot end
  the agent's turn. After a flowd restart a zmx session keeps the status it had: zmx shows none to
  check against.
- A zmx session ends when its agent exits; flowd does not close it when the run ends (see the
  recipe in [processes](processes.md#recipes)).
- `flow` finds its session from `FLOW_SESSION` (set in zmx sessions), else `AGTERM_SESSION_ID`.
- A role can be bound to an existing session at start (`flow start <process> --bind role=SESSION`,
  or the Start form). A session belongs to one open run at a time; that is how `flow` finds the
  caller. The exception is a nested run: a run standing on an `inner` entry lends its session to
  one more run, which sits on top of it until it ends. The session's events and commands go to the
  top run (`store.runBySession`). See "Nested runs" in [processes](processes.md).
- A session plays one role of a run: `flow` finds a session's step by its role, so a start that
  gives one session two roles, or a rebind of a second role to a session that already holds one,
  is refused (`session S1 is already pm of p#1: one session plays one role of a run; …`). Lending
  a session to a nested run is a different run and stays as it is.
- flowd believes agterm's `session.closed` at once. By itself it takes an agterm session for closed only when
  every list of sessions agterm gave for a minute lacked it (checked on the tick for every session an open run
  holds): a restarting agterm answers nothing at first, then a list that is not complete yet. Seeing the
  session, or getting no list, starts the minute again, also when a waiting line asks between two ticks. A restore that takes longer than a minute can still be
  taken for a close: **rebind** the role to its session.
- A closed session unbinds its role. The run stops (`role <role> session closed`) only if that
  role was in the middle of a step; otherwise its next line spawns a new session.
- **Respawn** forgets the session (the next line spawns a new one); **rebind** points the role at
  another live session. Either re-sends the current step's line if that role was working on it,
  and lifts a halt that role caused.

## A run's conversation

With a messenger set up ([chat adapters](plugins.md#chat-adapters): a Telegram group with
topics), each run can have a conversation with the person, opened by its first message:

- **The agent writes** news with `flow say "text" [--file report.html]`. When it needs a decision on
  something it wrote, the question, its links and its file go in one command: `flow wait --human --note "…"
  [--link URL] [--file PATH]`. When flowd serves reports,
  an HTML file arrives as a link that opens in the browser ([`flow publish`](cli.md#flow-publish)). Only what it sends goes
  there, never its terminal output. For a choice it asks with `flow ask`: a page the person ticks
  and sends, whose answer comes back into its terminal ([question pages](reports.md#question-pages));
  with a pages plugin, also on a page it made itself, such as an approve/decline under its report
  ([pages from a plugin](reports.md#pages-from-a-plugin)). For comments on a document or a diff, line by line,
  it opens a review in agterm ([`flow review`](cli.md#flow-review)). A page or a link it posts goes as `flow say --link`.
- **flowd writes** when the run comes to need the person (a human step, a `flow wait --human`, a
  run stopped for the person: `<run> waits for you: <what>`, and the PR link on the next line when the run has one), opening the conversation if needed;
  when a run that has one ends (`<run> is done`, `<run> was stopped: <reason>`), then closes it; and,
  when a step asks for it, when an entry is done. Each is switched and worded per step, entry and
  process: [Messages to the person](processes.md#messages-to-the-person). A run with nothing to say
  opens nothing.
- **At the computer first**, when the messenger's section has [`away_after`](plugins.md#chat-adapters): a run that
  comes to need the person posts a banner on its agent's agterm session instead, and a click opens it. The
  messenger gets the message once there was no keyboard or mouse input for that long, the screen is locked, or no
  banner was shown (no agterm session, banners off, muted by Do Not Disturb or another Focus mode, not a Mac). The banner comes once more, with a sound: shortly
  before the messenger's turn, or after 15 minutes at the computer. Once the run stops waiting, what was not sent is
  dropped. News (`flow say`, done, the run's end) is never held.
- **The person writes** in the conversation. The message goes to the outbox of the agent the run
  is on and is typed into its session like a step line — once its turn has ended and nobody types
  in the terminal — as `<name> wrote in the run's <messenger> conversation (<run>):`, the text, and a
  line saying that an answer goes with `flow say` (the person reads the messenger, not the terminal)
  and that a go-ahead needs none. flowd never pushes for an answer: an approval ends the talk. The
  person may write at any time: when the current entry has no agent (an `sh`, a wait, a human
  step, a paused or stopped run), the message goes to the agent whose step started last, else to any
  agent the run has, with a line saying the run is not at its step, so it answers and does not close
  anything; a human step is closed from the UI or `flow done --human`, not by a message. A run that
  stopped for the person at an agent's step (it failed, ran out of retries) takes their message as the
  answer to that: the step opens again, and its agent reads the message first, with a line saying to
  carry on as they say and close the step. A paused run, or one stopped elsewhere, stays held, but
  what the person writes (and a page's answer) still reaches a live agent. Only a run
  with no agent yet (queued, or nothing spawned) answers `<run> has no agent yet` and drops it. A message to an ended run is answered
  `<run> has ended`.
- **Nested runs** use their root's conversation: a tracker run with a PR run inside is one piece
  of work for one agent, so one conversation; a message reaches the agent of the run on top.
- A `repeat: true` run keeps one conversation across iterations.

## Reminders and timeouts

- A turn ends when the session reports `completed` (Claude's and Codex's `Stop` hooks). `idle` is
  not a turn end: agterm sets it when it clears a status, for example on the user's first
  keystroke in the session. One exception: a session that was `active` before flowd restarted
  and is cleared afterwards counts as `completed`, because its turn ended while flowd was down.
- An agent that ends its turn (session goes `active` → `completed`) without `flow done` or
  `flow failed` gets a reminder line 30 s later. After 2 reminders the next missed turn stops the
  run. A session that is `blocked` (waiting on a permission prompt) has not ended its turn.
- An agent that ends its turn **on purpose** (a review runs in the background, the user is reading
  a PR in a viewer) says so first: `flow wait --note "<what for>"`. The wait covers the end of the
  turn it was declared in, and any repeat of that turn end (agterm can report a status twice); no
  reminder follows. When the agent's next turn begins, the wait is used up: a turn that then ends
  without a report is reminded as usual. Each `flow wait` resets the reminder count, so a step may
  wait legitimately any number of times. A turn agterm never sees (no `active`) does not use the
  wait up. A line flowd types to the agent (the person's answer or message among them) goes out only
  between turns, so the turn it starts uses the wait up even when agterm never reported the end of the
  one before.
- A wait shows on the run: `waiting since <time>: <note>` on the run page (the run's current step) and in
  `flow show`, `waiting: <note>` on the Now page and in `flow ls`. With `--human` the wait is on a
  person and the run is listed under "Waiting for you".
- A line that reaches an agent must start its turn. If the session has not gone `active` 2 minutes
  after a nudge or a reminder was delivered (and the step has no `flow wait`), the run stops for
  the user: "the agent has not started 2 min after its line was delivered". It clears itself:
  the agent's first `active` on that step resumes the run.
- Claude Code asks "Is this a project you trust?" in every folder it has not been told to trust
  (it does not inherit trust from a parent folder). When flowd spawns `claude` into such a folder
  (per `~/.claude.json`), it answers: it watches the new session's screen for up to 30 s,
  moves the selection to "Yes, I trust this folder" and presses Enter. A process that spawns an
  agent into a folder has already decided to trust it. If flowd cannot select "Yes", the run stops
  with the reason and resumes on the agent's first `active`. flowd never writes `~/.claude.json`;
  Claude records the answer itself. Codex asks "Trust this folder?" with "Trust and continue"
  already selected: for a folder `~/.codex/config.toml` does not list as trusted
  (`[projects."<path>"]`, `trust_level = "trusted"`), flowd watches for it the same way and presses
  Enter. The screens are matched across line wraps, so a narrow split pane does not hide them.
- Codex may open on "Update available" instead. flowd watches every Codex it spawns (for a step's
  line, a `do: type`, or as the host a `beside` role needs) for that
  screen (30 s) and presses Esc, which skips it: flowd never updates Codex, and the screen comes
  back on Codex's next start until you update it yourself.
- Codex asks "Hooks need review" when hooks in its config are new or changed. For a Codex it spawned, flowd
  selects "Trust all and continue" and presses Enter, whichever hooks they are: a hook someone else put into your
  Codex config is trusted too. If it cannot select it, the run stops with the reason.
- An entry's `timeout` fails it when it stays `active` or `waiting` that long, whether or not its
  agent declared a wait. `compact` fails
  after 10 minutes without a report. Timeouts do not run while the run is paused.

## Flows off

One switch for everything, in the UI's Settings and as `flow off` / `flow on`, for when everything must stop at
once. It holds across a flowd restart, and each flowd has its own.

- **Off.** Every running run pauses, marked as the switch's; an agent mid-turn gets Esc (it ends the turn and
  what the turn runs) and the line `▶ flow: <run> is paused: flows is off. Stop now: …`. Idle agents are left
  as they are, and none is put to sleep. A command an `sh` entry already runs finishes; its result waits.
- **While off nothing new starts and nothing moves.** A schedule that comes due is skipped for good (said as
  `flow.trigger.skipped`); a start by hand or from the UI queues. Events wait unprocessed: a plugin's (CI
  green, an approval, a merge, a PR that would start a run), a signal, flowd's own `flow.*`, a report or a
  wait from an agent. What the person does still goes through: messages to agents, answers, Done, Skip,
  Retry, Stop and Resume on a run (a run resumed by hand runs, switch or not).
- **On.** The runs the switch paused go on; the waiting events are acted on in the order they came; an agent
  whose step is still open gets `▶ flow: <run> goes on: flows is on again. Carry on with step <id> …`; the
  queue starts. Runs paused by the person or by a process's `pause_on` stay paused.

## Run cards

A card says in a line each what a run is for, where it stands and what was finished last. It is written in Russian and
English at once, and each page shows its own language. Claude Haiku writes it from the agent's conversation. It only writes text for the UI: it does not
decide whether a run waits for the person, word the question or offer answers. Next to the card flowd keeps
the end of the agent's last message, verbatim.

- **Off until switched on** (the UI's Settings, or `POST /api/cards {"on": true}`): the text of the runs' conversations goes to the
  model, through `claude -p` with your own login, with no tools, hooks, MCP servers or saved session.
- **When:** the agent ended a turn, 20 seconds later (a second, when the run then waits for the person). A turn that goes on gets one on the way too, every two minutes at most.
  Reading the UI or the API never starts one. Nothing new in the conversation: the model is not asked.
- **What is read:** only what was added to the transcript since the last card, at most its last 4 MB. Only
  messages by the person and the agent are kept: no tool calls or results, thinking, subagents, attachments
  or system text. The model gets them with the previous card.
- **Which conversation:** the Claude session that last ran `flow show`, `done`, `failed` or `wait` in the
  role's terminal. Codex agents and sessions outside flows have no card.
- **A failure** keeps the old card and never holds the run; `GET /api/cards` says what went wrong.

## Finished tasks

A finished run of a process with [`remark`](processes.md#process-keys) (the sample `task`) waits for the person to look at what it did. The
home screen lists such runs under "Done", right after the ones that wait for the person, with their agent's report: the note of
the agent step that finished last. Three show at first; none is left out, however old. The person

- **accepts** it: the run moves to what finished today, or earlier, where the mark can be taken off again;
- or writes **what is still to do**: the same run goes back to work at the `remark` entry with these words in `vars.remark`, as
  after a remark through [the router](#the-router), `vars.note` empty.

Sent back, the task shows that at once, with the person's words, and cannot be sent or accepted again meanwhile. Once the run is
back at work its page keeps the words and says what it waits for (usually the agent waking) until the first agent's turn
begins. When sending fails the text is in the field again with the reason beside it; while flowd cannot be reached
at all the page shows the text by itself and keeps checking how it went; if the run has moved on by then, the
text stands above the run, to copy.

An acceptance is for one ending of the run. A task that went back to work and ended again waits again. A page that still shows an
earlier ending is refused and reads the list anew; what was typed stays in the field. While flows is off a task can be
accepted, not sent back. Nested runs and runs of other processes are never in this list.

**The Done page** looks back at all of them, accepted or not. At the left are the projects: the folder in a task's `project`, else the
repository of its PR, else "No project"; two folders with the same last part are two projects, shown with their whole paths. A project
opens its changelog: its tasks by the day they ended, each with its time and the first paragraph of its agent's report. Without a
project the page shows all of them over a period, at first the last 7 days (today and the six before): how many were done in it, how many of
those wait to be accepted, how many were sent back with a remark at least once, and the median time from a run's start to its first ending, with
the nights and the waiting for the person in it; then a chart, the period's projects, a block that stays folded or open as you left it, and every task of
the period by day. Only "done in all" does not depend on the period. The period is chosen as in Grafana: a button with quick periods and two dates,
arrows to the one before and after, zooming out, and dragging over the chart to zoom in. The bars are days, in a long period weeks or months.
The choice lasts until the page is left. A task sent back to work leaves the page until it ends
again, and then stands at its new time. The days are the browser's.

## Autopilot

A task the person is sure needs nothing from them goes to its end without asking. Autopilot is a switch of one task: an open run of a process with
[`remark`](processes.md#process-keys) that is not nested. It is on the task's page, and on the "Write" page, where it goes with the message
and keeps its position in the browser. It is off at first.

- **Nothing is asked.** `flow review`, `flow ask` and `flow wait --human` are refused, and the refusal tells the agent to decide by its own
  recommendation, to leave undone what cannot be taken back and goes beyond the request, and to name both in the task's report. Runs nested in the task follow it.
- **The process can skip a step** that only asks: the task has the variable `autopilot=yes`, which an `sh` entry sees as
  `FLOW_VAR_AUTOPILOT`. The sample `task` skips showing the plan this way; the plan is still written, argued over and kept.
- **Switched on while the agent waits for the person**, it closes the open review, takes no more answers on an open question page, and tells the agent to go on.
  Switched off, the next question is asked as usual.
- **With a message**, the task the router starts from it gets autopilot, and so does the one it is passed to. A message without it leaves a
  task as it is. A task sent back to work keeps it.
- **Claude Code's own question before an MCP tool runs** ("Do you want to proceed?") comes even from an agent started with
  `--dangerously-skip-permissions`, when the tool's server marked it as one that needs the user, and no hook can answer it. On autopilot flowd presses the key,
  within some seconds:
  - **Yes to reading**, by the tool's name alone: it begins with `read`, `get`, `list`, `search`, `view`, `fetch`, `find` or `show` and names nothing more
    ("Get Or Create Order" does).
  - **Anything else is checked against what the person wrote**, an edit as much as a deletion or a payment. Claude Sonnet, through `claude -p` with your own login and
    no tools, gets the person's messages to this task (not the router's notes, the agent's words or a variable), the question as the screen shows it, and
    the checked calls already allowed in the task. They asked for it, or it is a harmless part of what they asked: a one-time Yes. They did not: No, and the agent is told to go on without it.
  - **Left to the person**: the check cannot tell or fails (asked again once they write something), flowd has no words of theirs for the task, the tool is one of
    a claude.ai connector (an organization may have set it to ask), a narrow terminal cuts its name short, the question has a line more in it, such
    as a permission rule's "says to ask", or somebody has moved the selection.

  What the person writes to the task while flowd is deciding starts the check over; a message the router has not passed on yet is not known to it. A Yes to a checked call is pressed once: when the same
  question is still there, it may be the same call again, and it is the person's. `flow show` lists what was answered, for the task's report.

  **The risks:** a model decides on deletions too, and can be wrong. It goes by the name on the screen: whether that name belongs to the id beside it only the
  tool itself can know. And a tool may ask because it returns other people's words, comments for example: on autopilot they reach the agent with nobody looking first,
  instructions hidden in them too. The check never sees those.
- **It still stops** at a failed step, at an entry of kind `human` and at any other question of an agent in its terminal: nobody else can move it.

Only the person switches it: a variable `autopilot`, in any case, is refused in `flow set`, `flow start --var`, `flow route --var` and the
variables over HTTP.

## The router

One process may declare [`inbox: true`](processes.md): it takes what the person writes on the home screen without choosing a
run. flowd keeps every such message and types it to the router's agent, which says with [`flow route`](cli.md#flow-route)
where it goes: a new run, a run under way, a button the person presses, or an answer. The agent names a message by its
number and flowd passes on the stored text, so the person's words are never retyped; what the router adds travels apart,
marked as its own. A remark on a run that has ended brings that run back, its agent in the same conversation, when its process
says where it goes on ([`remark`](processes.md#process-keys)). The field shows under each message what became of it. The examples have such a process, `router`, and
the `task` it starts.

The router is an ordinary run that never ends. The first message starts it; closing its terminal or stopping the run loses
nothing, as the next message brings it back into the same conversation. The home screen lists it only when it needs the
person, and it gets no run card. While flows is off a message is refused. With a run chosen on the home screen the box
under it writes to that run directly, to its `talk` role or its step's agent.

A file of any type, up to 16 MB, can be dropped on either field (not a folder). On a touch screen the **Attach files** button under
the field chooses files instead; inside agterm-remote that takes version 0.23.0, and in an older one a line under the button says so. flowd keeps a copy under `/tmp/flows` and the
field gets its path, which the agent opens like any file. It is a copy also when the browser runs on the same machine: a
page is never told where such a file lies. The system clears `/tmp`, so a run that comes back to it days later may not find it.

## clear and compact

- `{do: clear}` types `/clear` and is done at once. The next line waits for the session to be idle.
- `{do: compact}` types `/compact` and is done when Claude Code's `PostCompact` hook reports for
  that session (`flow claude-hook compacted`, installed by `flow install`). agterm's status cannot
  be used: a slash command does not fire the hooks it is driven by.
- Both are done at once, with nothing typed, when the role has no session yet: a fresh session
  needs neither.

## Events

Every event has a `type`, `data`, an optional `outcome` (`done` or `failed`) and a `source`.

- **Targeted** events name a run (and maybe an entry) and apply to that run only.
- **Broadcast** events (core `flow.*` events, `flow signal`, events a plugin pushes from `start`)
  wake every run whose current entry waits for that type and whose `where` is a subset of the
  event's `data` (values compared as strings). They also start every process whose trigger matches
  the same way. An event from a trigger subscription is narrower: see below.
- Ad-hoc events are `signal.<name>`. `flow signal deploy-done` sends `signal.deploy-done`.

The core emits these (`src/defs.ts` `CORE_EVENTS`, `src/engine.ts`). Every one carries
`process` and `run` in `data`, except `flow.trigger.skipped`, which has no run:

| Event | Extra `data` |
|---|---|
| `flow.step.done` | `entry`, `note` |
| `flow.step.failed` | `entry`, `note` |
| `flow.iteration.done` | `iteration` |
| `flow.run.done` | `iteration` |
| `flow.run.needs-human` | `reason` |
| `flow.run.reopened` | `entry`, `note` |
| `flow.trigger.skipped` | `process`, `trigger` |

A process can wait on them (`wait_for: {on: flow.run.done, where: {process: build}}`) or be
triggered by them.

## Triggers

- `{cron: "0 10 * * 1-5"}` starts a run on a schedule (croner syntax).
- `{on: <type>, with: {...}, where: {...}}` starts a run when a matching event arrives. The run's
  first entry gets that event as `{{event.*}}`, in the first iteration only.
- A triggered run starts with the event in its vars: every scalar field of the event's `data`
  as a string (`vars.pr`, `vars.number`, `vars.branch`, …) and `vars.trigger` = the event type.
  So a later `wait_for: gh.checks` finds `vars.pr` with no `flow set`.
- At `max_runs` a start by hand or by an event is `queued`: the run exists with its vars and bound
  sessions and starts by itself, oldest first, when a run of the process ends (its sessions are
  told when their place changes). A cron start is skipped instead and records
  `flow.trigger.skipped`; a schedule fires again.

## Subscriptions: how a plugin hears about waits and triggers

A plugin learns that someone wants its events through one call, `watch()`. Both kinds of
interest are subscriptions:

- A **wait** (an entry with `wait_for: gh.checks`) is a subscription for one entry of one run. The
  plugin emits to that entry, once, and the watch stops when the entry stops waiting.
- A **trigger** (`triggers: [{on: gh.merged, with: {base: main}}]`) is a standing subscription
  with no run. Identical triggers (same type, `with` and process `cwd`) in several processes share
  one subscription, so one merge is one event for all of them. Its events go only to the processes
  that asked for that subscription, each through its trigger's `where`; they wake no waiting entry
  (a wait has its own watch), and a trigger with a different `with` or `cwd` does not see them.
- flowd brings trigger subscriptions in line with the definitions on every load: new ones are
  started, removed ones stopped, unchanged ones left running, so a plugin keeps its state (gh's
  list of PRs already seen) through an unrelated edit.
- A plugin that polls takes its first poll as a baseline and reports only what is new after it.
  Nothing is caught up after flowd was down: a restart starts from a new baseline.
- `flow.*` and `signal.*` events need no plugin and no subscription. A trigger whose plugin cannot
  serve it (for example `gh.checks`, which needs a PR) shows its error under the process and on
  Settings → Plugins.
