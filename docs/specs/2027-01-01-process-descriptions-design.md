# A process described in two languages

## Problem

A process's name changes with the page's language (`label: {en: …, ru: …}`), its description does not: an English
paragraph stands under a Russian name.

## Goals

- `description` can be written in both of the UI's languages, and the page shows its own.
- A description written as one line stays valid and is shown in both languages.

## Non-goals

Automatic translation; the texts of runs, cards and the messenger. This lifts the exclusion of process descriptions in
[2026-12-30-two-languages-design.md](2026-12-30-two-languages-design.md).

## Decisions

- `description` stays required: a line, or `{en: …, ru: …}` with at least one of them.
- The first language written is `description` everywhere outside the UI, and on a page whose language is missing. All of
  them are in `descriptions`. This is how `label` and `labels` work.
- No description, or an empty one: `description is required`, as before. An unknown language, an empty translation or
  something else than text: `description must be a line, or one in each language: {en: …, ru: …}`.
- `GET /api/processes` gives `descriptions`, `null` for a single line.

## Considered

- Translating automatically, as the steps' summaries are: no file to edit, but the text comes late and nobody can
  correct it. Names are written by hand too.
- A key per language (`description_ru`): a second way to write what `label` already can.
- Requiring both languages: breaks every process with one line.

## Testing

Parsing, the API and the choice of language have tests; the pages are looked at in both languages.
