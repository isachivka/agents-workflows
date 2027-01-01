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
