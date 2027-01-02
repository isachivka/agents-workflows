import { test } from "node:test";
import assert from "node:assert/strict";

// just enough of a page for Preact to draw into, with the attributes kept: a line's tooltip is one
class El {
  childNodes: El[] = []; parentNode: El | null = null; data = ""; style = {}; attrs: Record<string, string> = {}; handlers: Record<string, (e: unknown) => void> = {};
  value = ""; oninput = null; onsubmit = null; onclick = null; nodeType: number; localName: string;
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
  addEventListener(type: string, fn: (e: unknown) => void) { this.handlers[type.toLowerCase()] = fn; }
  removeEventListener() {}
  all(name: string): El[] { return [...(this.localName === name ? [this] : []), ...this.childNodes.flatMap((c) => c.all(name))]; }
}
const document = { documentElement: { style: { setProperty() {} } }, addEventListener() {}, removeEventListener() {}, createElement: (n: string) => new El(1, n), createElementNS: (_: string, n: string) => new El(1, n), createTextNode: (d: string) => Object.assign(new El(3), { data: d }) };

const NOW = Date.now();
const at = new Date(NOW).setHours(0, 0, 0, 0);
const run = (id: string, vars: Record<string, string>, extra = {}) => ({ id, name: `${vars.title} · Task`, label: "Task", process: "task", iteration: 1, status: "running", reason: null, current: null, currentStatus: null, currentKind: null,
  waitingOn: null, roles: { dev: null }, agents: { dev: "claude" }, resumable: [], asleep: [], vars, needsYou: false, agentWait: null, returned: null, plan: [], created: 1, updated: at, entries: {}, events: [], sessions: [], finished: null, ...extra });
const done = (accepted: boolean) => ({ status: "done", finished: { ending: 1, at, accepted, report: "did it" } });
const shop = { project: "/home/me/code/shop" }, mailer = { pr: "https://github.com/acme/mailer/pull/7" };
const runs = [
  run("task#1", { title: "Wait shop", ...shop }, { status: "failed", needsYou: true }), run("task#2", { title: "Wait none" }, { status: "failed", needsYou: true }),
  run("task#3", { title: "Work mailer", ...mailer }, { roles: { dev: "s1" } }), run("task#4", { title: "Work none" }), run("task#5", { title: "Task", ...shop }),
  run("task#6", { title: "Done shop", ...shop }, done(false)), run("task#7", { title: "Done none" }, done(false)),
  run("task#8", { title: "Past shop", ...shop }, done(true)), run("task#9", { title: "Past none" }, done(true)),
  run("task#10", { title: "Cut shop", ...shop }, { status: "stopped" }),
];
const messages = [{ id: 1, text: "one", state: "sent", run: "task#1", created: NOW }, { id: 2, text: "two", state: "sent", run: "task#2", created: NOW }];
const answer = async (path: string) => {
  const id = /^\/api\/runs\/([^/?]+)$/.exec(path)?.[1];
  const data = path === "/api/runs?all=1" ? runs : id ? runs.find((r) => r.id === decodeURIComponent(id)) : path === "/api/inbox" ? { on: false, messages } : [];
  return { ok: true, status: 200, json: async () => structuredClone(data) };
};
Object.assign(globalThis, { requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame() {}, innerWidth: 1400, addEventListener() {}, removeEventListener() {}, document, fetch: answer, location: { hash: "" }, EventSource: class { addEventListener() {} } });
/* eslint-disable @typescript-eslint/no-explicit-any */
const P: any = await import(new URL("../ui/vendor/preact-htm.js", import.meta.url).href);
const N: any = await import(new URL("../ui/now.js", import.meta.url).href);
const I: any = await import(new URL("../ui/inbox.js", import.meta.url).href);
const T: any = await import(new URL("../ui/text.js", import.meta.url).href);
T.setLang("en");

const until = async (root: El, what: string) => {
  for (let i = 0; i < 200 && !root.text.includes(what); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(root.text.includes(what), `never "${what}" in: ${root.text}`);
};

test("every list names the project of a run that has one, and leaves no dot for a run without", async () => {
  const root = new El(1, "div");
  P.render(P.html`<${N.Now} arg="task#1" hidden=${new Set()} onHidden=${() => {}} />`, root);
  await until(root, "Work none");
  for (const b of root.all("button").filter((x) => x.attrs["aria-expanded"] === "false" && /Interrupted|inished/.test(x.text))) b.handlers.click.call(b, { type: "click", target: b });
  await until(root, "Cut shop");
  const lines = new Map(root.all("a").filter((a) => (a.attrs.class ?? "").startsWith("item")).map((a) => [a.attrs.href, a]));
  const line = (n: number) => lines.get(`#/runs/task%23${n}`)!;
  const clock = T.moment(at, at);

  assert.match(line(1).text, /Task · shop/);
  assert.equal(line(1).attrs.title, "Wait shop · Task · shop");
  assert.doesNotMatch(line(2).text, /Task ·/);
  assert.equal(line(2).attrs.title, "Wait none · Task");
  assert.match(line(3).text, /Task · mailer/, "only a PR: its repository");
  assert.equal(line(4).text, "Work noneTask");
  assert.equal(line(5).text, "Taskshop", "the title is the process: the project alone");
  assert.match(line(6).text, /shop · did it$/);
  assert.equal(line(6).attrs.title, "Done shop · Task · shop");
  assert.match(line(7).text, /(?<! · )did it$/);
  assert.equal(line(7).attrs.title, "Done none · Task");
  assert.equal(line(8).text, `Past shopshop · ${clock}`);
  assert.equal(line(9).text, `Past none${clock}`);
  assert.equal(line(10).text, `Cut shopshop · ${clock}`);
  P.render(null, root);
});

test("the field on a finished task is five lines high, as on Write; the one to a working agent is two", async () => {
  const rows = async (arg: string, what: string) => {
    const root = new El(1, "div");
    P.render(P.html`<${N.Now} arg=${arg} hidden=${new Set()} onHidden=${() => {}} />`, root);
    await until(root, what);
    const all = root.all("textarea").map((x) => x.attrs.rows);
    P.render(null, root);
    return all;
  };
  assert.deepEqual(await rows("task#6", T.t("done.remark")), ["5"]);
  assert.deepEqual(await rows("task#3", T.t("write.label")), ["2"]);
});

test("under what was written, the link to the run is followed by its project", async () => {
  const root = new El(1, "div");
  P.render(P.html`<${I.Inbox} runs=${runs} now=${NOW} />`, root);
  await until(root, "Wait none");
  const [first, second] = root.all("li");
  assert.match(first.text, /Wait shop · shop/);
  assert.doesNotMatch(second.text, /Wait none ·/);
  P.render(null, root);
});
