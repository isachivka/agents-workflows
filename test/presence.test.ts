import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bannerShown, parsePresence, readPresence } from "../src/presence.ts";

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

const AT = Date.parse("2027-01-02T00:56:35.310Z");
const verdict = (session: string, muted: boolean, app = "com.umputun.agterm", at = AT) =>
  `${new Date(at).toISOString().replace("T", " ").slice(0, -1)} Df NotificationCenter[843:f6e] [com.apple.unc:dnd] Not playing sound for <NotificationRecord app:"${app}" ident:"B3E5-1A58" req:"90EE:${session}:notify" uuid:"E96F" alertStyle:"banner">: consoleConnected: true, isMuted: ${muted}, hasSound: false, darkWake: false`;

/** A `log` whose n-th call runs the n-th script (the last one from then on). */
function fakeLog(...scripts: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "flows-log-"));
  const bin = join(dir, "log"), args = join(dir, "args");
  scripts.forEach((s, i) => writeFileSync(join(dir, `s${i + 1}`), s));
  writeFileSync(bin, `#!/bin/sh\necho "$*" >> '${args}'\nn=$(wc -l < '${args}' | tr -d ' ')\n[ -f "${dir}/s$n" ] || n=${scripts.length}\n. "${dir}/s$n"\n`);
  chmodSync(bin, 0o755);
  return { o: { bin, limitMs: 2_000, pauseMs: 1 }, calls: () => readFileSync(args, "utf8").trim().split("\n") };
}
const say = (...lines: string[]) => `cat <<'E'\nTimestamp Ty Process[PID:TID]\n${lines.join("\n")}\nE\n`;

test("macOS's log says whether a banner was shown or muted; the newest line of that session counts", async () => {
  const shown = fakeLog(say(verdict("S1", true), verdict("S1", false), verdict("S2", true), verdict("S1", true, "other.app")));
  assert.equal(await bannerShown("S1", AT, shown.o), true);
  assert.match(shown.calls()[0], /^show --start @1798851395 --timezone UTC /);
  assert.equal(await bannerShown("S1", 0, fakeLog(say(verdict("S1", true))).o), false);
});

test("a line that comes late is waited for, past a failing log too", async () => {
  const late = fakeLog(say(), "exit 1", say(verdict("S1", true)));
  assert.equal(await bannerShown("S1", 0, late.o), false);
  assert.equal(late.calls().length, 3);
});

test("no line, a log that fails or one that hangs: unknown, within the limit", async () => {
  for (const s of [say(verdict("S2", false)), "exit 1", "exec sleep 30"]) {
    const t0 = Date.now();
    assert.equal(await bannerShown("S1", 0, { ...fakeLog(s).o, limitMs: 150 }), null);
    assert.ok(Date.now() - t0 < 2_000, s);
  }
  assert.equal(await bannerShown("S1", 0, { bin: "/no/such/log", limitMs: 20, pauseMs: 1 }), null);
});

test("an earlier banner's line of the same second is no verdict on this one", async () => {
  const stale = verdict("S1", false, undefined, AT - 1);
  assert.equal(await bannerShown("S1", AT, { ...fakeLog(say(stale)).o, limitMs: 150 }), null);
  assert.equal(await bannerShown("S1", AT, fakeLog(say(stale), say(stale, verdict("S1", true, undefined, AT + 114))).o), false);
});
