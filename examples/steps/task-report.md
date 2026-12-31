---
summary: Claude leaves a short report in the task
---
First see that the task is over. Go through `{{vars.task_dir}}/dod.md` line by line and look at each thing itself (no such file: go by
`{{vars.task_dir}}/ask.md`). A line that is not true yet:
- you can do it, and the person named or confirmed it: do it now, by the project's rules, and look again;
- only the person can (a tap on their phone, a password), or it is still a `guess`: `flow wait --human --note "<what is
  left>"` and end your turn. Go on when they answer.

Never write such a line off as "what is left" and finish: only the person can drop it. Then compare the result with
`{{vars.task_dir}}/ask.md` once more.

Write the report as the note, in the person's language, plain words, at most five short lines: what changed for them, how it
was checked, what differs from the plan, what is left, the link.

`flow done --note "<the report>"`.
