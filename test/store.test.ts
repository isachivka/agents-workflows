import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUN_EVENTS, Store } from "../src/store.ts";
import type { RunState } from "../src/types.ts";

const run = (id: string, process = "p", extra: Partial<RunState> = {}): RunState => ({
  id, process, iteration: 1, status: "running", vars: {}, roles: { pm: null }, entries: {}, current: null, ...extra,
});

test("events are stored with their fields and processed in id order", () => {
  const s = new Store(":memory:");
  const a = s.addEvent({ type: "gh.checks", data: { pr: "7" }, outcome: "done", run: "p#1", entry: "ci", source: "gh" }, 10);
  const b = s.addEvent({ type: "signal.x", data: {}, source: "cli" }, 11);
  assert.deepEqual(s.event(a), { id: a, ts: 10, type: "gh.checks", data: { pr: "7" }, outcome: "done", run: "p#1", entry: "ci", source: "gh", processed: false });
  assert.deepEqual(s.unprocessed().map((e) => e.id), [a, b]);
  s.markProcessed(a);
  assert.deepEqual(s.unprocessed().map((e) => e.id), [b]);
  assert.equal(s.event(999), null);
});

test("runEvents finds events by run_id and by data.run, newest first", () => {
  const s = new Store(":memory:");
  s.addEvent({ type: "entry.report", run: "p#1", data: {}, source: "cli" });
  s.addEvent({ type: "flow.step.done", data: { run: "p#1", entry: "b" }, source: "flow" });
  s.addEvent({ type: "flow.step.done", data: { run: "p#2" }, source: "flow" });
  assert.deepEqual(s.runEvents("p#1").map((e) => e.type), ["flow.step.done", "entry.report"]);
});

test("runs: create, save, open vs finished, by session, numbering", () => {
  const s = new Store(":memory:");
  assert.equal(s.nextRunNumber("p"), 1);
  s.createRun(run("p#1", "p", { roles: { pm: "S1" } }), 1, 100);
  s.createRun(run("p#2"), 2, 200);
  assert.equal(s.nextRunNumber("p"), 3);
  assert.equal(s.nextRunNumber("q"), 1);
  const r2 = s.getRun("p#2")!;
  r2.status = "done";
  s.saveRun(r2, 300);
  assert.deepEqual(s.openRuns().map((r) => r.id), ["p#1"]);
  assert.deepEqual(s.listRuns().map((r) => r.id), ["p#1", "p#2"]);
  assert.deepEqual(s.runBySession("S1")?.role, "pm");
  assert.equal(s.runBySession("S2"), null);
  assert.equal(s.getRun("nope"), null);
  assert.throws(() => s.saveRun(run("ghost")), /no run ghost/);
});

test("runTimes reports when a run was created and last saved", () => {
  const s = new Store(":memory:");
  s.createRun(run("p#1"), 1, 100);
  s.saveRun(run("p#1", "p", { status: "paused" }), 250);
  assert.deepEqual(s.runTimes("p#1"), { created: 100, updated: 250 });
  assert.equal(s.runTimes("nope"), null);
});

test("outbox rows are pending until sent; attempts count; drop clears unsent rows of a run", () => {
  const s = new Store(":memory:");
  const a = s.enqueue("p#1", "pm", "one", "b", 1);
  const b = s.enqueue("p#1", "pm", "two", null, 2);
  s.enqueue("p#2", "ex", "three", null, 3, true);
  assert.deepEqual(s.pendingOutbox().map((r) => r.text), ["one", "two", "three"]);
  assert.equal(s.pendingOutbox()[0].entry_id, "b");
  assert.deepEqual(s.pendingOutbox().map((r) => r.person), [false, false, true]);
  assert.equal(s.bumpOutbox(a), 1);
  assert.equal(s.bumpOutbox(a), 2);
  s.markSent(a);
  s.dropOutbox("p#1");
  assert.deepEqual(s.pendingOutbox().map((r) => r.text), ["three"]);
  assert.ok(b > a);
});

test("session statuses upsert", () => {
  const s = new Store(":memory:");
  assert.equal(s.sessionStatus("S1"), null);
  s.setSessionStatus("S1", "active", 1);
  s.setSessionStatus("S1", "completed", 2);
  assert.equal(s.sessionStatus("S1"), "completed");
});

test("tx rolls back on throw and joins nested calls", () => {
  const s = new Store(":memory:");
  assert.throws(() => s.tx(() => {
    s.tx(() => s.enqueue("p#1", "pm", "x"));
    throw new Error("boom");
  }), /boom/);
  assert.deepEqual(s.pendingOutbox(), []);
  s.tx(() => s.enqueue("p#1", "pm", "y"));
  assert.equal(s.pendingOutbox().length, 1);
});

test("a file database survives reopening", () => {
  const path = join(mkdtempSync(join(tmpdir(), "flows-store-")), "sub", "flows.db");
  const s = new Store(path);
  s.createRun(run("p#1"), 1);
  s.close();
  assert.equal(new Store(path).getRun("p#1")?.id, "p#1");
});

test("a database from before the subscription column gets it on open", () => {
  const path = join(mkdtempSync(join(tmpdir(), "flows-old-")), "flows.db");
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, type TEXT NOT NULL, run_id TEXT, entry_id TEXT, outcome TEXT, data TEXT NOT NULL, source TEXT NOT NULL, processed INTEGER NOT NULL DEFAULT 0)");
  old.close();
  const s = new Store(path);
  const id = s.addEvent({ type: "test.ping", data: {}, source: "test", subscription: "k" });
  assert.equal(s.event(id)!.subscription, "k");
  s.close();
});

test("a session's run is the top of its stack: the open run bound to it with no open child there", () => {
  const s = new Store(":memory:");
  s.createRun(run("a#1", "a", { roles: { dev: "S1" } }), 1, 100);
  s.createRun(run("b#1", "b", { roles: { dev: "S1", ops: "S2" }, parent: { run: "a#1", entry: "inner", vars: {} } }), 1, 200);
  s.createRun(run("c#1", "c", { roles: { dev: "S1" }, parent: { run: "b#1", entry: "inner", vars: {} } }), 1, 300);
  assert.deepEqual([s.runBySession("S1")?.run.id, s.runBySession("S1")?.role], ["c#1", "dev"]);
  assert.equal(s.runBySession("S2")?.run.id, "b#1");
  assert.deepEqual(s.childrenOf("b#1").map((r) => r.id), ["c#1"]);
  const c = s.getRun("c#1")!;
  c.status = "done";
  s.saveRun(c, 400);
  assert.equal(s.runBySession("S1")?.run.id, "b#1");
  assert.deepEqual(s.childrenOf("b#1"), []);
});

test("a run's conversation is stored once per run and found by its address", () => {
  const s = new Store(":memory:");
  s.createRun(run("p#1"), 1);
  assert.equal(s.chatOf("p#1"), null);
  s.setChat("p#1", "telegram", "-100/7");
  assert.deepEqual(s.chatOf("p#1"), { adapter: "telegram", address: "-100/7" });
  assert.equal(s.runByChat("telegram", "-100/7")?.id, "p#1");
  assert.equal(s.runByChat("slack", "-100/7"), null);
  s.setChat("p#1", "slack", "C1/1.2");
  assert.deepEqual(s.chatOf("p#1"), { adapter: "slack", address: "C1/1.2" });
  assert.equal(s.runByChat("telegram", "-100/7"), null);
});

test("a login is found by its token's hash until it expires; an expired one is gone", () => {
  const s = new Store(":memory:");
  s.addLogin("h1", "5", "Ann", 2_000);
  assert.deepEqual(s.login("h1", 1_000), { user: "5", name: "Ann" });
  assert.equal(s.login("h2", 1_000), null);
  assert.equal(s.login("h1", 2_000), null);
  assert.equal(s.login("h1", 1_000), null); // deleted when found expired
  s.addLogin("h3", "5", "Ann", 9_000);
  s.dropLogin("h3");
  assert.equal(s.login("h3", 1_000), null);
});

test("a run's events are read through indexes: an existing database gets the data.run index on open, rows unchanged", () => {
  const path = join(mkdtempSync(join(tmpdir(), "flows-idx-")), "flows.db");
  const s1 = new Store(path);
  for (let i = 0; i < 40; i++) {
    s1.addEvent({ type: "agterm.status", data: { session: `S${i}`, status: "active" }, source: "agterm" });
    s1.addEvent({ type: "entry.report", run: i % 2 ? "p#1" : "q#1", data: {}, source: "cli" });
    s1.addEvent({ type: "run.nested-end", data: { run: i % 3 ? "p#1" : "q#1" }, source: "flowd" });
  }
  s1.close();
  // a database from before the index: same rows, no index
  const old = new DatabaseSync(path);
  old.exec("DROP INDEX IF EXISTS events_data_run");
  const reference = (run: string, limit: number) =>
    (old.prepare(`${RUN_EVENTS.replace("FROM events", "FROM events NOT INDEXED")}`).all(run, run, limit) as { id: number }[]).map((r) => Number(r.id));
  const expected = { p: reference("p#1", 300), q: reference("q#1", 300), p5: reference("p#1", 5) };
  old.close();
  assert.equal(expected.p.length, 46); // 20 by run_id, 26 by data.run

  const s2 = new Store(path);
  const indexes = () => (s2.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  assert.ok(indexes().includes("events_data_run"));
  assert.deepEqual(s2.runEvents("p#1").map((e) => e.id), expected.p, "same rows in the same order");
  assert.deepEqual(s2.runEvents("q#1").map((e) => e.id), expected.q);
  assert.deepEqual(s2.runEvents("p#1", 5).map((e) => e.id), expected.p5);
  const plan = (s2.db.prepare(`EXPLAIN QUERY PLAN ${RUN_EVENTS}`).all("p#1", "p#1", 300) as { detail: string }[]).map((r) => r.detail).join(" | ");
  assert.match(plan, /USING INDEX events_run/);
  assert.match(plan, /USING INDEX events_data_run/);
  assert.doesNotMatch(plan, /SCAN events/);
  s2.close();
  const s3 = new Store(path); // opening again changes nothing
  assert.deepEqual(s3.runEvents("p#1").map((e) => e.id), expected.p);
  s3.close();
});

test("a run has one call: a new one replaces it, a mark is for the call it was meant for, a rollback leaves none", () => {
  const s = new Store(join(mkdtempSync(join(tmpdir(), "flows-calls-")), "s.db"));
  s.putCall({ run: "p#1", key: "a", text: "t", note: "n", file: "/f" }, 5);
  assert.deepEqual(s.call("p#1"), { run: "p#1", key: "a", text: "t", note: "n", file: "/f", created: 5, bannered: null, repeated: null, tried: null, sent: null });
  s.markCall("p#1", "a", "bannered", 6);
  s.putCall({ run: "p#1", key: "b", text: "t2", note: "n2" }, 7);
  s.markCall("p#1", "a", "sent", 8);
  assert.deepEqual(s.openCalls().map((c) => [c.key, c.bannered, c.sent]), [["b", null, null]]);
  s.markCall("p#1", "b", "sent", 9);
  assert.deepEqual([s.openCalls(), s.call("p#1")?.sent], [[], 9]);
  assert.throws(() => s.tx(() => { s.putCall({ run: "p#2", key: "x", text: "", note: "" }, 1); throw new Error("no"); }));
  assert.equal(s.call("p#2"), null);
  s.dropCall("p#1");
  assert.equal(s.call("p#1"), null);
  s.close();
});

const done = (s: Store, id: string, n: number, at: number, extra: Partial<RunState> = {}) => {
  const state = run(id, id.split("#")[0], { status: "done", ...extra });
  if (s.getRun(id)) s.saveRun(state, at); else s.createRun(state, n, at);
  return s.addEvent({ type: "flow.run.done", data: { process: state.process, run: id, iteration: "1" }, source: "flow" }, at);
};

test("an acceptance belongs to one ending, even when the next one falls in the same ms", () => {
  const s = new Store(":memory:");
  assert.equal(s.ending("task#1"), null);
  const first = done(s, "task#1", 1, 100);
  s.addEvent({ type: "flow.run.done", data: { run: "task#1" }, source: "cli" }, 100); // not flowd's own
  assert.deepEqual(s.ending("task#1"), { id: first, at: 100, accepted: false });
  s.setAccepted("task#1", first);
  assert.equal(s.ending("task#1")!.accepted, true);
  assert.deepEqual(s.unaccepted(["task"]), []);
  const second = done(s, "task#1", 1, 100);
  assert.deepEqual(s.ending("task#1"), { id: second, at: 100, accepted: false });
  assert.deepEqual(s.unaccepted(["task"]).map((r) => r.id), ["task#1"]);
  s.setAccepted("task#1", second);
  s.setAccepted("task#1", null);
  assert.equal(s.ending("task#1")!.accepted, false);
});

test("an acceptance survives reopening the database; an older one gets the column", () => {
  const path = join(mkdtempSync(join(tmpdir(), "flows-store-")), "flows.db");
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE runs (id TEXT PRIMARY KEY, process TEXT NOT NULL, n INTEGER NOT NULL, status TEXT NOT NULL, state TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL)");
  old.prepare("INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?, ?)").run("task#1", "task", 1, "done", JSON.stringify(run("task#1", "task", { status: "done" })), 1, 1);
  old.close();
  const s = new Store(path);
  const at = done(s, "task#1", 1, 100);
  assert.equal(s.ending("task#1")!.accepted, false);
  s.setAccepted("task#1", at);
  s.close();
  const again = new Store(path);
  assert.equal(again.ending("task#1")!.accepted, true);
  again.close();
});

test("a message keeps whether autopilot was on; an older database gets the column", () => {
  const path = join(mkdtempSync(join(tmpdir(), "flows-store-")), "flows.db");
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE inbox (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created REAL NOT NULL, state TEXT NOT NULL DEFAULT 'new', run_id TEXT, note TEXT, answer TEXT)");
  old.exec("INSERT INTO inbox (text, created) VALUES ('old', 1)");
  old.close();
  const s = new Store(path);
  s.addMessage("on", 2, true);
  s.addMessage("off", 3);
  assert.deepEqual(s.messages().map((m) => [m.text, m.autopilot]), [["off", false], ["on", true], ["old", false]]);
  s.close();
});

test("unaccepted: every finished run of the processes asked for, newest ending first, past the run list's limit", () => {
  const s = new Store(":memory:");
  done(s, "task#1", 1, 100);
  done(s, "task#2", 2, 200);
  done(s, "task#3", 3, 300, { parent: { run: "x#1", entry: "e" } as RunState["parent"] });
  s.createRun(run("task#4", "task", { status: "stopped" }), 4, 400);
  s.createRun(run("task#5", "task"), 5, 500);
  for (let n = 1; n <= 200; n++) done(s, `other#${n}`, n, 1000 + n);
  assert.ok(!s.listRuns().some((r) => r.id === "task#1"));
  assert.deepEqual(s.unaccepted(["task"]).map((r) => r.id), ["task#2", "task#1"]);
  assert.deepEqual(s.unaccepted([]), []);
});

test("finished: every finished run of the processes asked for, accepted or not, and when each first ended", () => {
  const s = new Store(":memory:");
  s.setAccepted("task#1", done(s, "task#1", 1, 100));
  done(s, "task#2", 2, 200);
  done(s, "task#3", 3, 300, { parent: { run: "x#1", entry: "e" } as RunState["parent"] });
  s.createRun(run("task#4", "task", { status: "stopped" }), 4, 400);
  s.createRun(run("task#5", "task"), 5, 500);
  for (let n = 1; n <= 200; n++) done(s, `other#${n}`, n, 1000 + n);
  assert.deepEqual(s.finished(["task"]).map((r) => r.id), ["task#2", "task#1"]);
  assert.deepEqual(s.finished([]), []);
  done(s, "task#1", 1, 5000);
  assert.deepEqual(s.finished(["task"]).map((r) => r.id), ["task#1", "task#2"], "its last ending places it");
  assert.deepEqual([s.firstEnding("task#1"), s.firstEnding("task#4")], [100, null]);
});
