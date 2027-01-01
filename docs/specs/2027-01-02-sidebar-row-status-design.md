# The flows row in agterm's sidebar says when the person is needed

Follows [2027-01-01-agterm-sidebar-design.md](2027-01-01-agterm-sidebar-design.md), whose "the page over the router's own
session" this replaces.

## Problem

The flows row is the router's session, so agterm draws the router's turns on it: its dot lights on every message the router
passes on, which asks nothing of the person. The row should light for what the person comes to the page for.

## Goals

- The row's dot is `blocked` while any open run waits for the person, whatever process it belongs to.
- Otherwise it is `completed` when a task has ended that the person has not seen, until they open the row.
- Otherwise there is none. The router's turns never show on it.
- The running router stays as it is: same session, process and conversation.
- Nothing changes for who never ran `flow sidebar`.

## Non-goals

Sounds, blinking, a number on the row, settings for any of it. The home page's process filter is the browser's own: flowd
does not know it, so a run it hides still lights the row (the page says how many of the hidden ones wait).

## Approaches

1. **Repaint the router's dot after each of its turns.** It flickers, and agterm reports flowd's own `blocked` back as the
   router's, so flowd would stop typing to it.
2. **Send the router's turn signals past agterm** (the status scripts take a wrapper). The running router would have to be
   restarted, and flowd would need a second channel for turns.
3. **A page row without a terminal.** agterm gives such a row no dropped files, which the message fields need.
4. **The router as a folded companion of the row.** A folded parent shows a mark in its companion's status color.
5. **A session of its own under the page, the router's session hidden.** Chosen. The two dots are two sessions' dots, and
   flowd goes on reading the router's turns from the router's.

## Design

`flow sidebar`:

1. finds the router's session in the agterm that called it; without it nothing is made;
2. makes a top-level session named `flows` in which nothing works, unless the one it made before is still there, and tells
   flowd its id (`POST /api/sidebar`). flowd takes only a session it sees itself, and keeps the id and the time in `settings`;
3. puts that row first, opens the page over it and waits for it to load, as before;
4. takes an older flows' page off the router's session and gives the session its role's name back;
5. hides the router's session: agterm's snooze until 2100, showing while blocked. This comes last, so a failure before it
   leaves everything reachable.

agterm shows a snoozed session when it *becomes* blocked. One that is blocked already would be hidden with its question, so
then it is left in the sidebar and the command says to answer it and run again; the status is read once more after hiding,
for a question asked in between. A session hidden this way already is not hidden again: that would hide a question it shows.

flowd, on every tick, reads the row and writes its status only where it differs, which also brings it back after either of
them restarts. A task is *new* when its run is `done`, is not nested, its process has `remark` (it is something a person
asked for and may send back), and it ended after the row was last selected (agterm keeps that time) and after the row was
made. `completed` is set with `--auto-reset`, so agterm clears it as the row is opened.

## Known limits

- A task that ends while the row is selected lights it until the person leaves the row.
- Opening the router's terminal ends its snooze: it stays in the sidebar until the next `flow sidebar`. The same for a router
  that came back in a new session.

## Testing

A fake `agtermctl` with state for the command; the fake terminal and a set clock for flowd's side. Live: the router's
session, process and conversation before and after; a throwaway session for showing while blocked.
