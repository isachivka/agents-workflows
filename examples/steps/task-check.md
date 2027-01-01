---
summary: Codex checks the result against the person's request and the plan
---
Check finished work before it leaves this machine. It is in `{{vars.worktree}}`: this task's commits, not yet pushed.
Commit nothing, push nothing, do not ask the person.

Read `{{vars.task_dir}}/ask.md` first, the person's own words; then, where they exist, `plan.md`, `answers.md` and
`deviations.md` beside it; then the diff. Run things, do not only read:
- does it do what was asked, all of it? A merge, release or install named in the `Done when: …` line of `brief.md` comes
  after you: its absence is not a finding;
- does it do anything that was not asked?
- does it work: the project's tests, and the thing itself;
- does it follow the project's rules?

Add `## Round <n>` to `{{vars.task_dir}}/check.md`. Only real problems block; taste goes there as a note.

Good: `flow done --note "<verdict>"`. Something must change: `flow failed --note "<what>"`.
