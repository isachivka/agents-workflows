# Plan: a process described in two languages

Spec: [2027-01-01-process-descriptions-design.md](../specs/2027-01-01-process-descriptions-design.md). Each task: the
failing test first, then the code, then `npm test` and `npm run typecheck` green, then one commit.

1. **Parsing and the API** (`src/defs.ts`, `src/types.ts`, `src/http.ts`; `test/defs.test.ts`, `test/http.test.ts`).
   The "a text, or one in each language" check inside `label` becomes one function, used for both keys.
   Test: `{ru: " Ищет ошибки ", en: Finds errors}` gives the first as `description` and both as `descriptions`; a line
   gives no `descriptions`; `{}`, `{de: …}`, `{en: ""}`, `{en: 3}` and a list are refused; the API gives both fields.
   Run: `node --test test/defs.test.ts test/http.test.ts`; the new tests fail before the code and pass after it.
2. **The UI** (`ui/text.js`, `ui/app.js`, `ui/ask.js`; `test/ui-text.test.ts`). `descriptionOf` beside `labelOf`, used in
   the list, on the process's page, on the start page and in the choice of a nested process, which shortens the text
   already chosen. Test: each language, a missing one, a single line, no description.
   Run: `node --test test/ui-text.test.ts`; it fails before the code and passes after it.
3. **Docs and the sample** (`docs/processes.md`, `docs/http-api.md`, `skills/flow-author/SKILL.md`,
   `examples/processes/task.yaml`). `flow check` accepts the samples.
4. **Out**: the commits checked for anything personal, push to `main`, flowd restarted.
5. **The person's own processes**, only after the restart (the flowd before it refuses such a file): a copy of the
   folder first, then `description` alone changes in each file, the English text word for word and first.
6. **Live**: every process gives both languages over the API; the pages in both languages.
