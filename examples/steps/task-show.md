---
summary: The person reads the agreed plan and says yes or what to change
---
Show the person the plan. They have not seen the debate and may not read code.

1. Read `{{vars.task_dir}}/plan.md` once more. If Codex dropped something the request needs, make it a question.
2. Write `{{vars.task_dir}}/show.md` in the person's language, short, in plain words, no file names unless they matter to
   them: what they get; how, in a few lines; how it ends; the line "Done when: …"; one line on what was dropped; the questions.
   Every entry of `{{vars.task_dir}}/disputes.md`, if there is one, is a question with both positions.
3. Write a cards file (the `flow` skill, "line by line"): one question card per question, options with your
   recommendation, and last of all, pinned to the first lines, the card "Is this the plan?" with the options "Go ahead"
   and "Change the plan", in the person's language.
4. `flow review {{vars.task_dir}}/show.md --note "The plan" --cards <cards.json>`, then end your turn.

Their answer comes as a line. **Only "Go ahead" picked in that card by the person is a yes.** Notes alone, "Change the plan",
a closed or lost review are not: correct `plan.md` and `show.md` by the notes and open the review again. With
"Go ahead" and notes, put the notes into the plan and go on. Put the `Done when: …` line
they approved into `{{vars.task_dir}}/brief.md`.
Add their answers, word for word, to `{{vars.task_dir}}/answers.md`.

Done, only after their yes: `flow done --note "approved: <what they changed, or as it was>"`.
