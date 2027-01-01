import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "./http-helpers.ts";
import { settle, startFlowd, STEP_FILES } from "./daemon-helpers.ts";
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
const report = async (s: S, id: string, entry: string, note?: string) => {
  await until(s, `${id} at ${entry}`, () => run(s, id).current === entry && Boolean(run(s, id).roles.dev));
  const r = await s.f.submit({ type: "entry.report", run: id, data: { run: id, entry, outcome: "done", by: "human", note }, source: "ui" });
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

// the Now page's own way: the person accepts a finished task or sends it back, without the router
const finished = async (s: S, id: string) => (await s.call("GET", `/api/runs/${encodeURIComponent(id)}`)).body.finished;
const accept = (s: S, id: string, body: object) => s.call("POST", `/api/runs/${encodeURIComponent(id)}/accept`, body);
const remark = (s: S, id: string, body: object) => s.call("POST", `/api/runs/${encodeURIComponent(id)}/remark`, body);
const back = (s: S) => until(s, "the agent is back", () => run(s, "work#1").current === "b" && Boolean(run(s, "work#1").roles.dev));

test("a remark from the page reaches the agent word for word, in its own conversation", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  await end(s, "work#1");
  const text = "  make 'it' \"red\"\n\n  $(and that)\n";
  s.agterm.calls.length = 0;
  const r = await remark(s, "work#1", { text, ending: (await finished(s, "work#1")).ending });
  assert.deepEqual([r.status, r.body], [200, { run: "work#1" }]);
  await back(s);
  const { vars, status } = run(s, "work#1");
  assert.deepEqual([status, vars.remark, vars.note, vars.remarks], ["running", text, "", "1"]);
  assert.ok(s.agterm.calls.some((c) => c.startsWith("spawn ") && c.includes("claude --resume 'c1'")), s.agterm.calls.join("\n"));
  assert.equal(await finished(s, "work#1"), null);
  await s.close();
});

test("a remark when the conversation is gone from disk: a fresh agent takes it", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  await end(s, "work#1");
  rmSync(join(s.home, "claude", "projects"), { recursive: true });
  s.agterm.calls.length = 0;
  assert.equal((await remark(s, "work#1", { text: "again", ending: (await finished(s, "work#1")).ending })).status, 200);
  await back(s);
  const spawned = s.agterm.calls.filter((c) => c.startsWith("spawn "));
  assert.equal(spawned.length, 1);
  assert.ok(!spawned[0].includes("--resume"), spawned[0]);
  assert.equal(run(s, "work#1").vars.remark, "again");
  await s.close();
});

test("the conversation flowd knows of is taken without reading the others, unless it is not the last one", async () => {
  const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
  const now = Date.now();
  /** what each file holds: the step of its one line, and when that was written */
  const resumed = async (files: Record<string, [string, number]>, known: string | null) => {
    const s = await serve(FILES);
    await begin(s, "work");
    const session = run(s, "work#1").roles.dev!;
    await end(s, "work#1"); // its last step was c; its terminal is closed, so the run has let the session go
    const projects = join(s.home, "claude", "projects", "-tmp");
    rmSync(join(projects, "c1.jsonl"));
    for (const [id, [entry, at]] of Object.entries(files)) writeFileSync(join(projects, `${id}.jsonl`), JSON.stringify({ type: "user", sessionId: id, cwd: "/tmp",
      timestamp: new Date(at).toISOString(), message: { content: `▶ flow: step ${entry} · work#1 it.1 — run` } }) + "\n");
    if (known) s.f.store.setTranscript(session, known);
    s.agterm.calls.length = 0;
    assert.equal((await remark(s, "work#1", { text: "again", ending: (await finished(s, "work#1")).ending })).status, 200);
    await back(s);
    const spawned = s.agterm.calls.find((c) => c.startsWith("spawn "))!;
    await s.close();
    return /--resume '([^']+)'/.exec(spawned)?.[1];
  };
  // B is newer by the clock: only a search through all would have come to it
  assert.equal(await resumed({ [A]: ["c", now], [B]: ["c", now + 60_000] }, A), A);
  assert.equal(await resumed({ [A]: ["b", now], [B]: ["c", now + 60_000] }, A), B, "the next step went to another conversation that never told its name");
  assert.equal(await resumed({ [A]: ["c", 1_000], [B]: ["c", now] }, A), B, "the same step, given again");
  assert.equal(await resumed({ [B]: ["c", now] }, A), B, "its file is gone");
  assert.equal(await resumed({ [B]: ["c", now] }, null), B);
});

test("an accepted task waits again after a remark and a new ending; a page with the old one is refused", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  await end(s, "work#1");
  const first = await finished(s, "work#1");
  assert.equal(first.accepted, false);
  assert.equal((await accept(s, "work#1", { on: true, ending: first.ending })).status, 200);
  assert.equal((await finished(s, "work#1")).accepted, true);
  assert.equal((await accept(s, "work#1", { on: false, ending: first.ending })).status, 200);
  assert.equal((await finished(s, "work#1")).accepted, false);
  await accept(s, "work#1", { on: true, ending: first.ending });
  assert.equal((await remark(s, "work#1", { text: "one", ending: first.ending })).status, 200);
  await back(s);
  for (const r of [await accept(s, "work#1", { on: true, ending: first.ending }), await remark(s, "work#1", { text: "x", ending: first.ending })]) {
    assert.deepEqual([r.status, r.body.code], [409, "moved"], "back at work");
  }
  s.clock.t = first.at - 60_000; // so that it ends in the very same ms
  await end(s, "work#1");
  const second = await finished(s, "work#1");
  assert.deepEqual([second.at, second.accepted], [first.at, false]);
  assert.notEqual(second.ending, first.ending);
  for (const r of [await accept(s, "work#1", { on: true, ending: first.ending }), await remark(s, "work#1", { text: "x", ending: first.ending })]) {
    assert.deepEqual([r.status, r.body.code], [409, "moved"], "ended again");
  }
  assert.equal(run(s, "work#1").status, "done");
  assert.equal((await remark(s, "work#1", { text: "two", ending: second.ending })).status, 200);
  await back(s);
  assert.deepEqual([run(s, "work#1").vars.remark, run(s, "work#1").vars.remarks], ["two", "2"]);
  await s.close();
});

test("a run sent back keeps the person's words until its first agent has begun, through the commands before it", async () => {
  const s = await serve({ ...FILES, "processes/work.yaml": WORK.replace("sh: 'true'", "sh: 'sleep 0.3'") });
  const returned = async () => (await s.call("GET", "/api/runs/work%231")).body.returned;
  await begin(s, "work");
  assert.equal(await returned(), null);
  await end(s, "work#1");
  await remark(s, "work#1", { text: "one\ntwo", ending: (await finished(s, "work#1")).ending });
  assert.deepEqual([run(s, "work#1").current, await returned()], ["take", { text: "one\ntwo" }], "its command still runs");
  await back(s);
  await until(s, "the line is out", () => run(s, "work#1").entries.b.deliveredAt !== undefined);
  assert.deepEqual(await returned(), { text: "one\ntwo" }, "the agent wakes");
  await s.close(); // a restart in between
  const again = await startFlowd(s.home, { agterm: s.agterm });
  assert.deepEqual(again.f.runSummary(again.f.store.getRun("work#1")!).returned, { text: "one\ntwo" });
  await again.f.close();
});

test("the words go with the first agent's turn or its step's end, and do not come back", async () => {
  for (const how of ["turn", "report", "skip"]) {
    const s = await serve(FILES);
    const returned = async () => (await s.call("GET", "/api/runs/work%231")).body.returned;
    const turn = (status: string) => s.f.submit({ type: "agterm.status", data: { session: run(s, "work#1").roles.dev, status }, source: "agterm" });
    await begin(s, "work");
    await end(s, "work#1");
    await remark(s, "work#1", { text: "again", ending: (await finished(s, "work#1")).ending });
    await back(s);
    await until(s, "the line is out", () => run(s, "work#1").entries.b.deliveredAt !== undefined);
    assert.deepEqual(await returned(), { text: "again" }, how);
    if (how === "turn") {
      await turn("active");
      assert.equal(await returned(), null);
      await turn("completed"); // without a report: a reminder is typed, and the agent is waited for anew
      for (let i = 0; i < 4; i++) { await later(s); await s.f.tickNow(); }
      assert.ok(run(s, "work#1").entries.b.reminded > 0);
      assert.equal(await returned(), null);
    }
    if (how === "skip") assert.equal((await s.call("POST", "/api/runs/work%231/entries/b/skip", { note: "no" })).status, 200);
    else await report(s, "work#1", "b");
    await until(s, "the next agent step", () => run(s, "work#1").current === "c");
    assert.equal(await returned(), null, `${how}: not on the second step`);
    assert.equal(run(s, "work#1").vars.remark, "again");
    await s.close();
  }
});

test("a run sent back that has to wait for a hold or an event keeps the words until its agent begins", async () => {
  const gate = WORK.replace("after: {goto: b}}", "after: {goto: gate}}\n  - {id: gate, wait_for: signal.go, detour: true, after: {goto: desk}}\n  - {id: desk, step: b, role: dev, hold: desk, detour: true, after: {goto: c}}");
  const s = await serve({ ...FILES, "processes/work.yaml": gate, "processes/plain.yaml": PLAIN.replace("role: dev}", "role: dev, hold: desk}") });
  const sum = async () => (await s.call("GET", "/api/runs/work%231")).body;
  await begin(s, "work");
  await end(s, "work#1");
  await begin(s, "plain");
  await remark(s, "work#1", { text: "again", ending: (await finished(s, "work#1")).ending });
  await until(s, "at the gate", () => run(s, "work#1").current === "gate");
  let now = await sum();
  assert.deepEqual([now.waitingOn, now.returned], ["signal.go", { text: "again" }]);
  await s.f.submit({ type: "signal.go", data: {}, source: "cli" });
  await until(s, "at the desk", () => run(s, "work#1").current === "desk");
  now = await sum();
  assert.deepEqual([now.heldBy, now.returned], [{ hold: "desk", run: "plain#1" }, { text: "again" }]);
  await report(s, "plain#1", "b");
  await until(s, "the line is out", () => run(s, "work#1").entries.desk.deliveredAt !== undefined);
  assert.deepEqual((await sum()).returned, { text: "again" });
  await s.f.submit({ type: "agterm.status", data: { session: run(s, "work#1").roles.dev, status: "active" }, source: "agterm" });
  assert.equal((await sum()).returned, null);
  await s.close();
});

test("a remark sent twice at once brings the task back once", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  await end(s, "work#1");
  const { ending } = await finished(s, "work#1");
  const sent = await Promise.all([remark(s, "work#1", { text: "again", ending }), remark(s, "work#1", { text: "again", ending })]);
  assert.deepEqual(sent.map((r) => r.status).sort(), [200, 409]);
  await back(s);
  assert.equal(run(s, "work#1").vars.remarks, "1");
  await s.close();
});

test("with flows off a task can be accepted, not sent back", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  await end(s, "work#1");
  const { ending } = await finished(s, "work#1");
  await s.call("POST", "/api/switch", { on: false });
  const r = await remark(s, "work#1", { text: "again", ending });
  assert.deepEqual([r.status, r.body.code], [409, "off"]);
  assert.equal((await accept(s, "work#1", { on: true, ending })).status, 200);
  assert.equal(run(s, "work#1").status, "done");
  await s.close();
});

test("accepting and remarks are refused where they mean nothing", async () => {
  const s = await serve(FILES);
  for (const p of ["plain", "work"]) { await begin(s, p); await end(s, `${p}#1`); }
  assert.equal(await finished(s, "plain#1"), null, "its process takes no remarks");
  const { ending } = await finished(s, "work#1");
  for (const id of ["plain#1", "nope#1"]) {
    assert.equal((await accept(s, id, { on: true, ending })).status, 409, id);
    assert.equal((await remark(s, id, { text: "x", ending })).status, 409, id);
  }
  for (const body of [{ text: " \n", ending }, { ending }, { text: "x" }, { text: "x", ending: String(ending) }]) {
    assert.equal((await remark(s, "work#1", body)).status, 400, JSON.stringify(body));
  }
  for (const body of [{ ending }, { on: "yes", ending }, { on: true }]) assert.equal((await accept(s, "work#1", body)).status, 400, JSON.stringify(body));
  await s.call("POST", "/api/runs", { process: "work" });
  await until(s, "the second", () => Boolean(s.f.store.getRun("work#2")?.roles.dev));
  await s.call("POST", "/api/runs/work%232/stop", {});
  await until(s, "stopped", () => run(s, "work#2").status === "stopped");
  assert.equal(await finished(s, "work#2"), null);
  await s.close();
});

test("the whole list keeps an unaccepted task past its limit, once, with the last agent's report", async () => {
  const s = await serve(FILES);
  await begin(s, "work");
  const session = run(s, "work#1").roles.dev!;
  await report(s, "work#1", "b", "the plan");
  await report(s, "work#1", "c", "Done:\n  it is red");
  assert.ok(session);
  const all = async () => (await s.call("GET", "/api/runs?all=1")).body.filter((r: { id: string }) => r.id === "work#1");
  assert.equal((await all()).length, 1);
  assert.equal((await all())[0].finished.report, "Done:\n  it is red");
  const state = run(s, "work#1");
  for (let n = 1; n <= 200; n++) s.f.store.createRun({ ...state, id: `plain#${n}`, process: "plain" }, n, s.clock.t + n);
  assert.ok(!s.f.store.listRuns().some((r) => r.id === "work#1"));
  const [kept, ...rest] = await all();
  assert.equal(rest.length, 0);
  await accept(s, "work#1", { on: true, ending: kept.finished.ending });
  assert.equal((await all()).length, 0, "accepted: it ages out like any other");
  // the page that accepted it goes on from the run itself
  const own = await finished(s, "work#1");
  assert.deepEqual([own.accepted, own.report], [true, "Done:\n  it is red"]);
  await accept(s, "work#1", { on: false, ending: own.ending });
  assert.equal((await all()).length, 1, "the mark taken off: it waits again");
  await s.close();
});
