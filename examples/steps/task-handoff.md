---
summary: Claude finishes the work the way the plan says
---
The work is checked. Finish it from `{{vars.worktree}}`, the way `{{vars.task_dir}}/plan.md` says, or by the project's own
rules where there is no plan: open the pull request, or push, and go on to what the
`Done when: …` line in `{{vars.task_dir}}/brief.md` says. Do nothing the person did not approve or the project's rules
do not allow. Look at the result. With a pull request: `flow set pr=<url>`.

Done: `flow done --note "<what was pushed or opened, link>"`. It cannot be finished: `flow failed --note "<why>"`.
