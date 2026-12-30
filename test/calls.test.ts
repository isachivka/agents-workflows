import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/calls.ts";

const MIN = 60_000, AWAY = 5 * MIN, T = 10_000_000;
const here = (idleMs: number) => ({ idleMs, locked: false });
const fresh = { created: T, bannered: null, repeated: null };
const shown = { created: T, bannered: T, repeated: null };

test("nobody at the computer, or nobody can tell: the messenger", () => {
  for (const c of [fresh, shown]) {
    assert.equal(decide(c, null, T, AWAY), "send");
    assert.equal(decide(c, { idleMs: 0, locked: true }, T, AWAY), "send");
    assert.equal(decide(c, here(AWAY), T, AWAY), "send");
  }
  assert.equal(decide(fresh, here(AWAY - 1), T, AWAY), "banner");
});

test("at the computer: one banner, then silence", () => {
  assert.equal(decide(fresh, here(0), T, AWAY), "banner");
  assert.equal(decide(shown, here(0), T + MIN, AWAY), "wait");
  assert.equal(decide(shown, here(4 * MIN - 1), T + 10 * MIN, AWAY), "wait");
});

test("the repeat: shortly before the messenger, or 15 minutes on, once", () => {
  assert.equal(decide(shown, here(4 * MIN), T + 4 * MIN, AWAY), "repeat");
  // the banner itself came during the quiet stretch: no second one right after it
  assert.equal(decide(shown, here(4 * MIN), T + MIN - 1, AWAY), "wait");
  assert.equal(decide(shown, here(0), T + 15 * MIN - 1, AWAY), "wait");
  assert.equal(decide(shown, here(0), T + 15 * MIN, AWAY), "repeat");
  const repeated = { ...shown, repeated: T + 15 * MIN };
  assert.equal(decide(repeated, here(0), T + 500 * MIN, AWAY), "wait");
  assert.equal(decide(repeated, here(4 * MIN), T + 500 * MIN, AWAY), "wait");
  assert.equal(decide(repeated, here(AWAY), T + 500 * MIN, AWAY), "send");
});

test("a limit of one minute", () => {
  assert.equal(decide(shown, here(48_000), T + 48_000, MIN), "repeat");
  assert.equal(decide(shown, here(MIN), T + MIN, MIN), "send");
});
