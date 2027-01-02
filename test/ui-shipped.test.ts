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
