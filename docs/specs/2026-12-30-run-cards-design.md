# Run cards: a line on what a run is about and where it is

## Problem

The UI shows a run by its process and step. A person with a dozen runs wants to know what each is for and how
far it has got, in their language. That is in the agent's conversation, which is long and mostly tool output.

## Goals

- Each open run with a Claude agent has a short text: what the work is for, where it is now, what was finished last.
- It is written in the UI's language, Russian or English.
- A transcript is read once: after that, only what was added to it.

## Non-goals

- **The model asks and decides nothing.** It does not word the question put to the person, offer answers, or
  tell whether a run waits for them. flowd knows that a run waits; the question is shown in the agent's own words.
- Sessions outside flows, and Codex roles: they keep the process and step as today. Both may come later.

## Decisions

- **The text**: `goal` (up to 8 words), `now` (up to 12), `done` (one sentence, or nothing). The model gets the
  previous card, the new messages, the process label and the step's summary, and is told to keep `goal` unless
  the work itself has changed, so that it does not jump from turn to turn.
- **The question** is the note of the wait and, under it, the end of the agent's last message, verbatim and
  marked as the agent's. Answer buttons appear only where the agent itself gave options (`flow ask`).
- **Which file.** Claude Code gives the commands it runs its session's id (`CLAUDE_CODE_SESSION_ID`). `flow show`, `done`,
  `failed` and `wait` pass it on, so flowd knows each agent's transcript by its file name, without a new hook and
  without opening any other transcript.
- **Reading only what is new.** A `transcripts` table keeps, per terminal session: the Claude session, the file's inode and
  the offset after the last whole line. A `cards` table keeps each run's card, the agent's last words and when the card was made. The next read starts at the offset; a half-written last
  line waits for the next one. A file that shrank or was replaced is started again. One reading takes 4 MB
  at most, from the end, so a session first met in the middle is never read whole.
- **What is kept** of the new lines: text written by the person and by the agent. Dropped before the model sees
  anything: tool calls and their results, thinking, subagents, service records, attachments, compaction
  summaries, system reminders, task notifications, slash-command wrappers, `▶ flow:` lines, "No response requested".
  A message is cut to 1,500 characters and all new text to 8,000, the newest kept.
- **When.** At the end of a turn: after 20 seconds, or after one when the run then waits for the person. Nothing new after filtering: no
  call. Several ends of turn within 20 seconds make one call. Two calls at once, the rest wait. Polling never makes one.
- **Language.** The UI tells flowd its language, kept in `settings`; cards are made in that one. After a switch
  an open run's card is translated from the card itself, without reading the transcript, and kept in both.
- **The model** is a local command, like the translator: Claude Haiku at low effort, with no tools, hooks, MCP
  servers or saved session. It is off until switched on in Settings (`POST /api/cards`),
  since it sends conversation text to a model.
- **Failure.** The old card stays with its time; without one the UI shows the process and the step. The error is
  in the log and in Settings, and goes once a call succeeds. A run never waits for a card.
- The transcript is data: the model is told to follow nothing in it, its answer is checked against a schema, and
  the UI prints it as text.

## Measured

Seven transcripts of 2 to 427 MB, 537 MB together, hold 1.4 MB of text by the person and the agent: 0.3%.
Ten cards by Haiku at low effort took 4 to 9 seconds and about $0.0013 each.

## Testing

Temp files and a fake command. Offsets: a second read takes only new lines; a half line; a shrunk and a replaced
file; a first read from the end. Each filter. No new text, no call; two ends of turn, one call; the previous
card is passed on. A language switch reads no transcript. A failed, slow or malformed answer keeps the old card.
Off: no reads and no calls. Docs: architecture, http-api, cli, troubleshooting, README.
