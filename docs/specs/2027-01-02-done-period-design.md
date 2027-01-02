# A period on the Done page

## Problem

The dashboard of the Done page answers for the last 7 days and for all time, and nothing between. Its chart shows 14 days and cannot be
touched, and its blocks take 760 px of a wide window.

## Goals

- The person chooses a period the way Grafana does it; at first it is the last 7 days.
- The numbers, the chart, the projects and the list of tasks are all of that period.
- The chart keeps its height; the chart, the projects and the list are as wide as the page.
- The projects can be folded, and stay as they were left.

## Non-goals

A period on a project's own page or in the list of projects at the left, a period remembered after the page is left, hours, comparing periods,
export, a change of the API. This replaces "a choice of period" among the non-goals of the
[Done page's design](2027-01-02-done-page-design.md).

## Approaches

1. **A chart that stands still, with the chosen days highlighted in it and date fields above.** Built first and turned down by the person: it is unlike
   any dashboard they use, and needed rules for where the chart stands when the period is older or longer than it.
2. **A chart library.** A dependency for some bars.
3. **As in Grafana: the chart is the period.** Chosen. Dragging zooms in, a button goes back out, and one picker holds the rest.
   `GET /api/done` already gives every task, so the browser counts.

## Design

**The period** is two days, both included, by the calendar of the browser. A task is in it by its last ending. "Last 7 days" is today and the
six before and moves at midnight; dates that were picked stay.

**The picker**, at the right of the title: a button that names the period. It opens the quick periods (today, the last 7, 30, 90 and 365 days, all time) and two date fields with
"Apply"; dates the wrong way round are turned. Escape or a press elsewhere closes it. Beside it, arrows to the period of the same length before and after, and
zooming out to twice the length around the same middle. Nothing goes past today, and a button with nothing more to show is off.

**The chart.** One bar for a day up to 62 days, for a week (from Monday) up to 370, else for a month; the first and the last are cut to the period. Lines at round
numbers behind the bars, at most ten labels under them, five on a narrow page. The bar under the pointer shows its dates and number. Dragging either way marks the
bars and on release makes them the period; a press alone does not. A finger that scrolls the page cancels the drag.

**What is counted.** Done in the period, waiting for acceptance, sent back, the usual time, the projects: the period's tasks. "Done in all" stays
the total. The list has every task of the period. A period without tasks shows zeros and one sentence.

## Testing

The edges of a period, the day the clocks change, moving and zooming out up to today, days, weeks and months, the lines' numbers; the page with its first
period, a drag both ways, a press, a cancelled drag, the picker, folding, nothing in the period, both languages. Then a browser: wide and 390 px,
day and night, a mouse, a finger and the keyboard.
