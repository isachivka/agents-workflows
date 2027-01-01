# A line that cannot go out: say why, and do not take a restart of agterm for a closed session

Approved 2027-01-01.

## Problem

A step's line waited an hour and the run looked as if its agent worked: nothing in the log, nothing on the page.
`userInput` answers only yes or no, so flowd itself did not know what held the line. Then agterm was restarted.
`userInput` reads any error as "nobody types", so flowd typed, failed three times in about three seconds, took the
session for closed and stopped the run. The session was alive all along and came back with agterm.

## Goals

- A terminal that does not answer, or is still bringing its windows back, closes no session.
- flowd types only when it knows the input is free.
- A line held for 10 minutes says so, with the reason, in the log and on the run's page.

## Non-goals

- Typing over a person's draft or an open window, however long it waits.
- Binding a role again by itself when its session is seen again.
- Telling the messenger about a held line.

## Decisions

- **Gone means a minute of answers without it.** flowd takes an agterm session for closed by itself only when every
  list of sessions it got for 60 s lacked it. Seeing the session, or getting no list, starts the minute again. One
  rule for the check at start, split panes and a session a line waits for; no count of failed typings. It is checked
  on the tick for every session an open run holds, whether or not a line waits; what a waiting line sees between
  two ticks starts the minute again too. A restore longer than a minute can
  still be taken for a close.
- agterm's own `session.closed` and `zmx list` are believed at once, as before.
- **Before typing** the terminal answers `null` (free) or what holds the line: `covered`, `draft`, `unclear`,
  `unreachable`, `missing`. Only `null` types. Enter is pressed again after a paste only on `draft`: text is seen in the box.
- A pane agterm has not drawn since it started has no caret to give ("surface not available"). The caret
  of the pane's zmx daemon decides, and without one the line is held as `unclear` until the pane is shown.
- **Held for 10 minutes:** one log line, and `lineHeld: {role, reason, since}` in the run's summary. An agent's
  turn is not a hold. Kept in memory: a restart of flowd starts the clock over. Never the draft's text.

## Testing

Fakes and a controlled clock only: a failing read beside a working `type`, agterm away and back, an incomplete list
at start and for a split pane, "gone, gone, there, gone", a session really gone, every reason, the 10 minutes.
