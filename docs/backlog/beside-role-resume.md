---
worth: low
where: src/daemon.ts (spawn of a role with `beside`)
added: 2027-01-01
---
A role that runs beside another and sleeps with its conversation (after `flow reopen`, or a remark on an ended
run) is woken as a fresh agent: `spawnBeside` gets the plain spawn, not the resuming one, and the process's
`cwd`, not the conversation's. The log still says `woke codex conversation …`, and the conversation is forgotten.

The agent starts without its history, so it reads the task again; nothing breaks, but the log is wrong.

Fix: pass the resuming spawn and the sleeping conversation's `cwd` to `spawnBeside`, as the other branch does, and do the
same for a sleeping host that `spawnBeside` starts first.
