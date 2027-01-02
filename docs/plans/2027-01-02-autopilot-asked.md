# Autopilot checks a tool's call against the person's words: plan

Spec: [2027-01-02-autopilot-asked-design.md](../specs/2027-01-02-autopilot-asked-design.md). Test first. In each task: `node --test --test-force-exit <files>` → the
new cases pass; `npm test` → all pass; `npm run typecheck` → exit 0.

## Task 1: both forms of the dialog

Files: `src/prompts.ts`, `test/prompts.test.ts`, `test/prompt-screens.ts`.
Tests: the form with No first, its selection moved, a mix of the two forms; yes, check or neither by the tool's name; what is judged.
Code: `toolPrompt` also gives `first` and `call`; `answer` is `yes`, `check` or null.

## Task 2: the check

Files: `src/asked.ts` (new), `test/asked.test.ts` (new).
Tests: the three answers; not JSON, no answer.
Code: `ASKED_COMMAND`, `parseVerdict`. Then the real model on the spec's cases.

## Task 3: the person's words, and the keys

Files: `src/store.ts`, `src/daemon.ts`, `test/daemon-prompts.test.ts`, `test/daemon-helpers.ts`.
Tests: the spec's list.
Code: `person.said`, `Store.said`, `checkedAnswer`, `answerPrompt` with one Enter for a checked Yes, `askedCommand`.

## Task 4: the docs

Files: `docs/concepts.md`, `docs/architecture.md`, `CLAUDE.md`, `skills/flow/SKILL.md`.
Check: `node --test --test-force-exit test/docs.test.ts test/examples.test.ts` → all pass; `flow check` → no errors.

Then: the commits checked for anything personal, push, flowd restarted, the live check.
