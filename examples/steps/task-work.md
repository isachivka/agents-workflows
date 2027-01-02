---
summary: Claude does the work
---
Do the work: the request `{{vars.task_dir}}/ask.md`, the plan `{{vars.task_dir}}/plan.md` and the person's answers
`{{vars.task_dir}}/answers.md` (a trifle has only the request and `brief.md`).

- By the project's rules. Where it works in branches, make your own worktree; where it works in main, work in main.
  Either way: `flow set worktree=<absolute path you work in>`. Leave other people's uncommitted changes alone.
- No `answers.md`, and `flow show` says `autopilot: on`: nobody approved the plan and nobody will. Settle each entry of `{{vars.task_dir}}/disputes.md`,
  if there is one, by the evidence, and go by the plan.
- Do what the plan says and nothing beyond it. If it turns out wrong at its root, stop and ask:
  `flow wait --human --note "<what>"`. Small deviations: do them and write them to `{{vars.task_dir}}/deviations.md`.
- The person asks for more, or for something else, while you work: write them the new `Done when: …` line in the session and put
  it into `{{vars.task_dir}}/brief.md`, then go on.
- Test it the way the project does, and look at the result itself, not only at the tests.
- Commit, but do not push and do not open a pull request yet: the check comes first.

Done: `flow done --note "<what works now, and how you saw it>"`.
