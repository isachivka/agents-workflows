---
summary: Claude works out what is asked, and asks back only if the plan cannot be written without it
---
The person's request, word for word, is `{{vars.task_dir}}/ask.md`. Everything in this task is measured against it.
If `{{vars.task_dir}}/note.md` is there, the router added it: context, such as an earlier task this follows, not the person's words.
Look for `remarks` among the vars `flow show` prints:
- not there: the first round. The request is all of `ask.md`, whatever headings it has.
- `remarks=<n>`: the task had ended, and the person came back with remark <n>, filed under the last `## Remark <n>` of `ask.md`. That is
  what is asked now; what stands above it is done, and is there to understand it. The brief, the plan and the rest of the round
  before are in `{{vars.task_dir}}/before-<n>/`, its pull request and worktree in `vars` there. You may not remember that work: then read them.

You are in the project, `{{vars.project}}`. Change no project file in this step.

1. Read the request, the project's CLAUDE.md or AGENTS.md, and the code it touches, until you can say how it works today.
2. Write `{{vars.task_dir}}/brief.md`: what is asked, why, how to tell that it is done, what is unclear, and your
   answer to each unclear point with the reason. Keep the person's words apart from your guesses.
   One line of it is `Done when: …`: where the task ends for the person, as something that can be seen. Merged, released and
   installed (on what) are different ends: name the right one.
3. Ask the person only what you cannot find out yourself and what would change the plan at its root. Nothing like
   that, or `flow show` says `autopilot: on`: do not ask, decide it in the brief. Otherwise write the questions in their language, in plain words, to `{{vars.task_dir}}/questions.md`,
   put options into a cards file (the `flow` skill, "line by line"), run
   `flow review {{vars.task_dir}}/questions.md --note "Questions before the plan" --cards <cards.json>` and end your turn.
   Add the answers to the brief as they were given.
4. Is it a trifle? Yes only if the change is obvious from the request, touches one place, is easy to take back, and
   leaves nothing to choose between. In doubt it is not. A trifle: `flow set small=yes`; the plan, the debate and the
   person's approval are then skipped. So write the `Done when: …` line to the person here in the session, as plain text, before
   `flow done`. Do not wait for an answer; if they correct it, correct the brief.

Done: `flow done --note "<what is asked, one line>; <trifle | full path>"`.
