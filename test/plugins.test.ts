import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost, subscriptionKey, type Plugin, type Watch } from "../src/plugins.ts";
import type { FlowEvent } from "../src/types.ts";

const host = (extra: Partial<ConstructorParameters<typeof PluginHost>[0]> = {}) => {
  const sunk: FlowEvent[] = [];
  const h = new PluginHost({ dirs: [], config: { demo: { k: 1 } }, sink: (e) => sunk.push(e), log: () => {}, retryBaseMs: 10, ...extra });
  return { h, sunk };
};
const w = (type: string, entry = "e1"): Watch => ({ run: "p#1", entry, type, with: {}, cwd: "/repo", vars: {} });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("event types and actions are namespaced; core events always exist", () => {
  const { h } = host();
  h.add({ name: "demo", events: ["ping"], actions: { post: () => {} } });
  assert.ok(h.eventTypes().has("demo.ping"));
  assert.ok(h.eventTypes().has("flow.run.done"));
  assert.deepEqual([...h.actionNames()], ["demo.post"]);
});

test("emit prefixes the type, carries run/entry, and sets the source", () => {
  const { h, sunk } = host();
  let ctxConfig: unknown;
  h.add({ name: "demo", start(ctx) { ctxConfig = ctx.config; ctx.emit({ type: "ping", data: { a: 1 }, run: "p#1", entry: "e1", outcome: "done" }); } });
  h.startAll();
  assert.deepEqual(ctxConfig, { k: 1 });
  assert.deepEqual(sunk, [{ type: "demo.ping", data: { a: 1 }, outcome: "done", run: "p#1", entry: "e1", source: "demo" }]);
});

test("watch calls the plugin, unwatch stops it, re-watching replaces", () => {
  const { h } = host();
  const log: string[] = [];
  h.add({ name: "demo", watch: (x) => { log.push(`watch ${x.entry}`); return () => log.push(`stop ${x.entry}`); } });
  h.watch(w("demo.ping"));
  h.watch(w("demo.ping"));
  h.unwatch("p#1", "e1");
  h.unwatch("p#1", "e1");
  assert.deepEqual(log, ["watch e1", "stop e1", "watch e1", "stop e1"]);
});

test("a throwing watch is reported and retried with backoff", async () => {
  const { h } = host();
  let calls = 0;
  h.add({ name: "demo", watch: () => { if (++calls === 1) throw new Error("gh down"); } });
  h.watch(w("demo.ping"));
  assert.equal(h.status()[0].watches[0].error, "gh down");
  assert.equal(h.status()[0].lastError, "gh down");
  await sleep(40);
  assert.equal(calls, 2);
  assert.equal(h.status()[0].watches[0].error, null);
  assert.equal(h.status()[0].lastError, null, "the retry worked: the plugin's error goes too");
});

test("an unwatch cancels a pending retry", async () => {
  const { h } = host();
  let calls = 0;
  h.add({ name: "demo", watch: () => { calls++; throw new Error("x"); } });
  h.watch(w("demo.ping"));
  h.unwatch("p#1", "e1");
  await sleep(40);
  assert.equal(calls, 1);
});

test("an async watch: unwatch calls the stop function it resolved to", async () => {
  const { h } = host();
  const log: string[] = [];
  h.add({ name: "demo", async watch(x) { await sleep(1); log.push(`watch ${x.entry}`); return () => { log.push(`stop ${x.entry}`); }; } });
  h.watch(w("demo.ping"));
  await sleep(10);
  h.unwatch("p#1", "e1");
  assert.deepEqual(log, ["watch e1", "stop e1"]);
  assert.equal(h.status()[0].lastError, null);
});

test("an async watch dropped before it resolves is stopped as soon as it does", async () => {
  const { h } = host();
  const log: string[] = [];
  h.add({ name: "demo", async watch() { await sleep(5); log.push("armed"); return () => { log.push("stop"); }; } });
  h.watch(w("demo.ping"));
  h.unwatch("p#1", "e1");
  await sleep(20);
  assert.deepEqual(log, ["armed", "stop"]);
});

test("an async watch that rejects is reported on its watch and retried; a neighbour keeps working", async () => {
  const { h, sunk } = host();
  let calls = 0;
  h.add({ name: "flaky", async watch() { if (++calls === 1) throw new Error("flaky down"); } });
  h.add({ name: "demo", watch: (x, ctx) => { const t = setInterval(() => ctx.emit({ type: "ping", run: x.run, entry: x.entry }), 2); return () => clearInterval(t); } });
  h.watch(w("flaky.ping", "e1"));
  h.watch(w("demo.ping", "e2"));
  await sleep(1);
  const flaky = () => h.status().find((s) => s.name === "flaky")!;
  assert.equal(flaky().watches[0].error, "flaky down");
  assert.equal(flaky().lastError, "flaky down");
  await sleep(40);
  assert.equal(calls, 2, "retried with backoff");
  assert.equal(flaky().watches[0].error, null);
  assert.ok(sunk.some((e) => e.type === "demo.ping" && e.entry === "e2"), "the other plugin's watch kept emitting");
  h.stopAll();
});

test("a watch that returns something other than a stop function is refused with a reason", async () => {
  const { h } = host();
  h.add({ name: "demo", watch: (() => ({ stop() {} })) as unknown as Plugin["watch"] });
  h.watch(w("demo.ping"));
  assert.match(h.status()[0].watches[0].error!, /demo\.ping: watch returned an object, not a stop function/);
  h.unwatch("p#1", "e1");
});

test("a stop function that throws or rejects is logged, and the watch is still dropped", async () => {
  const logs: string[] = [];
  const { h } = host({ log: (m) => logs.push(m) });
  h.add({ name: "demo", watch: (x) => (x.entry === "e1" ? () => { throw new Error("sync stop"); } : async () => { throw new Error("async stop"); }) });
  h.watch(w("demo.ping", "e1"));
  h.watch(w("demo.ping", "e2"));
  h.unwatch("p#1", "e1");
  h.unwatch("p#1", "e2");
  await sleep(5);
  assert.deepEqual(h.status()[0].watches, []);
  assert.ok(logs.some((m) => m.includes("sync stop")), logs.join("\n"));
  assert.ok(logs.some((m) => m.includes("async stop")), logs.join("\n"));
});

test("flow.* and signal.* waits need no plugin", () => {
  const { h } = host();
  h.watch(w("signal.deploy"));
  h.watch(w("flow.run.done", "e2"));
  h.stopAll();
});

test("actions run, unknown ones are refused, failures are recorded", async () => {
  const { h } = host();
  h.add({ name: "demo", actions: { post: (args) => `posted ${args.m}`, boom: () => { throw new Error("nope"); } } });
  assert.equal(await h.runAction("demo.post", { m: "hi" }), "posted hi");
  await assert.rejects(h.runAction("demo.nothing", {}), /no action demo\.nothing/);
  await assert.rejects(h.runAction("demo.boom", {}), /nope/);
  assert.equal(h.status()[0].lastError, "nope");
});

test("a plugin's error goes once what failed works again or is no longer watched", async () => {
  const { h } = host();
  let ctx!: Parameters<NonNullable<Plugin["watch"]>>[1];
  let boom = true;
  h.add({
    name: "demo",
    watch: (_x, c) => { ctx = c; },
    title: () => { if (boom) throw new Error("no title"); return "T"; },
    actions: { post: () => { if (boom) throw new Error("no post"); } },
  });
  const st = () => h.status()[0];
  h.watch(w("demo.ping", "e1"));
  h.watch(w("demo.ping", "e2"));
  const before = Date.now();
  ctx.error(new Error("one down"), w("demo.ping", "e1"));
  ctx.error(new Error("two down"), w("demo.ping", "e2"));
  assert.equal(st().lastError, "two down");
  assert.ok(st().lastErrorAt! >= before && st().lastErrorAt! <= Date.now());
  ctx.error(null, w("demo.ping", "e2"));
  assert.equal(st().lastError, "one down", "another watch still fails");
  h.unwatch("p#1", "e1");
  assert.equal(st().lastError, null, "nobody waits on it any more");
  assert.equal(st().lastErrorAt, null);

  await h.titleOf({}, "/repo");
  assert.equal(st().lastError, "no title");
  await assert.rejects(h.runAction("demo.post", {}));
  assert.equal(st().lastError, "no post");
  boom = false;
  await h.runAction("demo.post", {});
  await h.titleOf({}, "/repo");
  assert.equal(st().lastError, null);

  h.fault("demo", new Error("chat down"));
  h.works("demo");
  assert.equal(st().lastError, null);
  ctx.error(new Error("poll down"));
  ctx.error(null);
  assert.equal(st().lastError, null);
});

test("a throwing start is recorded, not fatal", () => {
  const { h } = host();
  h.add({ name: "demo", start() { throw new Error("no token"); } });
  h.startAll();
  assert.equal(h.status()[0].lastError, "no token");
});

test("load reads .ts plugins; later directories win; bad files are reported", async () => {
  const a = mkdtempSync(join(tmpdir(), "flows-pa-"));
  const b = mkdtempSync(join(tmpdir(), "flows-pb-"));
  writeFileSync(join(a, "demo.ts"), `export default { name: "demo", events: ["one"] };\n`);
  writeFileSync(join(b, "demo.ts"), `export default { name: "demo", events: ["two"] };\n`);
  writeFileSync(join(b, "broken.ts"), `export default 42;\n`);
  writeFileSync(join(b, "reserved.ts"), `export default { name: "flow" };\n`);
  const { h } = host({ dirs: [a, b, join(a, "missing")] });
  await h.load();
  assert.ok(h.eventTypes().has("demo.two"));
  assert.ok(!h.eventTypes().has("demo.one"));
  const st = h.status();
  assert.match(st.find((p) => p.name === "broken")!.lastError!, /default export/);
  assert.match(st.find((p) => p.name === "reserved")!.lastError!, /reserved/);
});

test("plugin type is a structural contract", () => {
  const p: Plugin = { name: "x" };
  assert.equal(p.name, "x");
});

const sub = (type: string, withArgs = {}): Watch => ({ type, with: withArgs, cwd: "/repo", vars: {}, processes: ["p"] });

test("a run-less watch is a subscription keyed by type, cwd and with", () => {
  const { h } = host();
  const log: string[] = [];
  h.add({ name: "demo", watch: (x) => { log.push(`watch ${x.run ?? "sub"}`); return () => log.push("stop"); } });
  h.watch(sub("demo.ping", { b: 1, a: 2 }));
  const k = subscriptionKey(sub("demo.ping", { a: 2, b: 1 }));
  assert.deepEqual(h.subscriptionKeys(), [k]);
  assert.equal(h.subscription(k)?.type, "demo.ping");
  h.unsubscribe(k);
  assert.deepEqual(h.subscriptionKeys(), []);
  assert.deepEqual(log, ["watch sub", "stop"]);
});

test("a subscription's emit carries its key, so only its processes start; status shows who asked", () => {
  const { h, sunk } = host();
  h.add({ name: "demo", watch: (_x, ctx) => { ctx.emit({ type: "ping", data: { a: 1 } }); } });
  h.watch(sub("demo.ping"));
  assert.deepEqual(sunk, [{ type: "demo.ping", data: { a: 1 }, outcome: undefined, run: undefined, entry: undefined, source: "demo", subscription: subscriptionKey(sub("demo.ping")) }]);
  assert.deepEqual(h.status()[0].watches, [{ run: null, entry: null, type: "demo.ping", processes: ["p"], error: null }]);
});

test("a throwing subscription is reported and retried like a wait", async () => {
  const { h } = host();
  let calls = 0;
  h.add({ name: "demo", watch: () => { if (++calls === 1) throw new Error("needs with.repo"); } });
  h.watch(sub("demo.ping"));
  assert.equal(h.status()[0].watches[0].error, "needs with.repo");
  await sleep(40);
  assert.equal(calls, 2);
});

test("an error a running subscription reports later marks that subscription", async () => {
  const { h } = host();
  h.add({ name: "demo", watch: (x, ctx) => { setTimeout(() => ctx.error(new Error("poll failed"), x), 1); } });
  h.watch(sub("demo.ping"));
  await sleep(10);
  assert.equal(h.status()[0].watches[0].error, "poll failed");
});

test("ctx.error(null, w) clears a watch's error once it works again", () => {
  const { h } = host();
  let report = (_e: Error | null) => {};
  h.add({ name: "demo", watch: (x, ctx) => { report = (e) => ctx.error(e, x); } });
  h.watch(sub("demo.ping"));
  report(new Error("blip"));
  assert.equal(h.status()[0].watches[0].error, "blip");
  report(null);
  assert.equal(h.status()[0].watches[0].error, null);
});

test("the chat adapter is the plugin with chat whose section is in plugins.yaml; two are an error", async () => {
  const chat = { open: () => "a", post: () => {}, close: () => {} };
  const got: unknown[] = [];
  const none = host({ config: {} });
  none.h.add({ name: "tg", chat });
  assert.equal(none.h.chat(), null);

  const one = host({ config: { tg: { token: "t" } }, onMessage: (adapter, m) => got.push([adapter, m]) });
  one.h.add({ name: "tg", chat, start(ctx) { ctx.message({ address: "a", text: "hi", from: "me" }); } });
  one.h.add({ name: "mm", chat });
  const c = one.h.chat();
  assert.ok(c && "chat" in c && c.name === "tg");
  one.h.startAll();
  assert.deepEqual(got, [["tg", { address: "a", text: "hi", from: "me" }]]);

  const dir = mkdtempSync(join(tmpdir(), "flows-plugins-"));
  for (const n of ["tg", "mm"]) writeFileSync(join(dir, `${n}.ts`), `export default { name: "${n}", chat: { open() { return ""; }, post() {}, close() {} } };`);
  const two = host({ dirs: [dir], config: { tg: {}, mm: {} } });
  await two.h.load();
  assert.deepEqual(two.h.chat(), { error: "two chat adapters are set up (mm, tg): keep one section in plugins.yaml" });
  assert.equal(two.h.loadErrors.chat, "two chat adapters are set up (mm, tg): keep one section in plugins.yaml");
});

test("the login is the plugin with login whose section is in plugins.yaml; two are an error", async () => {
  const login = { page: () => "<b>button</b>", verify: () => ({ user: "5", name: "Ann" }) };
  const { h } = host({ config: { tg: {} } });
  h.add({ name: "tg", login });
  h.add({ name: "gh", login });
  const l = h.login();
  assert.ok(l && "login" in l && l.name === "tg");
  const dir = mkdtempSync(join(tmpdir(), "flows-plugins-"));
  for (const n of ["tg", "gh"]) writeFileSync(join(dir, `${n}.ts`), `export default { name: "${n}", login: { page() { return ""; }, verify() { return { error: "no" }; } } };`);
  const two = host({ dirs: [dir], config: { tg: {}, gh: {} } });
  await two.h.load();
  assert.deepEqual(two.h.login(), { error: "two logins are set up (gh, tg): keep one section in plugins.yaml" });
  assert.equal(two.h.loadErrors.login, "two logins are set up (gh, tg): keep one section in plugins.yaml");
});

test("a failed wait is retried with what refresh gives: the run's vars as they are now", async () => {
  let pr = "";
  const { h } = host({ refresh: (x) => ({ ...x, vars: { pr } }) });
  const seen: string[] = [];
  h.add({ name: "demo", watch: (x) => { seen.push(x.vars.pr ?? ""); if (!x.vars.pr) throw new Error("demo.ping needs a PR"); } });
  h.watch(w("demo.ping"));
  assert.equal(h.status()[0].watches[0].error, "demo.ping needs a PR");
  pr = "42";
  await sleep(40);
  assert.deepEqual(seen, ["", "42"]);
  assert.equal(h.status()[0].watches[0].error, null);
});

test("a retry whose refresh says the wait is gone is dropped, not re-armed", async () => {
  const { h } = host({ refresh: () => null });
  let calls = 0;
  h.add({ name: "demo", watch: () => { calls++; throw new Error("x"); } });
  h.watch(w("demo.ping"));
  await sleep(40);
  assert.equal(calls, 1);
  assert.deepEqual(h.status()[0].watches, []);
});

test("refresh is not asked for an unwatched or replaced wait, nor for a subscription", async () => {
  const asked: string[] = [];
  const { h } = host({ refresh: (x) => { asked.push(x.entry ?? "sub"); return x; } });
  let calls = 0;
  h.add({ name: "demo", watch: (x) => { calls++; if (x.with.fail) throw new Error("x"); } });
  h.watch({ ...w("demo.ping"), with: { fail: true } });
  h.unwatch("p#1", "e1"); // dropped while its retry waits
  h.watch({ ...w("demo.ping", "e2"), with: { fail: true } });
  h.watch(w("demo.ping", "e2")); // replaced by one that works
  h.watch({ ...sub("demo.ping"), with: { fail: true } });
  await sleep(40);
  assert.deepEqual(asked, []);
  assert.ok(calls >= 4); // the subscription is retried as it was
  h.stopAll();
});

test("away_after of the active messenger: a duration of a minute or more; absent or 0 is off, anything else off with an error", async () => {
  const away = async (value?: unknown) => {
    const h = new PluginHost({ dirs: [], config: { m: value === undefined ? {} : { away_after: value } }, sink: () => {}, log: () => {} });
    h.add({ name: "m", chat: { open: () => "a", post: () => {}, close: () => {} } } as never);
    await h.load();
    const a = h.chat();
    assert.ok(a && !("error" in a));
    return [a.awayMs, h.status()[0].lastError];
  };
  assert.deepEqual(await away(), [0, null]);
  assert.deepEqual(await away(0), [0, null]);
  assert.deepEqual(await away("1m"), [60_000, null]);
  assert.deepEqual(await away("5m"), [300_000, null]);
  for (const bad of ["30s", "soon", -1, true]) {
    const [ms, error] = await away(bad);
    assert.equal(ms, 0);
    assert.match(String(error), /away_after/);
  }
});
