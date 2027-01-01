import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "./http-helpers.ts";
import { settle, STEP_FILES } from "./daemon-helpers.ts";
import { parseProcess } from "../src/defs.ts";

const ROUTER = "description: d\ncwd: /tmp\ninbox: true\nroles: {router: {spawn: claude}}\nsteps: [{step: b, role: router}]\n";
const WORK = "description: d\ncwd: /tmp\ntalk: dev\nroles: {dev: {spawn: claude}, peer: {spawn: claude}}\nsteps: [{step: b, role: dev}, {step: c, role: peer}]\n";
const FILES = { ...STEP_FILES, "processes/router.yaml": ROUTER, "processes/work.yaml": WORK };
type S = Awaited<ReturnType<typeof serve>>;
const typed = (s: S) => s.agterm.calls.filter((c) => c.startsWith("type ")).join("\n");
const later = async (s: S) => { s.clock.t += 60_000; await settle(s.f); };
/** the router's turn ends, so what waits for it is typed */
const idle = async (s: S, session: string) => {
  await s.f.submit({ type: "agterm.status", data: { session, status: "active" }, source: "agterm" });
  await s.f.submit({ type: "agterm.status", data: { session, status: "completed" }, source: "agterm" });
  await later(s);
};
const write = async (s: S, text: string) => { const r = await s.call("POST", "/api/inbox", { text }); assert.equal(r.status, 200, JSON.stringify(r.body)); await later(s); return r.body.id as number; };
const messages = async (s: S) => (await s.call("GET", "/api/inbox")).body.messages;

test("the first message starts the router and the next ones go to the same one, word for word", async () => {
  const s = await serve(FILES);
  assert.deepEqual((await s.call("GET", "/api/inbox")).body, { on: true, messages: [] });
  assert.equal((await s.call("POST", "/api/inbox", { text: "  " })).status, 400);
  const text = "fix 'this' \"now\"\n  $(and that)";
  assert.equal(await write(s, text), 1);
  await idle(s, "S1");
  await write(s, "second");
  await idle(s, "S1");
  assert.equal(s.agterm.calls.filter((c) => c.startsWith("spawn ")).length, 1);
  assert.ok(typed(s).includes(`▶ flow: message 1 from the person:\n${text}`), typed(s));
  assert.ok(typed(s).includes("▶ flow: message 2 from the person:\nsecond"));
  assert.deepEqual((await messages(s)).map((m: any) => [m.id, m.text, m.state]), [[2, "second", "new"], [1, text, "new"]]);
  assert.equal((await s.call("GET", "/api/runs")).body[0].inbox, true);
  await s.close();
});

test("route --start hands the words to a new run as they are, the note apart, and parks the router", async () => {
  const s = await serve(FILES);
  await write(s, "a 'b'\nc");
  await write(s, "yes, that one");
  const r = await s.call("POST", "/api/route", { session: "S1", ids: [1, 2], start: "work", vars: { title: "T" }, note: "see work#0" });
  assert.deepEqual([r.status, r.body.run], [200, "work#1"], JSON.stringify(r.body));
  const run = s.f.store.getRun("work#1")!;
  assert.deepEqual([run.vars.ask, run.vars.note, run.vars.title], ["a 'b'\nc\n\nyes, that one", "see work#0", "T"]);
  assert.deepEqual((await messages(s)).map((m: any) => [m.state, m.run]), [["started", "work#1"], ["started", "work#1"]]);
  assert.ok(s.f.store.getRun("router#1")!.entries.b.wait, "no reminder about the open step");
  const twice = await s.call("POST", "/api/route", { session: "S1", ids: [1], start: "work" });
  assert.equal(twice.status, 409);
  assert.match(twice.body.error, /message 1 already went to work#1/);
  await s.close();
});

test("route --to types into the run's talk role with the router's note marked; --offer waits for the person; --reply answers", async () => {
  const s = await serve(FILES);
  await s.call("POST", "/api/runs", { process: "work" }); // S1 is dev
  await later(s);
  await s.f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" }); // now peer's step
  await later(s);
  await idle(s, "S1");
  for (const x of ["make it red", "push it", "what is running?"]) await write(s, x);
  const router = s.f.store.getRun("router#1")!.roles.router;
  const route = (b: object) => s.call("POST", "/api/route", { session: router, ...b });
  assert.equal((await route({ ids: [1], to: "work#1", note: "the button" })).status, 200);
  assert.equal((await route({ ids: [2], offer: "work#1" })).status, 200);
  assert.equal((await route({ ids: [3], reply: "One task." })).status, 200);
  await idle(s, "S1");
  assert.match(typed(s), /type S1 The person wrote in flows \(work#1\):\nmake it red\n↳ [^\n]*\n↳ The router's note, not the person's words: the button/);
  assert.ok(!typed(s).includes("(work#1):\npush it"));
  assert.deepEqual((await messages(s)).map((m: any) => [m.state, m.run, m.answer]), [["answered", null, "One task."], ["offered", "work#1", null], ["passed", "work#1", null]]);
  assert.equal((await s.call("POST", "/api/inbox/2/send")).status, 200);
  await idle(s, "S1");
  assert.ok(typed(s).includes("(work#1):\npush it"), typed(s));
  assert.equal((await s.call("POST", "/api/inbox/2/send")).status, 409, "sent once");
  await s.close();
});

test("only the router routes, one way at a time, and a refusal says why and leaves the message as it was", async () => {
  const s = await serve(FILES);
  await s.call("POST", "/api/runs", { process: "work" });
  await later(s);
  await write(s, "x");
  const router = s.f.store.getRun("router#1")!.roles.router;
  const no = async (b: object, why: RegExp) => { const r = await s.call("POST", "/api/route", b); assert.ok(r.status >= 400, JSON.stringify(r.body)); assert.match(r.body.error, why); };
  await no({ session: "S1", ids: [1], reply: "y" }, /only the router/);
  await no({ ids: [1], reply: "y" }, /only the router/);
  await no({ session: router, ids: [1] }, /one of/);
  await no({ session: router, ids: [1], reply: "y", to: "work#1" }, /one of/);
  await no({ session: router, ids: [], reply: "y" }, /which message/);
  await no({ session: router, ids: [9], reply: "y" }, /no message 9/);
  await no({ session: router, ids: [1], start: "nope" }, /no valid process nope/);
  await no({ session: router, ids: [1], start: "router" }, /takes the messages/);
  await no({ session: router, ids: [1], start: "work", vars: { ask: "mine" } }, /ask/);
  await no({ session: router, ids: [1], to: "work#9" }, /no run work#9/);
  await s.call("POST", "/api/runs/work%231/stop");
  await no({ session: router, ids: [1], to: "work#1" }, /has ended/);
  await no({ session: router, ids: [1], offer: "work#1" }, /has ended/);
  assert.equal((await messages(s))[0].state, "new");
  await s.close();
});

test("a router whose terminal was closed comes back with its conversation for the next message", async () => {
  const s = await serve(FILES);
  await write(s, "one");
  const projects = join(s.home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp", timestamp: new Date().toISOString(),
    message: { content: "▶ flow: step b · router#1 it.1 — run `flow show` for the instructions" } }) + "\n");
  await s.agterm.close("S1");
  await s.f.submit({ type: "agterm.closed", data: { session: "S1" }, source: "agterm" });
  assert.equal(s.f.store.getRun("router#1")!.status, "needs-human");
  await write(s, "two");
  assert.ok(s.agterm.calls.some((c) => c.startsWith("spawn S2") && c.includes("--resume 'c1'")), s.agterm.calls.join("\n"));
  await idle(s, "S2");
  assert.ok(typed(s).includes("message 2 from the person:\ntwo"), typed(s));
  assert.equal((await s.call("GET", "/api/runs")).body.filter((r: any) => r.process === "router").length, 1);
  await s.close();
});

test("without a router the field is off; while flows is off a message is refused", async () => {
  const none = await serve({ ...STEP_FILES, "processes/work.yaml": WORK });
  assert.deepEqual((await none.call("GET", "/api/inbox")).body, { on: false, messages: [] });
  assert.match((await none.call("POST", "/api/inbox", { text: "x" })).body.error, /inbox: true/);
  await none.close();
  const s = await serve(FILES);
  await s.call("POST", "/api/switch", { on: false });
  assert.match((await s.call("POST", "/api/inbox", { text: "x" })).body.error, /flows is off/);
  assert.deepEqual(await messages(s), []);
  await s.close();
});

test("inbox: true wants one endless agent step, talk: a declared role", () => {
  const ctx = { steps: { b: { id: "b", summary: "s", body: "x", skills: [], source: "" } }, eventTypes: new Set<string>(), actionNames: new Set<string>() };
  const p = (extra: string, steps = "[{step: b, role: a}]") => parseProcess("p", `description: d\ncwd: /tmp\nroles: {a: {spawn: claude}}\nsteps: ${steps}\n${extra}`, ctx);
  assert.equal(p("inbox: true").inbox, true);
  assert.equal(p("talk: a").talk, "a");
  assert.throws(() => p("inbox: true", "[{step: b, role: a}, {id: c, step: b, role: a}]"), /exactly one step/);
  assert.throws(() => p("inbox: true\nrepeat: true"), /exactly one step/);
  assert.throws(() => p("inbox: true", "[{step: b, role: human}]"), /exactly one step/);
  assert.throws(() => p("talk: z"), /talk must name one of/);
});

test("a dropped image's path reaches the agent through the router, for new work and for a run under way", async () => {
  const s = await serve(FILES);
  const png = Buffer.from("89504e470d0a1a0a0102030405", "hex");
  const text = async (words: string) => {
    const r = await s.call("POST", "/api/drops", { name: "Screen shot.png", data: png.toString("base64") });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return `${words}\n${r.body.path}`;
  };
  const bytes = (said: string) => readFileSync(said.split("\n").find((l) => l.startsWith(s.dropDir))!);
  const first = await text("the button is off");
  await write(s, first);
  const router = s.f.store.getRun("router#1")!.roles.router!;
  assert.equal((await s.call("POST", "/api/route", { session: router, ids: [1], start: "work" })).status, 200);
  const run = s.f.store.getRun("work#1")!;
  assert.equal(run.vars.ask, first);
  assert.deepEqual(bytes(run.vars.ask), png);
  const second = await text("and here");
  await write(s, second);
  assert.equal((await s.call("POST", "/api/route", { session: router, ids: [2], to: "work#1" })).status, 200);
  await later(s);
  const dev = s.f.store.getRun("work#1")!.roles.dev!;
  await idle(s, dev);
  const line = s.agterm.calls.find((c) => c.startsWith(`type ${dev} The person wrote in flows`)) ?? "";
  assert.ok(line.includes(`(work#1):\n${second}\n`), typed(s));
  assert.deepEqual(bytes(line), png);
  await s.close();
});
