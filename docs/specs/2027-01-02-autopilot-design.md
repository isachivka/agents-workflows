# Autopilot for tasks

## Problem

A task stops for the person at every review its agent opens: questions before the plan, and the plan itself. For some tasks
they know from the start that they are not needed.

## Goals

- A task on autopilot goes from the request to its end without asking the person anything.
- The plan is still written, argued over, trimmed and kept; it is not brought for approval.
- What the agent decided by itself is in the task's report.

## Non-goals

- A clock, and answers sent to an open question: nothing is asked, so there is nothing to answer.
- One switch for all tasks, a CLI command, switching it from the messenger.

## Decisions

- **The state** is the run's variable `autopilot=yes`. Steps read it as any other, an `sh` entry sees `FLOW_VAR_AUTOPILOT`, and it
  survives a restart and a remark that brings the task back. Only the person sets it: `flow set autopilot=…` and
  `--var autopilot=…` of `flow route` are refused.
- **A task** is a run without a parent whose process has `remark:`. Only a task has the switch. A nested run follows the task it works for.
- **Two places to switch it.** The "Write" page, beside Send: its position is kept in the browser, off at first, and goes with the message. The
  task's own page, at any time while the task is open.
- **A message with autopilot on** turns it on for the task the router starts from it, or passes it to. With it off, a new task starts
  without it and a task already on autopilot keeps it.
- **The process skips the approval.** The sample task has an entry before `task-show`: on autopilot it goes straight to `task-work`.
- **flowd holds the line.** For a run on autopilot `flow review`, `flow ask` and `flow wait --human` are refused, and the refusal says what to do:
  decide by your own recommendation, write it to the report, go on; what cannot be done without the person goes to the report
  too, and `flow failed` only if the task cannot end without it. So a step that forgets, or a nested process that knows nothing of autopilot, does not stop.
- **Switched on while the agent waits for the person**: the open review is closed, an open question page no longer takes answers, the wait ends, and the
  agent is told to go on by its own recommendation; at `task-show` that means the plan as written. Switched off: the next question is asked as usual.
- **Limits that stay.** The agent does what the request and its plan need. Something irreversible beyond them it leaves undone and
  names in the report. A failed step, an entry of kind `human` and permission prompts still stop the run: nobody else can move it.
- **The page** marks a task on autopilot. Its report has a line "Decided without you: …".

## Testing

Fakes only. The refusals, nested runs included; switching on over a review, a question page and a plain wait; the flag from a message to
a new task, a running one and one brought back; the setters that are refused; an older database; the sample process with and without
the variable. Then two throwaway tasks with real agents.
