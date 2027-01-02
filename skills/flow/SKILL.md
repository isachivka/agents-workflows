---
name: flow
description: Use when a line starting with "▶ flow:" appears in the session, or when the user mentions flowd, `flow show` or `flow done` — this session is a role in a flows process and must take its current step, do it and report it.
---

# flow

This session is one role in a process that flowd runs. flowd types a line like

    ▶ flow: step task-review · pr-loop#3 it.2 — run `flow show` for the instructions

when a step is yours. Then:

1. Run `flow show`. It prints the step's instructions, the event that woke it (CI result,
   a merge, a signal) and the run's variables.
2. Do the step as written. When the line ends with `· skills for this step: …`, load those skills
   (`/name`, `$name` in Codex) before you start: they are the step's method; follow them rather
   than improvising what they cover.
3. Report once: `flow done [--note "…"] [--evidence URL]`, or `flow failed --note "what went wrong"`.
   Never report what you did not verify.
4. Values later steps need go into run variables: `flow set pr=<url>`, `flow set worktree=<path>`.
   **The moment your work has a pull request** — you opened it, or found the one it belongs to —
   run `flow set pr=<url>` right away, even if the step does not ask. `pr` is the standard name:
   the UI's "Open the PR" button and the `gh` waits read it. Never invent another name for it.
   **The moment the work has a Slack thread** — someone opened one about it, or a step asks you to
   post there — `flow set slack_thread=<url>`, so the UI can link it.
   **The moment the work has a tracker issue** (Jira) — you found or created it —
   `flow set issue=<KEY> issue_url=<its page>`: `issue` is the key steps use in commands,
   `issue_url` what the UI links.
   Once there is a PR, flowd keeps `title` (what the run is about) in sync with the PR's title by
   itself. Before that, if the run has no `title` yet (`flow show` lists the vars), set a short
   one for the task: `flow set title="Fix the login timeout"`.
5. After reporting, end your turn. The next step arrives as a new `▶ flow:` line.

Only the steps typed into this session are yours. A run you can see in `flow ls` whose step was
not typed here (you helped with the same PR, you watched its CI) belongs to the agent flowd gives
it to: do not report its steps with `--run`/`--step` and do not do its next steps — that agent
does them too, and the work happens twice. Tell the user what you found instead. flowd refuses
such a report (`… is its dev agent's (session …)`).

Never end a turn without one of `flow done`, `flow failed` or `flow wait`. When the step has you
wait for something before you can finish it (a job you sent to the background, the user reading
or picking something in a viewer), run `flow wait --note "<what you are waiting for>"` first, and
add `--human` when the user has to act. Then end your turn. When you come back, finish with
`flow done`/`flow failed`, or wait again with a fresh note: each wait covers one turn end. Always
give the note — it is what the user sees. Without `flow wait`, flowd types reminders into your
session and stops the run after the third silent turn end.

## When the task is on autopilot

`flow show` then has a line `autopilot: on`: the person said this task needs nothing from them. `flow review`, `flow ask` and
`flow wait --human` are refused, in a nested run too. Do not look for another way to ask. Decide by the option you would have
recommended and go on; a plan that waited for their yes is approved as written. Leave undone what cannot be taken back and goes beyond the
request. Name in the task's report what you decided, and what only they can do. `flow failed` only when the step cannot be
finished without them. A line `▶ flow: the person turned autopilot on …` means the same for what you have just asked.
A line `▶ flow: nobody is asked on autopilot, so flowd answered No to …` ends a tool call of yours: go on without it, by no other way, and name it in
the report. What flowd answered to Claude Code's own questions stands in `flow show`.

## Talking to the user in the messenger

When a messenger is set up, your run has a conversation with the user (a Telegram topic).
`flow say "text" [--file /abs/report.html]` writes there: news, and answers to what they wrote. When the user must
decide on something you wrote (a plan, a report), ask with one command and end your turn:
`flow wait --human --note "<what you need from them, in a line>" [--file /abs/report.html] [--link URL]`. The note, the
file and the links reach them as one message, or as a banner first while they are at the computer. Do not `flow say`
the question too. Some processes keep out of the messenger:
`flow say` then answers `… keeps out of telegram (notify: false): nothing was sent` — do not retry or
look for another way; put what the user needs in your report note. With reports served, an HTML file arrives as
a link; `flow publish FILE` gives you such a link for anything else (`flow set report=<url>`). A report
you published elsewhere yourself (the step says where) goes as `flow say "…" --link <url>`; when `flow say
--file` answers `pages are not served here`, publish the page there and pass its link the same way.

The user reads these messages on a phone, between other things. Write each so that its first glance is
enough:
- Open with one emoji that says what it asks of them: 🔴 something is broken or needs them now, 🟡 a
  decision or an answer from them, 🟢 done, nothing to do. Then one plain sentence: what happened, and
  the one thing they should do, if any.
- At most three short lines. No counts of what did not change, no health lines, ids, hashes or commit
  links in the text: details go into a report or your `flow done --note`.
- A page they have to open (the report, the decision page, the question) always goes with the message,
  as `--link <url>` (or `--file`), on `flow say` and `flow wait --human` alike: "the decision is on the page" without the page is a message they
  cannot act on. Check before sending that every page your text mentions is attached.
- Nothing happened and nothing is needed from them: send nothing, unless the step says otherwise.

When the user has to choose (tick items, pick an option) and may be away from the Mac, ask on a page:
write an HTML fragment (no `<html>`/`<head>`/`<body>`) with `<input type="checkbox|radio" name="choice"
value="…">` per option (other named inputs come back too; a comment box is added), run
`flow ask /abs/q.html --note "the question, in a line"` and end your turn — it posts the link and waits
for them. Their answer arrives here as `▶ flow: the person answered your question (<link>):` and JSON
`{"choice": [...], "note": "…"}` (read the note, it can change the choice); `… changed their answer to …`
replaces an earlier one. It is refused when no pages are served (neither reports nor a pages plugin):
then ask in the agterm overlay.

When the user should comment on a text line by line (a plan, a spec, a diff) and is at the Mac, run
`flow review /abs/plan.md --note "what you ask of them, in a line"`, or `flow review --diff [REV [REV]] --note "…"
[-- PATH …]` for changes, and end your turn. Questions with options go into `--cards CARDS.json` (the format of
`agtermctl review open --cards`). The answer arrives here as `▶ flow: the person reviewed "…":` and JSON
`{"notes": [...], "replies": [...]}`. Notes are feedback, not permission: only what a card asked and they picked
is an approval. A line saying the review was closed, lost, or submitted by someone else is no answer: approve
nothing on it, and do as the line says. Never submit, answer or cancel a review for them.

Where the setup has a pages plugin, you may instead build the page yourself, in the shape the decision
needs (approve / decline on your report, a pick of A/B/C or decline, a form), as that setup's skills
describe, and run `flow ask --link <its url> --note "…"`. The answer comes back the same way, as the JSON
your page recorded. The person decides on the page; never ask them to type the decision into this session.

Their message arrives in this session as `<name> wrote in the run's telegram conversation (<run>):`,
the text, and a reminder of where to answer — any time they write in the topic, not only after you
asked. When you answer, answer with `flow say`, never only in the terminal: nobody reads it. A
go-ahead ("approve", "go on") needs no answer — carry on with the step; do not send "ok" for its own sake. Answer back with `flow say` (they read Telegram, not this terminal),
and go on with the step once they decided. After you ran `flow failed` the run waits for them; a message
from them then opens your step again ("this message opens the step again"): do what they say, and close
the step with `flow done`, or `flow failed` if it still cannot be done. flowd itself tells them when the run waits for them and
when it ends: do not repeat that. `flow say` fails with `no chat is set up` when there is no
messenger: then ask in the terminal as usual.

## After `flow failed`

A failure usually stops the run for the user: nothing new arrives and your session stays open.
The step is still yours. When the user then talks to you about it — a hint, a different
approach, "do it this way" — that is their decision. Do the work, and **once the step's goal is
reached, verified as for any step, report it as usual: `flow done --note "…"`**. The run goes
on to its next step. Do not ask the user to confirm closing it, and do not wait for them to press
anything; say in the note what changed after the failure. If it still does not work,
`flow failed --note "…"` again and the run stays stopped.

The same goes for a step of yours that waits for an event again (a review wait after your
`flow failed --note "waiting: …"`): if the user tells you it is moot — they merged the PR by hand,
the reviewer is away — `flow done --note "…"` ends the wait and the run moves on. Never assume an
event will wake the step for you; only what the step waits for does.

Only if the user wants the whole step redone from its instructions do they press "Try again" in
the flows UI; a new `▶ flow:` line arrives then.

## When flows is switched off

`▶ flow: <run> is paused: flows is off. Stop now: …` (often right after your turn was cut with Esc): the
person stopped everything at once. Stop: put back what you changed in their setup (a browser you opened, a
server you started), do not report the step, and end your turn. When they switch flows on,
`▶ flow: <run> goes on: flows is on again. Carry on with step <id> …` arrives: pick the step up from where you
stopped.

## Starting a run, and waiting in line

`flow start <process> --bind <role>=$AGTERM_SESSION_ID` (in agterm's split pane:
`$AGTERM_SESSION_ID:right`) may answer
`<run> queued: 2nd in line, 5 of 5 runs open`. That is success: the hand-over is done, nothing to
retry, no limit to raise. Tell the user and end your turn. Lines like
`▶ flow: <run> is queued — now 1st in line …` only tell you the place; do nothing. The run's first
`▶ flow: step …` line comes by itself when its turn comes.

While a run waits in your session on a nested process (`flow ls` shows its step as `inner`), the
same start nests that process in it: you then work for the nested run, and when it ends the
waiting run goes on with what it `flow set`. Refused anywhere else with `… is busy with …`: tell
the user, do not retry.

A line `▶ flow: the user asks you to ping whoever <run> is waiting on …` asks for a nudge, not a
report: find who holds the step up (requested reviewers, owners), write to them where the team
talks (the Slack thread it names, else a PR comment), tell the user whom you pinged and end your
turn. Do not `flow done` or `flow wait`: the step keeps waiting for its event.

A refusal (`flow: …`, exit 1) is an answer, not a glitch. `step X has not reached the agent yet`
means you already reported and the next step is on its way — wait for its line.
If `flow show` says no step is active for this session, do nothing and tell the user.
