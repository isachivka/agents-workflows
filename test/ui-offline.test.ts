import { test } from "node:test";
import assert from "node:assert/strict";

// just enough of a page for Preact to draw into: this is about what is left on it once flowd cannot be reached
class El {
  childNodes: El[] = []; parentNode: El | null = null; data = ""; style = {}; attributes = []; handlers: Record<string, (e: unknown) => void> = {};
  value = ""; oninput = null; onsubmit = null; nodeType: number; localName: string;
  constructor(nodeType: number, localName = "") { this.nodeType = nodeType; this.localName = localName; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling(): El | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get text(): string { return this.data + this.childNodes.map((c) => c.text).join(" "); }
  insertBefore(el: El, at: El | null) { el.remove(); const i = at ? this.childNodes.indexOf(at) : -1; this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, el); el.parentNode = this; return el; }
  appendChild(el: El) { return this.insertBefore(el, null); }
  removeChild(el: El) { this.childNodes = this.childNodes.filter((x) => x !== el); el.parentNode = null; return el; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute() {} removeAttribute() {}
  addEventListener(type: string, fn: (e: unknown) => void) { this.handlers[type.toLowerCase()] = fn; }
  removeEventListener() {}
  all(name: string): El[] { return [...(this.localName === name ? [this] : []), ...this.childNodes.flatMap((c) => c.all(name))]; }
}
const document = { documentElement: { style: { setProperty() {} } }, addEventListener() {}, removeEventListener() {}, createElement: (n: string) => new El(1, n), createElementNS: (_: string, n: string) => new El(1, n), createTextNode: (d: string) => Object.assign(new El(3), { data: d }) };

const runs = new Map<string, any>();
let listed: string[] = [], offline = false, posts = 0, onPost = () => {};
const answer = async (path: string, o?: { method?: string }) => {
  if (o?.method === "POST") { posts++; onPost(); }
  if (offline) throw new TypeError("offline");
  const id = /^\/api\/runs\/([^/?]+)$/.exec(path)?.[1];
  const data = path === "/api/runs?all=1" ? listed.map((x) => runs.get(x)) : id ? runs.get(decodeURIComponent(id)) : path === "/api/inbox" ? { on: false, messages: [] } : [];
  return { ok: true, status: 200, json: async () => structuredClone(data) };
};
Object.assign(globalThis, { requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame() {}, innerWidth: 1400, addEventListener() {}, removeEventListener() {}, document, fetch: answer, location: { hash: "" }, EventSource: class { addEventListener() {} } });
/* eslint-disable @typescript-eslint/no-explicit-any */
const P: any = await import(new URL("../ui/vendor/preact-htm.js", import.meta.url).href);
const N: any = await import(new URL("../ui/now.js", import.meta.url).href);
const T: any = await import(new URL("../ui/text.js", import.meta.url).href);

const task = (id: string, extra = {}) => ({ id, name: id, label: "Task", process: "task", iteration: 1, status: "done", reason: null, current: null, currentStatus: null, currentKind: null,
  waitingOn: null, roles: { dev: null }, agents: { dev: "claude" }, resumable: [], asleep: [], vars: { title: `Title ${id}` }, needsYou: false, agentWait: null, returned: null, plan: [], created: 1, updated: 2, entries: {}, events: [], sessions: [],
  finished: { ending: 1, at: 2, accepted: false, report: "did it" }, ...extra });
const until = async (root: El, what: string) => {
  for (let i = 0; i < 200 && !root.text.includes(what); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(root.text.includes(what), `never "${what}" in: ${root.text}`);
};

for (const old of [false, true]) {
  test(`the send and the list both fail: the text stays on the page, and the page finds out how it went (${old ? "a task older than the list" : "a task in the list"})`, async (c) => {
    T.setLang("en");
    for (const went of [true, false]) {
      const id = `task#${old ? "old" : "new"}-${went}`;
      runs.set(id, task(id));
      runs.set("task#other", task("task#other"));
      listed = old ? ["task#other"] : [id, "task#other"];
      posts = 0;
      const root = new El(1, "div");
      P.render(P.html`<${N.Now} arg=${id} hidden=${new Set()} onHidden=${() => {}} />`, root);
      await until(root, "What is still to do?");
      c.mock.timers.enable({ apis: ["setInterval"] });
      const [field] = root.all("textarea");
      field.value = "make it blue";
      field.handlers.input.call(field, { type: "input", target: field });
      await new Promise((r) => setTimeout(r, 20));
      onPost = () => { offline = true; if (went) runs.set(id, task(id, { status: "running", finished: null, returned: { text: "make it blue" }, vars: { title: "x", remark: "make it blue", remarks: "1" } })); };
      const form = root.all("form")[0];
      form.handlers.submit.call(form, { type: "submit", preventDefault() {} });
      await until(root, "The connection to flows is lost");
      assert.ok(root.text.includes("make it blue"));
      assert.equal(root.all("form").length, 0, "nothing to send with");
      c.mock.timers.tick(3_000);
      await new Promise((r) => setTimeout(r, 20));
      assert.ok(root.text.includes("make it blue"), "still no connection");
      offline = false;
      c.mock.timers.tick(3_000);
      await until(root, went ? "The task is back at work" : "No answer: the connection");
      if (!went) assert.equal(root.all("textarea")[0].value, "make it blue");
      assert.equal(posts, 1);
      P.render(null, root);
      c.mock.timers.reset();
    }
  });
}
