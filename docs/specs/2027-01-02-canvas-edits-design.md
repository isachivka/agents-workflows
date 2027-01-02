# Four edits from the design canvas

## Problem

- The header keeps room for the count beside "Now" when nobody waits, and the gap looks like a mistake.
- "What is left to do?" on a finished task is two lines high, the field on "Write" five. They are the same kind of field.
- The Done page's dashboard has numbers and projects, but no answer to "what was finished lately" across projects.
- The run's data in the side panel stands too tight to read.

## Design

**The header.** The count stands in the line, right after the word, and takes its own room. Without a count every tab is the same gap from the
next. It was lifted out of the line once so that the tabs would not move while the page loads; since then the page is drawn with the runs already
here, so loading moves nothing. The tabs do move when somebody starts or stops waiting. That is accepted.

**The field.** Five lines on a finished task, as on "Write". The field for writing to a working agent shares the component and stays at two.

**"Latest"**, the last block of the dashboard: the ten tasks that ended last, of every project, under the days they ended on, the newest first.
A line is the title, the project in grey and the time; no report and nothing to press, as in a project's changelog. Projects are named as at the left, so two
folders with the same name show their paths. A task without a project has neither a name nor a dot. On a phone the day stands over its tasks, and the
block comes before the projects.

**The data.** In the side panel a value stands 2 px under its name and 18 px over the next one. The run's own page keeps its two columns.

## Approaches to "Latest"

1. **The last seven days.** A busy day alone has more tasks than an overview can hold.
2. **A fixed number, with "Show more".** The whole list is already there, by project.
3. **The ten last ones, and no more.** Chosen. The oldest day shown may be incomplete.

## Testing

What the fields and the block hold: tests that draw the page. What is only style: a browser, before and after, beside the drawings: the gaps between
the tabs with no count, one digit and two at 1360, 390, 360 and 320 px; the height of both fields; the margins of the data in the panel and on the run's page; day and night.
