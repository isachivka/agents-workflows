# A remark on an ended run brings the run back

## Problem

The person writes to the router "the button you made yesterday is too small". The task that made it has ended, so
`flow route --to` refuses and the router starts a new task that only names the old one. Its agent starts from
nothing, though the conversation that holds every decision is still on disk, and `flow reopen` can resume it.

## Goals

- A remark on an ended run, sent by the router, puts that run back to work, and its agent resumes its own conversation.
- The person's words arrive word for word. No new run is started.
- The run is followed to its end as any other: it is listed, it calls the person, it is checked, it closes.

## Non-goals

- Writing to an ended run from its page or from the messenger.
- `flow route --offer` on an ended run: it is refused as before.
- Any change to `flow reopen` or to "Restore session".
- Resuming a role that runs beside another: such an agent still starts afresh.

## Decisions

- **The process says where a remark enters**: `remark: <entry>`. The router names only the run; it could name a wrong
  entry. A process without the key refuses as today. An unknown entry makes the process invalid.
- **`flow route ID… --to RUN` on an ended run** reopens it at that entry. In the same transition the engine sets three
  vars: `remark` (the text, from flowd's database), `note` (the router's words, empty when there are none) and
  `remarks` (the number of this remark, from 1).
- **Failures start from zero** for the entries that start over, attempts are kept. `failures` is compared with
  `retries`, and a branch written as `on_fail: {goto}` counts there too: the fourth small remark would stop the run.
  A plain `flow reopen` keeps both, as before.
- **The sample `task`** gets a detour `take-remark`, a shell entry, then `task-grill`. It
  - moves everything of the previous round except `ask.md` to `before-<n>/`, so that rounds are counted anew and old
    answers are not read as new ones;
  - appends the remark to `ask.md`, which every later step already measures the work against;
  - writes `note.md` only when the router added something;
  - clears `small`, `pr` and the other vars of the finished round, and points `worktree` at the project again, since
    the old one may be gone. Their old values are kept in `before-<n>/vars`.
- **Run again after a cut, it changes nothing twice.** `<n>` is `remarks`, which the script only reads. The copy of
  `ask.md` goes into `before-<n>/` last: once it is there the archive is complete and is left alone, and the new
  `ask.md` is always built from that copy.
- **What is a remark**: a correction or completion of what that task made. A new wish in the same project is a new task.
- **No conversation left on disk**: a fresh agent starts, as with any reopen, and reads the task's folder.

## Testing

Definitions: an unknown entry. Engine: the vars, the number, failures reset and attempts kept; a plain reopen unchanged.
Daemon and HTTP with fakes: quotes and line breaks intact, the agent spawned with `--resume`, a message not sent twice,
a refusal without the key, a small task and three more small remarks each reaching the work. The sample's script on a
temp folder with a fake `flow`: a cut before and after its `flow set`, the same text sent twice, a note that changes and
then is absent, a small remark after a large task. Then one live remark.
