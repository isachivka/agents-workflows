---
worth: medium
where: src/daemon.ts (holds, drafts)
added: 2027-01-02
---

How long a line has waited, and how long a draft or a file preview has stood untouched, is counted in memory. A restart of
flowd starts both over. Seen on the day the preview fix went out: a second restart, seconds before the ten minutes were
up, put the line off by another ten. Restarts less than ten minutes apart would hold a line, and the call about it, for as
long as they go on.

Fix: keep both clocks over a restart. For the call, the start of the hold in the database next to the outbox row (the row's
own `created` will not do: time behind a working agent does not count). For the key press, the box's hash and since when it
has stood, so that a box that changed while flowd was down starts over.
