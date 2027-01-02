# Autopilot checks a tool's call against the person's words

Follows [2027-01-02-autopilot-prompts-design.md](2027-01-02-autopilot-prompts-design.md), and replaces its rule for what does more than read.

## Problem

A task on autopilot stood at Claude Code's question before a deletion. Its dialog has another form than the one flowd knew: no numbers, "No" first and selected.
And had flowd known it, it would have answered No, by the word "Delete" in the tool's name, though the person had asked for that very deletion.

## Goals

- Both forms of the dialog are recognised.
- What the person asked for is allowed, a deletion too; what they did not ask for is refused; either way the task goes on.
- The task's report names both.

## Non-goals

- Questions the agent asks, plan mode, Codex, permission rules, claude.ai connectors: the person's, as before.
- A list of allowed tools; the model's reason in the report; checking that a name on the screen belongs to the id beside it.

## What was seen live (Claude Code 2.1.358)

- A first-party delete tool gets the form `❯ No` / `  Yes`. A throwaway server's tool marked destructive got the numbered one. Everything above and below the two lines is the same.
- Down moves to the other line from either one (it wraps). Enter on Yes runs the tool. Tried on a target that does not exist.

## Decisions

- **A reading tool** is allowed by its name, with no model, as before. **Anything else is checked**, the unclear names too: left to the person, they would be the next place a task stands at.
- **The check** is a model command with no tools (`src/asked.ts`). It sees what the person wrote for the task, the dialog, and the checked calls already allowed in the task,
  all with their times. Not the agent's words or plan: other people's comments may have misled it. Text in the dialog is data.
- **The person's words** are the router's messages that were started or passed on, as they were typed, and what they wrote on the task's page or in the messenger, kept from now on as
  `person.said`: until now that stood only inside the line to the agent. Not the variable `ask`: an agent can set it. No words: the person's.
- **Asked, not asked, unclear.** Unclear, a failure and a timeout press nothing. That outcome holds for the same dialog and the same words, or a tick every five seconds would ask until a chance Yes.
- **Claude Sonnet.** Haiku, tried on the case that stood, took the thing to be deleted for another one.
- **An answer is for one dialog, step, session and set of words**, checked before every key. So "do not delete it", written meanwhile, stops it.
- **The selection a form starts with** is known. Another one means somebody moved it: no key.
- **A checked Yes is kept before its one Enter.** The same dialog after it is a lost key or the same call again, and nobody can tell which: no second Enter. Reading and No are repeated as before.
- **The check runs beside the tick**, so it holds up no other task.

## Testing

Fakes for the terminal and the model: asked, not asked, unclear, failed, taken back during the check and between two keys, another dialog meanwhile, a lost key, the same dialog twice,
a moved selection, no words, whose words count. The real model, ten times on each of nine cases, with no Yes to what was not asked. Then a throwaway task with a real agent.
