# A window bound by hand closes with its run — design

Changes one rule of [No session without a run](2027-01-02-no-session-without-a-run-design.md), which left every window bound by hand open.

## Problem

In a process with `restore`, a window handed to a run with **rebind** outlives the run: the run ends, the window stays in the process's
workspace, and no run in the lists explains it. That is the state `restore` is there to prevent.

## Goals

- A window bound by hand closes with its run, like one flowd opened, when it stands in the process's own workspace.
- A bind that was refused says nothing about whose window it is.

## Non-goals

- A window in another workspace, one no run was ever given, or one a retried spawn recognised only by its name: stays open.
- What a stop closes at once, processes without `restore`, windows given to a run at its start (`--bind`).

## Decisions

**Which windows.** Binding a window to a run hands it over, and the process's workspace is where its runs' windows live. So the sweep
also takes a window whose newest bind is by hand, if that bind has been handled, the run still holds the window in that very role, and
the window stands in the process's workspace. Everything else the sweep asks for stays: no open run holds either half, both halves
qualify, no agent is mid-turn. A window bound by mistake and replaced in the same run is no longer held, so it stays.

**A refused bind.** flowd answers some binds by hand with an error, but the event is on record and read as the newest. It could make a
person's window look handed over, or make another run look like the owner of flowd's own window, which then never closes. The
event is marked `refused` and both look-ups skip it. flowd's own refused binds are not marked: a stop reads one to close a window that
opened too late. A bind still queued, or refused before this change, has no mark; the check of the role covers those.

**Risk.** Closing ends whatever else runs in the window. The conversation stays on disk and **Restore session** brings it back.

## Testing

Fakes only, a failing test first for each rule. Then a dry run over a copy of a real database, and one real window.
