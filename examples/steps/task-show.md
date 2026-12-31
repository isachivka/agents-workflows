---
summary: The person reads the agreed plan and says yes or what to change
---
Show the person the plan. They have not seen the debate and may not read code.

1. Read `{{vars.task_dir}}/plan.md` once more. If Codex dropped something the request needs, make it a question.
2. Where the task ends (`{{vars.task_dir}}/dod.md`) is always in what they read, in plain words. A `guess` there is a question with a card of its
   own, the options being the real ends, such as merged, released, installed. Their answer goes into `dod.md`.
3. Write `{{vars.task_dir}}/show.md` in the person's language, short, in plain words, no file names unless they matter to
   them: what they get; how, in a few lines; how it ends; one line on what was dropped; the questions.
   Every entry of `{{vars.task_dir}}/disputes.md`, if there is one, is a question with both positions.
4. Write a cards file (the `flow` skill, "line by line"): one question card per question, options with your
   recommendation, and last of all, pinned to the first lines, the card "Is this the plan?" with the options "Go ahead"
   and "Change the plan", in the person's language.
5. `flow review {{vars.task_dir}}/show.md --note "The plan" --cards <cards.json>`, then end your turn.

Their answer comes as a line. **Only "Go ahead" picked in that card by the person is a yes.** Notes alone, "Change the plan",
a closed or lost review are not: correct `plan.md` and `show.md` by the notes and open the review again. With
"Go ahead" and notes, put the notes into the plan and go on.
Add their answers, word for word, to `{{vars.task_dir}}/answers.md`.

Done, only after their yes: `flow done --note "approved: <what they changed, or as it was>"`.
