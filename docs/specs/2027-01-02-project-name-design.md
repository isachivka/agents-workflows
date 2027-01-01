# The project's name beside the process

## Problem

Runs go on in several projects at once, and a line that says "Task" does not say which one. The UI takes a repository's name from
the run's PR link and shows it only over an open run's title. A task has no PR until late, or never, so mostly there is no name at all,
and the lists never show one.

## Goals

- Wherever the UI names a run, its project stands beside the process: "Task · shop".
- A run without a project shows neither a name nor a dot.
- No line gets taller.

## Non-goals

A setting or a variable for the name alone; the lines of a repeating run's rounds, which know only the run's id.

## Approaches

1. **The `project` variable alone.** Runs started from a PR do not have it and would lose the name they show today.
2. **The worktree's folder.** That is the branch's name.
3. **The last folder of `project`, else the repository in the PR link.** Chosen. Done in the browser, which has the variables.

## Design

`repoName(vars)` in `ui/pr.js` looks at `project` first. `dotted(...parts)` there joins the parts that are not empty with " · ".

| Place | Shows |
|---|---|
| over an open run's title; the whole run | Task · shop (as before, now without a PR too) |
| Waiting for you, Working | Task · shop; when the process is the title already, only shop |
| Done | shop · the report's text |
| Finished today, Interrupted | shop · 14:20 |
| a process's open runs | Export to CSV · shop · Review |
| Write | the link to the run · shop |
| a list line's tooltip | Export to CSV · Task · shop |

The design canvas leaves the process out of the tooltip under Done. It stays: nothing else on that line names it.

## Testing

Unit tests of `repoName` and `dotted`. A test draws the home screen and "Write" with runs that have a project, only a PR, and neither, and reads
the lines and their tooltips. A look in the browser: day and night, wide and narrow, a long name beside the time.
