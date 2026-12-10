# A line held by a stale draft: clear it with Ctrl+U after 10 minutes

## Problem

flowd never types over a person's draft in Claude Code's input box: the line waits until the box is empty.
A draft left behind (a half-written thought, an abandoned message) holds the run's line for hours, and the
run looks stuck.

## Goals

- A line that has waited behind the same draft for 10 minutes clears it and goes out.
- Only what this repository can do with the current agterm and zmx: their existing reads and keystrokes.
  No change to zmx or agterm, no new protocol, no conditional writes.
- Never take a person's text that is still in use: any change restarts the clock; any doubt leaves the
  line waiting.
- The draft's text is kept nowhere: not in the log, not in the database.

## Non-goals

- Atomicity. Reading and pressing are separate calls; a key typed between them is seen at the next
  reading at best. This is documented, not hidden.
- Codex, shells, inputs without the attributed reading: they keep the caret rule and are never cleared.

## Decisions

- **What counts as a draft**: the attributed reading flowd already has (`readInput`, `src/input.ts`):
  plain text in the box is a draft; a dim suggestion is not; an unknown reading is not cleared.
- **The clock**: per session, a SHA-256 of the box's rows and the caret, in memory; it starts when a held
  line first sees the draft and restarts on any change. It is dropped when no line waits behind the
  session. A restart of flowd starts it over. Default 10 minutes, `FLOWS_DRAFT_CLEAR_MS` (`0`: off).
- **The keys**: Ctrl+U only. Checked live on Claude Code 2026-12-10 in an isolated session with test text:
  with the caret at the end, each Ctrl+U removes one visual row (a 4-row wrapped draft took four), and at
  the start of a line it removes the line break (three lines took five). With the caret before the end it
  deletes only up to the caret and the tail stays; further presses change nothing. Backspace removes one
  character; Ctrl+C a second time may close Claude Code: neither is used.
- **When it runs**: only with the caret right after the draft's last character (last row, past its text;
  one blank column more is allowed, since after a wrapped row goes the caret stays past the space the wrap
  broke at, seen live).
  Then a fresh reading, then up to 2×rows+2 presses (at most 40), the box read after each. Every press
  must leave a strict prefix of the previous text (rows joined by line breaks). Empty or a suggestion:
  the line is typed with the usual `type`. Anything else (unreadable, unknown, the caret moved, text
  that is not a prefix, still a draft after the last press) stops the series. The line stays queued, and
  that box is not tried again until it changes.
- **Where**: `Terminal.inputBox` (agterm through the pane's zmx daemon, zmx directly) gives the reading;
  `Flowd.handOver` in `src/daemon.ts` runs the clock and the presses with `Terminal.press`.

## Testing

- `test/input.test.ts`: the caret at the end vs. elsewhere; a prefix cut vs. new or changed text.
- `test/zmx.test.ts`, `test/agterm.test.ts`: `inputBox` from a fake zmx; an overlay reads nothing.
- `test/daemon.test.ts` with a fake that does Ctrl+U as Claude Code does: cleared after 10 minutes and
  typed; not after 9; a change restarts the clock; the caret before the end is left alone; a change under
  the keys stops the series and it is not repeated; a suggestion, an unknown box, `0` never press; the
  draft's text is in neither the log nor the database.
- A live check on an isolated zmx session running Claude Code with test text only; never a person's.
