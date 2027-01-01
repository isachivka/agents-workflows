# Sending a finished task back answers at once

Follows [2027-01-02-accept-finished-tasks-design.md](2027-01-02-accept-finished-tasks-design.md).

## Problem

After "Send back to work" nothing on the page changes for a while, and the person is tempted to press again. The button waits
for flowd; flowd, before it answers, looks for the agent's conversation by reading every transcript written since the run
was created: half a second for a fresh run, over three for one a few days old, with its event queue held. Then the agent
itself takes some seconds to wake, which the page does not say.

## Goals

- The press shows at once, and there is nothing left to press twice.
- Sending back takes less than a second, for an old task too.
- While the agent wakes the page says so; once it has begun, the page is the usual one.
- A refusal, or a lost connection, loses neither the text nor the reason.

## Non-goals

A faster start of the agent's own program; progress in percent; the same answer on the field that writes to a working agent.

## Design

**The conversation.** flowd keeps which Claude conversation a terminal session last ran (`transcripts`, written by every `flow`
command there). That one file is read first. The file itself proves it is the newest: its last step line of this run must be
for the step the role was given last (`deliveredAt`), written, by the line's own time, no earlier than that step began. No
later line exists then. Anything else, or no record, file or time: the search through all of them, as before. When the run no longer has the
role's session (it closed before the run ended) the last `role.bind` names it. Codex's search is fast enough as it is.

**The page.** What was sent is kept outside the form, by run and the ending it was for: being sent, or failed and why. It
survives choosing another run, a redraw, and an event that comes before the answer; a second send for the same ending
is not made. The finished task shows "Sending it back to work" with the person's words in place of the form and of Accept.

- Refused, and still at that ending: the form again, the text in it, the reason beside it.
- The run is elsewhere: back at work with this very remark, it went through, whatever the answer was. Otherwise the run is
  shown as usual with a note above it: what went wrong, and the text to copy.

**The wake.** A reopen with a remark sets `returned: {text}` in the run's state. The first agent's turn beginning clears it, or that step
ending, or the run ending; the process's own commands before it do not. Until then the page shows the words and what is
waited for: the agent waking, or a queue, a hold, an event, the person.

## Dropped

- Only a spinner: the queue would still stand for seconds, for every other run too.
- Answering before the search: a refusal would come after the "done", and the agent could wake without its conversation.
- Searching as the page is opened: work for every look, and one file is read quickly anyway.
- Moving the card to the working runs before the answer: a refusal would make it jump back.

## Testing

The stale record, the same step in a second round, no record. The words through a command step, gone with the first agent's
turn, not back on the second agent or a reminder. The page's rules in a file without the page's imports; then a browser on
a trial flowd with slow answers.
