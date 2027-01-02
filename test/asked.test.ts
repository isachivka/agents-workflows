import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVerdict } from "../src/asked.ts";

const out = (answer: unknown) => JSON.stringify({ type: "result", structured_output: { answer } });

test("only the two plain answers press a key; unclear is nobody's yes or no", () => {
  assert.equal(parseVerdict(out("asked")), "yes");
  assert.equal(parseVerdict(out("not_asked")), "no");
  assert.equal(parseVerdict(out("unclear")), null);
});

test("anything else is an error that says what came", () => {
  assert.throws(() => parseVerdict("asked"), /not JSON/);
  assert.throws(() => parseVerdict(out("yes")), /no answer/);
  assert.throws(() => parseVerdict(JSON.stringify({ result: "Not logged in" })), /no answer.*Not logged in/);
});
