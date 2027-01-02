import { test } from "node:test";
import assert from "node:assert/strict";

// a day the clocks change on is among the ones counted
process.env.TZ = "Europe/Berlin";

// just enough of a page for Preact to draw into
class El {
  childNodes: El[] = []; parentNode: El | null = null; data = ""; style = {}; attrs: Record<string, string> = {};
  nodeType: number; localName: string; onclick = null; onpointerdown = null;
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
  addEventListener() {}
  removeEventListener() {}
  all(name: string): El[] { return [...(this.localName === name ? [this] : []), ...this.childNodes.flatMap((c) => c.all(name))]; }
  cls(name: string): El[] { return [...((this.attrs.class ?? "").split(" ").includes(name) ? [this] : []), ...this.childNodes.flatMap((c) => c.cls(name))]; }
}
const document = { documentElement: { style: { setProperty() {} } }, createElement: (n: string) => new El(1, n), createElementNS: (_: string, n: string) => new El(1, n), createTextNode: (d: string) => Object.assign(new El(3), { data: d }) };
let answer: unknown[] = [];
Object.assign(globalThis, { requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame() {}, innerWidth: 1400, addEventListener() {}, removeEventListener() {}, document,
  fetch: async (path: string) => { assert.equal(path, "/api/done"); return { ok: true, status: 200, json: async () => structuredClone(answer) }; },
  location: { hash: "" }, EventSource: class { addEventListener() {} } });
/* eslint-disable @typescript-eslint/no-explicit-any */
const P: any = await import(new URL("../ui/vendor/preact-htm.js", import.meta.url).href);
const S: any = await import(new URL("../ui/shipped.js", import.meta.url).href);
const T: any = await import(new URL("../ui/text.js", import.meta.url).href);
T.setLang("en");

let n = 0;
const task = (at: number, vars: Record<string, string> = {}, extra: Record<string, unknown> = {}, report: string | null = "did it") =>
  ({ id: `task#${++n}`, process: "task", label: "Task", labels: null, vars, created: at - 3_600_000, first: at, remarks: 0, finished: { ending: n, at, accepted: true, report }, ...extra });
const day = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const shop = { project: "/home/me/code/shop" };

test("a day is the calendar's: the last minute of one and the first of the next are apart", () => {
  const now = day(2027, 1, 16, 15);
  const s = S.stats([task(day(2027, 1, 16, 0, 0)), task(day(2027, 1, 15, 23, 59)), task(day(2027, 1, 10, 0, 0)), task(day(2027, 1, 9, 23, 59)), task(day(2027, 1, 2))], now);
  assert.deepEqual([s.week, s.all], [3, 5]);
  assert.deepEqual(s.days.map((d: { at: number }) => new Date(d.at).getDate()), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual(s.days.map((d: { n: number }) => d.n), [0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1], "the one of 2 January is older than the bars");
});

test("the day the clocks change on is one day", () => {
  const now = day(2027, 3, 30, 0, 30); // the clocks went forward on the 28th
  const s = S.stats([task(day(2027, 3, 28, 0, 10)), task(day(2027, 3, 27, 23, 50)), task(day(2027, 3, 24, 0, 0)), task(day(2027, 3, 23, 23, 59))], now);
  assert.equal(s.week, 3);
  assert.deepEqual(s.days.slice(-7).map((d: { at: number; n: number }) => [new Date(d.at).getDate(), new Date(d.at).getHours(), d.n]),
    [[24, 0, 1], [25, 0, 0], [26, 0, 0], [27, 0, 1], [28, 0, 1], [29, 0, 0], [30, 0, 0]]);
});

test("what waits, what was sent back, and how long a task usually takes to its first ending", () => {
  const at = day(2027, 1, 16);
  const took = (h: number, extra = {}) => task(at, shop, { created: 0, first: h * 3_600_000, ...extra });
  const waits = { finished: { ending: 1, at, accepted: false, report: null } };
  const s = (tasks: unknown[]) => S.stats(tasks, at);
  assert.deepEqual([s([took(1, waits), took(9, { remarks: 2 }), took(2)]).waiting, s([took(1), took(9, { remarks: 2 }), took(2)]).back], [1, 1]);
  assert.deepEqual([[], [took(4)], [took(1), took(3)], [took(9), took(1), took(2)]].map((x) => s(x).usual), [null, 4 * 3_600_000, 2 * 3_600_000, 2 * 3_600_000]);
});

test("a project is its folder, else the PR's repository; the same name twice shows the whole paths", () => {
  const at = day(2027, 1, 16);
  const list = S.projects([task(at, { project: "/a/shop/" }), task(at - 1, { project: "/b/shop" }), task(at - 2, { project: "/a/shop" }), task(at - 3, { pr: "https://github.com/acme/mailer/pull/7" }), task(at - 4)]);
  assert.deepEqual(list.map((p: any) => [p.key, p.name, p.tasks.length, p.last]),
    [["/a/shop", "/a/shop", 2, at], ["/b/shop", "/b/shop", 1, at - 1], ["mailer", "mailer", 1, at - 3], [S.NONE, null, 1, at - 4]]);
  const s = S.stats([task(at, shop), task(day(2027, 1, 1), { project: "/x/old" }), task(at, { project: "/x/docs" }), task(at, { project: "/x/docs" })], at);
  assert.deepEqual(s.byProject.map((p: any) => [p.name, p.n]), [["docs", 2], ["shop", 1]], "the most first, and only what the week has");
});

test("a report begins with its first paragraph", () => {
  assert.deepEqual(["\n\n It exports. Fast.\nChecked: yes", "", null, " \n "].map(S.lead), ["It exports. Fast.", null, null, null]);
});

const draw = async (tasks: unknown[], arg: string | undefined, what: string) => {
  answer = tasks;
  const root = new El(1, "div");
  P.render(P.html`<${S.Shipped} arg=${arg} key=${++n} />`, root);
  for (let i = 0; i < 200 && !root.text.includes(what); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(root.text.includes(what), `never "${what}" in: ${root.text}`);
  return root;
};
const today = new Date().setHours(0, 0, 0, 0);
const some = () => [
  task(today, { title: "[KEY-1] export to CSV", ...shop }, { created: today - 7_800_000, finished: { ending: 1, at: today, accepted: false, report: "It exports.\nChecked: yes" } }),
  task(today, { title: "Search", ...shop }, { remarks: 1 }, null), task(S.dayStart(today, 1), { title: "Letters", project: "/x/mailer" }), task(new Date(2020, 0, 5, 9, 30).getTime(), { title: "Old one", ...shop }, {}, "https://example.com/x works"),
];

test("without a project: the numbers over every one of them, and the projects at the left", async () => {
  const root = await draw(some(), undefined, "What was done");
  const figures = root.cls("figures")[0].all("div").map((d) => [d.all("dd")[0].text, d.all("dt")[0].text]);
  assert.deepEqual(figures.slice(0, 4), [["3", "done in 7 days"], ["4", "done in all"], ["1", "wait for you to accept"], ["1", "sent back with a remark"]]);
  assert.match(figures[4].join(" "), /^1 h usually from request to doneyour part of the wait included$/);
  assert.equal(root.cls("days")[0].all("li").length, 14);
  assert.deepEqual(root.cls("item").map((a) => [a.attrs.href, a.all("b")[0].text, a.cls("age")[0].text, a.attrs["aria-current"]]),
    [["#/done", "All projects", "4", "true"], ["#/done/%2Fhome%2Fme%2Fcode%2Fshop", "shop", "3", undefined], ["#/done/%2Fx%2Fmailer", "mailer", "1", undefined]]);
});

const latest = (root: El) => root.cls("recent")[0].childNodes.map((d) => [d.all("h3")[0].text, d.all("ul")[0].all("li").map((x) => x.all("span").filter((s) => s.parentNode === x).map((s) => s.text))]);

test("the dashboard ends with the last ten tasks of every project by day, each a name, its project and a time", async () => {
  const at = (back: number, h: number) => S.dayStart(today, back) + h * 3_600_000;
  const many = Array.from({ length: 8 }, (_, i) => task(at(3, 20 - i), { title: `Older ${i}`, ...shop }));
  const root = await draw([task(at(0, 0), { title: "Export", ...shop }), task(at(1, 12), { title: "Loose" }), task(at(1, 9), { title: "Letters", pr: "https://github.com/acme/mailer/pull/7" }), ...many], undefined, "Older 6");
  const [first, second, third, ...rest] = latest(root);
  const time = (back: number, h: number) => T.clock(at(back, h));
  assert.deepEqual([first, second], [["Today", [["Export · shop", time(0, 0)]]], ["Yesterday", [["Loose", time(1, 12)], ["Letters · mailer", time(1, 9)]]]]);
  assert.deepEqual([third![1].length, third![1].at(-1)![0], rest.length], [7, "Older 6 · shop", 0], "the eleventh is not here");
  const block = root.cls("recent")[0];
  assert.deepEqual([...block.all("a"), ...block.all("button")], []);
  assert.doesNotMatch(block.text, /did it/);
  assert.equal(root.cls("detail")[0].all("section").at(-1)!.all("h2")[0].text, "Latest");
});

test("two folders with one name are told apart among the latest as at the left, also when one of them is not there", async () => {
  const of = (project: string, i: number) => task(today - i, { title: `T${i}`, project });
  const root = await draw([...Array.from({ length: 10 }, (_, i) => of("/a/shop", i)), of("/b/shop", 10)], undefined, "T9");
  const names = latest(root).flatMap((d: any) => d[1].map((x: string[]) => x[0]));
  assert.deepEqual([names.length, names[0]], [10, "T0 · /a/shop"]);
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
  const back = (days: number) => S.dayStart(today, days);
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
  const dash = await draw(some(), undefined, "Последние");
  assert.deepEqual(latest(dash).map((d: any) => d[0]), ["Сегодня", "Вчера", "5 января 2020"]);
  const keys = (d: object) => Object.keys(d).filter((k) => k.startsWith("shipped.") && !/\.(few|many)$/.test(k)).sort();
  assert.deepEqual(keys(T.DICT.ru), keys(T.DICT.en));
  T.setLang("en");
});
