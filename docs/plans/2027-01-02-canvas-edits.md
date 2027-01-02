# Plan: four edits from the design canvas

Spec: [2027-01-02-canvas-edits-design.md](../specs/2027-01-02-canvas-edits-design.md). `npm test` and `npm run typecheck` green after each task. Nothing in
`src/` changes, no new dependency.

## Task 1: the field

`ui/ask.js` (`TextForm` takes `rows`, "2" by default), `ui/done.js` (passes "5"); `test/ui-project.test.ts`

- [ ] Test: a finished task's field has `rows` 5, a working one's 2. Fails with 2, then passes.
- [ ] `fix(ui): the field on a finished task is as high as the one on "Write"`

## Task 2: "Latest"

`ui/shipped.js`, `ui/text.js` (`shipped.recent`: "Latest" / "Последние"), `ui/style.css` (`.recent`); `test/ui-shipped.test.ts`

`Dashboard` gets the projects `Shipped` has counted, for the names, and draws `byDay(tasks.slice(0, 10))`: the answer has the newest ending first.

- [ ] Tests: ten of eleven; the days and the order; "· shop"; no name and no dot without a project; two folders named `shop`; no report, no link; Russian.
- [ ] `docs/concepts.md`, "The Done page", in the same commit.
- [ ] `feat(ui): the tasks finished last, on the Done page`

## Task 3: the header and the panel

`ui/style.css`: `.count` in the line with a 5 px margin (3 px on a phone), without its position and the first tab's margins; `.side .dl dd` 2 px and 18 px.

- [ ] A browser, measured before and after. Without a count: equal gaps. With "2" and "12" at 1360, 390, 360 and 320 px, in both languages: the last
  tab ends before the theme button. `dd` in the panel: 0/8 px before, 2/18 px after; on the run's page unchanged.
- [ ] `fix(ui): no room is kept in the header for a count that is not there`, `fix(ui): more air in the run's data`

## Task 4: ship

- [ ] Look at all of it beside the drawings. The commits hold nothing personal; `git push origin main`; `launchctl kickstart -k gui/$UID/local.flows`.
