import { test } from "node:test";
import assert from "node:assert/strict";

// lib.js opens the event stream as it loads
Object.assign(globalThis, { EventSource: class { addEventListener() {} } });
// plain browser JavaScript, no types: loaded by URL so tsc does not ask for declarations
const A: any = await import(new URL("../ui/autopilot.js", import.meta.url).href);
const g = globalThis as any;
const withStorage = (storage: unknown, fn: () => void) => {
  const had = Object.getOwnPropertyDescriptor(g, "localStorage");
  Object.defineProperty(g, "localStorage", { value: storage, configurable: true });
  try { fn(); } finally { if (had) Object.defineProperty(g, "localStorage", had); else delete g.localStorage; }
};

test("the switch of the Write page is off at first and stays as the person left it", () => {
  const kept = new Map<string, string>();
  withStorage({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) }, () => {
    assert.equal(A.savedAutopilot(), false);
    A.saveAutopilot(true);
    assert.equal(A.savedAutopilot(), true);
    A.saveAutopilot(false);
    assert.equal(A.savedAutopilot(), false);
  });
});

test("a browser that keeps nothing leaves it off, without an error", () => {
  const no = () => { throw new Error("denied"); };
  withStorage({ getItem: no, setItem: no }, () => { A.saveAutopilot(true); assert.equal(A.savedAutopilot(), false); });
});
