# Autopilot answers Claude Code's own questions: plan

Spec: [2027-01-02-autopilot-prompts-design.md](../specs/2027-01-02-autopilot-prompts-design.md). Test first. In each task: `node --test --test-force-exit <files>` → the
new cases pass; `npm test` → all pass; `npm run typecheck` → exit 0.

## Task 1: reading the dialog

Files: `src/prompts.ts` (new), `test/prompts.test.ts` (new), `test/prompt-screens.ts` (new).
Tests: a read, a narrow pane, the selection; Yes, No and neither by the tool's name; a claude.ai connector; a rule's line; other screens; a dialog quoted in the input.
Code: `toolPrompt(screen) → {tool, answer, selected, key} | null`.

## Task 2: answering it

Files: `src/daemon.ts`, `src/store.ts`, `test/daemon-prompts.test.ts` (new).
Tests: Yes once; No and the line to the agent; a lost Down; a dialog that stays; two in a row; off, no task, Codex, paused, flows off; a change between two readings; overlapping
ticks; switched on over it; a restart; a nested run; `flow show` after autopilot is off.
Code: `answerPrompts` on the tick, `run.prompt`, `Store.prompts`.

## Task 3: the docs

Files: `docs/concepts.md`, `docs/architecture.md`, `CLAUDE.md`, `skills/flow/SKILL.md`, `examples/steps/task-report.md`.
Check: `node --test --test-force-exit test/docs.test.ts test/examples.test.ts` → all pass; `flow check` → no errors.

Then: the commits checked for anything personal, push, flowd restarted, the live check.
