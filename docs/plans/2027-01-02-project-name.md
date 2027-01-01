# Plan: the project's name beside the process

Spec: [2027-01-02-project-name-design.md](../specs/2027-01-02-project-name-design.md). Each task: the failing test, the code, `npm test` and
`npm run typecheck` green, a commit.

1. **Where the name comes from.** `ui/pr.js`: `repoName` takes the last folder of `project`, else the PR's repository. Tests in
   `test/ui-pr.test.ts`, fail first: a `project` gives `null`. Same commit: `project` in `docs/processes.md`, "Standard variables".
2. **Where it stands.** `dotted` in `ui/pr.js`; `ui/now.js`, `ui/done.js`, `ui/app.js`, `ui/inbox.js`; the tooltip's text in `ui/ask.js`. Tests in
   `test/ui-pr.test.ts` and `test/ui-project.test.ts`, which draws the lists; fail first: the lines have no name.
3. **Ship.** Restart flowd, look at every place in the browser, push.
