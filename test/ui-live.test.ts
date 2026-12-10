import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// ui/ is plain JavaScript for the browser, with no type declarations
const { coalesce } = (await import("../ui/coalesce.js" as string)) as { coalesce: (fn: () => void, ms: number) => () => void };

// time is mocked: no test waits on a real timer
function counted(ms: number) {
  let n = 0;
  return { call: coalesce(() => { n++; }, ms), runs: () => n };
}

test("a burst of messages is one refresh at once and one after the window", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  try {
    const c = counted(1000);
    for (let i = 0; i < 50; i++) c.call();
    assert.equal(c.runs(), 1); // the first at once
    mock.timers.tick(999);
    assert.equal(c.runs(), 1);
    mock.timers.tick(1);
    assert.equal(c.runs(), 2); // the rest of the burst: one more
    mock.timers.tick(10_000);
    assert.equal(c.runs(), 2); // nothing left over
    c.call(); // after a quiet spell: at once again
    assert.equal(c.runs(), 3);
  } finally {
    mock.timers.reset();
  }
});

test("a steady stream refreshes once a window, never waiting for it to stop", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  try {
    const c = counted(1000);
    for (let t = 0; t < 10_000; t += 100) { c.call(); mock.timers.tick(100); } // ten a second for ten seconds
    assert.ok(c.runs() >= 10 && c.runs() <= 11, String(c.runs()));
  } finally {
    mock.timers.reset();
  }
});

test("the stream's messages go through the coalescer; a page's own load and reload do not", () => {
  const lib = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "lib.js"), "utf8");
  assert.match(lib, /new EventSource\("\/api\/stream"\)\.onmessage = coalesce\(/);
  const useData = lib.slice(lib.indexOf("export function useData"), lib.indexOf("export function useNow"));
  assert.doesNotMatch(useData, /coalesce|setTimeout/);
  assert.match(useData, /reload: load/);
});
