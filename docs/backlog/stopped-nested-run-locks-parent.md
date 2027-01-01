---
worth: high
where: src/engine.ts (the openChild check before skip, retry and goto)
added: 2027-01-02
---
Stop a nested run and its parent's `inner` fails, so the parent waits for the person. But Retry, Skip and goto there are
all refused: "inner has a nested run leaf#1 open; stop it first", although leaf#1 is stopped. The entry keeps its `child`
after it failed, and the check looks only at that. The one way out is to stop the parent and reopen it.

Fix: refuse only while the entry is still `waiting` on that child; Retry already clears `child` when the entry starts again.
