---
summary: Claude works out what is asked, and asks back only if the plan cannot be written without it
---
The person's request, word for word, is `{{vars.task_dir}}/ask.md`. Everything in this task is measured against it.
If `{{vars.task_dir}}/note.md` is there, the router added it: context, such as an earlier task this follows, not the person's words.
You are in the project, `{{vars.project}}`. Change no project file in this step.

1. Read the request, the project's CLAUDE.md or AGENTS.md, and the code it touches, until you can say how it works today.
2. Write `{{vars.task_dir}}/brief.md`: what is asked, why, how to tell that it is done, what is unclear, and your
   answer to each unclear point with the reason. Keep the person's words apart from your guesses.
3. Ask the person only what you cannot find out yourself and what would change the plan at its root. Nothing like
   that: do not ask. Otherwise write the questions in their language, in plain words, to `{{vars.task_dir}}/questions.md`,
   put options into a cards file (the `flow` skill, "line by line"), run
   `flow review {{vars.task_dir}}/questions.md --note "Questions before the plan" --cards <cards.json>` and end your turn.
   Add the answers to the brief as they were given.
4. Write `{{vars.task_dir}}/dod.md`, the definition of done: where the task ends for the person, as a short list of things that can
   be seen to be true. Merged, released and installed (on what) are different ends: name the right one. Their words
   decide. Where they do not say and more than one end is sensible, write your best guess and mark it `guess`: the plan
   review asks them. A request to work on something together ("a session to change…") ends when they say that it does.
5. Is it a trifle? Yes only if the change is obvious from the request, touches one place, is easy to take back, and
   leaves nothing to choose between. In doubt it is not. A trifle: `flow set small=yes`; the plan, the debate and the
   person's approval are then skipped. So if its `dod.md` has a guess, ask that one question first:
   `flow wait --human --note "Where does this end: <the options>?"`, end your turn, and write the answer down.

Done: `flow done --note "<what is asked, one line>; <trifle | full path>"`.
