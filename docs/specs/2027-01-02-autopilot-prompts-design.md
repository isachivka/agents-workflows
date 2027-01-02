# Autopilot answers Claude Code's own questions

## Problem

A task on autopilot stood still: Claude Code asked "Do you want to proceed?" before an MCP tool that reads comments. Its agent runs with
`--dangerously-skip-permissions`, but a server can mark a tool as one that needs the user, and then Claude Code asks in every mode; by its
documentation a hook that allows the call does not skip that question. The autopilot design left such prompts to the person.

## Goals

- A task on autopilot gets past such a question by itself when the tool only reads.
- What cannot be taken back, or reaches other people, is not allowed by itself.
- The task's report names what was allowed and refused.

## Non-goals

- Questions the agent asks (`AskUserQuestion`), plan mode, Codex, dangerous shell commands, file transfers to a connector.
- Judging a tool by its input or with a model; a setting for the words; a list on the task's page.

## What was seen live (Claude Code 2.1.358, a throwaway MCP server with two marked tools)

- The dialog is the last thing on the screen: `Tool use`, `<server> — <tool> Tool: (MCP)`, the input between two dashed rules, `About the …` with the
  description, the question, `1. Yes`, `2. No`, the keys. What runs above it keeps changing; the dialog does not. In a pane 36 wide the
  `About` line is cut with `…` and the keys' line is shorter.
- A permission rule that asks shows there, from a project's settings and from `--settings` alike: `Rule <rule> from <source> says to ask.`
- Enter on Yes runs the tool; the next question comes some seconds later. Down and Enter on No ends the turn ("Interrupted").

## Decisions

- **flowd presses the key**, as it does for the folder-trust question. Every tick it looks at the current agent of each running task on autopilot, nested
  runs too, whose session is `blocked`. One way for a new question, the next one in a row, autopilot switched on over one, and a restart.
- **The reading is strict** (`src/prompts.ts`): from the bottom up, every line accounted for. A line more (a rule, a hook) makes it another question, the person's.
  So no settings file has to be read to know of an ask rule.
- **The answer** goes by the words of the tool's name. Yes: the first word is one of reading, and none is of harm, of
  changing something, or joins two actions. No: a word of harm and not first one of reading. Any other: the person's.
  A claude.ai connector's tool is always the person's: an organization may have set it to ask.
- **Before every key** the run, step, session, `blocked`, autopilot and the flows switch are checked again, and the dialog has read the same twice. For No, Enter goes
  out only once No is seen selected.
- **A dialog that stays** is tried three times, then left: the run becomes stuck after 10 minutes and calls the person, as before.
- **After a No** the agent gets a line once its turn is over: go on without it, by no other way, name it in the report. agterm says when that is; for a zmx session
  flowd waits until the input box is back. Another question on the screen means the turn goes on.
- **`run.prompt`** on the task keeps each answer that was taken. `flow show` prints them, also after autopilot is off.
- **The risk is written down**: other people's words reach the agent with nobody looking first.

## Testing

Screens made neutral from the live ones; fakes for the keys: a lost key, a dialog that stays, a change between two readings, overlapping ticks, a
nested run, a restart. Then a throwaway task with a real agent.
