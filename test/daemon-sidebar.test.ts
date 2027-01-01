import { test } from "node:test";
import assert from "node:assert/strict";
import { serve } from "./http-helpers.ts";
import { FakeAgterm, STEP_FILES, settle, startFlowd } from "./daemon-helpers.ts";

const ROUTER = "description: d\ncwd: /tmp\ninbox: true\nroles: {router: {spawn: claude, name: Router}}\nsteps: [{step: b, role: router}]\n";
const one = (extra = "") => `description: d\ncwd: /tmp\n${extra}roles: {dev: {spawn: claude}}\nsteps: [{step: b, role: dev}]\n`;
const FILES = { ...STEP_FILES, "processes/router.yaml": ROUTER, "processes/task.yaml": one("max_runs: 5\nremark: b\n"), "processes/plain.yaml": one(),
  "processes/outer.yaml": "description: d\ncwd: /tmp\nroles: {dev: {spawn: claude}}\nsteps: [{step: b, role: dev}, {inner: true, role: dev}]\n" };
type S = Awaited<ReturnType<typeof serve>>;

const tick = async (s: S) => { s.clock.t += 5_000; await settle(s.f); await s.f.tickNow(); await settle(s.f); };
/** the dot on the row after a tick */
const dot = async (s: S) => { await tick(s); return s.agterm.sessions.find((x) => x.id === "ROW")!.status; };
const start = async (s: S, process: string) => { const r = await s.call("POST", "/api/runs", { process }); await settle(s.f); return r.body.run as string; };
const roleOf = (s: S, run: string) => Object.values(s.f.store.getRun(run)!.roles)[0]!;
const end = async (s: S, run: string) => {
  await tick(s); // its line has gone out
  const r = await s.f.submit({ type: "entry.report", data: { session: roleOf(s, run), outcome: "done" }, source: "cli" });
  assert.equal(r.error, undefined);
  await settle(s.f);
};
const ask = async (s: S, run: string) => assert.equal((await s.call("POST", "/api/wait", { session: roleOf(s, run), note: "?", human: true })).status, 200);
const answered = (s: S, run: string) => s.call("POST", "/api/wait", { session: roleOf(s, run), note: "CI" });
/** the person opens the row, as agterm shows it: the time, and a completed dot gone */
const open = (s: S) => { const r = s.agterm.sessions.find((x) => x.id === "ROW")!; s.clock.t += 1_000; r.lastSelected = s.clock.t; if (r.status === "completed") r.status = undefined; };
async function withRow(): Promise<S> {
  const s = await serve(FILES);
  s.agterm.addSession("ROW");
  assert.equal((await s.call("POST", "/api/sidebar", { session: "ROW" })).status, 200);
  return s;
}

test("without a row nothing is written, and flowd takes only a session it sees that is no agent's", async () => {
  const s = await serve(FILES);
  const run = await start(s, "task");
  await ask(s, run);
  await tick(s);
  assert.deepEqual(s.agterm.calls.filter((c) => c.startsWith("status ")), []);
  assert.deepEqual((await s.call("GET", "/api/sidebar")).body, { row: null, router: null });
  const other = await s.call("POST", "/api/sidebar", { session: "elsewhere" });
  assert.deepEqual([other.status, other.body.error], [409, "flowd sees no session elsewhere in its agterm"]);
  assert.equal((await s.call("POST", "/api/sidebar", { session: roleOf(s, run) })).status, 409);
  assert.equal((await s.call("POST", "/api/sidebar", {})).status, 400);
  assert.equal(s.f.store.setting("sidebar"), null);
  await s.close();
});

test("the router's turns light nothing, and its session and name are told to flow sidebar", async () => {
  const s = await withRow();
  await s.call("POST", "/api/inbox", { text: "hello" });
  await settle(s.f);
  const { row, router } = (await s.call("GET", "/api/sidebar")).body;
  assert.deepEqual([row, router.name], ["ROW", "Router"]);
  for (const status of ["active", "completed"]) {
    await s.f.submit({ type: "agterm.status", data: { session: router.session, status }, source: "agterm" });
    assert.equal(await dot(s), undefined);
  }
  await s.close();
});

test("blocked while a run of any process waits for the person; opening the row does not clear it", async () => {
  const s = await withRow();
  const a = await start(s, "task"), b = await start(s, "plain");
  assert.equal(await dot(s), undefined);
  await ask(s, a);
  await ask(s, b);
  assert.equal(await dot(s), "blocked");
  open(s);
  await answered(s, a);
  assert.equal(await dot(s), "blocked");
  await answered(s, b);
  assert.equal(await dot(s), undefined);
  await s.close();
});

test("completed when a task ended, until the person opens the row; the next one lights it again", async () => {
  const s = await withRow();
  await end(s, await start(s, "task"));
  assert.equal(await dot(s), "completed");
  await tick(s);
  assert.equal(s.agterm.calls.filter((c) => c.startsWith("status ")).length, 1, "written once");
  open(s);
  assert.equal(await dot(s), undefined);
  await end(s, await start(s, "task"));
  assert.equal(await dot(s), "completed");
  await s.close();
});

test("a question comes before an ended task: answered first the task still shows, seen first nothing is left", async () => {
  for (const seen of [false, true]) {
    const s = await withRow();
    const waits = await start(s, "plain");
    await ask(s, waits);
    await end(s, await start(s, "task"));
    assert.equal(await dot(s), "blocked");
    if (seen) open(s);
    assert.equal(await dot(s), "blocked");
    await answered(s, waits);
    assert.equal(await dot(s), seen ? undefined : "completed");
    await s.close();
  }
});

test("a task sent back to work is not done any more, and is new when it ends again", async () => {
  const s = await withRow();
  const run = await start(s, "task");
  await end(s, run);
  assert.equal(await dot(s), "completed");
  assert.equal((await s.call("POST", `/api/runs/${encodeURIComponent(run)}/reopen`, { entry: "b" })).status, 200);
  assert.equal(await dot(s), undefined);
  open(s);
  await end(s, run);
  assert.equal(await dot(s), "completed");
  await s.close();
});

test("a task the person accepted lights nothing", async () => {
  const s = await withRow();
  const run = await start(s, "task");
  await end(s, run);
  assert.equal(await dot(s), "completed");
  s.f.store.setAccepted(run, s.f.store.ending(run)!.id);
  assert.equal(await dot(s), undefined);
  await s.close();
});

test("no light for a process that takes no remark, a nested run, or what ended before the row was made", async () => {
  const s = await serve(FILES);
  await end(s, await start(s, "task"));
  s.clock.t += 1_000;
  s.agterm.addSession("ROW");
  await s.call("POST", "/api/sidebar", { session: "ROW" });
  assert.equal(await dot(s), undefined);
  await end(s, await start(s, "plain"));
  assert.equal(await dot(s), undefined);
  const outer = await start(s, "outer");
  await end(s, outer); // its first step: it stands on inner now
  assert.deepEqual((await s.call("POST", `/api/runs/${encodeURIComponent(outer)}/nest`, { process: "task" })).body, { run: "task#2" });
  await settle(s.f);
  await s.f.submit({ type: "agterm.status", data: { session: roleOf(s, outer), status: "completed" }, source: "agterm" });
  s.clock.t += 60_000;
  await end(s, "task#2");
  assert.deepEqual([s.f.store.getRun("task#2")!.status, s.f.store.getRun("task#2")!.parent?.run], ["done", outer]);
  assert.equal(await dot(s), undefined);
  // telling flowd of the same row again does not move its beginning
  const before = s.f.store.setting("sidebar");
  await s.call("POST", "/api/sidebar", { session: "ROW" });
  assert.equal(s.f.store.setting("sidebar"), before);
  await s.close();
});

test("the dot comes back after agterm lost it and after flowd restarts; a row that is gone or an agterm that is down is no fault of the runs", async () => {
  const s = await withRow();
  const run = await start(s, "task");
  await ask(s, run);
  assert.equal(await dot(s), "blocked");
  s.agterm.sessions.find((x) => x.id === "ROW")!.status = undefined;
  assert.equal(await dot(s), "blocked");
  s.agterm.down = true;
  await tick(s);
  s.agterm.down = false;
  const { agterm, home } = s;
  await s.close();
  agterm.sessions.find((x) => x.id === "ROW")!.status = undefined;
  const again = await startFlowd(home, { agterm: agterm as FakeAgterm });
  await again.f.tickNow();
  await settle(again.f);
  assert.equal(agterm.sessions.find((x) => x.id === "ROW")!.status, "blocked");
  agterm.sessions = agterm.sessions.filter((x) => x.id !== "ROW");
  await again.f.tickNow();
  await settle(again.f);
  assert.equal(again.f.store.getRun(run)!.status, "running");
  await again.f.close();
});

test("a lit row holds no line for the router; the router's own question does, until it is answered", async () => {
  const s = await withRow();
  await s.call("POST", "/api/inbox", { text: "first" });
  await settle(s.f);
  const session = s.f.sidebar().router!.session;
  s.clock.t += 60_000; // past its start
  const turn = (status: string) => s.f.submit({ type: "agterm.status", data: { session, status }, source: "agterm" });
  const got = (text: string) => s.agterm.typed().some((c) => c.startsWith(`type ${session} `) && c.includes(text));
  await turn("active");
  await turn("completed");
  await ask(s, await start(s, "plain"));
  assert.equal(await dot(s), "blocked");
  // agterm reports the row's own status too
  await s.f.submit({ type: "agterm.status", data: { session: "ROW", status: "blocked" }, source: "agterm" });
  await s.call("POST", "/api/inbox", { text: "second" });
  await tick(s);
  await tick(s);
  assert.ok(got("second"));
  await turn("active");
  await turn("blocked");
  await s.call("POST", "/api/inbox", { text: "third" });
  await tick(s);
  assert.ok(!got("third"));
  await tick(s);
  await turn("completed");
  await tick(s);
  assert.ok(got("third"));
  await s.close();
});
