---
summary: Claude writes the plan
---
Write the plan for `{{vars.task_dir}}/ask.md` (the person's words) with `{{vars.task_dir}}/brief.md` at hand, into
`{{vars.task_dir}}/plan.md`. Change no project file.

- What the person gets, in a sentence or two.
- The steps, each with the files it touches and how it is checked. The simplest way that fulfils the request:
  no options, settings or layers nobody asked for.
- The definition of done, from `{{vars.task_dir}}/dod.md`, and the steps that get there: a release or an install is a step too.
- What was considered and dropped, one line each.
- How it ends, by the project's own rules (its CLAUDE.md or AGENTS.md): one pull request, or a push. More than one pull
  request only if the request cannot be delivered in one; say why.

Codex reads it next and argues. Done: `flow done --note "<the plan in one line>"`.
