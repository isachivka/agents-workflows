# Plan: a period on the Done page

Spec: [2027-01-02-done-period-design.md](../specs/2027-01-02-done-period-design.md). Only `ui/`: no new dependency, no change of the API.
The counting and the page are one commit, as `stats` changes its shape and the page does not work in between.

## Task 1: the period

`ui/period.js` (new), `ui/lib.js` (icons), `test/ui-shipped.test.ts`

- a pick is `{last: n}`, `{all: true}` or `{from, to}`; `periodOf(pick, first, now) → {from, to}`, the beginnings of the first and the last day
- `shift(period, way, now)`, `widen(period, now)`, `within(period)`; `PeriodPicker`
- days only through `dayStart`, never by subtracting 24 hours

- [ ] Tests: both edges, a change of the clocks, stopping at today. They fail (no such module), then pass.

## Task 2: the chart

`ui/chart.js` (new), `ui/style.css`, `test/ui-shipped.test.ts`

- `unitOf(period)`, `buckets(times, period) → [{from, to, n}]`, `ticks(most)`; `Chart({times, period, onZoom})`
- pointer events with capture, `touch-action: pan-y`, `pointercancel` drops the drag

- [ ] Tests: days, weeks and months cut to the period, every task once; round lines; a drag both ways, a press, a cancelled drag.

## Task 3: the page

`ui/shipped.js`, `ui/side.js` (exports `Fold`), `ui/text.js`, `ui/style.css`, `docs/concepts.md`, `docs/architecture.md`; `test/ui-shipped.test.ts`

- [ ] Tests: the first period, the picker and the arrows, every task in the list, folded from `localStorage`, an empty period, the keys of both languages.
- [ ] `npm test`, `npm run typecheck`
- [ ] `feat(ui): a period on the Done page, chosen as in Grafana`

## Task 4: look and ship

- [ ] A browser on a trial flowd with its own home and made-up tasks over months: wide and 390 px, day and night, both languages, mouse, finger, keyboard.
- [ ] The commits hold nothing personal; `git push origin main`; `launchctl kickstart -k gui/$UID/local.flows`; the live page against `/api/done`
