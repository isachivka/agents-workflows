# Runs by status — plan

Spec: [2026-12-10-runs-status-filter-design.md](../specs/2026-12-10-runs-status-filter-design.md).
Three tasks, one commit each; `npm test` and `npm run typecheck` green after each.

## Task 1 — `GET /api/runs?status=` (server)

Files: `src/types.ts`, `src/daemon.ts`, `src/http.ts`, `test/http.test.ts`.

Failing test first (`test/http.test.ts`, the existing `serve` helper):
- start three runs of a `max_runs: 1` process (one running, two queued), stop one queued run;
- `GET /api/runs?status=queued` → 200, one run, status `queued`;
- `?status=queued,running` → both open ones, oldest first (the `GET /api/runs` order);
- `?status=queued&all=1` → the same as `?status=queued` (`all` is ignored with a non-empty status);
- `?status=stopped` → the stopped run only;
- `?status=` → the same as no status, and `?status=&all=1` the same as `?all=1`;
- `?status=bogus` → 400, `{error: 'unknown run status "bogus": use queued, running, paused, needs-human, done or stopped'}`;
- `GET /api/runs` and `?all=1` unchanged (existing assertions).

The limit, through the real API on a saved state: a second test seeds the test database before asking —
it starts one run of `p`, clones its saved state into 205 finished runs with `f.store.createRun(…, n, t)`
(status `done`, increasing `updated`), keeps two runs open, then:
- `?all=1` → 200 runs, the two open ones first;
- `?status=done` → 198 runs (the 200 minus the open ones), newest update first, the 7 oldest absent;
- `?status=queued` / `running` → the open ones, unaffected by the limit.
No test-only parameter in production code: `runSummaries` keeps the store's 200.

Code:
- `src/types.ts`: `export const RUN_STATUSES: RunStatus[] = ["queued", "running", "paused", "needs-human", "done", "stopped"]`.
- `src/daemon.ts`: `runSummaries(all = false, statuses: RunStatus[] = [])`. With statuses: the source is
  `listRuns()` when any of them is in `TERMINAL`, else `openRuns()`, and `all` is not looked at; then keep
  those statuses. Without: as today (`all` → `listRuns()`, else `openRuns()`).
- `src/http.ts` `GET /api/runs`: split `q.get("status")` on commas, drop empty items; an unknown one throws
  `HttpError(400, {error: …})`; pass the rest.

Commands: `node --test --test-force-exit test/http.test.ts` (fails first on the new cases, then passes);
`npm test` → all pass; `npm run typecheck` → exit 0.

## Task 2 — `flow ls --status` (CLI, pass-through)

Files: `src/cli.ts`, `test/cli.test.ts`.

Failing test first (next to "flow ls --process and --where…"):
- with one running and one queued run: `flow ls --status queued` prints only the queued line, exit 0;
- `flow ls --status done` with no finished runs prints `no runs`, exit 1;
- `flow ls --status bogus` → exit 1, stderr `flow: unknown run status "bogus": use …` (the server's text);
- `flow ls --status queued --process other` → exit 1 (client-side process filter still applies).

Code: parse `--status` into `a.status`; build the query with `URLSearchParams` (`all=1` when `--all`,
`status` when given, sent as typed); exit 1 when filtered by `--process`, `--where` or `--status` and
nothing matched. Help line: `flow ls [--all] [--status S[,S…]] [--process P] [--where k=v …]`.
No status list or check in the CLI.

Commands: `node --test --test-force-exit test/cli.test.ts`; `npm test`; `npm run typecheck`.

## Task 3 — documentation and skills

Files: `docs/http-api.md`, `docs/cli.md`, `docs/processes.md`, `skills/flow-author/SKILL.md`,
`skills/flow/SKILL.md` (checked; changed only where `flow ls` options are described), `README.md`
(checked: it only shows plain `flow ls`/`--all`; no change expected), delete
`docs/backlog/runs-status-filter.md`.

- http-api.md `GET /api/runs` row: `?all=1` exact limit (one `LIMIT 200` incl. open runs, open first, newest
  update first in each group); `?status=` values, which source each uses, order, empty `status=`, the 400.
- cli.md `flow ls`: `--status`, pass-through, exit codes; "`--all` adds finished runs" gets the limit.
- processes.md: a short "act on queued runs" example next to the review-queue recipe — the HTTP step from
  the spec and the `flow ls --status queued` line.
- flow-author SKILL.md table: row "act on runs in a state (queued, paused…)" with the HTTP one-step example
  (empty vs failed request) and the CLI line.

The flow-author example is run, not just read: a test (`test/docs.test.ts` or a new
`test/examples.test.ts`) takes the `sh` block from `skills/flow-author/SKILL.md` as written and runs it with
`bash` against a test server (`serve`), `bin/flow` first on `PATH`, `FLOWD_URL` set, `FLOW_PROCESS`/`FLOW_RUN`
set to a run of that server:
- no queued runs → exit 0, stdout `nothing queued`, no var set;
- a queued run of that process → exit 0, the run's `vars.queued` holds its id;
- `FLOWD_URL` pointing at a closed port → exit 2, stderr starts `could not ask flowd:`;
- the server refusing (the same block with `status=queued` replaced by `status=bogus`) → exit 2 and
  the 400's message on stderr.
The test is skipped, with a reason, when `jq` or `curl` is not on `PATH`.

Check: `npm test` (includes `test/docs.test.ts`) and `npm run typecheck` green.
