import { test } from "node:test";
import assert from "node:assert/strict";

const kept = new Map<string, string>();
// lib.js opens the event stream as it loads
Object.assign(globalThis, { EventSource: class { addEventListener() {} } });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } } });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const S: any = await import(new URL("../ui/side.js", import.meta.url).href);

test("a block of the panel starts as it is made, then stays as the person left it, in every run", () => {
  assert.equal(S.savedFold("stepIn", false), false);
  assert.equal(S.savedFold("data", true), true);
  S.saveFold("stepIn", true);
  S.saveFold("data", false);
  assert.equal(S.savedFold("stepIn", false), true);
  assert.equal(S.savedFold("data", true), false);
  assert.equal(S.savedFold("happened", false), false, "each block on its own");
});
