import { test } from "node:test";
import assert from "node:assert/strict";

// lib.js opens the event stream as it loads
Object.assign(globalThis, { EventSource: class { addEventListener() {} } });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const A: any = await import(new URL("../ui/ask.js", import.meta.url).href);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (o: any = {}) => ({ id: "p#1", process: "p", iteration: 1, status: "running", current: "b", currentStatus: "active", currentKind: "agent",
  roles: { dev: "S1", peer: "S2", gone: null }, vars: {}, needsYou: false, resumable: [], asleep: [], reason: null, waitingOn: null,
  plan: [{ id: "b", kind: "agent", role: "dev", step: "b", status: "active", summaries: {} }], ...o });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const paths = (r: any) => { const out: string[] = []; const post = (p: string) => { out.push(p); return () => {}; }; A.choices(r, [], post); return out; };

test("a working run offers no buttons in the middle of the page: pause and stop are in the panel", () => {
  assert.deepEqual(paths(run()), []);
  assert.deepEqual(paths(run({ status: "paused" })), ["/resume"], "a paused run is waiting for this one");
  assert.ok(!paths(run({ status: "needs-human", needsYou: true, reason: "b: failed" })).includes("/stop"));
});

test("every agent with a terminal has a button to it; an ended run's only while the terminal is there", () => {
  assert.deepEqual(A.terminals(run()), [["dev", "S1"], ["peer", "S2"]]);
  assert.deepEqual(A.terminals(run({ status: "done" }), null), []);
  assert.deepEqual(A.terminals(run({ status: "done" }), [{ id: "S2" }]), [["peer", "S2"]]);
});

test("restoring: an ended run's lost window, and where the run comes back with it also one closed while it was open", () => {
  const gone = (o: object, sessions: object[] | null = []) => A.goneAgents(run({ resumable: ["dev"], ...o }), sessions);
  assert.deepEqual(gone({ status: "done" }), ["dev"]);
  assert.deepEqual(gone({ status: "done" }, [{ id: "S1" }]), []);
  assert.deepEqual(gone({ status: "done" }, null), []);
  assert.deepEqual(gone({}), [], "an open run's agent is there");
  const lost = { roles: { dev: null } };
  assert.deepEqual(gone({ ...lost, status: "done" }), []);
  for (const status of ["done", "running"]) assert.deepEqual(gone({ ...lost, status, restores: true }), ["dev"], status);
  assert.deepEqual(gone({ ...lost, restores: true, asleep: ["dev"] }), [], "asleep: it is woken");
});

test("a run that stands still offers the terminal of the agent that is held, not of the current step's", async () => {
  const asked: string[] = [];
  const g = globalThis as unknown as { fetch: unknown };
  const real = g.fetch;
  g.fetch = async (url: string) => { asked.push(url); return new Response("{}", { headers: { "content-type": "application/json" } }); };
  try {
    const items = A.choices(run({ needsYou: true, lineHeld: { role: "peer", reason: "preview", since: 1 } }), [], () => () => {});
    assert.equal(items.length, 1);
    await items[0].go(() => {});
    assert.match(asked.join(), /S2/);
    assert.doesNotMatch(asked.join(), /S1/);
  } finally { g.fetch = real; }
  assert.deepEqual(A.choices(run({ needsYou: true, lineHeld: { role: "gone", reason: "missing", since: 1 } }), [], () => () => {}), []);
});
