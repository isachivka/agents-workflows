# The run list, calmer

## Problem

Every row of the list on the home screen weighed the same: ended runs took two lines each and repeated their
process, titles began with ticket keys, tags and dates, and progress was said twice, as dots and as a count.

## Decisions

- **Waits for you**: two lines, as before: what the run is about, for how long; what it needs, the step count.
- **Works on its own**: one line, the title and small dots. Where it stands is read beside the list.
- **Ended today**: one sentence with the count and the last time. A click opens the runs, a line each, older ones
  under their day. It is open when the chosen run has ended or nothing else is in the list.
- **Titles** in the list lose the leading ticket key and tags; a run without a title goes by its process. When
  one title went through several processes, the process is added. The full name is in the tooltip.

## Testing

`listTitle` in `test/ui-text.test.ts`; the list by eye, day and night, wide and phone.
