# The Done page: what was finished, by project

## Problem

A finished task waits on the home screen until the person accepts it, and then goes among what ended: one line without its report, with every
other process's runs, at most 50 of them. Nothing answers "what has been done in this project" or "how much gets done".

## Goals

- A page of its own, "Done", between "Now" and "Processes".
- On the left every project that has finished tasks; a project shows its changelog: its tasks by day, each with its title, time and the
  beginning of its report.
- Without a project chosen: a dashboard.
- Every finished task is there, accepted or not, however old. The numbers and the lists never disagree.

## Non-goals

Opening a task from the changelog, accepting there, search, export, a choice of period, summaries written by a model, tokens and money, runs
of other processes. The "Done" block on the home screen stays as it is: it is for accepting, this page is for looking back.

## Approaches

1. **Count in the browser from `GET /api/runs?all=1`.** It ends at 200 runs, so accepted tasks fall out of it.
2. **One request for the lists, another for the numbers.** They can disagree, and the days would be the server's, not the browser's.
3. **One request with every finished task; the browser groups and counts.** Chosen. A task is a few hundred bytes.

## Design

**Which runs.** As for accepting: `done`, not nested, of a process with `remark`. A task sent back to work leaves the page and comes
back with its next ending, at that time. "Show processes" on the home screen does not apply here.

**`GET /api/done`** gives `[{id, process, label, labels, vars, created, first, remarks, finished}]`, the newest ending first. `vars` has only
`title`, `project` and `pr`; `first` is when the run first ended; `remarks` is how many times the person sent it back; `finished` is the same
as in a run's summary. No new column: endings are events, and the run counts its remarks in `vars.remarks`.

**A project** is the folder in `project`, else the repository in the PR's link, named as in every list. Two folders with the same last part are
two projects and show their whole paths. Tasks with neither stand under "No project". Order: the newest ending first.

**The dashboard**, over every project:

| Number | Counts |
|---|---|
| done in 7 days | tasks whose last ending is today or in the six days before |
| done in all | every task on the page |
| wait for you to accept | tasks not accepted |
| sent back with a remark | tasks with at least one remark; "Restore session" is not one |
| usually from the request to done | the median of first ending minus start; nights and waiting for the person are in it, and it says so |

Then a bar for each of the last 14 days, and the projects with something done in the last 7 days, most first. Bars are plain markup.

**The changelog.** Days newest first ("Today", "Yesterday", the date; with the year when it is not this one). The text is the first paragraph of
the report; without one, "The agent left no report". An entry is text, not a link.

**Addresses.** `#/done`, `#/done/<project>`. An address of no known project shows the dashboard.

**Nothing finished yet:** one sentence that says what will be here.

**A phone** shows the dashboard with the projects under it, then the changelog over them with "All projects" to go back. The header has no room for
"flows" beside four tabs there, so it goes.

## Testing

The store and the API: 200 fresher runs, nested, stopped, open and other processes' runs, two endings, a remark, no report. The page: the
edges of a day and of the week, a change of the clocks, an even and an odd median, same-named folders, no project, an unknown address, both languages.
Then a browser on a trial flowd: day and night, wide and narrow, beside the drawings.
