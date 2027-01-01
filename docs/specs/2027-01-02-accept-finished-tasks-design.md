# Finished tasks wait for the person

## Problem

Tasks end faster than the person reads what was done. A finished run folds into "N finished today", and whether its
result was looked at, or needs more work, is kept nowhere.

## Decision

The Now page's list gets a block **Done · N** right under "Waiting for you": the finished tasks the person has not
accepted yet. Choosing one shows its agent's report, **Accept**, and a field for what is still to do, which sends the
same run back to work with the person's words.

- **Which runs.** Status `done`, not nested, of a process with the `remark` key: today that is the task process alone.
  Every other process's finished runs stay as they are.
- **The list.** Newest ending first, three rows, then "Show N more". No unaccepted task is ever cut by the run list's
  limit of 200. With none the block is not there. The process filter applies. An accepted task moves to "N finished
  today" and "Show older", where the mark can be taken off; an unaccepted one is not listed there too.
- **The report** is the note of the agent step that finished last, whole, with its line breaks, its links clickable.
- **An acceptance belongs to one ending.** `runs.accepted` holds the id of the `flow.run.done` event accepted. A task that
  went back to work and ended again has a newer one, so it waits again and nothing has to be cleared on a reopen.
- **A remark** takes the same way as the router's (`reopen` at the `remark` entry): the text word for word, `note` empty.
  An empty text is refused, and any while flows is off; accepting works then.
- **An old page is refused.** Both requests name the ending they were made for. flowd compares it in its queue right
  before acting: another ending, or a run back at work, is a 409 with `code: "moved"`. So a double click reopens once.
  The page reads the list again and keeps the text.

## Not in it

A section of its own in the header, other processes, accept-all, reminders, the messenger, a CLI command, moving on to
the next task, a new process step.

## Alternatives

- A separate page: one more place to remember to look at; the person wants it where they already look.
- A time in an `accepted` column cleared on reopen: two endings in one millisecond look the same, and every way to
  reopen must remember to clear it.
- A mark in the browser: a phone and a computer would disagree.

## Testing

Store: an old database, the mark after a restart, two endings in one millisecond, 200 fresher runs. HTTP: the text word
for word, a resumed and a fresh agent, a second remark, an old page, two sends at once, flows off. UI rules in
`ui/text.js`; then a browser on a trial flowd, day and night, both languages, wide and phone.
