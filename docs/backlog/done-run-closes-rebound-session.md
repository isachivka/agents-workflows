---
worth: low
where: src/daemon.ts (hibernate, endedSessions)
added: 2027-01-02
---
A run of a `hibernate` process that ends done has its agents' sessions put aside and closed once idle. Before the close
nobody looks whether another run has taken the session meanwhile, so an agent bound to a new run in between can lose its
terminal while it is idle.

Fix: skip a session an open run holds (`runBySession`) right before the close, as a stop does in `closeStopped`.
