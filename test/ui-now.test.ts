import { test } from "node:test";
import assert from "node:assert/strict";

// lib.js opens the event stream as it loads
Object.assign(globalThis, { EventSource: class { addEventListener() {} } });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const N: any = await import(new URL("../ui/now.js", import.meta.url).href);

const old = { id: "task#1" }, other = { id: "task#2" }, first = { id: "pr#1" };
const list = [first, other];

test("a run the list does not carry is asked for by itself", () => {
  assert.equal(N.outside(list, "task#1"), "/api/runs/task%231");
  assert.equal(N.outside(list, "task#2"), null);
  assert.equal(N.outside(list, undefined), null);
  assert.equal(N.outside(list, "new"), null, "the field for writing without a run");
  assert.equal(N.outside(null, "task#1"), null, "the list is not here yet");
});

test("the run in the address is the one shown, never another in its place", () => {
  assert.equal(N.chosen(list, "task#2", {}, first), other);
  assert.equal(N.chosen(list, "task#1", { data: old }, first), old);
  assert.equal(N.chosen(list, "task#1", {}, first), null, "on its way: nobody else's buttons");
  assert.equal(N.chosen(list, "task#1", { data: other }, first), null, "the answer for the run chosen before");
  assert.equal(N.chosen(list, "task#1", { error: { status: 500 } }, first), null);
  assert.equal(N.chosen(list, "task#1", { error: { status: 404 } }, first), first, "no such run");
  assert.equal(N.chosen(list, undefined, {}, first), first);
});

const ended = [
  { id: "p#1", process: "p", status: "done", updated: 1 }, { id: "p#2", process: "p", status: "stopped", updated: 2 },
  { id: "q#1", process: "q", status: "stopped", updated: 5 }, { id: "p#3", process: "p", status: "done", updated: 4 },
  { id: "p#4", process: "p", status: "stopped", updated: 3 }, { id: "p#5", process: "p", status: "running", updated: 6 },
];
const ids = (x: { id: string }[]) => x.map((r) => r.id);

test("interrupted runs are apart from the finished ones, the newest first; a hidden process is in neither", () => {
  const all = N.endedRuns(ended, new Set());
  assert.deepEqual([ids(all.finished), ids(all.interrupted)], [["p#3", "p#1"], ["q#1", "p#4", "p#2"]]);
  const some = N.endedRuns(ended, new Set(["q"]));
  assert.deepEqual([ids(some.finished), ids(some.interrupted)], [["p#3", "p#1"], ["p#4", "p#2"]]);
});

test("the interrupted list is folded until one of its runs is shown; the person's own click wins", () => {
  assert.equal(N.interruptedOpen(null, null), false);
  assert.equal(N.interruptedOpen(null, { status: "done" }), false);
  assert.equal(N.interruptedOpen(null, { status: "stopped" }), true);
  assert.equal(N.interruptedOpen(false, { status: "stopped" }), false);
  assert.equal(N.interruptedOpen(true, { status: "running" }), true);
});
