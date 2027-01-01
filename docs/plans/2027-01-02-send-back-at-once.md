# Sending a finished task back answers at once — plan

Spec: [2027-01-02-send-back-at-once-design.md](../specs/2027-01-02-send-back-at-once-design.md). Each task: the test first, seen to
fail, then the code, then `npm test` and `npm run typecheck`, then one commit.

1. **One conversation is read, not all** — `src/transcripts.ts` (`currentClaudeSession`), `src/store.ts` (`lastSession`),
   `src/daemon.ts` (`conversationOf`); `test/transcripts.test.ts`, `test/remark.test.ts`. Then a whole send-back timed on a trial
   flowd: a clean database with one old task, its events and its record, harmless commands, a fake terminal, no plugins.
2. **The run remembers it was sent back** — `src/types.ts`, `src/engine.ts` (`returned`), `src/daemon.ts` (`RunSummary`),
   `docs/http-api.md`; `test/remark.test.ts`.
3. **The page answers at once** — `ui/sendback.js`, `ui/done.js`, `ui/ask.js`, `ui/now.js`, `ui/text.js`, `docs/concepts.md`;
   `test/ui-sendback.test.ts`. Then a browser on a trial flowd: a double click, ⌘↩ twice, a refusal, flows off, a lost connection,
   another run chosen meanwhile, both languages, day and night, a phone.
