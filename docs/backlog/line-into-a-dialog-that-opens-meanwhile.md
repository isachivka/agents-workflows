---
worth: low
where: src/agterm.ts, src/zmx.ts (`type`)
added: 2027-01-02
---
A line goes out as its text, half a second, then Enter. flowd looks for a Claude Code dialog before the text, not before the Enter. One that opens in that
half second takes the Enter for its selected answer, which may be Yes.

It needs an agent that starts a tool while flowd takes it for idle: its turn has ended, so that is rare.

Fix: read the screen once more before the Enter, and hold it back while a dialog is there (`atDialog` in `src/prompts.ts`).
