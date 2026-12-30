import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePresence, readPresence } from "../src/presence.ts";

const HID = '    | |     "HIDIdleTime" = 134804625\n';
const root = (locked: string) => `<dict>\n\t<key>IOConsoleLocked</key>\n\t<${locked}/>\n</dict>`;

test("ioreg's idle time is nanoseconds; the lock is the console's", () => {
  assert.deepEqual(parsePresence(HID, root("false")), { idleMs: 134, locked: false });
  assert.deepEqual(parsePresence(HID, root("true")), { idleMs: 134, locked: true });
});

test("an answer without the idle time or the lock is unknown", () => {
  assert.equal(parsePresence("", root("false")), null);
  assert.equal(parsePresence(HID, "<dict></dict>"), null);
});

test("a failing ioreg, or another system, is unknown", async () => {
  const ioreg = async (_bin: string, args: string[]) => (args.includes("IOHIDSystem") ? HID : root("false"));
  assert.deepEqual(await readPresence(ioreg, "darwin"), { idleMs: 134, locked: false });
  assert.equal(await readPresence(async () => { throw new Error("gone"); }, "darwin"), null);
  assert.equal(await readPresence(async () => { throw new Error("must not run"); }, "linux"), null);
});
