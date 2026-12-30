# The UI's texts about a run, in both languages

## Problem

Run cards are written in one language, kept on the server, while each browser has its own: an English page showed
a Russian card. A step's summary is shown as it was written, English on a Russian page. And the dots count pauses
and commands between the steps, so ten steps look like twenty.

## Decisions

- **Cards** are written in Russian and English by the same call. The API gives both and the page shows its own; a
  card from before this change shows the language it has. The server keeps no language any more.
- **Step summaries** are translated ahead of time by the translator that already does the prompts, before them, and
  cached the same way. The API gives what there is as `summaries`; until then the page shows the summary as written.
- **The dots and "step 3 of 10"** count what an agent or the person does, an event waited for and a nested process.
  Pauses, commands and session actions are not counted; the run's page still lists them.

## Non-goals

Translating process names and descriptions, notes, or anything the agent or the person wrote.
