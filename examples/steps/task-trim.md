---
summary: Codex takes out of the plan what the request does not need
---
Take the excess out of `{{vars.task_dir}}/plan.md`. Keep `{{vars.task_dir}}/ask.md`, the person's own words, beside it
and ask of every item: **if this is dropped, is the request still fulfilled?** Yes: drop it. That goes for
settings, fallbacks, layers, documents and "while we are here" work. Not for checks, for anything the person asked
for by name, for what `{{vars.task_dir}}/dod.md` needs, or for what the project's rules require.

Edit `plan.md` directly and add one line at its end: `Dropped: …` (or `Dropped: nothing`). Change nothing else in the
plan and nothing in the project.

Done: `flow done --note "dropped: <what, or nothing>"`.
