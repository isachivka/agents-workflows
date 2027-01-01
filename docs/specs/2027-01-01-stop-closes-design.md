# Stop ends the run's agents — design

## Problem

Stop on a run does nothing in the web UI shown inside agterm. Every destructive button asks through the browser's
`confirm()`, and agterm refuses page dialogs: `confirm()` returns false at once, nothing is shown, no request is sent and
no error appears. `alert()`, the fallback for errors, is lost the same way.

Stop is also less than the person expects. It ends the run, but an agent in the middle of a turn works on, its terminal
stays open, and the stopped run sits among the finished ones.

## Goals

- Every button that asks first asks on the page itself, so it works in any browser and inside agterm.
- Stop interrupts the run's agents and closes the terminals flowd opened for the run.
- A stopped run reads as interrupted, in a list of its own, folded by default.

## Non-goals

- A new run status: `stopped` stays in the data, the API and `flow ls`.
- Pause and the global switch: terminals stay open there.
- Removing worktrees, branches or a task's files.
- A button that puts an interrupted run back to work (`flow reopen` exists).
- Retrying a close that flowd's own restart cut off.

## Decisions

**Asking on the page.** A button that needs a yes is replaced, in its place, by the question with "Yes, …" and "No". The
question belongs to what it was asked about: choosing another run drops it. One yes sends one request, to the run named in the
question. A failure shows in the block's own error line. No `confirm`, `alert` or `prompt` is left in `ui/`.

**What the question says.** en: "Stop {run}? Its agents are interrupted. Terminals flows opened for it close, unless another
run uses them." ru: «Остановить {run}? Агенты прервутся. Терминалы, которые flows открыл для этого запуска, закроются, если
они не нужны другому запуску.» The line beside the button says the same, shorter.

**What a stop closes.** The stopped set is the run and every run nested in it, taken before the stop. For each terminal
session their roles hold:

| The session | What happens |
|---|---|
| spawned by flowd for a run of the set, and no open run outside the set holds it | Esc if its agent is mid-turn, then closed, once |
| bound by hand, or lent by a run outside the set | Esc if its agent is mid-turn; stays open |
| held by an open run outside the set that works in it now | left alone |
| a split pane | closing takes the whole window, so it closes only if every half agterm lists is one flowd spawned for the set; a half without a role, or one bound by hand, keeps it open, and each half of the set gets Esc |
| zmx, with a label that is not the spawn's token, or not listed | left alone: no Esc, no kill |

"Lent" and "held" differ by who works there: stopping only a nested run interrupts the agent its parent lent, because that
turn is the nested run's.

The run and its nested runs are all stopped first, in one event. After that the last check is simple: a session any open run
holds is not closed, the stopped run itself included, for it may have been reopened since. The check and the start of the close are
one step of flowd's event chain, so no reopen or bind comes between them; a reopen that comes later does not take a session that
is being closed for a live one, and its role sleeps with its conversation. The list of sessions is read before that step, outside the chain: a
terminal that does not answer holds nothing up, and with no list nothing is closed.

- A terminal still opening when the run stops is closed when its spawn answers.
- A failed close is logged. The run is stopped all the same, and its page still has the button to the terminal.
- `hibernate` closes idle agents of ended runs whoever bound them. That path now takes only runs that ended `done`, so it
  cannot close what a stop left open.

**The list.** "Interrupted · N" is a line of its own under "Finished today", folded until clicked or until an interrupted run
is the chosen one. Interrupted runs are neither listed nor counted under "Finished today". The process filter applies.
Words: "Interrupted" / "Interrupted by you"; «Прервано», «Прерван», «Прерван тобой».

**Coming back.** "Restore session" and `flow reopen` find the conversation on disk as they do today. A zmx agent has no restore
button, as before.

## Testing

Fakes only, a failing test first for each row of the table, the late spawn, the cascade, hibernate and reopen after a stop.
Then one trial run in the real flows inside agterm.
