# Runs by status: `GET /api/runs?status=`

## Problem

The first design promised `GET /api/runs?status=`; only `?all=1` was built. A process that wants to act
on runs in one state (the queued runs of a process, say) parses `flow ls` with `awk` on the third column,
which breaks as soon as the columns change. An unknown query parameter is ignored today, so
`?status=queued` quietly returns every open run instead of failing.

## Goals

- `GET /api/runs?status=<s>[,<s>…]` returns only the runs in those statuses. The statuses are the run
  statuses: `queued`, `running`, `paused`, `needs-human` (open) and `done`, `stopped` (finished).
- A request without `status` behaves exactly as today: `GET /api/runs` the open runs, `?all=1` adds
  finished ones.
- A status that is not one of those is a 400 that names it and lists the valid ones, never an empty list
  that looks like "nothing matched".
- `flow ls --status <s>[,<s>…]` (agreed 2026-12-10): a thin pass-through. The CLI sends the value as it is
  in `?status=` and prints what the server returns; it does not check statuses itself nor filter by status
  on the client, so the statuses, the error and the limit are the server's. `--process` and `--where` stay
  client-side, as today. A filtered `ls` (now also `--status`) exits 1 when nothing matches; a refused
  request also exits 1, with the server's message on stderr — as `flow ls` already does when flowd is down.
- The docs say what is returned for finished statuses, and where the list stops.

## Non-goals

- The 200-run limit of `?all=1`. It is a separate backlog item; this change documents it and does not move it.
- Filtering by anything else on the server (`process`, vars): `flow ls --process/--where` filter in the
  client, as today.
- Changing the UI: it reads `?all=1` and filters itself.

## Decisions

- **Which runs a status sees, and in what order.** Two sources exist today and stay as they are:
  - `GET /api/runs` (`store.openRuns()`): every open run, no limit, ordered by creation, oldest first.
  - `?all=1` (`store.listRuns(200)`): one `LIMIT 200` over the whole result, open runs sorted first, each
    group by last update, newest first. Open runs take their share of the 200, so the finished runs it
    shows are the 200 minus the open ones, the most recently updated.

  A `status` with only open statuses filters the first source: complete, oldest first. A `status` with any
  finished status (`done`, `stopped`) filters the second: `?status=done` is "recently finished, within
  that limit", not all history, and open runs asked for in the same request come in that order too. `all`
  is not needed with `status` and is ignored when both are given.
- **Several statuses** are comma-separated (`status=queued,paused`); empty items are ignored; repeated
  `status=` parameters are not supported (the first one counts, as with `URLSearchParams.get`).
- **Error.** `400 {error: "unknown run status \"x\": use queued, running, paused, needs-human, done or
  stopped"}`. `flow ls --status x` prints it as `flow: …` and exits 1, like other refusals.

## Docs to update

- `docs/http-api.md` (the `GET /api/runs` row: `status`, the finished window, the 400).
- `docs/cli.md` and the CLI help (`flow ls --status`); its "`--all` adds finished runs" gets the limit.
- `docs/processes.md`: the review-queue recipe area gets a short example of a step that reads the queue.
- `skills/flow-author/SKILL.md`: the "what you want → how" table gets "act on queued runs" with the HTTP
  example below and the `flow ls --status` line; `skills/flow/SKILL.md` where it mentions
  `flow ls`.
- `docs/http-api.md` also gets the `?all=1` limit stated exactly (one limit of 200, open runs first).
- `README.md` only if it lists the API or `flow ls` options (checked when implementing).
- `docs/backlog/runs-status-filter.md` is deleted in the same change.

## Example for a process author

Over HTTP, as the flow-author skill will show it. The step tells an empty answer (nothing queued) from a
failed request (flowd down, a bad status), and `jq` reads the JSON:

```yaml
steps:
  - id: queued
    # the runs of this process waiting in line, one id per line, for the agent's next step
    sh: |
      if ! out=$(curl -sS --fail-with-body "${FLOWD_URL:-http://127.0.0.1:7420}/api/runs?status=queued"); then
        echo "could not ask flowd: $out" >&2; exit 2           # a failed request fails the step
      fi
      ids=$(printf '%s' "$out" | jq -r --arg p "$FLOW_PROCESS" '.[] | select(.process == $p) | .id')
      if [ -z "$ids" ]; then echo "nothing queued"; exit 0; fi  # an empty answer is not an error
      flow set --run "$FLOW_RUN" queued="$(echo $ids)"
```

The same question from the CLI: `flow ls --process "$FLOW_PROCESS" --status queued` (exit 0: some; exit 1:
none, or a refused request with the message on stderr). A step that must tell those two apart uses the
HTTP form.

## Testing

- `GET /api/runs?status=queued` returns only queued runs, oldest first; `status=queued,paused` both;
  `status=done` includes a finished run and no open one; no `status` is unchanged (open only; `?all=1`
  with finished); with more than 200 runs, `status=done` sees only those within the `?all=1` limit.
- `status=bogus` is 400 with the message above; `status=` (empty) behaves as no filter.
- `flow ls --status queued` lists only queued runs and exits 1 when there are none; a bad
  status exits 1 with the server's message.
- `test/docs.test.ts` still passes; the docs rows match what the tests assert.
