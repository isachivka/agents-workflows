---
summary: Claude leaves a short report in the task
---
Look at the `Done when: …` line in `{{vars.task_dir}}/brief.md` and see for yourself that each part of it is true. What is not done yet, do now, by the
project's rules. What only the person can do: `flow wait --human --note "<what is needed from them>"`, end your turn, and go
on when they answer. Do not finish with a part of that line left over, unless the person dropped it, or it is theirs to do and `flow show`
says `autopilot: on`: then say so in the report.

Then compare the result with `{{vars.task_dir}}/ask.md` once more: what was asked, and what is there now.

Write the report as the note, in the person's language, plain words, at most five short lines: what changed for them, how it
was checked, what differs from the plan, what is left, the link. On autopilot one line more: what you decided without them, and the tools
`flow show` lists as allowed or refused without them.

`flow done --note "<the report>"`.
