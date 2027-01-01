import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "./http-helpers.ts";
import { settle, STEP_FILES } from "./daemon-helpers.ts";
import { parseProcess } from "../src/defs.ts";

const ROUTER = "description: d\ncwd: /tmp\ninbox: true\nroles: {router: {spawn: claude}}\nsteps: [{step: b, role: router}]\n";
/** shaped as the sample task: a remark enters at a detour, and a small one reaches the work (c) through on_fail */
const WORK = `description: d
cwd: /tmp
remark: take
roles: {dev: {spawn: claude}}
steps:
  - {id: take, sh: 'true', detour: true, after: {goto: b}}
  - {step: b, role: dev}
  - {id: full, sh: 'false', on_fail: {goto: c}}
  - {step: c, role: dev}
`;
const PLAIN = "description: d\ncwd: /tmp\nroles: {dev: {spawn: claude}}\nsteps: [{step: b, role: dev}]\n";
const FILES = { ...STEP_FILES, "processes/router.yaml": ROUTER, "processes/work.yaml": WORK, "processes/plain.yaml": PLAIN };
type S = Awaited<ReturnType<typeof serve>>;
const later = async (s: S) => { s.clock.t += 60_000; await settle(s.f); };
const until = async (s: S, what: string, ok: () => boolean) => {
  for (let i = 0; i < 200; i++) { await settle(s.f); if (ok()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail(`never: ${what}`);
};
const run = (s: S, id: string) => s.f.store.getRun(id)!;
const report = async (s: S, id: string, entry: string) => {
  await until(s, `${id} at ${entry}`, () => run(s, id).current === entry && Boolean(run(s, id).roles.dev));
  const r = await s.f.submit({ type: "entry.report", run: id, data: { run: id, entry, outcome: "done", by: "human" }, source: "ui" });
  assert.equal(r.error, undefined);
  await later(s);
};
/** the run's work is done and its terminal closed; its conversation stays on disk */
const end = async (s: S, id: string) => {
  const session = run(s, id).roles.dev!;
  await report(s, id, "b");
  if (run(s, id).status !== "done") await report(s, id, "c");
  assert.equal(run(s, id).status, "done");
  await s.agterm.close(session);
  await s.f.submit({ type: "agterm.closed", data: { session }, source: "agterm" });
  const projects = join(s.home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp", timestamp: new Date().toISOString(),
    message: { content: `▶ flow: step b · ${id} it.1 — run \`flow show\` for the instructions` } }) + "\n");
};
const begin = async (s: S, process: string) => {
  await s.call("POST", "/api/runs", { process });
  await until(s, "an agent", () => Boolean(run(s, `${process}#1`).roles.dev));
};
const say = async (s: S, text: string) => {
  const r = await s.call("POST", "/api/inbox", { text });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await until(s, "the router", () => Boolean(s.f.store.getRun("router#1")?.roles.router));
  return r.body.id as number;
};
const route = (s: S, b: object) => s.call("POST", "/api/route", { session: run(s, "router#1").roles.router, ...b });

test("remark: names one of the process's entries", () => {
  const ctx = { steps: { b: { id: "b", summary: "s", body: "x", skills: [], source: "" } }, eventTypes: new Set<string>(), actionNames: new Set<string>() };
  const p = (extra: string) => parseProcess("p", `description: d\ncwd: /tmp\nroles: {a: {spawn: claude}}\nsteps: [{step: b, role: a}]\n${extra}`, ctx);
  assert.equal(p("remark: b").remark, "b");
  assert.equal(p("").remark, undefined);
  assert.throws(() => p("remark: nope"), /remark must name one of the process's entries/);
  assert.throws(() => p("remark: [b]"), /remark must name one of the process's entries/);
});

test("route --to on an ended run brings it back with its conversation and the words as they are", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  await end(s, "work#1");
  const text = "make 'it' \"red\"\n  $(and that)";
  const id = await say(s, text);
  s.agterm.calls.length = 0;
  const r = await route(s, { ids: [id], to: "work#1", note: "the button" });
  assert.deepEqual([r.status, r.body.run], [200, "work#1"], JSON.stringify(r.body));
  await until(s, "the agent is back", () => run(s, "work#1").current === "b" && Boolean(run(s, "work#1").roles.dev));
  const back = run(s, "work#1");
  assert.deepEqual([back.status, back.vars.remark, back.vars.note, back.vars.remarks], ["running", text, "the button", "1"]);
  const spawned = s.agterm.calls.filter((c) => c.startsWith("spawn "));
  assert.equal(spawned.length, 1);
  assert.ok(spawned[0].includes("claude --resume 'c1' '▶ flow: step b · work#1 it.1"), spawned[0]);
  assert.equal(s.f.store.listRuns().filter((x) => x.process === "work").length, 1, "no new run");
  const [m] = (await s.call("GET", "/api/inbox")).body.messages;
  assert.deepEqual([m.state, m.run, m.note], ["passed", "work#1", "the button"]);
  const twice = await route(s, { ids: [id], to: "work#1" });
  assert.equal(twice.status, 409);
  assert.match(twice.body.error, /already went to work#1/);
  await s.close();
});

test("a small task and three more small remarks each reach the work", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  await end(s, "work#1");
  for (const n of ["1", "2", "3", "4"]) {
    const id = await say(s, "again");
    assert.equal((await route(s, { ids: [id], to: "work#1" })).status, 200);
    await until(s, `remark ${n} taken`, () => run(s, "work#1").current === "b" && Boolean(run(s, "work#1").roles.dev));
    assert.deepEqual([run(s, "work#1").vars.remarks, run(s, "work#1").vars.note], [n, ""]);
    await end(s, "work#1");
  }
  await s.close();
});

test("without remark: a message for an ended run is refused as before, and so is an offer with it", async () => {
  const s = await serve(FILES);
  for (const p of ["plain", "work"]) { await begin(s, p); await end(s, `${p}#1`); }
  const id = await say(s, "x");
  for (const b of [{ to: "plain#1" }, { offer: "plain#1" }, { offer: "work#1" }]) {
    const r = await route(s, { ids: [id], ...b });
    assert.equal(r.status, 409, JSON.stringify(b));
    assert.match(r.body.error, /has ended: start a new run/);
  }
  assert.equal((await s.call("GET", "/api/inbox")).body.messages[0].state, "new");
  await s.close();
});
