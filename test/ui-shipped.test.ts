import { test } from "node:test";
import assert from "node:assert/strict";

// a day the clocks change on is among the ones counted
process.env.TZ = "Europe/Berlin";

// just enough of a page for Preact to draw into
class El {
  childNodes: El[] = []; parentNode: El | null = null; data = ""; style = {}; attrs: Record<string, string> = {};
  nodeType: number; localName: string; value = ""; defaultValue = "";
  onclick = null; onsubmit = null; ontoggle = null; onpointerleave = null; onpointerdown = null; onpointermove = null; onpointerup = null; onpointercancel = null;
  constructor(nodeType: number, localName = "") { this.nodeType = nodeType; this.localName = localName; }
  get attributes() { return []; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling(): El | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get text(): string { return this.data + this.childNodes.map((c) => c.text).join(""); }
  insertBefore(el: El, at: El | null) { el.remove(); const i = at ? this.childNodes.indexOf(at) : -1; this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, el); el.parentNode = this; return el; }
  appendChild(el: El) { return this.insertBefore(el, null); }
  removeChild(el: El) { this.childNodes = this.childNodes.filter((x) => x !== el); el.parentNode = null; return el; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute(name: string, value: string) { this.attrs[name] = String(value); }
  removeAttribute(name: string) { delete this.attrs[name]; }
  on: Record<string, (e: unknown) => void> = {};
  addEventListener(name: string, fn: (e: unknown) => void) { this.on[name.toLowerCase()] = fn; }
  removeEventListener(name: string) { delete this.on[name.toLowerCase()]; }
  fire(type: string, e: Record<string, unknown> = {}) { this.on[type]!.call(this, { type, currentTarget: this, target: this, preventDefault() {}, ...e }); }
  setPointerCapture() {}
  getBoundingClientRect() { return { left: 100, width: 700 }; }
  all(name: string): El[] { return [...(this.localName === name ? [this] : []), ...this.childNodes.flatMap((c) => c.all(name))]; }
  cls(name: string): El[] { return [...((this.attrs.class ?? "").split(" ").includes(name) ? [this] : []), ...this.childNodes.flatMap((c) => c.cls(name))]; }
}
const document = { documentElement: { style: { setProperty() {} } }, createElement: (n: string) => new El(1, n), createElementNS: (_: string, n: string) => new El(1, n), createTextNode: (d: string) => Object.assign(new El(3), { data: d }) };
let answer: unknown[] = [];
const kept = new Map<string, string>();
const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
Object.assign(globalThis, { requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame() {}, innerWidth: 1400, addEventListener() {}, removeEventListener() {}, document, localStorage,
  fetch: async (path: string) => { assert.equal(path, "/api/done"); return { ok: true, status: 200, json: async () => structuredClone(answer) }; },
  location: { hash: "" }, EventSource: class { addEventListener() {} } });
/* eslint-disable @typescript-eslint/no-explicit-any */
const P: any = await import(new URL("../ui/vendor/preact-htm.js", import.meta.url).href);
const S: any = await import(new URL("../ui/shipped.js", import.meta.url).href);
const D: any = await import(new URL("../ui/period.js", import.meta.url).href);
const C: any = await import(new URL("../ui/chart.js", import.meta.url).href);
const T: any = await import(new URL("../ui/text.js", import.meta.url).href);
T.setLang("en");

let n = 0;
const task = (at: number, vars: Record<string, string> = {}, extra: Record<string, unknown> = {}, report: string | null = "did it") =>
  ({ id: `task#${++n}`, process: "task", label: "Task", labels: null, vars, created: at - 3_600_000, first: at, remarks: 0, finished: { ending: n, at, accepted: true, report }, ...extra });
const day = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const shop = { project: "/home/me/code/shop" };

const stats = (tasks: any[], period: object) => { const s = S.stats(tasks, S.projects(tasks), period); return { ...s, done: s.done.length }; };
const week = (now: number) => D.periodOf({ last: 7 }, 0, now);

test("a period is whole days by the calendar: the last minute before it and the first after it are out", () => {
  const now = day(2027, 1, 16, 15);
  const tasks = [task(day(2027, 1, 16, 0, 0)), task(day(2027, 1, 15, 23, 59)), task(day(2027, 1, 10, 0, 0)), task(day(2027, 1, 9, 23, 59)), task(day(2026, 12, 17, 9))];
  assert.deepEqual(week(now), { from: day(2027, 1, 10, 0), to: day(2027, 1, 16, 0) });
  assert.deepEqual([stats(tasks, week(now)).done, stats(tasks, week(now)).all], [3, 5]);
  assert.equal(stats(tasks, { from: day(2027, 1, 9, 0), to: day(2027, 1, 9, 0) }).done, 1);
  const all = D.periodOf({ all: true }, day(2026, 12, 17, 9), now);
  assert.deepEqual([all, stats(tasks, all).done], [{ from: day(2026, 12, 17, 0), to: day(2027, 1, 16, 0) }, 5]);
  const s = stats([task(day(2027, 1, 16), shop), task(day(2027, 1, 12), { project: "/x/docs" }), task(day(2026, 11, 5), shop)], week(now));
  assert.equal(s.byProject.reduce((sum: number, p: any) => sum + p.n, 0), s.done, "the projects add up to the period");
});

test("the neighbouring period and zooming out keep whole days over a change of the clocks, and stop at today", () => {
  const now = day(2027, 3, 30, 0, 30); // the clocks went forward on the 28th
  const text = ({ from, to }: { from: number; to: number }) => [from, to].map((at) => { const d = new Date(at); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}`; }).join(" - ");
  assert.equal(text(week(now)), "3/24 0 - 3/30 0");
  const before = D.shift(week(now), -1, now);
  assert.equal(text(before), "3/17 0 - 3/23 0");
  assert.equal(text(D.shift(before, 1, now)), "3/24 0 - 3/30 0");
  assert.equal(text(D.shift(D.shift(before, 1, now), 1, now)), "3/24 0 - 3/30 0", "nothing has come yet after today");
  assert.equal(text(D.widen(before, now)), "3/14 0 - 3/27 0");
  assert.equal(text(D.widen(week(now), now)), "3/17 0 - 3/30 0");
  assert.equal(text(D.widen({ from: day(2027, 3, 28, 0), to: day(2027, 3, 28, 0) }, now)), "3/28 0 - 3/29 0");
});

test("the bars are days, in a long period weeks from Monday, then months, and hold every task once", () => {
  const bars = (from: number, to: number, ...times: number[]) => C.buckets(times, { from, to }).map((b: any) => [new Date(b.from).getMonth() + 1, new Date(b.from).getDate(), new Date(b.to).getDate(), b.n]);
  assert.deepEqual(bars(day(2027, 3, 27, 0), day(2027, 3, 29, 0), day(2027, 3, 28, 0, 0), day(2027, 3, 28, 23, 59), day(2027, 3, 29, 0, 0)), [[3, 27, 27, 0], [3, 28, 28, 2], [3, 29, 29, 1]]);
  const long = bars(day(2027, 1, 1, 0), day(2027, 4, 1, 0), day(2027, 1, 3, 23, 59), day(2027, 1, 4, 0, 0), day(2027, 4, 1, 23, 59));
  assert.deepEqual([long[0], long[1], long.at(-1)], [[1, 1, 3, 1], [1, 4, 10, 1], [3, 29, 1, 1]], "the first and the last are cut to the period");
  const years = bars(day(2025, 11, 15, 0), day(2027, 1, 16, 0), day(2025, 11, 30, 23, 59), day(2027, 1, 1, 0, 0));
  assert.deepEqual([years.length, years[0], years[1], years.at(-1)], [15, [11, 15, 30, 1], [12, 1, 31, 0], [1, 1, 16, 1]]);
  assert.deepEqual([0, 61, 62, 369, 370].map((n) => C.unitOf({ from: day(2026, 1, 1, 0), to: D.dayStart(day(2026, 1, 1, 0), -n) })), ["day", "day", "week", "week", "month"]);
});

test("the lines behind the bars are at round numbers and reach over the highest bar", () => {
  assert.deepEqual([0, 1, 3, 4, 5, 13, 40, 41, 230].map(C.ticks), [[0, 1], [0, 1], [0, 1, 2, 3], [0, 1, 2, 3, 4], [0, 2, 4, 6], [0, 5, 10, 15], [0, 10, 20, 30, 40], [0, 20, 40, 60], [0, 100, 200, 300]]);
});

test("what waits, what was sent back, and how long a task usually takes to its first ending", () => {
  const at = day(2027, 1, 16);
  const took = (h: number, extra = {}) => task(at, shop, { created: 0, first: h * 3_600_000, ...extra });
  const waits = { finished: { ending: 1, at, accepted: false, report: null } };
  const s = (tasks: any[]) => stats(tasks, week(at));
  assert.deepEqual([s([took(1, waits), took(9, { remarks: 2 }), took(2)]).waiting, s([took(1), took(9, { remarks: 2 }), took(2)]).back], [1, 1]);
  assert.deepEqual([[], [took(4)], [took(1), took(3)], [took(9), took(1), took(2)]].map((x) => s(x).usual), [null, 4 * 3_600_000, 2 * 3_600_000, 2 * 3_600_000]);
});

test("a project is its folder, else the PR's repository; the same name twice shows the whole paths", () => {
  const at = day(2027, 1, 16);
  const list = S.projects([task(at, { project: "/a/shop/" }), task(at - 1, { project: "/b/shop" }), task(at - 2, { project: "/a/shop" }), task(at - 3, { pr: "https://github.com/acme/mailer/pull/7" }), task(at - 4)]);
  assert.deepEqual(list.map((p: any) => [p.key, p.name, p.tasks.length, p.last]),
    [["/a/shop", "/a/shop", 2, at], ["/b/shop", "/b/shop", 1, at - 1], ["mailer", "mailer", 1, at - 3], [S.NONE, null, 1, at - 4]]);
  const s = stats([task(at, shop), task(day(2027, 1, 1), { project: "/x/old" }), task(at, { project: "/x/docs" }), task(at, { project: "/x/docs" })], week(at));
  assert.deepEqual(s.byProject.map((p: any) => [p.name, p.n]), [["docs", 2], ["shop", 1]], "the most first, and only what the period has");
});

test("a report begins with its first paragraph", () => {
  assert.deepEqual(["\n\n It exports. Fast.\nChecked: yes", "", null, " \n "].map(S.lead), ["It exports. Fast.", null, null, null]);
});

const draw = async (tasks: unknown[], arg: string | undefined, what: string) => {
  answer = tasks;
  const root = new El(1, "div");
  P.render(P.html`<${S.Shipped} arg=${arg} key=${++n} />`, root);
  for (let i = 0; i < 200 && !root.text.includes(what); i++) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 20)); // the answer of the test before is drawn first
  assert.ok(root.text.includes(what), `never "${what}" in: ${root.text}`);
  return root;
};
const today = new Date().setHours(0, 0, 0, 0);
const some = () => [
  task(today, { title: "[KEY-1] export to CSV", ...shop }, { created: today - 7_800_000, finished: { ending: 1, at: today, accepted: false, report: "It exports.\nChecked: yes" } }),
  task(today, { title: "Search", ...shop }, { remarks: 1 }, null), task(D.dayStart(today, 1), { title: "Letters", project: "/x/mailer" }), task(new Date(2020, 0, 5, 9, 30).getTime(), { title: "Old one", ...shop }, {}, "https://example.com/x works"),
];

test("without a project: the numbers over every one of them, and the projects at the left", async () => {
  const root = await draw(some(), undefined, "What was done");
  const figures = root.cls("figures")[0].all("div").map((d) => [d.all("dd")[0].text, d.all("dt")[0].text]);
  assert.deepEqual(figures.slice(0, 4), [["3", "done in this period"], ["4", "done in all"], ["1", "wait for you to accept"], ["1", "sent back with a remark"]]);
  assert.match(figures[4].join(" "), /^1 h usually from request to doneyour part of the wait included$/);
  assert.deepEqual(root.cls("plot")[0].all("li").map((b) => b.cls("unseen")[0].text.split(": ")[1]), ["0", "0", "0", "0", "0", "1", "2"]);
  assert.match(root.cls("period")[0].text, /Last 7 days/);
  assert.deepEqual(root.cls("item").map((a) => [a.attrs.href, a.all("b")[0].text, a.cls("age")[0].text, a.attrs["aria-current"]]),
    [["#/done", "All projects", "4", "true"], ["#/done/%2Fhome%2Fme%2Fcode%2Fshop", "shop", "3", undefined], ["#/done/%2Fx%2Fmailer", "mailer", "1", undefined]]);
});

const latest = (root: El) => root.cls("recent")[0].childNodes.map((d) => [d.all("h3")[0].text, d.all("ul")[0].all("li").map((x) => x.all("span").filter((s) => s.parentNode === x).map((s) => s.text))]);

test("the dashboard ends with every task of the period by day, each a name, its project and a time", async () => {
  const at = (back: number, h: number) => D.dayStart(today, back) + h * 3_600_000;
  const many = Array.from({ length: 30 }, (_, i) => task(at(3, 20) - i * 60_000, { title: `Older ${i}`, ...shop }));
  const root = await draw([task(at(0, 0), { title: "Export", ...shop }), task(at(1, 12), { title: "Loose" }), task(at(1, 9), { title: "Letters", pr: "https://github.com/acme/mailer/pull/7" }), ...many, task(at(7, 12), { title: "Before" })], undefined, "Older 29");
  const [first, second, third, ...rest] = latest(root);
  const time = (back: number, h: number) => T.clock(at(back, h));
  assert.deepEqual([first, second], [["Today", [["Export · shop", time(0, 0)]]], ["Yesterday", [["Loose", time(1, 12)], ["Letters · mailer", time(1, 9)]]]]);
  assert.deepEqual([third![1].length, third![1].at(-1)![0], rest.length], [30, "Older 29 · shop", 0], "only the one before the period is not here");
  const block = root.cls("recent")[0];
  assert.deepEqual([...block.all("a"), ...block.all("button")], []);
  assert.doesNotMatch(block.text, /did it/);
  assert.equal(root.cls("detail")[0].all("section").at(-1)!.all("h2")[0].text, "Tasks");
});

test("two folders with one name are told apart in the list as at the left, also when one of them is not there", async () => {
  const of = (project: string, i: number) => task(today - i, { title: `T${i}`, project });
  const root = await draw([...Array.from({ length: 10 }, (_, i) => of("/a/shop", i)), task(D.dayStart(today, 9), { title: "T10", project: "/b/shop" })], undefined, "T9");
  const names = latest(root).flatMap((d: any) => d[1].map((x: string[]) => x[0]));
  assert.deepEqual([names.length, names[0]], [10, "T0 · /a/shop"]);
});

const settle = () => new Promise((r) => setTimeout(r, 20));
const done = (root: El) => root.cls("figures")[0].all("dd")[0].text;
const titles = (root: El) => (root.cls("recent").length ? latest(root).flatMap((d: any) => d[1].map((x: string[]) => x[0].split(" · ")[0])) : []);
const bars = (root: El) => root.cls("plot")[0].all("li").length;
const backs = (...days: number[]) => days.map((back) => task(D.dayStart(today, back) + 60_000, { title: `Back ${back}`, ...shop }));
/** In the middle of one of the seven bars. */
const over = (bar: number, extra = {}) => ({ button: 0, pointerId: 1, pointerType: "mouse", clientX: 100 + bar * 100 + 50, ...extra });
const button = (root: El, name: string) => root.cls("period")[0].all("button").find((b) => b.text === name || b.attrs["aria-label"] === name)!;
const click = async (root: El, name: string) => { button(root, name).fire("click"); await settle(); };

test("dragging over the chart, either way, zooms in on it: the numbers, the projects and the tasks are that period's", async () => {
  for (const [a, b] of [[2, 4], [4, 2]] as const) {
    const root = await draw(backs(0, 2, 4, 5), undefined, "Back 0");
    const plot = root.cls("plot")[0];
    plot.fire("pointerdown", over(a)); await settle();
    plot.fire("pointermove", over(b)); await settle();
    assert.deepEqual([root.cls("zoom").length, done(root)], [1, "4"], "nothing is counted anew before the end");
    plot.fire("pointerup", over(b)); await settle();
    assert.deepEqual([done(root), titles(root), bars(root), root.cls("zoom").length], ["2", ["Back 2", "Back 4"], 3, 0]);
  }
});

test("a press, and a drag the page took for scrolling, change nothing; the pointer shows the day under it", async () => {
  const root = await draw(backs(0, 4), undefined, "Back 0");
  const plot = root.cls("plot")[0];
  plot.fire("pointerdown", over(2)); await settle();
  plot.fire("pointerup", over(2)); await settle();
  assert.match(root.cls("tip")[0].text, /\d1$/);
  plot.fire("pointerdown", over(2)); await settle();
  plot.fire("pointermove", over(5)); await settle();
  plot.fire("pointercancel", over(5)); await settle();
  plot.fire("pointerup", over(5)); await settle();
  plot.fire("pointerdown", over(1, { button: 2 })); await settle();
  plot.fire("pointermove", over(5)); plot.fire("pointerup", over(5)); await settle();
  assert.deepEqual([bars(root), done(root)], [7, "2"]);
  plot.fire("pointerleave", over(5)); await settle();
  assert.equal(root.cls("tip").length, 0);
});

test("the button has quick periods and two dates; the arrows and zooming out move from there", async () => {
  const root = await draw(backs(0, 8, 40), undefined, "Back 0");
  assert.deepEqual([button(root, "Later").attrs.disabled, button(root, "Earlier").attrs.disabled], ["true", undefined]);
  await click(root, "Earlier");
  assert.deepEqual([titles(root), bars(root)], [["Back 8"], 7]);
  await click(root, "Later");
  assert.deepEqual(titles(root), ["Back 0"]);
  await click(root, "Zoom out");
  assert.deepEqual([titles(root), bars(root)], [["Back 0", "Back 8"], 14]);
  const toggle = () => { root.cls("period")[0].all("button").find((b) => b.attrs["aria-expanded"])!.fire("click"); return settle(); };
  await toggle();
  await click(root, "All time");
  assert.deepEqual([titles(root), bars(root), root.cls("choice").length], [["Back 0", "Back 8", "Back 40"], 41, 0]);
  assert.deepEqual(["Earlier", "Later", "Zoom out"].map((n) => button(root, n).attrs.disabled), ["true", "true", "true"], "there is nothing more to see");
  await toggle();
  const iso = (at: number) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, "0")).join("-"); };
  const fields = root.all("input") as any[];
  assert.deepEqual(fields.map((f) => f.defaultValue), [iso(D.dayStart(today, 40)), iso(today)], "it begins with the period in force");
  [fields[0].value, fields[1].value] = [iso(D.dayStart(today, 7)), iso(D.dayStart(today, 9))];
  root.all("form")[0].fire("submit"); await settle();
  assert.deepEqual([titles(root), bars(root)], [["Back 8"], 3], "the wrong way round is the same period");
});

test("a period without tasks says so and keeps the chart and the button", async () => {
  const root = await draw(backs(20), undefined, "Nothing was finished");
  assert.deepEqual(root.cls("figures")[0].all("dd").map((d) => d.text), ["0", "1", "0", "0", "—"]);
  assert.deepEqual([bars(root), root.cls("period").length, root.cls("shares").length, root.cls("recent").length], [7, 1, 0, 0]);
});

test("the projects fold, and stay as they were left", async () => {
  const fold = async () => (await draw(some(), undefined, "By project")).cls("fold")[0] as any;
  const first = await fold();
  assert.equal(first.attrs.open, "true");
  first.open = false; first.fire("toggle");
  assert.equal(kept.get("flows.fold.shipped.projects"), "folded");
  assert.equal((await fold()).attrs.open, undefined);
  kept.clear();
});

test("a project: its tasks by day, each a name, a time and the beginning of its report, and nothing to press", async () => {
  const root = await draw(some(), "/home/me/code/shop", "Old one");
  assert.deepEqual(root.cls("day-log").map((d) => d.all("h2")[0].text), ["Today", "January 5, 2020"]);
  const log = root.all("article").map((a) => [a.all("h3")[0].all("span")[0].text, a.all("p")[0].text]);
  assert.deepEqual(log, [["Export to CSV", "It exports."], ["Search", "The agent left no report"], ["Old one", "https://example.com/x works"]]);
  assert.deepEqual(root.all("article").flatMap((a) => [...a.all("a"), ...a.all("button")]), []);
  assert.match(root.text, /3 tasks · 2 in 7 days/);
});

test("an address of no known project is the dashboard; nothing finished yet says what will be here", async () => {
  assert.ok((await draw(some(), "/gone", "What was done")).cls("figures").length);
  const none = await draw([task(today, { title: "Loose" })], S.NONE, "Loose");
  assert.equal(none.all("h1")[0].text, "No project");
  const empty = await draw([], undefined, "No projects yet");
  assert.deepEqual([empty.cls("figures").length, empty.cls("item").length], [0, 0]);
});

test("a date has its year only when it is older than half a year", async () => {
  const back = (days: number) => D.dayStart(today, days);
  const root = await draw([task(back(40), { title: "Near", ...shop }), task(back(300), { title: "Far", ...shop })], "/home/me/code/shop", "Far");
  const [near, far] = root.cls("day-log").map((d) => d.all("h2")[0].text);
  assert.doesNotMatch(near, /20\d\d/);
  assert.match(far, /20\d\d/);
});

test("in Russian too", async () => {
  T.setLang("ru");
  const root = await draw(some(), "/home/me/code/shop", "Old one");
  assert.match(root.text, /3 задачи · 2 за 7 дней/);
  assert.deepEqual(root.cls("day-log").map((d) => d.all("h2")[0].text), ["Сегодня", "5 января 2020"]);
  const dash = await draw(some(), undefined, "сделано за период");
  assert.deepEqual(latest(dash).map((d: any) => d[0]), ["Сегодня", "Вчера"]);
  const keys = (d: object) => Object.keys(d).filter((k) => k.startsWith("shipped.") && !/\.(few|many)$/.test(k)).sort();
  assert.deepEqual(keys(T.DICT.ru), keys(T.DICT.en));
  T.setLang("en");
});
