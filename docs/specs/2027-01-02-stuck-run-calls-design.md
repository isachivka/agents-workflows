# A run that is stuck calls the person

Approved 2027-01-02.

## Problem

A step's line waited eight hours. Claude Code shows a Markdown file it wrote (a plan) in a preview of its own, and the
caret was in that preview, not in the input box. flowd took the caret's column for a person's draft. Clearing a draft
after 10 minutes needs an input box it recognises, so it did nothing, each second, silently. The run's page said that
the line was held (and named the wrong reason), but the run stood among the working ones and nobody was called.

## Goals

- A run goes on, or it is among those that wait for the person, with the reason and a call.
- A preview nobody touches does not hold a line.

## Non-goals

- Typing over a person's text, or ending a comment they began in the preview.
- A setting for the 10 minutes.
- Taking an agent that works for long for a stuck one.

## Decisions

- **The preview is read for what it is.** Seen live on Claude Code 2.1.358, in both its places: a box above the input (a
  narrow pane) and a column beside the conversation (a wide one). Its last line names the keys. `type to comment ·
  esc to go back`: the caret is on one of its rows. `esc to cancel`: a comment is being written. Both are the new hold
  `preview`. With the caret in the input box the preview holds nothing.
- **Escape, once.** On `esc to go back` Escape puts the caret back into the input box and keeps the preview; on `esc to
  cancel` it throws the comment away, so there flowd presses nothing. It presses after the same 10 minutes a draft has
  (`FLOWS_DRAFT_CLEAR_MS`), when neither the screen down to that line nor the caret changed, then reads again and types
  only into a free input. A draft found there gets a clock of its own. Anything else: no second press until the
  screen changes. Claude Code keeps the caret out of the preview while the input holds text.
- **`run.stuck`**: `{role, reason, since, answer}`, set by the daemon once a line has waited 10 minutes, whatever holds
  it, or once the current step's agent has been `blocked` (a question in its own terminal) that long. Kept with the
  run, so a restart of flowd neither loses it nor calls again. It makes the run one that needs the person
  (`needsYou`) and goes through the calls that exist: a banner, then the messenger. It goes when the line does, when the
  agent leaves `blocked`, or when the run ends.
- **Two clocks.** The line's runs from its first hold through every change of reason (a question in the terminal too);
  only a turn of the agent ends it. The one for Ctrl+U or Escape measures an untouched screen.
- **The agent's own question comes first** (`flow wait --human`, `flow review`, a stopped run): it stays what the run
  waits with, and there is no second call. Except when the line held back is the person's own (`answer`): they have
  answered, and what they need to know is that it did not arrive. Once it does, the old question is not called again.
- **The page**: such a run is among those that wait for the person, with the reason, since when, and a button to the
  terminal of the role that is held, which need not be the current step's.

## Testing

Screens of a real preview with neutral text, in both places; fakes and a controlled clock for the rest: 9 and 10
minutes, a caret moved at minute 9, preview then question, a comment begun, a draft behind the preview, a restart, one
call for one stop, an open review, a split pane's neighbour.
