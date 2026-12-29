# `flow review` — plan

Spec: [2026-12-30-flow-review-design.md](../specs/2026-12-30-flow-review-design.md). Fakes only; `npm test` and
`npm run typecheck` green.

1. **agterm** — `src/agterm.ts`: `openReview`, `reviewResult`, `cancelReview`; the exit codes read as the ends.
2. **Store** — `src/store.ts`: table `reviews`; an end is recorded once.
3. **Daemon** — `src/daemon.ts`: opening, one waiting process per open review, the line for each end, `RunSummary.review`.
4. **HTTP and CLI** — `POST /api/review`, `flow review`.
5. **Docs and skills**. Then one live step in agterm, after the person says yes.
