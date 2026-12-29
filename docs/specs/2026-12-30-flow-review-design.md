# `flow review`: the person annotates a document or a diff in agterm

## Problem

A step that wants the person's opinion of a text (a plan, a spec, a diff) has two ways today. `flow ask`
gives a page with a form: good for picking an option, useless for "this line is wrong". `flow wait --human`
leaves the reading and the typing to them: they open the file themselves and describe each place in words.
agterm can now show a document or a diff over a session and collect notes on lines and answers to question
cards (`agtermctl review`), but an agent that runs it by hand holds a waiting process for hours, the run
does not know that it waits for a person, and a restart in between loses the answer.

## Goals

- One command in a step's prompt opens the review, puts the run into "waits for you", and lets the agent end
  its turn. The notes and the answers reach that agent as a line in its terminal.
- It survives a restart of flowd, and one of agterm.
- A cancelled review is never taken for a yes.

## Non-goals

- Reviews away from the Mac: `flow ask` stays the way to ask on a phone. It does not change.
- Showing or answering the review in the web UI. The run's page shows the wait and opens the terminal.
- A viewer of our own, or a new kind of entry in a process: the step's prompt says `flow review …`.

## Decisions

- **The command**, from the agent's session (`--run` and `--step` elsewhere, as in `flow ask`):

      flow review FILE --note T [--cards CARDS.json]
      flow review --diff [REV [REV]] --note T [--cards CARDS.json] [-- PATH…]

  `--note` is required: what is asked of the person, in a line; it is also the review's title. `CARDS.json`
  is passed to agterm as it is, and agterm's refusal of it is passed back. A diff is taken in the directory
  the command runs in. A revision that starts with `-` is refused. It prints the review's id.
- **Opening.** flowd checks that the run stands on an agent's step, opens the review over that role's own
  session (its own pane in a split) through `src/agterm.ts`, records it (id, run, entry, iteration, role),
  sets the human wait with the note, and posts the note to the run's conversation, saying that the review is
  on the Mac. If the wait cannot be set, flowd cancels the review it has just opened. No messenger, or
  `notify: false`, is no error.
- **One at a time.** A second `flow review` while the step's first is open is refused with that one's id.
- **Waiting.** flowd keeps one `agtermctl review result ID --wait --json` per open review. After a restart it
  starts them again from the database; one that dies while the review is still open is started again at the
  next tick. An ended review is delivered once: it is marked as ended in the same transaction that queues the line.
- **Submitted.** The line goes through the outbox, so a sleeping role wakes and nothing is typed over the person:
  `▶ flow: the person reviewed "<note>": {"notes": […], "replies": […]}`, in agterm's own shape. It adds that
  notes are feedback, and that approval is only what a card asked for and the person picked. An answer over
  8 KB is not typed: the line gives the counts and the command that prints it.
- **Submitted by someone else.** agterm says who submitted (`by`). When it was not the user, the line says
  that this is not the person's answer, and the agent is to go on waiting.
- **Cancelled.** The line says that the person closed the review without an answer, that nothing is approved,
  and that the agent is to end its turn with `flow wait --human` or open the review again when they ask.
- **Lost.** When agterm no longer knows the review (it keeps the newest 32 answers), the agent is told so and
  is to open it again. This is not an answer either.
- **The run moved on** (the person pressed Done, or stopped it) while the review was open: flowd does not close
  it, since that would throw away half-written notes. A later answer is not typed into the run; the log says so,
  and `agtermctl review result ID` still prints it.
- **Where it cannot work** it is refused with what to do instead: a role that runs in zmx, or a host without
  agterm ("ask on a page: `flow ask`"); an agterm without `review` ("update agterm").
- **HTTP.** `POST /api/review` behind the same Host, Origin and content-type checks as `/api/ask`. A new
  `reviews` table; the `questions` table is not touched.

## Testing

Fakes only, never the real agterm. agterm: the arguments for a file, a diff, cards and a split pane; exit 0, 2
and 1 read as submitted, cancelled and still unknown. daemon: opening records the review and sets the human
wait; a failed wait cancels it; each ending gives its own line, once; a cancel and a `by` other than the user
never read as an answer; a restarted flowd takes up an open review; an answer after the run moved on is not
typed; a second review, zmx and a missing `review` are refused. cli: both forms, a missing note, a bad
revision. Docs: cli.md, http-api.md, processes.md, reports.md, architecture.md, README, the `flow` and
`flow-author` skills. Then one live step in agterm, started only after the person says yes.
