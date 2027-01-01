# No session without a run — design

## Problem

"Restore session" on an ended run opens its agent's conversation in a new agterm window and records that window nowhere. The run
stays ended and accepted, so the person sees a window whose task is not in any list; nothing ever closes it, and a second press
opens a second copy. The windows of a finished task are closed by a shell step that hides its own failures.

## Goals

- In a process that opts in, every window flowd opened belongs to an open run.
- Restoring an ended run's session brings the run back too.
- When such a run ends, its windows close by themselves, also after a restart of flowd or a close that failed.

## Non-goals

- Windows a person opened or bound by hand: never closed.
- Processes that do not opt in, and `terminal: zmx`: unchanged.
- What a stop closes: [Stop ends the run's agents](2027-01-01-stop-closes-design.md).

## Decisions

**`restore: <entry>`** on a process names a human step. Restoring an ended run's session opens the conversation with
`--resume`, puts the run back at that entry and binds the window to it as flowd's own. The person talks to the agent for as long
as they like; closing the step goes on from there. A human step, because an agent step would have to report a wait after every turn.

**Who is restored.** Only a role with a window of its own. A role with `beside` is refused, by the daemon and not just by the page:
it comes back in the split pane with its next line. An open run whose owner has no window gets one, bound. A bound window
that is open is shown. When the list of sessions cannot be read, or is not complete, restoring is refused: try again.

**What closes.** Each tick, for each agterm window: every half's last bind is flowd's own spawn for a run of a process with
`restore`, no open run holds any half, and no half is mid-turn. A window a retried spawn recognised only by its name and workspace is not taken for flowd's own, neither here nor by a stop: its bind says so, and it stays open. Ownership comes from the recorded binds, nothing new is stored, so a
restart, a reloaded definition and a failed close need no special case. Nothing closes while flows is off.

**The sample task.** `restore: task-talk`, a human step that ends the run.

## Testing

Fakes only, a failing test first for each rule above. Then one real restore and one real ending in agterm.
